// Customer lifecycles: how far each customer has come, how warm they are, and
// what they are worth. Fixed rules on the company's own events, not a trained
// model, so every answer can be explained. The report, the profile page and
// audiences all use the rules in this file.
import { all, get } from "@vireo/db";
import type { AudienceRow } from "@vireo/db";
import { matchesAudience } from "@vireo/core";
import type { Attributes, Condition } from "@vireo/core";
import type { Dimension } from "./explore.ts";

const DAY = 86400000;
const iso = (daysAgo: number): string => new Date(Date.now() - daysAgo * DAY).toISOString();
const daysSince = (ts: string): number => Math.max(0, (Date.now() - Date.parse(ts)) / DAY);

export const STAGES = ["none", "one", "repeat", "loyal"] as const;
export type Stage = (typeof STAGES)[number];
/** Orders needed to enter each stage. */
const ENTRY: Record<Stage, number> = { none: 0, one: 1, repeat: 2, loyal: 4 };
export const PHASES = ["at_risk", "recent", "awareness", "interest", "considering", "intent"] as const;
export type Phase = (typeof PHASES)[number];
export const SPENDS = ["top", "middle", "none"] as const;
export type Spend = (typeof SPENDS)[number];
export const ZONES = ["engaged", "cooling", "win_back", "lost"] as const;
export type Zone = (typeof ZONES)[number];
export const LIKELIHOODS = ["very_likely", "likely", "unlikely", "very_unlikely"] as const;
export type Likelihood = (typeof LIKELIHOODS)[number];

/** What one customer did, added up. Times are ISO strings. */
export interface Facts {
  key: string;
  user_id: string;
  profile_id: number | null;
  first_seen: string;
  last_seen: string;
  previous: string | null;
  orders: number;
  spent: number;
  first_order: string | null;
  last_order: string | null;
  last_cart: string | null;
  last_view: string | null;
  last_click: string | null;
  views_30d: number;
  visits_7d: number;
  carted_7d: number;
}

const SELECT = `SELECT MIN(e.user_id) user_id, MIN(e.ts) first_seen, MAX(e.ts) last_seen,
  MAX(CASE WHEN e.ts < ? THEN e.ts END) previous,
  SUM(e.name = 'purchase') orders, COALESCE(SUM(CASE WHEN e.name = 'purchase' THEN e.value END), 0) spent,
  MIN(CASE WHEN e.name = 'purchase' THEN e.ts END) first_order, MAX(CASE WHEN e.name = 'purchase' THEN e.ts END) last_order,
  MAX(CASE WHEN e.name = 'add_to_cart' THEN e.ts END) last_cart, MAX(CASE WHEN e.name = 'product_view' THEN e.ts END) last_view,
  MAX(CASE WHEN e.name = 'cta_click' THEN e.ts END) last_click,
  SUM(e.name = 'product_view' AND e.ts >= ?) views_30d, SUM(e.name = 'pageview' AND e.ts >= ?) visits_7d, SUM(e.name = 'add_to_cart' AND e.ts >= ?) carted_7d`;
/** "Before this visit" means more than half an hour ago. */
const times = (): string[] => [iso(1 / 48), iso(30), iso(7), iso(7)];
/** Everyone known by a profile counts once, whatever number of devices they use. */
export const KEY = "CASE WHEN i.profile_id IS NULL THEN 'v' || e.user_id ELSE 'p' || i.profile_id END";

/** Everyone who did something on the website. People who only appear in a test simulation are not customers. */
const everyone = (): Facts[] =>
  all<Facts>(`${SELECT}, i.profile_id, ${KEY} key FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' GROUP BY key`, ...times());

/** One customer, from all their visitor ids. Undefined when they never did anything. */
export function factsOf(userIds: string[]): Facts | undefined {
  if (!userIds.length) return undefined;
  const f = get<Facts>(`${SELECT}, NULL profile_id, 'one' key FROM events e WHERE e.type = 'event' AND e.user_id IN (${userIds.map(() => "?").join(",")})`, ...times(), ...userIds);
  return f?.first_seen ? f : undefined;
}

export const stageOf = (orders: number): Stage => (orders >= ENTRY.loyal ? "loyal" : orders >= ENTRY.repeat ? "repeat" : orders >= ENTRY.one ? "one" : "none");

/** What they are up to now. Only steps taken after the last order count. */
export function phaseOf(f: Facts): Phase {
  const since = (t: string | null): boolean => t !== null && (f.last_order === null || t > f.last_order);
  if (daysSince(f.last_seen) > 30) return "at_risk";
  if (since(f.last_cart)) return "intent";
  if (f.last_order && daysSince(f.last_order) <= 30) return "recent";
  if (since(f.last_view)) return f.views_30d >= 2 ? "considering" : "interest";
  return since(f.last_click) ? "interest" : "awareness";
}

/** Days this customer usually leaves between orders, once there are three or more. */
export const usualGap = (f: Facts): number | null =>
  f.orders >= 3 && f.first_order && f.last_order ? Math.round((Date.parse(f.last_order) - Date.parse(f.first_order)) / DAY / (f.orders - 1)) : null;

/** How long someone may stay away before we worry: one and a half times their own rhythm, or 30 days. */
export function patience(f: Facts): number {
  const gap = usualGap(f);
  return gap === null ? 30 : Math.min(90, Math.max(14, Math.round(gap * 1.5)));
}
export function zoneOf(f: Facts): Zone {
  const away = daysSince(f.last_seen) / patience(f);
  return away <= 1 ? "engaged" : away <= 2 ? "cooling" : away <= 3 ? "win_back" : "lost";
}

/** How likely another order is, with the reasons, so nobody has to trust a number they cannot check. */
export function likelihoodOf(f: Facts): { level: Likelihood; reasons: string[] } {
  const reasons: string[] = [];
  let points = 0;
  const add = (n: number, why: string): void => { points += n; reasons.push(why); };
  const away = daysSince(f.last_seen);
  if (away <= 3) add(2, "Active in the last 3 days");
  else if (away <= 14) add(1, "Active in the last two weeks");
  else if (away > 30) add(-1, `Not seen for ${Math.floor(away)} days`);
  const since = (t: string | null): boolean => t !== null && daysSince(t) <= 30 && (f.last_order === null || t > f.last_order);
  if (since(f.last_cart)) add(2, "Added to the cart and did not buy yet");
  else if (since(f.last_view)) add(1, "Looked at products since the last order");
  if (f.orders >= 2) add(1, `Ordered ${f.orders} times before`);
  else if (!f.orders) reasons.push("Never ordered");
  const gap = usualGap(f);
  if (gap !== null && f.last_order && daysSince(f.last_order) > gap * 3) add(-1, `Usually orders every ${gap} days, now ${Math.floor(daysSince(f.last_order))}`);
  return { level: points >= 4 ? "very_likely" : points >= 2 ? "likely" : points >= 0 ? "unlikely" : "very_unlikely", reasons };
}

// ------------------------------------------------------------- spend groups
let top = { at: 0, value: Infinity };
/** What a buyer must have spent to be in the top fifth. */
function topSpend(amounts?: number[]): number {
  if (!amounts && Date.now() - top.at < 300_000) return top.value;
  const list = (amounts ?? all<{ v: number }>(`SELECT COALESCE(SUM(e.value), 0) v, ${KEY} key FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' AND e.name = 'purchase' GROUP BY key`).map((r) => r.v)).sort((a, b) => b - a);
  top = { at: Date.now(), value: list.length ? list[Math.max(0, Math.ceil(list.length / 5) - 1)]! : Infinity };
  return top.value;
}
const spendOf = (f: Facts, limit: number): Spend => (!f.orders ? "none" : f.spent >= limit ? "top" : "middle");

/** Lifecycle facts as attributes, so any audience can use them on the website. They describe the customer as they arrived, before this visit. */
export function lifecycleAttributes(f: Facts): Attributes {
  const before = f.previous ? { ...f, last_seen: f.previous } : f;
  return {
    lifecycle_stage: stageOf(f.orders),
    lifecycle_phase: phaseOf(before),
    spend_group: spendOf(f, topSpend()),
    winback_zone: zoneOf(before),
    order_likelihood: likelihoodOf(before).level,
    ...(f.last_order ? { days_since_order: Math.floor(daysSince(f.last_order)) } : {}),
  };
}

/** What a customer did in the last week, as attributes. */
export const recentAttributes = (f: Facts): Attributes => ({
  visits_7d: f.visits_7d,
  ...(f.previous ? { days_since_visit: Math.floor(daysSince(f.previous)) } : {}),
  cart_abandoned: String(f.carted_7d > 0 && (!f.last_order || f.last_order < f.last_cart!)),
});

// ------------------------------------------------------------------- report
export interface LifecycleFilter { audience?: AudienceRow; stage?: Stage; phase?: Phase; spend?: Spend; zone?: Zone }
export interface StageReport {
  stage: Stage;
  customers: number;
  share: number;
  /** Of everyone who ever reached this stage, the part that went on to the next one. */
  converted: number | null;
  /** Average days from entering this stage to entering the next one. */
  days: number | null;
  revenue: number;
  orderValue: number | null;
  lifetimeValue: number;
  phases: Record<Phase, number>;
}
export interface LifecyclePerson { userId: string; profileId: number | null; name: string | null; orders: number; spent: number; lastSeen: string; stage: Stage; phase: Phase; zone: Zone }
export interface LifecycleReport {
  total: number;
  customers: number;
  topSpend: number | null;
  stages: StageReport[];
  zones: { zone: Zone; customers: number; revenue: number }[];
  split: { group: string; customers: number; stages: Record<Stage, number>; revenue: number }[];
  people: LifecyclePerson[];
  /** The same choice as audience conditions, or null when an audience cannot express it. */
  segment: Condition[] | null;
}

const zeros = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
const sum = (list: number[]): number => list.reduce((a, b) => a + b, 0);
const cents = (n: number): number => Math.round(n * 100) / 100;

export function lifecycles(filter: LifecycleFilter = {}, by?: Dimension): LifecycleReport {
  const base = everyone();
  const limit = topSpend(base.filter((f) => f.orders).map((f) => f.spent));
  const attributes = filter.audience || by ? attributesOfAll(base) : new Map<string, Attributes>();
  const rows = base
    .map((f) => ({ f, stage: stageOf(f.orders), phase: phaseOf(f), zone: zoneOf(f), spend: spendOf(f, limit) }))
    .filter((r) =>
      (!filter.audience || matchesAudience(filter.audience, attributes.get(r.f.key))) && (!filter.stage || r.stage === filter.stage) &&
      (!filter.phase || r.phase === filter.phase) && (!filter.spend || r.spend === filter.spend) && (!filter.zone || r.zone === filter.zone));

  // When each customer placed the order that moved them up a stage.
  const nth = new Map<string, Map<number, string>>();
  for (const o of all<{ key: string; n: number; ts: string }>(
    `SELECT * FROM (SELECT ${KEY} key, e.ts, ROW_NUMBER() OVER (PARTITION BY ${KEY} ORDER BY e.ts, e.id) n FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' AND e.name = 'purchase') WHERE n IN (1, 2, 4)`,
  )) nth.set(o.key, (nth.get(o.key) ?? new Map()).set(o.n, o.ts));

  const stages = STAGES.map((stage, i): StageReport => {
    const here = rows.filter((r) => r.stage === stage);
    const next = STAGES[i + 1];
    const reached = rows.filter((r) => r.f.orders >= ENTRY[stage]);
    const moved = next ? reached.filter((r) => r.f.orders >= ENTRY[next]) : [];
    const waits = next ? moved.map((r) => { const at = nth.get(r.f.key)!; return (Date.parse(at.get(ENTRY[next])!) - Date.parse(ENTRY[stage] ? at.get(ENTRY[stage])! : r.f.first_seen)) / DAY; }) : [];
    const revenue = sum(here.map((r) => r.f.spent));
    const orders = sum(here.map((r) => r.f.orders));
    const phases = zeros(PHASES);
    for (const r of here) phases[r.phase]++;
    return {
      stage, customers: here.length, share: rows.length ? here.length / rows.length : 0,
      converted: next && reached.length ? moved.length / reached.length : null,
      days: waits.length ? Math.round((sum(waits) / waits.length) * 10) / 10 : null,
      revenue: cents(revenue), orderValue: orders ? cents(revenue / orders) : null, lifetimeValue: here.length ? cents(revenue / here.length) : 0, phases,
    };
  });

  const groups = new Map<string, LifecycleReport["split"][number]>();
  if (by) for (const r of rows) {
    const group = String(attributes.get(r.f.key)?.[by] ?? "unknown");
    const g = groups.get(group) ?? { group, customers: 0, stages: zeros(STAGES), revenue: 0 };
    g.customers++; g.stages[r.stage]++; g.revenue = cents(g.revenue + r.f.spent);
    groups.set(group, g);
  }
  const names = new Map(all<{ id: number; name: string }>("SELECT id, name FROM profiles").map((p) => [p.id, p.name]));
  const buyers = rows.filter((r) => r.f.orders);
  // Conditions that must all hold can be joined to more conditions; "any of these" cannot, unless it is alone.
  const own = filter.audience?.conditions ?? [];
  const extra: Condition[] = ([["lifecycle_stage", filter.stage], ["lifecycle_phase", filter.phase], ["spend_group", filter.spend], ["winback_zone", filter.zone]] as const)
    .flatMap(([attribute, value]) => (value ? [{ attribute, operator: "equals" as const, value }] : []));
  return {
    total: base.length, customers: rows.length, topSpend: Number.isFinite(limit) ? cents(limit) : null, stages,
    zones: ZONES.map((zone) => { const z = buyers.filter((r) => r.zone === zone); return { zone, customers: z.length, revenue: cents(sum(z.map((r) => r.f.spent))) }; }),
    split: [...groups.values()].sort((a, b) => b.customers - a.customers).slice(0, 12),
    people: rows.sort((a, b) => b.f.spent - a.f.spent || (a.f.last_seen < b.f.last_seen ? 1 : -1)).slice(0, 25)
      .map((r) => ({ userId: r.f.user_id, profileId: r.f.profile_id, name: r.f.profile_id ? (names.get(r.f.profile_id) ?? null) : null, orders: r.f.orders, spent: cents(r.f.spent), lastSeen: r.f.last_seen, stage: r.stage, phase: r.phase, zone: r.zone })),
    segment: !extra.length || (filter.audience?.match === "any" && own.length > 1) ? null : [...own, ...extra],
  };
}

/** Attributes of every customer, the same ones the website decides with. */
function attributesOfAll(list: Facts[]): Map<string, Attributes> {
  const latest = new Map<string, Attributes>();
  // SQLite returns the attributes of the row that has the latest time.
  for (const where of ["e.name != 'pageview'", "e.name = 'pageview'"])
    for (const r of all<{ key: string; attributes: Attributes }>(`SELECT ${KEY} key, e.attributes, MAX(e.ts) t FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' AND ${where} GROUP BY key`))
      latest.set(r.key, { ...latest.get(r.key), ...r.attributes });
  const favourite = new Map<string, string>();
  for (const r of all<{ key: string; category: string }>(
    `SELECT ${KEY} key, p.category FROM events e JOIN products p ON p.sku = json_extract(e.attributes, '$.sku') LEFT JOIN profile_ids i ON i.user_id = e.user_id
     WHERE e.type = 'event' AND p.category != '' GROUP BY key, p.category ORDER BY COUNT(*) DESC, p.category`,
  )) if (!favourite.has(r.key)) favourite.set(r.key, r.category);
  const traits = new Map(all<{ id: number; traits: Attributes }>("SELECT id, traits FROM profiles").map((p) => [p.id, p.traits]));
  return new Map(list.map((f) => [f.key, {
    ...latest.get(f.key), ...recentAttributes(f), ...lifecycleAttributes(f), ...(favourite.has(f.key) ? { favorite_category: favourite.get(f.key)! } : {}),
    ...(f.profile_id ? { orders: f.orders, lifetime_value: cents(f.spent), ...traits.get(f.profile_id) } : {}),
  }]));
}

// ------------------------------------------------------------------ profile
export interface Rank { value: number; higherThan: number }
export interface Standing {
  stage: Stage; phase: Phase; zone: Zone; spend: Spend;
  likelihood: { level: Likelihood; reasons: string[] };
  usualGap: number | null;
  /** How this customer compares with everyone who ever ordered. Null before the first order. */
  ranks: { lifetimeValue: Rank; orderValue: Rank; orders: Rank; buyers: number } | null;
}
export function standing(userIds: string[]): Standing | null {
  const f = factsOf(userIds);
  if (!f) return null;
  const buyers = f.orders ? all<{ n: number; v: number }>(`SELECT COUNT(*) n, COALESCE(SUM(e.value), 0) v, ${KEY} key FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' AND e.name = 'purchase' GROUP BY key`) : [];
  const rank = (value: number, of: (b: { n: number; v: number }) => number): Rank => ({ value: cents(value), higherThan: buyers.filter((b) => of(b) < value - 0.001).length / buyers.length });
  return {
    stage: stageOf(f.orders), phase: phaseOf(f), zone: zoneOf(f), spend: spendOf(f, topSpend(buyers.length ? buyers.map((b) => b.v) : undefined)),
    likelihood: likelihoodOf(f), usualGap: usualGap(f),
    ranks: buyers.length ? { lifetimeValue: rank(f.spent, (b) => b.v), orderValue: rank(f.spent / f.orders, (b) => b.v / b.n), orders: rank(f.orders, (b) => b.n), buyers: buyers.length } : null,
  };
}
