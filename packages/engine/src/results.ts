// Experiment results: aggregate events into per-variation metrics and run the
// statistics engine. Also contains the traffic simulator used for demos.
import { all, db, tx } from "@vireo/db";
import type { EventRow, ExperimentRow } from "@vireo/db";
import { compare, compareMeans, compareSequential, sampleSize } from "@vireo/core";
import type { Comparison } from "@vireo/core";
import { decideExperiment } from "./decide.ts";
import type { AudienceMap } from "./decide.ts";

export interface VariationResult extends Comparison {
  key: string;
  name: string;
  visitors: number;
  conversions: number;
  revenue: number;
}

export interface MetricResult {
  event: string;
  name: string;
  primary: boolean;
  variations: VariationResult[];
  recommendedSampleSize: number | null;
}

export interface Leader {
  status: "winner" | "baseline_wins" | "inconclusive";
  variation: string | null;
}

export type TimeseriesPoint = { date: string } & Record<string, number | string>;

/** Multivariate tests: how each option of each part did, over every combination it appears in. */
export interface PartResult {
  part: string;
  options: (Comparison & { option: string; visitors: number; conversions: number })[];
}

export interface ExperimentResults {
  totalVisitors: number;
  parts: PartResult[];
  metrics: MetricResult[];
  leader: Leader | null;
  timeseries: TimeseriesPoint[];
}

export interface SimulateOptions {
  visitors?: number;
  days?: number;
  baseRate?: number;
  lifts?: Record<string, number>;
}

type CountRow = { v: string; n: number };
type ConversionRow = CountRow & { name: string; revenue: number };
type DayRow = CountRow & { d: string };

export function experimentResults(exp: ExperimentRow): ExperimentResults {
  const visitorsRows = db
    .prepare(
      `SELECT variation_key AS v, COUNT(DISTINCT user_id) AS n FROM events
       WHERE experiment_key = ? AND type = 'impression' GROUP BY variation_key`,
    )
    .all(exp.key) as CountRow[];
  const visitors: Record<string, number> = Object.fromEntries(visitorsRows.map((r) => [r.v, r.n]));

  const convRows = db
    .prepare(
      `SELECT variation_key AS v, name, COUNT(DISTINCT user_id) AS n, COALESCE(SUM(value),0) AS revenue
       FROM events WHERE experiment_key = ? AND type = 'conversion' GROUP BY variation_key, name`,
    )
    .all(exp.key) as ConversionRow[];

  const metrics: MetricResult[] = (exp.metrics || []).map((m) => {
    const rows = exp.variations.map((v): Omit<VariationResult, keyof Comparison> => {
      const c = convRows.find((r) => r.v === v.key && r.name === m.event);
      return {
        key: v.key,
        name: v.name,
        visitors: visitors[v.key] || 0,
        conversions: c?.n || 0,
        revenue: c?.revenue || 0,
      };
    });
    const baseline = rows[0];
    const judge = exp.stats === "sequential" ? compareSequential : compare;
    const compared: VariationResult[] = rows.map((r) => ({ ...r, ...judge(baseline ?? r, r) }));
    const baseRate = baseline && baseline.visitors ? baseline.conversions / baseline.visitors : 0;
    return {
      event: m.event,
      name: m.name || m.event,
      primary: !!m.primary,
      variations: compared,
      recommendedSampleSize: baseRate > 0 && baseRate < 1 ? sampleSize(baseRate, 0.1) : null,
    };
  });

  const primary = metrics.find((m) => m.primary) || metrics[0];
  let leader: Leader | null = null;
  if (primary) {
    const winners = primary.variations.slice(1).filter((v) => v.significant && (v.uplift ?? 0) > 0);
    const losers = primary.variations.slice(1).filter((v) => v.significant && (v.uplift ?? 0) < 0);
    const best = winners.sort((a, b) => (b.uplift ?? 0) - (a.uplift ?? 0))[0];
    if (best) leader = { status: "winner", variation: best.key };
    else if (losers.length === primary.variations.length - 1 && losers.length) leader = { status: "baseline_wins", variation: primary.variations[0]?.key ?? null };
    else leader = { status: "inconclusive", variation: null };
  }

  return {
    parts: exp.mode === "multivariate" && primary ? partResults(exp, primary) : [],
    totalVisitors: Object.values(visitors).reduce((s, n) => s + n, 0),
    metrics,
    leader,
    timeseries: primary ? timeseries(exp, primary.event) : [],
  };
}

/** What a visitor of each version is worth. Null when the test doesn't measure purchases. */
export interface MoneyResult {
  key: string;
  name: string;
  visitors: number;
  orders: number;
  revenue: number;
  /** Average order value. */
  aov: number | null;
  /** Revenue per visitor, against the first version. */
  perVisitor: Comparison;
}
export function moneyResults(exp: ExperimentRow): MoneyResult[] | null {
  if (!exp.metrics.some((m) => m.event === "purchase")) return null;
  const visitors = db.prepare("SELECT variation_key v, COUNT(DISTINCT user_id) n FROM events WHERE experiment_key = ? AND type = 'impression' GROUP BY v").all(exp.key) as CountRow[];
  // Per visitor first: someone who orders twice is still one visitor.
  const spent = db.prepare(
    `SELECT v, SUM(orders) orders, SUM(total) revenue, SUM(total * total) squares FROM
       (SELECT variation_key v, COUNT(*) orders, SUM(value) total FROM events
        WHERE experiment_key = ? AND type = 'conversion' AND name = 'purchase' AND value IS NOT NULL GROUP BY v, user_id) GROUP BY v`,
  ).all(exp.key) as { v: string; orders: number; revenue: number; squares: number }[];
  if (!spent.length) return null;
  const rows = exp.variations.map((v) => {
    const s = spent.find((r) => r.v === v.key);
    return { v, orders: s?.orders ?? 0, totals: { n: visitors.find((r) => r.v === v.key)?.n ?? 0, sum: s?.revenue ?? 0, squares: s?.squares ?? 0 } };
  });
  return rows.map(({ v, orders, totals }, i) => ({
    key: v.key, name: v.name, visitors: totals.n, orders, revenue: totals.sum, aov: orders ? totals.sum / orders : null,
    perVisitor: i ? compareMeans(rows[0]!.totals, totals) : { ...compareMeans(totals, totals), uplift: null, confidence: null, significant: false },
  }));
}

function partResults(exp: ExperimentRow, metric: MetricResult): PartResult[] {
  const judge = exp.stats === "sequential" ? compareSequential : compare;
  return Object.keys(exp.variations[0]?.combo ?? {}).map((part) => {
    const groups = new Map<string, { visitors: number; conversions: number }>();
    exp.variations.forEach((v, i) => {
      const g = groups.get(v.combo?.[part] ?? "") ?? { visitors: 0, conversions: 0 };
      g.visitors += metric.variations[i]!.visitors;
      g.conversions += metric.variations[i]!.conversions;
      groups.set(v.combo?.[part] ?? "", g);
    });
    const base = [...groups.values()][0]!;
    return { part, options: [...groups].map(([option, g]) => ({ option, ...g, ...judge(base, g) })) };
  });
}

/** Cumulative conversion rate per variation per day for the primary metric. */
function timeseries(exp: ExperimentRow, event: string): TimeseriesPoint[] {
  const imp = db
    .prepare(
      `SELECT substr(ts,1,10) AS d, variation_key AS v, COUNT(DISTINCT user_id) AS n FROM events
       WHERE experiment_key = ? AND type = 'impression' GROUP BY d, v ORDER BY d`,
    )
    .all(exp.key) as DayRow[];
  const conv = db
    .prepare(
      `SELECT substr(ts,1,10) AS d, variation_key AS v, COUNT(DISTINCT user_id) AS n FROM events
       WHERE experiment_key = ? AND type = 'conversion' AND name = ? GROUP BY d, v ORDER BY d`,
    )
    .all(exp.key, event) as DayRow[];
  const days = [...new Set(imp.map((r) => r.d))].sort();
  const acc: Record<string, { vis: number; conv: number }> = {};
  return days.map((d) => {
    const point: TimeseriesPoint = { date: d };
    for (const v of exp.variations) {
      const a = (acc[v.key] ??= { vis: 0, conv: 0 });
      a.vis += imp.find((r) => r.d === d && r.v === v.key)?.n || 0;
      a.conv += conv.find((r) => r.d === d && r.v === v.key)?.n || 0;
      point[v.key] = a.vis ? a.conv / a.vis : 0;
    }
    return point;
  });
}

const DEVICES = ["desktop", "mobile", "tablet"];
const COUNTRIES = ["US", "IN", "GB", "DE", "SE", "BR"];
const PLANS = ["free", "pro", "enterprise"];
const SOURCES = ["google", "direct", "newsletter", "linkedin", "ads"];

export function randomAttributes(rand: () => number = Math.random) {
  const pick = (arr: readonly string[]): string => arr[Math.floor(rand() * arr.length)] ?? arr[0]!;
  return {
    device: pick(DEVICES),
    country: pick(COUNTRIES),
    plan: pick(PLANS),
    source: pick(SOURCES),
    returning: rand() < 0.4 ? "true" : "false",
    cart_value: Math.round(rand() * 300),
  };
}

/**
 * Simulate visitors flowing through a running experiment. Each variation gets
 * a hidden "true" conversion rate; real bucketing decides who sees what.
 */
export function simulate(exp: ExperimentRow, audiences: AudienceMap, { visitors = 1000, days = 7, baseRate = 0.08, lifts }: SimulateOptions = {}) {
  const trueRates: Record<string, number> = {};
  exp.variations.forEach((v, i) => {
    const lift = lifts?.[v.key] ?? (i === 0 ? 0 : (Math.random() * 0.5 - 0.15));
    trueRates[v.key] = Math.min(0.95, Math.max(0.001, baseRate * (1 + lift)));
  });
  const insert = db.prepare(
    `INSERT INTO events (ts, user_id, type, name, experiment_key, variation_key, value, attributes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const now = Date.now();
  let assigned = 0;
  const running: ExperimentRow = { ...exp, status: "running" };
  tx(() => {
    for (let i = 0; i < visitors; i++) {
      const userId = `sim_${exp.key}_${now.toString(36)}_${i}`;
      const attrs = randomAttributes();
      const d = decideExperiment(running, userId, attrs, audiences);
      if (!d) continue;
      assigned++;
      const t = new Date(now - Math.random() * days * 86400000);
      const a = JSON.stringify(attrs);
      insert.run(t.toISOString(), userId, "impression", "impression", exp.key, d.variation, null, a);
      const rate = trueRates[d.variation] ?? baseRate;
      exp.metrics.forEach((m, mi) => {
        // secondary metrics convert at a fraction of the primary rate
        const r = mi === 0 ? rate : rate * (0.35 + 0.3 * Math.random());
        if (Math.random() < r) {
          const ct = new Date(t.getTime() + Math.random() * 3600000);
          const value = m.event === "purchase" ? Math.round(20 + Math.random() * 180) : null;
          insert.run(ct.toISOString(), userId, "conversion", m.event, exp.key, d.variation, value, a);
        }
      });
    }
  });
  return { simulated: visitors, assigned, trueRates };
}

export function experimentSummaryRow(exp: ExperimentRow) {
  const r = experimentResults(exp);
  const primary = r.metrics.find((m) => m.primary) || r.metrics[0];
  const best = primary?.variations.slice(1).reduce<VariationResult | null>((b, v) => (v.uplift != null && (b == null || v.uplift > (b.uplift ?? -Infinity)) ? v : b), null);
  return {
    visitors: r.totalVisitors,
    leader: r.leader,
    bestUplift: best?.uplift ?? null,
    bestConfidence: best?.confidence ?? null,
  };
}

export const listEventsForExport = (key: string): EventRow[] => all<EventRow>("SELECT * FROM events WHERE experiment_key = ? ORDER BY ts", key);
