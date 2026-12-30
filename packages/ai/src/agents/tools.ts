// Tools the Vireo agents can call. Each tool reads the live workspace or makes
// a safe change (drafts only: draft experiments, flags switched off, draft
// content, draft campaigns, new audiences). Nothing an agent does goes live
// without a person reviewing it.
import { all, get, run, db, logActivity } from "@vireo/db";
import type { AccountRow, AssetRow, AudienceRow, CampaignRow, ContentRow, ExperimentRow, FlagEnvironment, FlagRow, OrderRow, PlanItemRow, ProductRow, Variation } from "@vireo/db";
import { experimentResults } from "@vireo/engine";
import { compare, sampleSize, normCdf, OPERATORS } from "@vireo/core";
import type { Operator } from "@vireo/core";
import { auditUrl } from "../readiness.ts";
import type { Severity, ToolContext, ToolOutcome } from "./types.ts";

/** JSON schema for a tool's input, in the shape the Claude API expects. */
export interface InputSchema {
  type: "object";
  properties: Record<string, unknown>;
  required: string[];
  additionalProperties: false;
  [key: string]: unknown;
}

export interface ToolDef<I, R> {
  description: string;
  input_schema: InputSchema;
  /** Write tools create drafts and only run when the run allows writes. */
  write?: boolean;
  run(input: I, ctx: ToolContext): R;
}

export interface ContentIssue {
  severity: Severity;
  issue: string;
}

type ContentLike = Pick<ContentRow, "type" | "title" | "status" | "fields" | "updated_at"> & { publish_at?: string | null };
const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const KEY_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const ATTR_RE = /^[a-z][a-z0-9_]{0,40}$/;
export const ATTRIBUTES = ["device", "country", "plan", "source", "returning"];

export const slugify = (s: unknown): string =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 60);
const r4 = (x: number | null | undefined): number | null => (x == null || Number.isNaN(x) ? null : Math.round(x * 10000) / 10000);
/** Days since an ISO or SQLite timestamp. */
const ageDays = (iso: string): number => (Date.now() - new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").getTime()) / 86400000;
const daysSince = (iso: string | null | undefined): number | null => (iso ? ageDays(iso) : null);
const uniqueKey = (table: "experiments" | "flags" | "campaigns", base: unknown): string => {
  let key = slugify(base).slice(0, 50) || "item";
  if (!KEY_RE.test(key)) key = `x_${key}`.slice(0, 50);
  let k = key;
  for (let i = 2; get(`SELECT id FROM ${table} WHERE key = ?`, k); i++) k = `${key}_${i}`;
  return k;
};
const uniqueSlug = (base: unknown): string => {
  const s = String(base || "item").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";
  let k = s;
  for (let i = 2; get("SELECT id FROM content WHERE slug = ?", k); i++) k = `${s}-${i}`;
  return k;
};
class ToolError extends Error {}
function need(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new ToolError(msg);
}
const findExperiment = (ref: unknown): ExperimentRow => {
  const e = get<ExperimentRow>("SELECT * FROM experiments WHERE key = ? OR id = ?", String(ref ?? ""), Number(ref) || -1);
  need(e, `No experiment with key or id "${ref}". Call list_experiments to see the keys.`);
  return e;
};

// ---------------------------------------------------------------- analytics
/** Chi-square goodness-of-fit test for sample ratio mismatch. */
export function sampleRatioCheck(test: { key: string; variations: Pick<Variation, "key" | "weight" | "stopped">[] }) {
  // A stopped version gets no new visitors, so its count says nothing about the split.
  const exp = { key: test.key, variations: test.variations.filter((v) => !v.stopped) };
  const rows = db.prepare("SELECT variation_key v, COUNT(DISTINCT user_id) n FROM events WHERE experiment_key = ? AND type = 'impression' GROUP BY v").all(exp.key) as { v: string; n: number }[];
  const observed = exp.variations.map((v) => rows.find((r) => r.v === v.key)?.n || 0);
  const total = observed.reduce((s, n) => s + n, 0);
  const wsum = exp.variations.reduce((s, v) => s + (Number(v.weight) || 0), 0) || 1;
  const expected = exp.variations.map((v) => (total * (Number(v.weight) || 0)) / wsum);
  let chi = 0;
  expected.forEach((e, i) => {
    if (e > 0) chi += ((observed[i] ?? 0) - e) ** 2 / e;
  });
  const k = Math.max(1, exp.variations.length - 1);
  // Wilson-Hilferty approximation of the chi-square upper tail.
  const z = (Math.cbrt(chi / k) - (1 - 2 / (9 * k))) / Math.sqrt(2 / (9 * k));
  const pValue = total === 0 ? 1 : 1 - normCdf(z);
  return {
    experiment: exp.key,
    totalVisitors: total,
    variations: exp.variations.map((v, i) => ({ variation: v.key, weight: v.weight, observed: observed[i] ?? 0, expected: Math.round(expected[i] ?? 0), share: total ? r4((observed[i] ?? 0) / total) : 0 })),
    chiSquare: r4(chi),
    pValue: r4(pValue),
    mismatch: total >= 200 && pValue < 0.001,
  };
}

export function segmentBreakdown(exp: ExperimentRow, attribute: string, metricEvent?: string) {
  need(ATTR_RE.test(attribute), `Attribute must be one of: ${ATTRIBUTES.join(", ")}`);
  const metric = metricEvent || (exp.metrics.find((m) => m.primary) || exp.metrics[0])?.event;
  const rows = db
    .prepare(
      `SELECT json_extract(i.attributes, '$.' || ?) AS seg, i.variation_key AS v,
              COUNT(DISTINCT i.user_id) AS visitors, COUNT(DISTINCT c.user_id) AS conversions
       FROM events i
       LEFT JOIN events c ON c.user_id = i.user_id AND c.experiment_key = i.experiment_key AND c.type = 'conversion' AND c.name = ?
       WHERE i.experiment_key = ? AND i.type = 'impression'
       GROUP BY seg, v`,
    )
    .all(attribute, metric ?? null, exp.key) as { seg: string | number | null; v: string; visitors: number; conversions: number }[];
  const segs = [...new Set(rows.map((r) => r.seg).filter((s) => s != null))];
  return {
    experiment: exp.key,
    attribute,
    metric,
    segments: segs.map((seg) => {
      const vr = exp.variations.map((v) => {
        const r = rows.find((x) => x.seg === seg && x.v === v.key) || { visitors: 0, conversions: 0 };
        return { key: v.key, name: v.name, visitors: r.visitors, conversions: r.conversions };
      });
      const base = vr[0]!;
      const vars = vr.map((v) => {
        const c = compare(base, v);
        return { variation: v.key, visitors: v.visitors, conversions: v.conversions, rate: r4(c.rate), uplift: r4(c.uplift), confidence: r4(c.confidence) };
      });
      const best = vars.slice(1).reduce<(typeof vars)[number] | null>((b, v) => (v.uplift != null && (!b || v.uplift > (b.uplift ?? -Infinity)) ? v : b), null);
      return { value: String(seg), visitors: vr.reduce((s, v) => s + v.visitors, 0), variations: vars, bestVariation: best?.variation ?? null, bestUplift: best?.uplift ?? null, bestConfidence: best?.confidence ?? null };
    }).sort((a, b) => b.visitors - a.visitors),
  };
}

interface DayMetrics {
  date: string;
  visitors: number;
  pageviews: number;
  signups: number;
  purchasers: number;
  revenue: number;
}
export interface Anomaly {
  metric: "visitors" | "signups" | "purchasers" | "revenue" | "purchaseRate";
  date: string;
  value: number;
  typical: number | null;
  zScore: number | null;
  direction: "spike" | "drop";
}

export function dailyMetrics(days: number | string = 14) {
  const n = Math.min(90, Math.max(3, Number(days) || 14));
  const rows = db
    .prepare(
      `SELECT substr(ts,1,10) AS date,
              COUNT(DISTINCT user_id) AS visitors,
              SUM(CASE WHEN type='event' AND name='pageview' THEN 1 ELSE 0 END) AS pageviews,
              COUNT(DISTINCT CASE WHEN type='event' AND name='signup' THEN user_id END) AS signups,
              COUNT(DISTINCT CASE WHEN type='event' AND name='purchase' THEN user_id END) AS purchasers,
              ROUND(COALESCE(SUM(CASE WHEN type='event' AND name='purchase' THEN value END),0),2) AS revenue
       FROM events WHERE ts >= date('now', ?) AND substr(ts,1,10) < date('now')
       GROUP BY date ORDER BY date`,
    )
    .all(`-${n} day`) as unknown as DayMetrics[];
  let series = rows.map((r) => ({ ...r, purchaseRate: r.visitors ? (r4(r.purchasers / r.visitors) ?? 0) : 0 }));
  // If data stopped arriving partway through the latest day, that day would look like a crash: drop it.
  let note = "Today is excluded because it is a partial day.";
  const lastTs = (db.prepare("SELECT MAX(ts) t FROM events WHERE substr(ts,1,10) < date('now')").get() as { t: string | null }).t;
  const lastDay = series[series.length - 1];
  if (lastDay && lastTs && lastTs.slice(0, 10) === lastDay.date && Number(lastTs.slice(11, 13)) < 20) {
    note = `${lastDay.date} is excluded too: data stops at ${lastTs.slice(11, 16)} UTC, so that day is incomplete.`;
    series = series.slice(0, -1);
  }
  const anomalies: Anomaly[] = [];
  for (const metric of ["visitors", "signups", "purchasers", "revenue", "purchaseRate"] as const) {
    const last = series[series.length - 1];
    if (series.length < 5 || !last) break;
    const prev = series.slice(0, -1).map((r) => r[metric]);
    const mean = prev.reduce((s, x) => s + x, 0) / prev.length;
    const sd = Math.sqrt(prev.reduce((s, x) => s + (x - mean) ** 2, 0) / prev.length);
    if (sd > 0) {
      const z = (last[metric] - mean) / sd;
      if (Math.abs(z) >= 2) anomalies.push({ metric, date: last.date, value: last[metric], typical: metric === "purchaseRate" ? r4(mean) : Math.round(mean * 10) / 10, zScore: r4(z), direction: z > 0 ? "spike" : "drop" });
    }
  }
  return { days: series.length, series, anomalies, note };
}

export function segmentConversion(event: string, attribute: string, days: number | string = 30) {
  need(ATTR_RE.test(attribute), `Attribute must be one of: ${ATTRIBUTES.join(", ")}`);
  const ev = slugify(event) || "purchase";
  const rows = db
    .prepare(
      `SELECT json_extract(attributes, '$.' || ?) AS value,
              COUNT(DISTINCT user_id) AS visitors,
              COUNT(DISTINCT CASE WHEN name = ? THEN user_id END) AS converters
       FROM events WHERE type = 'event' AND ts >= date('now', ?)
       GROUP BY value HAVING value IS NOT NULL ORDER BY visitors DESC`,
    )
    .all(attribute, ev, `-${Math.min(365, Math.max(1, Number(days) || 30))} day`) as { value: string | number; visitors: number; converters: number }[];
  const total = rows.reduce((s, r) => ({ v: s.v + r.visitors, c: s.c + r.converters }), { v: 0, c: 0 });
  const overall = total.v ? total.c / total.v : 0;
  return {
    event: ev,
    attribute,
    overallRate: r4(overall) ?? 0,
    segments: rows.map((r) => {
      const rate = r.visitors ? r.converters / r.visitors : 0;
      return { value: String(r.value), visitors: r.visitors, converters: r.converters, rate: r4(rate) ?? 0, vsOverall: overall ? r4((rate - overall) / overall) : null };
    }),
  };
}

export function baselineRate(event: string) {
  const ev = slugify(event);
  const r = db
    .prepare(`SELECT COUNT(DISTINCT user_id) AS v, COUNT(DISTINCT CASE WHEN name = ? THEN user_id END) AS c FROM events WHERE type='event' AND ts >= date('now','-30 day')`)
    .get(ev) as { v: number; c: number };
  const daily = avgDailyVisitors();
  return { event: ev, baselineRate: r.v ? r4(r.c / r.v) : null, visitors30d: r.v, avgDailyVisitors: Math.round(daily) };
}

/** Average distinct visitors per day over the last 14 full days. */
function avgDailyVisitors(): number {
  return (db.prepare(`SELECT COUNT(DISTINCT user_id) n FROM events WHERE ts >= date('now','-14 day') AND substr(ts,1,10) < date('now')`).get() as { n: number }).n / 14;
}

function flagAnalysis(f: FlagRow) {
  const prod: Partial<FlagEnvironment> = f.environments?.production ?? {};
  const dev: Partial<FlagEnvironment> = f.environments?.development ?? {};
  const age = daysSince(f.updated_at);
  const audienceIds = new Set(all<{ id: number }>("SELECT id FROM audiences").map((a) => a.id));
  const brokenRules = Object.entries(f.environments || {}).flatMap(([env, c]) => (c?.rules || []).filter((r) => r.audience_id && !audienceIds.has(Number(r.audience_id))).map((r) => `${env}:${r.id}`));
  let state = "partial";
  if (prod.enabled && prod.rollout === 100 && !(prod.rules || []).length) state = "fully_rolled_out";
  else if (!prod.enabled && !dev.enabled) state = "off_everywhere";
  else if (!prod.enabled && dev.enabled) state = "dev_only";
  else if (prod.enabled && prod.rollout === 0 && (prod.rules || []).length) state = "targeted_only";
  else if (prod.enabled && (prod.rollout ?? 0) > 0 && (prod.rollout ?? 0) < 100) state = "rolling_out";
  return { key: f.key, name: f.name, state, productionEnabled: !!prod.enabled, productionRollout: prod.rollout ?? null, productionRules: (prod.rules || []).length, developmentEnabled: !!dev.enabled, daysSinceChange: age == null ? null : Math.round(age), brokenRules };
}

function contentIssues(c: ContentLike): ContentIssue[] {
  const f = c.fields || {};
  const issues: ContentIssue[] = [];
  const headline = String(f.headline || c.title || "");
  if (headline.length > 70) issues.push({ severity: "warning", issue: `Headline is ${headline.length} characters (aim for 70 or fewer).` });
  if (["banner", "page", "email"].includes(c.type) && !f.cta_label) issues.push({ severity: "warning", issue: "No call-to-action label." });
  if (f.cta_label && !f.cta_url) issues.push({ severity: "critical", issue: "CTA label has no URL, so the button goes nowhere." });
  if (f.cta_url && !/^(\/|https?:\/\/|mailto:)/i.test(String(f.cta_url))) issues.push({ severity: "critical", issue: `CTA URL "${f.cta_url}" is not a valid path or link.` });
  if (c.type === "article" && String(f.body || "").split(/\s+/).filter(Boolean).length < 60) issues.push({ severity: "info", issue: "Article body is under 60 words; thin pages rank and convert poorly." });
  const text = JSON.stringify(f).toLowerCase();
  const placeholder = ["lorem", "todo", "tbd", "draft copy", "waiting on", "xxx", "placeholder"].find((w) => text.includes(w));
  if (placeholder) issues.push({ severity: c.status === "published" ? "critical" : "warning", issue: `Contains placeholder text ("${placeholder}").` });
  const idle = daysSince(c.updated_at) ?? 0;
  if (c.status === "draft" && idle > 14) issues.push({ severity: "info", issue: `Draft untouched for ${Math.round(idle)} days.` });
  if (c.status === "scheduled" && c.publish_at && new Date(c.publish_at) < new Date()) issues.push({ severity: "warning", issue: "Scheduled publish time is in the past." });
  return issues;
}

// -------------------------------------------------------------------- tools
const obj = (properties: Record<string, unknown>, required: string[] = []): InputSchema => ({ type: "object", properties, required, additionalProperties: false });
const str = (description: string) => ({ type: "string", description });
const numP = (description: string) => ({ type: "number", description });

interface ExperimentInput {
  name: string;
  hypothesis?: string;
  page_url?: string;
  variations: { name: string; description: string }[];
  metrics: string[];
  audience_id?: number;
}
interface FlagInput {
  name: string;
  description?: string;
  key?: string;
}
interface AudienceInput {
  name: string;
  description?: string;
  match?: "all" | "any";
  conditions: { attribute: string; operator: string; value?: string }[];
}
interface ContentInput {
  type: string;
  title: string;
  headline: string;
  body: string;
  cta_label?: string;
  cta_url?: string;
}
interface PlanInput {
  title: string;
  campaign?: string;
  type?: string;
  channel?: string;
  due_date?: string;
  brief: string;
}
interface CampaignInput {
  name: string;
  experiences: { audience_id: number; content_id: number }[];
  fallback_content_id?: number;
}

export const TOOLS = {
  get_workspace_overview: {
    description: "Counts and headline numbers for the whole workspace: experiments by status, flags, content, audiences, campaigns, 14-day visitors.",
    input_schema: obj({}),
    run() {
      const c = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
      return {
        experiments: Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM experiments GROUP BY status").all().map((r) => [r.status, r.n])),
        flags: c("SELECT COUNT(*) n FROM flags"),
        content: Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM content GROUP BY status").all().map((r) => [r.status, r.n])),
        audiences: c("SELECT COUNT(*) n FROM audiences"),
        campaigns: Object.fromEntries(db.prepare("SELECT status, COUNT(*) n FROM campaigns GROUP BY status").all().map((r) => [r.status, r.n])),
        visitors14d: c("SELECT COUNT(DISTINCT user_id) n FROM events WHERE ts >= date('now','-14 day')"),
        trackedEvents: db.prepare("SELECT DISTINCT name FROM events WHERE type='event' ORDER BY name").all().map((r) => String(r.name)),
        attributes: ATTRIBUTES,
      };
    },
  },
  list_experiments: {
    description: "List experiments with status, page, variations, metrics, traffic allocation, audience, start date and current leader.",
    input_schema: obj({ status: { type: "string", enum: ["any", "draft", "running", "paused", "concluded"], description: "Filter by status (default any)." } }),
    run({ status = "any" }: { status?: string } = {}) {
      const rows = status && status !== "any" ? all<ExperimentRow>("SELECT * FROM experiments WHERE status = ? ORDER BY id DESC", status) : all<ExperimentRow>("SELECT * FROM experiments ORDER BY id DESC");
      return rows.map((e) => {
        const r = e.status === "draft" ? null : experimentResults(e);
        return {
          key: e.key, id: e.id, name: e.name, status: e.status, page: e.page_url, hypothesis: e.hypothesis,
          variations: e.variations.map((v) => `${v.key} (${v.weight}%)`), metrics: e.metrics.map((m) => m.event + (m.primary ? " [primary]" : "")),
          trafficAllocation: e.traffic_allocation, audienceId: e.audience_id, winner: e.winner,
          daysRunning: e.started_at ? Math.round(ageDays(e.started_at) - (e.ended_at ? ageDays(e.ended_at) : 0)) : null,
          daysSinceCreated: Math.round(ageDays(e.created_at)), visitors: r?.totalVisitors ?? 0, leader: r?.leader?.status ?? null,
        };
      });
    },
  },
  get_experiment_results: {
    description: "Full statistics for one experiment: visitors, conversions, rate, uplift, confidence and 95% interval per variation and metric, plus the leader and recommended sample size.",
    input_schema: obj({ experiment: str("Experiment key (or id).") }, ["experiment"]),
    run({ experiment }: { experiment: string }) {
      const e = findExperiment(experiment);
      const r = experimentResults(e);
      return {
        key: e.key, name: e.name, status: e.status, hypothesis: e.hypothesis, totalVisitors: r.totalVisitors, leader: r.leader,
        metrics: r.metrics.map((m) => ({
          event: m.event, primary: m.primary, recommendedSampleSizePerVariation: m.recommendedSampleSize,
          variations: m.variations.map((v) => ({ variation: v.key, visitors: v.visitors, conversions: v.conversions, rate: r4(v.rate), uplift: r4(v.uplift), confidence: r4(v.confidence), ci95: v.ciLow == null ? null : [r4(v.ciLow), r4(v.ciHigh)], significant: v.significant })),
        })),
      };
    },
  },
  check_sample_ratio: {
    description: "Sample ratio mismatch (SRM) test: compares the visitors each variation actually got with the configured traffic split. A mismatch means the results cannot be trusted.",
    input_schema: obj({ experiment: str("Experiment key (or id).") }, ["experiment"]),
    run({ experiment }: { experiment: string }) {
      return sampleRatioCheck(findExperiment(experiment));
    },
  },
  segment_breakdown: {
    description: "Break an experiment's results down by a visitor attribute (device, country, plan, source, returning) to find segments where a variation wins or loses.",
    input_schema: obj({ experiment: str("Experiment key (or id)."), attribute: { type: "string", enum: ATTRIBUTES }, metric: str("Metric event; defaults to the primary metric.") }, ["experiment", "attribute"]),
    run({ experiment, attribute, metric }: { experiment: string; attribute: string; metric?: string }) {
      return segmentBreakdown(findExperiment(experiment), attribute, metric);
    },
  },
  calculate_sample_size: {
    description: "Visitors needed per variation to detect a relative lift at 95% confidence and 80% power. Also estimates run time from current daily traffic.",
    input_schema: obj({ baseline_rate: numP("Baseline conversion rate, e.g. 0.05."), mde: numP("Relative minimum detectable effect, e.g. 0.1 for +10%."), variations: numP("Number of arms including control (default 2).") }, ["baseline_rate", "mde"]),
    run({ baseline_rate, mde, variations = 2 }: { baseline_rate: number; mde: number; variations?: number }) {
      need(baseline_rate > 0 && baseline_rate < 1, "baseline_rate must be between 0 and 1");
      need(mde > 0, "mde must be positive");
      const per = sampleSize(baseline_rate, mde);
      need(per != null, "Could not size a test for that baseline and lift");
      const daily = avgDailyVisitors();
      const arms = Math.max(2, Math.round(variations));
      return { perVariation: per, total: per * arms, avgDailyVisitors: Math.round(daily), estimatedDays: daily > 0 ? Math.ceil((per * arms) / daily) : null };
    },
  },
  get_baseline_rate: {
    description: "Current 30-day conversion rate for a tracked event (e.g. purchase, signup, cta_click, add_to_cart) and average daily visitors.",
    input_schema: obj({ event: str("Event name.") }, ["event"]),
    run({ event }: { event: string }) {
      return baselineRate(event);
    },
  },
  get_daily_metrics: {
    description: "Daily visitors, pageviews, signups, purchasers, revenue and purchase rate, with automatic anomaly detection (z-score of the latest full day).",
    input_schema: obj({ days: numP("How many days back (3-90, default 14).") }),
    run({ days }: { days?: number } = {}) {
      return dailyMetrics(days);
    },
  },
  get_segment_conversion: {
    description: "Conversion rate for an event broken down by a visitor attribute, compared with the overall rate.",
    input_schema: obj({ event: str("Event name, e.g. purchase."), attribute: { type: "string", enum: ATTRIBUTES }, days: numP("Look-back window in days (default 30).") }, ["event", "attribute"]),
    run({ event, attribute, days }: { event: string; attribute: string; days?: number }) {
      return segmentConversion(event, attribute, days);
    },
  },
  list_flags: {
    description: "List feature flags with an analysis of each: state (fully_rolled_out, rolling_out, dev_only, off_everywhere, targeted_only, partial), production rollout %, days since last change, broken targeting rules.",
    input_schema: obj({}),
    run() {
      return all<FlagRow>("SELECT * FROM flags ORDER BY updated_at DESC").map((f) => ({ ...flagAnalysis(f), description: f.description, variables: f.variables.map((v) => v.key) }));
    },
  },
  get_flag: {
    description: "Full configuration of one feature flag, including per-environment rollout and targeting rules.",
    input_schema: obj({ flag: str("Flag key.") }, ["flag"]),
    run({ flag }: { flag: string }) {
      const f = get<FlagRow>("SELECT * FROM flags WHERE key = ?", flag);
      need(f, `No flag "${flag}"`);
      return { ...f, analysis: flagAnalysis(f) };
    },
  },
  list_audiences: {
    description: "List audiences (visitor segments) with their matching conditions.",
    input_schema: obj({}),
    run() {
      return all<Pick<AudienceRow, "id" | "name" | "description" | "match" | "conditions">>("SELECT id, name, description, match, conditions FROM audiences ORDER BY name");
    },
  },
  list_content: {
    description: "List CMS content items (pages, banners, articles, products, emails) with status and any quality issues found by automatic checks.",
    input_schema: obj({ status: { type: "string", enum: ["any", "draft", "published", "scheduled", "archived"] } }),
    run({ status = "any" }: { status?: string } = {}) {
      const rows = status && status !== "any" ? all<ContentRow>("SELECT * FROM content WHERE status = ? ORDER BY updated_at DESC", status) : all<ContentRow>("SELECT * FROM content ORDER BY updated_at DESC");
      return rows.map((c) => ({ id: c.id, type: c.type, title: c.title, slug: c.slug, status: c.status, headline: c.fields?.headline, cta: c.fields?.cta_label, updated: c.updated_at, issues: contentIssues(c) }));
    },
  },
  get_content: {
    description: "Full fields of one content item.",
    input_schema: obj({ id: numP("Content id.") }, ["id"]),
    run({ id }: { id: number }) {
      const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", Number(id));
      need(c, `No content with id ${id}`);
      return { ...c, issues: contentIssues(c) };
    },
  },
  list_campaigns: {
    description: "List personalization campaigns: which audience sees which content item, and the fallback.",
    input_schema: obj({}),
    run() {
      return all<CampaignRow>("SELECT * FROM campaigns ORDER BY id DESC");
    },
  },
  audit_url: {
    description: "Scan a public web page for AI-agent and AI-search readiness (llms.txt, robots.txt AI crawler rules, structured data, headings, metadata). Returns a 0-100 score and failed checks with fixes.",
    input_schema: obj({ url: str("Full URL or domain to scan.") }, ["url"]),
    async run({ url }: { url: string }) {
      const r = await auditUrl(url);
      logActivity("agent", `Agent readiness scan: ${r.url} scored ${r.score}`);
      return { url: r.url, score: r.score, grade: r.grade, failed: r.checks.filter((c) => !c.pass).map((c) => ({ check: c.label, weight: c.weight, detail: c.detail, fix: c.fix })), passed: r.checks.filter((c) => c.pass).map((c) => c.label) };
    },
  },

  list_plan_items: {
    description: "List the content plan: every planned item with campaign, type, channel, owner, due date, stage (idea, writing, review, approved) and whether it is overdue or already in the CMS.",
    input_schema: obj({}),
    run() {
      const today = new Date().toISOString().slice(0, 10);
      return all<PlanItemRow & { content_status: string | null }>("SELECT p.*, c.status AS content_status FROM plan_items p LEFT JOIN content c ON c.id = p.content_id ORDER BY p.due_date IS NULL, p.due_date").map((p) => ({
        id: p.id, title: p.title, campaign: p.campaign, type: p.type, channel: p.channel, owner: p.owner, dueDate: p.due_date,
        stage: p.content_status === "published" ? "published" : p.stage, inCms: p.content_id != null, hasText: !!p.body,
        overdue: !!p.due_date && p.due_date < today && p.content_status !== "published",
      }));
    },
  },
  list_assets: {
    description: "List the asset library: name, kind (image, video, document), alt text and tags.",
    input_schema: obj({}),
    run() {
      return all<AssetRow>("SELECT * FROM assets ORDER BY id DESC LIMIT 200").map((a) => ({ id: a.id, name: a.name, kind: a.kind, alt: a.alt, tags: a.tags }));
    },
  },
  get_commerce_overview: {
    description: "Commerce summary: stock per product, business customers with their terms and revenue, and orders waiting for approval.",
    input_schema: obj({}),
    run() {
      return {
        products: all<ProductRow>("SELECT * FROM products WHERE active = 1 ORDER BY stock").map((p) => ({ sku: p.sku, name: p.name, category: p.category, price: p.price, stock: p.stock })),
        customers: all<AccountRow & { orders: number; revenue: number }>("SELECT a.*, (SELECT COUNT(*) FROM orders o WHERE o.account_id = a.id) AS orders, (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.account_id = a.id AND o.status IN ('confirmed','shipped')) AS revenue FROM accounts a ORDER BY revenue DESC")
          .map((a) => ({ name: a.name, discountPercent: a.discount, contractPrices: Object.keys(a.prices).length, approvalLimit: a.approval_limit, orders: a.orders, revenue: a.revenue })),
        waitingForApproval: all<OrderRow>("SELECT * FROM orders WHERE status = 'awaiting_approval' ORDER BY id").map((o) => ({ order: o.id, customer: o.account_name, total: o.total, daysWaiting: Math.floor(ageDays(o.created_at)), items: o.lines.map((l) => ({ sku: l.sku, name: l.name, quantity: l.quantity })) })),
      };
    },
  },

  // ------------------------------------------------------------- write tools
  create_plan_item: {
    write: true,
    description: "Add an IDEA to the content plan with a brief. Nothing is written or published; a person takes it from there.",
    input_schema: obj({
      title: str("Short title."),
      campaign: str("Campaign it belongs to."),
      type: { type: "string", enum: ["page", "banner", "article", "product", "email"] },
      channel: str("Where it will appear, e.g. Website, Email, Blog."),
      due_date: str("Due date as YYYY-MM-DD."),
      brief: str("Who it is for, what it should say, and the one action it asks for."),
    }, ["title", "type", "brief"]),
    run(input: PlanInput, ctx) {
      need(input.title?.trim() && input.brief?.trim(), "A plan item needs a title and a brief.");
      const due = input.due_date && /^\d{4}-\d{2}-\d{2}$/.test(input.due_date) && !Number.isNaN(Date.parse(input.due_date)) ? input.due_date : null;
      const type = ["page", "banner", "article", "product", "email"].includes(input.type ?? "") ? input.type! : "page";
      const id = Number(run("INSERT INTO plan_items (title, campaign, type, channel, due_date, brief) VALUES (?,?,?,?,?,?)", input.title.trim().slice(0, 160), (input.campaign ?? "").slice(0, 80), type, (input.channel || "Website").slice(0, 40), due, input.brief.slice(0, 4000)).lastInsertRowid);
      logActivity("agent", `${ctx.agentName} added "${input.title}" to the content plan`);
      ctx.action({ type: "plan", id, label: input.title, link: "/app/planner" });
      return { created: true, id, stage: "idea" };
    },
  },
  create_draft_experiment: {
    write: true,
    description: "Create a DRAFT experiment (it does not start; a person reviews and starts it). The first variation is the control. The first metric is primary.",
    input_schema: obj({
      name: str("Short experiment name."),
      hypothesis: str("If we ..., then ..., because ..."),
      page_url: str("Page path, e.g. /pricing."),
      variations: { type: "array", minItems: 2, items: obj({ name: str("Variation name"), description: str("What changes in this variation.") }, ["name", "description"]) },
      metrics: { type: "array", minItems: 1, items: str("Event name, e.g. purchase.") },
      audience_id: numP("Optional audience id to target."),
    }, ["name", "hypothesis", "variations", "metrics"]),
    run(input: ExperimentInput, ctx) {
      need((input.variations?.length ?? 0) >= 2, "Need at least two variations (control + one).");
      need((input.metrics?.length ?? 0) >= 1, "Need at least one metric.");
      const key = uniqueKey("experiments", input.name);
      const w = Math.floor(100 / input.variations.length);
      const used = new Set<string>();
      const variations = input.variations.map((v, i) => {
        let k = i === 0 ? "control" : slugify(v.name).slice(0, 40) || `variation_${i}`;
        while (used.has(k)) k = `${k}_${i}`;
        used.add(k);
        return { key: k, name: String(v.name).slice(0, 80), weight: i === 0 ? 100 - w * (input.variations.length - 1) : w, payload: { description: v.description } };
      });
      const metrics = [...new Set(input.metrics.map(slugify).filter(Boolean))].map((e, i) => ({ event: e, name: e.replace(/_/g, " "), primary: i === 0 }));
      const audienceId = input.audience_id && get("SELECT id FROM audiences WHERE id = ?", Number(input.audience_id)) ? Number(input.audience_id) : null;
      const r = run(
        "INSERT INTO experiments (key, name, hypothesis, page_url, status, traffic_allocation, audience_id, variations, metrics) VALUES (?,?,?,?, 'draft', 100, ?, ?, ?)",
        key, String(input.name).slice(0, 120), input.hypothesis || "", input.page_url || "", audienceId, JSON.stringify(variations), JSON.stringify(metrics),
      );
      logActivity("agent", `${ctx.agentName} drafted experiment "${input.name}"`);
      ctx.action({ type: "experiment", id: Number(r.lastInsertRowid), label: input.name, link: `/app/experiments/${r.lastInsertRowid}` });
      return { created: true, id: Number(r.lastInsertRowid), key, status: "draft" };
    },
  },
  create_flag: {
    write: true,
    description: "Create a feature flag. It is created switched OFF in production and ON in development, so nothing changes for real visitors.",
    input_schema: obj({ name: str("Flag name."), description: str("What the flag controls."), key: str("Optional snake_case key.") }, ["name"]),
    run(input: FlagInput, ctx) {
      const key = uniqueKey("flags", input.key || input.name);
      const envs = { development: { enabled: true, rollout: 100, rules: [] }, production: { enabled: false, rollout: 0, rules: [] } };
      const r = run("INSERT INTO flags (key, name, description, variables, environments) VALUES (?,?,?,?,?)", key, String(input.name).slice(0, 120), input.description || "", "[]", JSON.stringify(envs));
      logActivity("agent", `${ctx.agentName} created flag "${input.name}" (off in production)`);
      ctx.action({ type: "flag", id: Number(r.lastInsertRowid), label: input.name, link: "/app/flags" });
      return { created: true, key, production: "off" };
    },
  },
  create_audience: {
    write: true,
    description: `Create an audience (visitor segment). Operators: ${OPERATORS.join(", ")}. Attributes in use: ${ATTRIBUTES.join(", ")}, cart_value.`,
    input_schema: obj({
      name: str("Audience name."),
      description: str("Who this is."),
      match: { type: "string", enum: ["all", "any"] },
      conditions: { type: "array", minItems: 1, items: obj({ attribute: str("Attribute"), operator: { type: "string", enum: OPERATORS }, value: str("Value (comma-separated for 'in').") }, ["attribute", "operator", "value"]) },
    }, ["name", "conditions"]),
    run(input: AudienceInput, ctx) {
      need(input.conditions?.length, "Add at least one condition.");
      const existing = get<{ id: number }>("SELECT id FROM audiences WHERE lower(name) = lower(?)", input.name);
      if (existing) return { created: false, id: existing.id, note: "An audience with this name already exists; reuse it." };
      const conditions = input.conditions.map((c) => {
        need((OPERATORS as readonly string[]).includes(c.operator), `Unknown operator ${c.operator}`);
        return { attribute: String(c.attribute).trim(), operator: c.operator as Operator, value: String(c.value ?? "") };
      });
      const r = run("INSERT INTO audiences (name, description, match, conditions) VALUES (?,?,?,?)", input.name, input.description || "", input.match === "any" ? "any" : "all", JSON.stringify(conditions));
      logActivity("agent", `${ctx.agentName} created audience "${input.name}"`);
      ctx.action({ type: "audience", id: Number(r.lastInsertRowid), label: input.name, link: "/app/audiences" });
      return { created: true, id: Number(r.lastInsertRowid) };
    },
  },
  create_content_draft: {
    write: true,
    description: "Create a DRAFT content item in the CMS (not published). Fields: headline, body, cta_label, cta_url.",
    input_schema: obj({
      type: { type: "string", enum: ["page", "banner", "article", "product", "email"] },
      title: str("Internal title."),
      headline: str("Headline shown to visitors."),
      body: str("Body copy."),
      cta_label: str("Button label."),
      cta_url: str("Button link, e.g. /signup."),
    }, ["type", "title", "headline", "body"]),
    run(input: ContentInput, ctx) {
      const fields = { headline: input.headline, body: input.body, cta_label: input.cta_label || "", cta_url: input.cta_url || "" };
      const slug = uniqueSlug(input.title);
      const r = run("INSERT INTO content (type, title, slug, fields, status, author) VALUES (?,?,?,?, 'draft', ?)", input.type, input.title, slug, JSON.stringify(fields), ctx.agentName);
      run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,1,?,?)", r.lastInsertRowid, input.title, JSON.stringify(fields));
      logActivity("agent", `${ctx.agentName} drafted content "${input.title}"`);
      ctx.action({ type: "content", id: Number(r.lastInsertRowid), label: input.title, link: "/app/content" });
      return { created: true, id: Number(r.lastInsertRowid), slug, status: "draft", issues: contentIssues({ type: input.type, title: input.title, status: "draft", fields, updated_at: new Date().toISOString() }) };
    },
  },
  create_campaign_draft: {
    write: true,
    description: "Create a DRAFT personalization campaign that shows a content item to each audience, with an optional fallback item. Not started until a person starts it.",
    input_schema: obj({
      name: str("Campaign name."),
      experiences: { type: "array", minItems: 1, items: obj({ audience_id: numP("Audience id"), content_id: numP("Content id") }, ["audience_id", "content_id"]) },
      fallback_content_id: numP("Content shown to everyone else (optional)."),
    }, ["name", "experiences"]),
    run(input: CampaignInput, ctx) {
      const experiences = input.experiences.map((x) => {
        need(get("SELECT id FROM audiences WHERE id = ?", Number(x.audience_id)), `Audience ${x.audience_id} does not exist`);
        need(get("SELECT id FROM content WHERE id = ?", Number(x.content_id)), `Content ${x.content_id} does not exist`);
        return { audience_id: Number(x.audience_id), content_id: Number(x.content_id) };
      });
      const fb = input.fallback_content_id && get("SELECT id FROM content WHERE id = ?", Number(input.fallback_content_id)) ? Number(input.fallback_content_id) : null;
      const key = uniqueKey("campaigns", input.name);
      const r = run("INSERT INTO campaigns (key, name, status, experiences, fallback_content_id) VALUES (?,?, 'draft', ?, ?)", key, input.name, JSON.stringify(experiences), fb);
      logActivity("agent", `${ctx.agentName} drafted campaign "${input.name}"`);
      ctx.action({ type: "campaign", id: Number(r.lastInsertRowid), label: input.name, link: "/app/personalization" });
      return { created: true, id: Number(r.lastInsertRowid), key, status: "draft" };
    },
  },
} satisfies Record<string, ToolDef<never, unknown>>;

type AnyTool = ToolDef<never, unknown>;
const toolByName = (name: string): AnyTool | undefined => (Object.hasOwn(TOOLS, name) ? (TOOLS as Record<string, AnyTool>)[name] : undefined);

/** True for tools that create or change items. */
export const isWriteTool = (name: string): boolean => !!toolByName(name)?.write;

/** Claude tool definitions for a list of tool names. */
export function toolDefs(names: readonly string[]): { name: string; description: string; input_schema: InputSchema }[] {
  return names.flatMap((name) => {
    const t = toolByName(name);
    return t ? [{ name, description: t.description, input_schema: t.input_schema }] : [];
  });
}

/** Run a tool by name. Returns { ok, result } or { ok:false, error }. */
export async function callTool(name: string, input: unknown, ctx: ToolContext): Promise<ToolOutcome> {
  const tool = toolByName(name);
  if (!tool) return { ok: false, error: `Unknown tool ${name}` };
  if (tool.write && !ctx.allowWrites) return { ok: false, error: "Creating or changing items is turned off for this run. Describe the change as a recommendation instead." };
  try {
    return { ok: true, result: await tool.run((input || {}) as never, ctx) };
  } catch (e) {
    return { ok: false, error: e instanceof ToolError ? e.message : `Tool failed: ${errorMessage(e)}` };
  }
}

export { contentIssues, flagAnalysis, ToolError };
