// Self-service analytics: funnels, retention, paths and segments over raw visitor events.
import { all } from "@vireo/db";

/** Attributes a report can be split by. Kept to a list because the name goes into a JSON path. */
export const DIMENSIONS = ["device", "country", "plan", "source", "returning"] as const;
export type Dimension = (typeof DIMENSIONS)[number];
export const isDimension = (v: unknown): v is Dimension => (DIMENSIONS as readonly unknown[]).includes(v);

const DAY = 86400000;
const since = (days: number): string => new Date(Date.now() - days * DAY).toISOString();
const MAX_EVENTS = 400_000;

export interface FunnelStep { event: string; users: number; fromStart: number; fromPrevious: number; medianMinutes: number | null }
export interface FunnelGroup { group: string; steps: FunnelStep[] }

/** How many visitors did the steps in this order, each within `hours` of starting. */
export function funnel(steps: string[], { days = 30, hours = 24 * 7, by }: { days?: number; hours?: number; by?: Dimension } = {}): FunnelGroup[] {
  const rows = all<{ u: string; name: string; ts: string; g: string | null }>(
    `SELECT user_id u, name, ts, ${by ? `json_extract(attributes, '$.${by}')` : "NULL"} g FROM events
     WHERE type = 'event' AND ts >= ? AND name IN (${steps.map(() => "?").join(",")}) ORDER BY user_id, ts, id LIMIT ${MAX_EVENTS}`,
    since(days), ...steps,
  );
  const groups = new Map<string, { reached: number[]; waits: number[][] }>();
  const finish = (events: typeof rows): void => {
    // Try every possible start and keep the attempt that got furthest.
    let best: { times: number[]; group: string } | null = null;
    events.forEach((e, i) => {
      if (e.name !== steps[0] || best?.times.length === steps.length) return;
      const times = [Date.parse(e.ts)];
      for (let j = i + 1; j < events.length && times.length < steps.length; j++) {
        const t = Date.parse(events[j]!.ts);
        if (t - times[0]! > hours * 3600_000) break;
        if (events[j]!.name === steps[times.length]) times.push(t);
      }
      if (!best || times.length > best.times.length) best = { times, group: String(e.g ?? "unknown") };
    });
    if (!best) return;
    const { times, group } = best as { times: number[]; group: string };
    const key = by ? group : "Everyone";
    const g = groups.get(key) ?? { reached: steps.map(() => 0), waits: steps.map(() => []) };
    times.forEach((t, k) => {
      g.reached[k]!++;
      if (k > 0) g.waits[k]!.push(t - times[k - 1]!);
    });
    groups.set(key, g);
  };
  for (let i = 0; i < rows.length; ) {
    let j = i;
    while (j < rows.length && rows[j]!.u === rows[i]!.u) j++;
    finish(rows.slice(i, j));
    i = j;
  }
  const median = (x: number[]): number | null => (x.length ? Math.round(x.sort((a, b) => a - b)[Math.floor(x.length / 2)]! / 6000) / 10 : null);
  if (!groups.size) groups.set("Everyone", { reached: steps.map(() => 0), waits: steps.map(() => []) });
  return [...groups]
    .sort((a, b) => b[1].reached[0]! - a[1].reached[0]!)
    .slice(0, 8)
    .map(([group, g]) => ({
      group,
      steps: steps.map((event, k) => ({ event, users: g.reached[k]!, fromStart: g.reached[0] ? g.reached[k]! / g.reached[0] : 0, fromPrevious: k === 0 ? (g.reached[0] ? 1 : 0) : g.reached[k - 1] ? g.reached[k]! / g.reached[k - 1]! : 0, medianMinutes: median(g.waits[k]!) })),
    }));
}

export interface Cohort { week: string; users: number; back: (number | null)[] }

/** Of the visitors first seen in a week, how many came back (or did `event`) in each later week. Null = that week is not over yet or lies ahead. */
export function retention({ weeks = 6, event }: { weeks?: number; event?: string } = {}): Cohort[] {
  const today = Math.floor(Date.now() / DAY);
  const monday = today - ((today + 3) % 7);
  const first = monday - (weeks - 1) * 7;
  const rows = all<{ c: number; w: number; n: number }>(
    `WITH f AS (SELECT user_id, MIN(ts) t FROM events WHERE type = 'event' GROUP BY user_id),
       d AS (SELECT user_id, CAST((julianday(date(t)) - 2440587.5 - ?) / 7 AS INTEGER) c FROM f WHERE t >= ?)
     SELECT d.c, CAST((julianday(date(e.ts)) - 2440587.5 - ?) / 7 AS INTEGER) w, COUNT(DISTINCT e.user_id) n
     FROM events e JOIN d ON d.user_id = e.user_id WHERE e.type = 'event' AND (? = '' OR e.name = ?) GROUP BY d.c, w`,
    first, new Date(first * DAY).toISOString(), first, event ?? "", event ?? "",
  );
  const sizes = all<{ c: number; n: number }>(
    `SELECT CAST((julianday(date(t)) - 2440587.5 - ?) / 7 AS INTEGER) c, COUNT(*) n FROM (SELECT MIN(ts) t FROM events WHERE type = 'event' GROUP BY user_id) WHERE t >= ? GROUP BY c`,
    first, new Date(first * DAY).toISOString(),
  );
  return Array.from({ length: weeks }, (_, c) => {
    const users = sizes.find((s) => s.c === c)?.n ?? 0;
    return { week: new Date((first + c * 7) * DAY).toISOString().slice(0, 10), users, back: Array.from({ length: weeks }, (_, k) => (c + k >= weeks || !users ? null : (rows.find((r) => r.c === c && r.w === c + k)?.n ?? 0) / users)) };
  });
}

export interface PathStep { from: string; to: string; users: number }

/** What visitors do next, step by step, after `start`. Repeats of the same event count once. */
export function paths({ start = "pageview", days = 30, depth = 4 }: { start?: string; days?: number; depth?: number } = {}): { users: number; levels: PathStep[][] } {
  const rows = all<{ u: string; name: string }>(`SELECT user_id u, name FROM events WHERE type = 'event' AND ts >= ? ORDER BY user_id, ts, id LIMIT ${MAX_EVENTS}`, since(days));
  const levels: Map<string, number>[] = Array.from({ length: depth }, () => new Map());
  let users = 0;
  for (let i = 0; i < rows.length; ) {
    const seq: string[] = [];
    const u = rows[i]!.u;
    for (; i < rows.length && rows[i]!.u === u; i++) {
      const name = rows[i]!.name;
      if (!seq.length ? name === start : name !== seq.at(-1)) seq.push(name);
    }
    if (!seq.length) continue;
    users++;
    for (let k = 0; k < depth && k < seq.length; k++) {
      const step = `${seq[k]}\u0000${seq[k + 1] ?? "(left)"}`;
      levels[k]!.set(step, (levels[k]!.get(step) ?? 0) + 1);
    }
  }
  return {
    users,
    levels: levels.map((m) => [...m].map(([s, n]) => { const [from, to] = s.split("\u0000") as [string, string]; return { from, to, users: n }; }).sort((a, b) => b.users - a.users).slice(0, 8)).filter((l) => l.length),
  };
}

export interface SegmentRow { group: string; users: number; did: number; rate: number; value: number }

/** Compare groups of visitors on one event. */
export function segments({ event, by, days = 30 }: { event: string; by: Dimension; days?: number }): SegmentRow[] {
  return all<{ g: string; users: number; did: number; value: number }>(
    `SELECT json_extract(attributes, '$.${by}') g, COUNT(DISTINCT user_id) users, COUNT(DISTINCT CASE WHEN name = ? THEN user_id END) did, COALESCE(SUM(CASE WHEN name = ? THEN value END), 0) value
     FROM events WHERE type = 'event' AND ts >= ? AND g IS NOT NULL GROUP BY g ORDER BY users DESC LIMIT 20`,
    event, event, since(days),
  ).map((r) => ({ group: String(r.g), users: r.users, did: r.did, rate: r.users ? r.did / r.users : 0, value: Math.round(r.value) }));
}

/** Event names seen lately, most common first. */
export const eventNames = (): string[] => all<{ name: string }>("SELECT name FROM events WHERE type = 'event' AND ts >= ? GROUP BY name ORDER BY COUNT(*) DESC LIMIT 100", since(90)).map((r) => r.name);

/** Yesterday against the average of the 7 days before it. Null when there is too little history to judge. */
export function dayChange(event: string): { day: string; value: number; typical: number; change: number } | null {
  const day = new Date(Date.now() - DAY).toISOString().slice(0, 10);
  const from = new Date(Date.now() - 8 * DAY).toISOString().slice(0, 10);
  const rows = all<{ d: string; n: number }>("SELECT substr(ts,1,10) d, COUNT(*) n FROM events WHERE type = 'event' AND name = ? AND ts >= ? AND ts < ? GROUP BY d", event, from, new Date().toISOString().slice(0, 10));
  const before = rows.filter((r) => r.d !== day);
  if (before.length < 3) return null;
  const typical = before.reduce((s, r) => s + r.n, 0) / 7;
  const value = rows.find((r) => r.d === day)?.n ?? 0;
  return { day, value, typical: Math.round(typical * 10) / 10, change: (value - typical) / typical };
}
