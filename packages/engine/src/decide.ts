// The decision engine: given a visitor, work out which experiment variations,
// feature flag values and personalized content they should get.
import { all, get, liveContent } from "@vireo/db";
import type { AudienceRow, CampaignRow, ContentRow, Env, ExperimentRow, FlagRow, PageChange, SiteMessageRow, Variation } from "@vireo/db";
import { assignVariation, inGroupSlice, inRollout, matchesAudience } from "@vireo/core";
import type { Attributes, Json } from "@vireo/core";

export type AudienceMap = Map<number, AudienceRow>;

export interface ExperimentDecision {
  variation: string;
  name: string | undefined;
  payload: Record<string, Json>;
  /** Page edits for the browser SDK to make, and the page they belong to. */
  changes?: PageChange[];
  page?: string;
  /** Split-URL tests: send the visitor to this page. */
  redirect?: string;
  /** The test is over and this is its winner: nothing is counted any more. */
  rolled?: boolean;
}

export interface MessageDecision {
  kind: SiteMessageRow["kind"];
  trigger: SiteMessageRow["trigger"];
  settings: SiteMessageRow["settings"];
  /** In the holdback group: count the visitor, show nothing. */
  held: boolean;
}

export interface FlagDecision {
  enabled: boolean;
  variables: Record<string, Json>;
  reason: string;
  /** Placed by a percentage rollout, so on and off can be compared fairly. */
  split?: boolean;
}

export interface PublicContent {
  id: number;
  type: string;
  title: string;
  slug: string;
  fields: ContentRow["fields"];
  version: number;
}

export interface CampaignDecision {
  experience: string;
  /** Null for visitors held back to measure the effect. */
  content: PublicContent | null;
  /** Placed at random by a holdback, so both groups can be compared fairly. */
  split?: boolean;
  /** Which version of the experience, and where to count this visitor for its results. */
  variation?: string;
  count?: string;
}

export interface Decision {
  userId: string;
  env: Env;
  experiments: Record<string, ExperimentDecision>;
  flags: Record<string, FlagDecision>;
  personalization: Record<string, CampaignDecision>;
  messages: Record<string, MessageDecision>;
}

const audienceCache = (): AudienceMap => {
  const map: AudienceMap = new Map();
  for (const a of all<AudienceRow>("SELECT * FROM audiences")) map.set(a.id, a);
  return map;
};

/** Does this test change one page (edits or a redirect), so it only counts visitors of that page? */
export const editsPage = (exp: ExperimentRow): boolean => exp.variations.some((v) => v.changes?.length || v.redirect);

const deliver = (exp: ExperimentRow, v: Variation): ExperimentDecision => ({
  variation: v.key, name: v.name, payload: v.payload ?? {},
  ...(v.changes?.length ? { changes: v.changes } : {}),
  ...(v.redirect ? { redirect: v.redirect } : {}),
  ...(v.changes?.length || v.redirect ? { page: exp.page_url } : {}),
});

/** The winner of a finished test that is shown to everyone, or null. */
export function decideRollout(exp: ExperimentRow, attrs: Attributes, audiences: AudienceMap): ExperimentDecision | null {
  if (exp.status !== "concluded" || !exp.rollout) return null;
  const winner = exp.variations.find((v) => v.key === exp.winner);
  const audience = exp.audience_id ? audiences.get(exp.audience_id) : null;
  return winner && matchesAudience(audience, attrs) ? { ...deliver(exp, winner), rolled: true } : null;
}

/** Does a page address (path, or full URL) belong to a test? "/shop*" matches everything that starts with /shop. */
export function onPage(pattern: string, url: string): boolean {
  if (!pattern || pattern === "*") return true;
  const clean = (s: string): string => s.replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/\.html$/, "").replace(/(.)\/$/, "$1") || "/";
  const page = clean(url);
  return pattern.split(",").some((p) => (p.trim().endsWith("*") ? page.startsWith(clean(p.trim().slice(0, -1))) : page === clean(p.trim())));
}

/** Variation for one experiment, or null if the user is not in it. */
export function decideExperiment(exp: ExperimentRow, userId: string, attrs: Attributes, audiences: AudienceMap): ExperimentDecision | null {
  if (exp.status !== "running") return null;
  const audience = exp.audience_id ? audiences.get(exp.audience_id) : null;
  if (!matchesAudience(audience, attrs)) return null;
  if (exp.group_name && !inGroupSlice(userId, exp.group_name, exp.group_from, exp.group_size)) return null;
  // A bandit's split changes over time, so returning visitors keep what they saw first.
  const before = exp.mode === "bandit" ? get<{ v: string }>("SELECT variation_key v FROM events WHERE user_id = ? AND experiment_key = ? AND type = 'impression' LIMIT 1", userId, exp.key)?.v : undefined;
  const key = before ?? assignVariation(userId, exp.key, exp.traffic_allocation, exp.variations);
  const variation = exp.variations.find((v) => v.key === key);
  // A stopped version keeps its place, so nobody moves to another version halfway.
  if (!variation || variation.stopped) return null;
  return deliver(exp, variation);
}

/** Flag evaluation for one environment. */
export function decideFlag(flag: FlagRow, env: Env, userId: string, attrs: Attributes, audiences: AudienceMap): FlagDecision {
  const cfg = flag.environments?.[env];
  const defaults: Record<string, Json> = Object.fromEntries((flag.variables || []).map((v) => [v.key, v.default]));
  if (flag.archived) return { enabled: false, variables: defaults, reason: "archived" };
  if (!cfg?.enabled) return { enabled: false, variables: defaults, reason: "flag off" };

  // Targeting rules are evaluated in order; first match wins.
  for (const rule of cfg.rules || []) {
    const audience = rule.audience_id ? audiences.get(Number(rule.audience_id)) : null;
    if (rule.audience_id && !audience) continue;
    if (!matchesAudience(audience, attrs)) continue;
    if (!inRollout(userId, `${flag.key}:${rule.id ?? rule.audience_id}`, Number(rule.rollout ?? 100))) continue;
    return {
      enabled: rule.enabled !== false,
      variables: { ...defaults, ...(rule.variables || {}) },
      reason: `rule: ${audience?.name ?? "everyone"}`,
    };
  }

  const rollout = Number(cfg.rollout ?? 100);
  const on = inRollout(userId, flag.key, rollout);
  return { ...(rollout > 0 && rollout < 100 ? { split: true } : {}), enabled: on, variables: defaults, reason: on ? `rollout ${cfg.rollout ?? 100}%` : "outside rollout" };
}

const published = (id: number): ContentRow | undefined => {
  const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id);
  return c && liveContent(c);
};

/** First matching personalization experience. */
export function decideCampaign(campaign: CampaignRow, userId: string, attrs: Attributes, audiences: AudienceMap): CampaignDecision | null {
  if (campaign.status !== "running") return null;
  const split = campaign.holdback > 0 ? { split: true } : {};
  for (const exp of campaign.experiences || []) {
    const audience = audiences.get(Number(exp.audience_id));
    if (!exp.paused && audience && matchesAudience(audience, attrs)) {
      // A version that is not published gets no visitors.
      const live = (exp.variations?.length ? exp.variations : [{ key: "a", name: "A", content_id: exp.content_id, weight: 100 }]).flatMap((v) => { const content = published(Number(v.content_id)); return content ? [{ ...v, content }] : []; });
      const place = `campaign:${campaign.key}/${audience.id}/`;
      if (live.length && inRollout(userId, `${campaign.key}:holdback`, campaign.holdback)) return { experience: "held back", content: null, count: `${place}holdback`, ...split };
      const pick = live.length > 1 ? assignVariation(userId, `${campaign.key}:${audience.id}`, 100, live) : live[0]?.key;
      const v = live.find((x) => x.key === pick);
      if (v) return { experience: exp.name || audience.name, content: publicContent(v.content), variation: v.key, count: place + v.key, ...split };
    }
  }
  if (campaign.fallback_content_id) {
    const content = published(campaign.fallback_content_id);
    if (content) return { experience: "everyone else", content: publicContent(content) };
  }
  return null;
}

/** What a visitor's browser may know: never the codes, nor the chance of a prize. */
function publicSettings({ code: _, prizes, ...s }: SiteMessageRow["settings"]): SiteMessageRow["settings"] {
  return prizes ? { ...s, prizes: prizes.map((p) => ({ text: p.text })) } : s;
}
export function publicContent(c: ContentRow): PublicContent {
  return { id: c.id, type: c.type, title: c.title, slug: c.slug, fields: c.fields, version: c.version };
}

/** Full decision for a visitor across experiments, flags, campaigns and site messages. Pass the page to leave out tests that edit other pages. */
export function decideAll(userId: string, attrs: Attributes = {}, env: Env = "production", page?: string): Decision {
  const audiences = audienceCache();
  const experiments: Decision["experiments"] = {};
  // Finished tests first: when both change the same thing, the running test decides.
  for (const exp of all<ExperimentRow>("SELECT * FROM experiments WHERE status = 'running' OR (status = 'concluded' AND rollout = 1) ORDER BY status = 'running', ended_at, id")) {
    if (page !== undefined && editsPage(exp) && !onPage(exp.page_url, page)) continue;
    const d = exp.status === "running" ? decideExperiment(exp, userId, attrs, audiences) : decideRollout(exp, attrs, audiences);
    if (d) experiments[exp.key] = d;
  }
  const flags: Decision["flags"] = {};
  for (const flag of all<FlagRow>("SELECT * FROM flags WHERE archived = 0")) flags[flag.key] = decideFlag(flag, env, userId, attrs, audiences);
  const personalization: Decision["personalization"] = {};
  for (const c of all<CampaignRow>("SELECT * FROM campaigns WHERE status = 'running'")) {
    const d = decideCampaign(c, userId, attrs, audiences);
    if (d) personalization[c.key] = d;
  }
  const messages: Decision["messages"] = {};
  for (const m of all<SiteMessageRow>("SELECT * FROM site_messages WHERE status = 'running' ORDER BY id")) {
    if (m.settings.ends_at && Date.parse(m.settings.ends_at) <= Date.now()) continue; // the countdown is over
    const audience = m.audience_id ? audiences.get(m.audience_id) : null;
    if (matchesAudience(audience, attrs)) messages[m.key] = { kind: m.kind, trigger: m.trigger, settings: publicSettings(m.settings), held: inRollout(userId, `message:${m.key}:holdback`, m.holdback) };
  }
  return { userId, env, experiments, flags, personalization, messages };
}
