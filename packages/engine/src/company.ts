// How the business is doing: the numbers that matter most, the customer moves
// behind them, and which campaigns those customers came from. Every figure is
// compared with an earlier period of the same length.
import { all } from "@vireo/db";
import type { Condition } from "@vireo/core";
import { KEY, lifecycles } from "./lifecycle.ts";
import type { LifecycleFilter } from "./lifecycle.ts";

const DAY = 86400000;
/** After this many quiet days a customer counts as gone. */
const GONE = 30;

export interface Period { from: string; to: string }
export const HORIZON = ["lifetimeRevenue", "revenue", "orderValue", "ordersPerCustomer", "visits", "revenuePerVisit"] as const;
export type Horizon = (typeof HORIZON)[number];
export const IMPACT = ["newCustomers", "newBuyers", "newRepeat", "newLoyal", "churned", "firstRate", "repeatRate", "loyalRate", "returned"] as const;
export type ImpactMetric = (typeof IMPACT)[number];
export const isImpactMetric = (v: unknown): v is ImpactMetric => (IMPACT as readonly unknown[]).includes(v);
type Values<K extends string> = Record<K, number | null>;

interface Visit { key: string; ts: string; prev: string | null; campaign: string | null; medium: string | null; source: string | null }
interface Order { key: string; ts: string; value: number; n: number }
interface Moved { key: string; at: string }
interface Data { visits: Visit[]; orders: Order[]; last: Map<string, string> }

function load(until: string): Data {
  const from = `FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' AND e.ts < ?`;
  // A new visit starts after half an hour without a sign of life.
  const visits = all<Visit>(
    `WITH steps AS (SELECT ${KEY} key, e.ts, e.attributes a, LAG(e.ts) OVER (PARTITION BY ${KEY} ORDER BY e.ts, e.id) prev ${from})
     SELECT key, ts, prev, json_extract(a, '$.utm_campaign') campaign, json_extract(a, '$.utm_medium') medium, COALESCE(json_extract(a, '$.utm_source'), json_extract(a, '$.source')) source
     FROM steps WHERE prev IS NULL OR julianday(ts) - julianday(prev) > 1.0 / 48 ORDER BY ts`, until);
  const orders = all<Order>(`SELECT ${KEY} key, e.ts, COALESCE(e.value, 0) value, ROW_NUMBER() OVER (PARTITION BY ${KEY} ORDER BY e.ts, e.id) n ${from} AND e.name = 'purchase' ORDER BY e.ts`, until);
  const last = new Map(all<{ key: string; t: string }>(`SELECT ${KEY} key, MAX(e.ts) t ${from} GROUP BY key`, until).map((r) => [r.key, r.t]));
  return { visits, orders, last };
}

const inside = (ts: string, p: Period): boolean => ts >= p.from && ts < p.to;
const ratio = (a: number, b: number): number | null => (b ? a / b : null);
const later = (ts: string, days: number): string => new Date(Date.parse(ts) + days * DAY).toISOString();

/** The big numbers, for everyone or for some customers. */
function horizon(d: Data, p: Period, only?: Set<string>): Values<Horizon> {
  const ok = (key: string): boolean => !only || only.has(key);
  const visits = d.visits.filter((v) => inside(v.ts, p) && ok(v.key));
  const orders = d.orders.filter((o) => inside(o.ts, p) && ok(o.key));
  const buyers = new Set(orders.map((o) => o.key));
  const active = new Set([...visits.map((v) => v.key), ...buyers]);
  const revenue = orders.reduce((s, o) => s + o.value, 0);
  const lifetime = d.orders.reduce((s, o) => (o.ts < p.to && buyers.has(o.key) ? s + o.value : s), 0);
  return {
    lifetimeRevenue: ratio(lifetime, buyers.size), revenue, orderValue: ratio(revenue, orders.length),
    ordersPerCustomer: ratio(orders.length, active.size), visits: visits.length, revenuePerVisit: ratio(revenue, visits.length),
  };
}

/** The customers behind one move, with the moment they made it. */
function movers(d: Data, p: Period, metric: ImpactMetric): Moved[] {
  const nth = (n: number): Moved[] => d.orders.filter((o) => o.n === n && inside(o.ts, p)).map((o) => ({ key: o.key, at: o.ts }));
  if (metric === "newCustomers") return d.visits.filter((v) => !v.prev && inside(v.ts, p)).map((v) => ({ key: v.key, at: v.ts }));
  if (metric === "newBuyers" || metric === "firstRate") return nth(1);
  if (metric === "newRepeat" || metric === "repeatRate") return nth(2);
  if (metric === "newLoyal" || metric === "loyalRate") return nth(4);
  const back = d.visits.filter((v) => v.prev && later(v.prev, GONE) < v.ts);
  if (metric === "returned") return unique(back.filter((v) => inside(v.ts, p)).map((v) => ({ key: v.key, at: v.ts })));
  const now = new Date().toISOString();
  const quiet = [...back.map((v) => ({ key: v.key, at: later(v.prev!, GONE) })), ...[...d.last].map(([key, t]) => ({ key, at: later(t, GONE) }))];
  return unique(quiet.filter((m) => inside(m.at, p) && m.at <= now));
}
const unique = (list: Moved[]): Moved[] => [...new Map(list.map((m) => [m.key, m])).values()];

function impact(d: Data, p: Period): Values<ImpactMetric> {
  const n = (m: ImpactMetric): number => movers(d, p, m).length;
  const before = (k: number): Set<string> => new Set(d.orders.filter((o) => o.n === k && o.ts < p.from).map((o) => o.key));
  const [one, two, four] = [before(1), before(2), before(4)];
  const visitors = new Set(d.visits.filter((v) => inside(v.ts, p) && !one.has(v.key)).map((v) => v.key));
  const [first, second, fourth] = [n("newBuyers"), n("newRepeat"), n("newLoyal")];
  return {
    newCustomers: n("newCustomers"), newBuyers: first, newRepeat: second, newLoyal: fourth, churned: n("churned"), returned: n("returned"),
    // Of everyone who stood on a step at some moment in the period, the part that went up.
    firstRate: ratio(first, visitors.size), repeatRate: ratio(second, one.size - two.size + first), loyalRate: ratio(fourth, two.size - four.size + second),
  };
}

export interface CompanyReport {
  now: Period;
  before: Period;
  horizon: { key: Horizon; now: number | null; before: number | null }[];
  impact: { key: ImpactMetric; now: number | null; before: number | null }[];
}
const pair = <K extends string>(keys: readonly K[], a: Values<K>, b: Values<K>): { key: K; now: number | null; before: number | null }[] => keys.map((key) => ({ key, now: a[key], before: b[key] }));

/** The period to compare with: the one right before, or the same days a year earlier. */
export const earlier = (p: Period, how: "previous" | "year"): Period => {
  const back = how === "year" ? 364 * DAY : Date.parse(p.to) - Date.parse(p.from); // 364 days keeps the weekdays the same
  return { from: new Date(Date.parse(p.from) - back).toISOString(), to: new Date(Date.parse(p.to) - back).toISOString() };
};

export function companyReport(now: Period, how: "previous" | "year" = "previous"): CompanyReport {
  const before = earlier(now, how);
  const d = load(now.to);
  return { now, before, horizon: pair(HORIZON, horizon(d, now), horizon(d, before)), impact: pair(IMPACT, impact(d, now), impact(d, before)) };
}

// -------------------------------------------------------------- one metric
/** Who to talk to next to move each number. */
const NEXT: Record<ImpactMetric, { name: string; why: string; filter: Omit<LifecycleFilter, "audience"> }> = (() => {
  const intent = { name: "Filled a cart, never bought", why: "They are one step away from a first order.", filter: { stage: "none", phase: "intent" } } as const;
  const second = { name: "Bought once", why: "A second order is the strongest sign that someone stays.", filter: { stage: "one" } } as const;
  const loyal = { name: "Bought 2 or 3 times", why: "One or two more orders make them loyal.", filter: { stage: "repeat" } } as const;
  const fading = { name: "Buyers cooling off", why: "They stay away longer than usual. Reach them before they are gone.", filter: { zone: "cooling" } } as const;
  const gone = { name: "Quiet for a long time", why: "A good reason to come back works better now than later.", filter: { zone: "win_back" } } as const;
  return {
    newCustomers: { name: "New and only looking around", why: "They came, but did not open a product yet.", filter: { stage: "none", phase: "awareness" } },
    newBuyers: intent, firstRate: intent, newRepeat: second, repeatRate: second, newLoyal: loyal, loyalRate: loyal, churned: fading, returned: gone,
  };
})();

export interface CampaignLine { campaign: string; medium: string; source: string; now: { customers: number; revenue: number; orders: number }; before: { customers: number; revenue: number; orders: number } }
export interface MetricReport {
  metric: ImpactMetric;
  now: Period;
  before: Period;
  total: { now: number | null; before: number | null };
  customers: { now: number; before: number };
  horizon: CompanyReport["horizon"];
  series: { x: string; now: number; before: number }[];
  campaigns: CampaignLine[];
  next: { name: string; why: string; customers: number; share: number; conditions: Condition[] };
}

export function metricReport(metric: ImpactMetric, now: Period, how: "previous" | "year" = "previous"): MetricReport {
  const before = earlier(now, how);
  const d = load(now.to);
  const people = { now: movers(d, now, metric), before: movers(d, before, metric) };
  const days = Math.max(1, Math.round((Date.parse(now.to) - Date.parse(now.from)) / DAY));
  const step = days > 45 ? 7 : 1;
  const series = Array.from({ length: Math.ceil(days / step) }, (_, i) => ({ x: later(now.from, i * step).slice(0, 10), now: 0, before: 0 }));
  const lines = new Map<string, CampaignLine>();
  const byKey = new Map<string, Visit[]>();
  for (const v of d.visits) (byKey.get(v.key) ?? byKey.set(v.key, []).get(v.key)!).push(v);
  for (const side of ["now", "before"] as const) {
    const p = side === "now" ? now : before;
    const orders = new Map<string, { n: number; value: number }>();
    for (const o of d.orders) if (inside(o.ts, p)) { const x = orders.get(o.key) ?? { n: 0, value: 0 }; x.n++; x.value += o.value; orders.set(o.key, x); }
    for (const m of people[side]) {
      const bar = series[Math.min(series.length - 1, Math.floor((Date.parse(m.at) - Date.parse(p.from)) / DAY / step))];
      if (bar) bar[side]++;
      // The visit in which it happened, or the last one before it.
      const v = byKey.get(m.key)?.findLast((x) => x.ts <= m.at);
      const names = [v?.campaign || "No campaign", v?.medium || "none", v?.source || "direct"].map(String) as [string, string, string];
      const id = names.join("|");
      const line = lines.get(id) ?? { campaign: names[0], medium: names[1], source: names[2], now: { customers: 0, revenue: 0, orders: 0 }, before: { customers: 0, revenue: 0, orders: 0 } };
      const mine = orders.get(m.key);
      line[side].customers++;
      line[side].revenue += mine?.value ?? 0;
      line[side].orders += mine?.n ?? 0;
      lines.set(id, line);
    }
  }
  const keys = (side: "now" | "before"): Set<string> => new Set(people[side].map((m) => m.key));
  const next = NEXT[metric];
  const group = lifecycles(next.filter);
  return {
    metric, now, before, total: { now: impact(d, now)[metric], before: impact(d, before)[metric] }, customers: { now: people.now.length, before: people.before.length },
    horizon: pair(HORIZON, horizon(d, now, keys("now")), horizon(d, before, keys("before"))), series,
    campaigns: [...lines.values()].sort((a, b) => b.now.customers - a.now.customers || b.before.customers - a.before.customers).slice(0, 50),
    next: { name: next.name, why: next.why, customers: group.customers, share: group.total ? group.customers / group.total : 0, conditions: group.segment! },
  };
}

// ----------------------------------------------------- product opportunities
export const LEVELS = ["gem", "marginal", "average", "below", "poor"] as const;
export type Level = (typeof LEVELS)[number];
export interface Opportunity { sku: string; name: string; viewers: number; sold: number; visibility: number; sales: number; level: Level; rank: number }

/** Products that sell better, or worse, than the number of people who see them would suggest. */
export function opportunities(days = 90): Opportunity[] {
  const since = new Date(Date.now() - days * DAY).toISOString();
  const products = all<{ sku: string; name: string }>("SELECT sku, name FROM products WHERE active = 1 ORDER BY name");
  const viewers = new Map(all<{ sku: string; n: number }>("SELECT json_extract(attributes, '$.sku') sku, COUNT(DISTINCT user_id) n FROM events WHERE type = 'event' AND name = 'product_view' AND ts >= ? GROUP BY sku", since).map((r) => [r.sku, r.n]));
  const sold = new Map(all<{ sku: string; n: number }>("SELECT json_extract(attributes, '$.sku') sku, COUNT(*) n FROM events WHERE type = 'event' AND name = 'purchase' AND ts >= ? GROUP BY sku", since).map((r) => [r.sku, r.n]));
  for (const o of all<{ lines: { sku: string; quantity: number }[] }>("SELECT lines FROM orders WHERE status IN ('confirmed','shipped') AND created_at >= ?", since)) for (const l of o.lines) sold.set(l.sku, (sold.get(l.sku) ?? 0) + l.quantity);
  const score = (m: Map<string, number>, sku: string): number => {
    const v = m.get(sku) ?? 0;
    const rest = products.filter((p) => p.sku !== sku).map((p) => m.get(p.sku) ?? 0);
    return rest.length ? Math.round((rest.reduce((s, x) => s + (x < v ? 1 : x === v ? 0.5 : 0), 0) / rest.length) * 100) : 50;
  };
  return products
    .map((p) => ({ ...p, viewers: viewers.get(p.sku) ?? 0, sold: sold.get(p.sku) ?? 0, visibility: score(viewers, p.sku), sales: score(sold, p.sku) }))
    .sort((a, b) => b.sales - b.visibility - (a.sales - a.visibility) || a.name.localeCompare(b.name))
    .map((p, i) => { const gap = p.sales - p.visibility; return { ...p, rank: i + 1, level: gap >= 50 ? "gem" : gap >= 20 ? "marginal" : gap > -20 ? "average" : gap > -50 ? "below" : "poor" }; });
}
