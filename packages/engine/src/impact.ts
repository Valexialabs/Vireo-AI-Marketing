// Did it help? Compares groups of visitors for feature rollouts and for tests
// measured with the company's own (warehouse) data.
import { all, db, run } from "@vireo/db";
import type { ExperimentRow, WarehouseMetricRow } from "@vireo/db";
import { compare, compareMeans } from "@vireo/core";
import type { Comparison } from "@vireo/core";
import type { Decision } from "./decide.ts";

/** Remember the first time a visitor was put in the "shown" or the "not shown" group of a rollout or holdback. */
export function recordExposure(key: string, userId: string, shown: boolean): void {
  run(
    `INSERT INTO flag_exposures (flag_key, user_id, enabled) VALUES (?,?,?)
     ON CONFLICT(flag_key, user_id) DO UPDATE SET mixed = 1 WHERE enabled != excluded.enabled AND mixed = 0`,
    key, userId, shown ? 1 : 0,
  );
}

/**
 * Remember who got a partly rolled out flag. Only visitors placed by the percentage count:
 * people matched by a targeting rule were not picked at random, so comparing them would mislead.
 */
export function recordFlagExposures(userId: string, flags: Decision["flags"]): void {
  for (const [key, f] of Object.entries(flags)) {
    if (f.split) recordExposure(key, userId, f.enabled);
  }
}

export interface FlagImpact {
  on: number;
  off: number;
  metrics: { event: string; on: number; off: number; result: Comparison }[];
}

/** What visitors did after they met the flag: feature on compared with feature off. Pass compareSequential when checking again and again. */
export function flagImpact(key: string, judge: typeof compare = compare): FlagImpact {
  const seen = db.prepare("SELECT enabled, COUNT(*) n FROM flag_exposures WHERE flag_key = ? AND mixed = 0 GROUP BY enabled").all(key) as { enabled: number; n: number }[];
  const visitors = (e: number): number => seen.find((r) => r.enabled === e)?.n ?? 0;
  const [on, off] = [visitors(1), visitors(0)];
  const rows = db
    .prepare(
      `SELECT e.name, x.enabled, COUNT(DISTINCT x.user_id) n FROM flag_exposures x
       JOIN events e ON e.user_id = x.user_id AND e.type = 'event' AND e.ts >= x.first_seen
       WHERE x.flag_key = ? AND x.mixed = 0 AND e.name != 'pageview' AND e.name NOT LIKE 'message_%' GROUP BY e.name, x.enabled`,
    )
    .all(key) as { name: string; enabled: number; n: number }[];
  const metrics = [...new Set(rows.map((r) => r.name))].map((event) => {
    const did = (e: number): number => rows.find((r) => r.name === event && r.enabled === e)?.n ?? 0;
    return { event, on: did(1), off: did(0), result: judge({ visitors: off, conversions: did(0) }, { visitors: on, conversions: did(1) }) };
  });
  return { on, off, metrics: metrics.sort((a, b) => b.on + b.off - (a.on + a.off)).slice(0, 8) };
}

export interface WarehouseVariation extends Comparison {
  key: string;
  name: string;
  visitors: number;
  /** Visitors with at least one matching row. */
  matched: number;
  total: number;
}

/**
 * Judge an experiment by a metric from the company's own data. Rows dated before the visitor
 * joined the test are ignored; undated rows count.
 */
export function warehouseResults(exp: ExperimentRow, metric: WarehouseMetricRow): WarehouseVariation[] {
  // One line per visitor in the test, with their warehouse total (0 when they have no row).
  const rows = all<{ v: string; n: number; matched: number; total: number; squares: number }>(
    `WITH joined AS (
       SELECT user_id, variation_key v, MIN(ts) t FROM events WHERE experiment_key = ? AND type = 'impression' GROUP BY user_id
     ), per_user AS (
       SELECT j.v, COUNT(w.user_id) hits, COALESCE(SUM(w.value), 0) amount
       FROM joined j LEFT JOIN warehouse_rows w ON w.metric_id = ? AND w.user_id = j.user_id AND (w.ts IS NULL OR w.ts >= j.t)
       GROUP BY j.user_id
     )
     SELECT v, COUNT(*) n, SUM(hits > 0) matched, SUM(amount) total, SUM(amount * amount) squares FROM per_user GROUP BY v`,
    exp.key, metric.id,
  );
  const groups = exp.variations.map((v) => ({ key: v.key, name: v.name, ...(rows.find((r) => r.v === v.key) ?? { n: 0, matched: 0, total: 0, squares: 0 }) }));
  const base = groups[0];
  return groups.map((g) => ({
    key: g.key,
    name: g.name,
    visitors: g.n,
    matched: g.matched,
    total: g.total,
    ...(metric.kind === "conversion"
      ? compare({ visitors: base!.n, conversions: base!.matched }, { visitors: g.n, conversions: g.matched })
      : compareMeans({ n: base!.n, sum: base!.total, squares: base!.squares }, { n: g.n, sum: g.total, squares: g.squares })),
    ...(g === base ? { uplift: null, pValue: null, confidence: null, probabilityToBeat: null, ciLow: null, ciHigh: null, significant: false } : {}),
  }));
}

export interface ExperienceResult { key: string; visitors: number; reached: number; result: Comparison | null }
/** How each version of a personalized experience did against the people held back, or against the first version when nobody is. */
export function experienceResults(campaignKey: string, audienceId: number, versions: string[], goal: string): ExperienceResult[] {
  const place = `campaign:${campaignKey}/${audienceId}/`;
  const rows = ["holdback", ...versions].map((key) => {
    const r = db.prepare(`SELECT COUNT(*) n, SUM(EXISTS (SELECT 1 FROM events e WHERE e.user_id = x.user_id AND e.type = 'event' AND e.name = ? AND e.ts >= x.first_seen)) did FROM flag_exposures x WHERE x.flag_key = ?`).get(goal, place + key) as { n: number; did: number | null };
    return { key, visitors: r.n, reached: r.did ?? 0 };
  });
  const base = rows[0]!.visitors ? rows[0]! : rows[1];
  return rows.map((r) => ({ ...r, result: !base || r === base || !r.visitors || !base.visitors ? null : compare({ visitors: base.visitors, conversions: base.reached }, { visitors: r.visitors, conversions: r.reached }) }));
}
