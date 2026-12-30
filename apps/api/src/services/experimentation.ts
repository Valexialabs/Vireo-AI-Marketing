// Rules for tests and rollouts that run by themselves: exclusive groups, page edits,
// bandits that move traffic, planned rollouts and automatic rollback.
import { all, get, logActivity, run } from "@vireo/db";
import type { Autopilot, ExperimentRow, FlagRow, PageChange } from "@vireo/db";
import { banditWeights, compareSequential, conversionEvidence } from "@vireo/core";
import { sampleRatioCheck } from "@vireo/ai";
import { experimentResults, flagImpact } from "@vireo/engine";
import { HttpError, bad, percent, safeLink, slugify } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";

const KINDS: readonly PageChange["kind"][] = ["text", "hide", "color", "background", "image", "link"];

/** Page edits run on customers' websites, so nothing that could run a script gets through. */
function cleanCard(value: unknown): string {
  let v: Body;
  try {
    v = JSON.parse(String(value)) as Body;
  } catch {
    throw bad("The card has no settings");
  }
  const text = (k: string, max: number): string => String(v?.[k] ?? "").trim().slice(0, max);
  const colour = (k: string, name: string): string => {
    const c = text(k, 9);
    if (c && !/^#[0-9a-f]{3,8}$/i.test(c)) throw bad(`${name}: "${c}" is not a colour`);
    return c;
  };
  if (!text("headline", 160)) throw bad("Write a headline for the card");
  const url = text("url", 2000);
  if (url && !safeLink(url)) throw bad("The card's link must start with https:// or /");
  return JSON.stringify({ headline: text("headline", 160), body: text("body", 600), button: text("button", 60), url, side: v.side === "left" ? "left" : "right", after: String(percent(v.after, 0)), background: colour("background", "Card colour"), color: colour("color", "Text colour"), button_color: colour("button_color", "Button colour") });
}
export function cleanChanges(input: unknown): PageChange[] {
  if (!Array.isArray(input)) return [];
  if (input.length > 50) throw bad("A variation can have up to 50 page edits");
  return input.map((c: Body) => {
    if (c?.kind === "card") return { selector: "body", kind: "card", value: cleanCard(c.value) };
    const selector = String(c?.selector ?? "").trim().slice(0, 400);
    if (!selector) throw bad("Every page edit needs an element");
    if (!KINDS.includes(c.kind)) throw bad("Unknown page edit");
    let value = String(c.value ?? "").trim().slice(0, 2000);
    if (c.kind === "hide") value = "";
    if (c.kind === "image" || c.kind === "link") {
      const link = safeLink(value);
      if (!link) throw bad("Links and images must start with https:// or /");
      value = link;
    }
    if ((c.kind === "color" || c.kind === "background") && !/^(#[0-9a-f]{3,8}|[a-z]{3,30}|(rgb|hsl)a?\([\d\s.,%/]+\))$/i.test(value)) throw bad(`"${value}" is not a colour`);
    return { selector, kind: c.kind, value };
  });
}

/** Where a split-URL test sends visitors. Only the same website: elsewhere we would lose track of who they are. */
export function cleanRedirect(value: unknown): string {
  const to = String(value ?? "").trim();
  if (!to) return "";
  if (!to.startsWith("/") || !safeLink(to)) throw bad("The other page must be on the same website and start with /, for example /pricing-new");
  return to;
}

export function cleanAutopilot(b: Body | null | undefined): Autopilot | null {
  if (!b || typeof b !== "object") return null;
  const event = slugify(b.guard?.event);
  return {
    min_visitors: percent(b.min_visitors, 500, 100, 1_000_000), min_days: percent(b.min_days, 7, 1, 90), rollout: b.rollout === true,
    guard: event ? { event, max_drop: percent(b.guard.max_drop, 5, 0, 90) } : null,
  };
}

/** Find room for a test in an exclusive group. Finished tests give their slice back. */
export function groupSlice(group: string, size: number, ownId = 0): number {
  const taken = all<Pick<ExperimentRow, "name" | "group_from" | "group_size">>("SELECT name, group_from, group_size FROM experiments WHERE group_name = ? AND status != 'concluded' AND id != ? ORDER BY group_from", group, ownId);
  let from = 0;
  for (const t of taken) {
    if (t.group_from - from >= size) return from;
    from = Math.max(from, t.group_from + t.group_size);
  }
  if (100 - from >= size) return from;
  const used = taken.reduce((s, t) => s + t.group_size, 0);
  throw new HttpError(409, `Group "${group}" has ${100 - used}% free, but not ${size}% in one piece. Use a smaller share or finish another test in it.`);
}

/** Give each option of every running bandit the share of traffic it has earned. */
export function rebalanceBandits(): void {
  for (const exp of all<ExperimentRow>("SELECT * FROM experiments WHERE status = 'running' AND mode = 'bandit'")) rebalance(exp);
}
export function rebalance(exp: ExperimentRow): ExperimentRow {
  const primary = experimentResults(exp).metrics[0];
  // Too little data would only move traffic around at random.
  if (!primary || primary.variations.reduce((s, v) => s + v.visitors, 0) < 100) return exp;
  const weights = banditWeights(primary.variations);
  const variations = exp.variations.map((v, i) => ({ ...v, weight: weights[i]! }));
  if (variations.some((v, i) => Math.abs(v.weight - exp.variations[i]!.weight) >= 1)) run("UPDATE experiments SET variations = ? WHERE id = ?", JSON.stringify(variations), exp.id);
  return { ...exp, variations };
}

const ALPHA = 0.05;
const DAY = 86400000;
/**
 * Run tests that finish by themselves: take out versions that hurt the number to protect or
 * clearly lose, and end the test when one clearly wins. Uses the always-valid test, because
 * this looks every few minutes, and asks for more evidence the more versions there are.
 */
export function runAutopilot(now = Date.now()): void {
  for (const exp of all<ExperimentRow>("SELECT * FROM experiments WHERE status = 'running' AND mode != 'bandit' AND autopilot != 'null'")) {
    const rules = exp.autopilot;
    const metrics = experimentResults(exp).metrics;
    const primary = metrics.find((m) => m.primary) ?? metrics[0];
    if (!rules || !primary) continue;
    const alpha = ALPHA / (exp.variations.length - 1);
    const against = (event: string | undefined, key: string) => {
      const rows = metrics.find((m) => m.event === event)?.variations;
      const [base, v] = [rows?.[0], rows?.find((r) => r.key === key)];
      return base && v ? { base, v, result: compareSequential(base, v, alpha) } : null;
    };
    const stop = new Map<string, string>();
    for (const x of exp.variations.slice(1)) {
      const g = !x.stopped && rules.guard ? against(rules.guard.event, x.key) : null;
      if (!g || !rules.guard) continue;
      const drop = -(g.result.uplift ?? 0);
      // With almost no conversions left the usual test can't answer, and that is the worst case of all.
      const sure = g.result.significant || (g.v.conversions < 5 && conversionEvidence(g.base, g.v) >= 1 / alpha);
      if (sure && drop > 0 && drop >= rules.guard.max_drop / 100) stop.set(x.key, `"${rules.guard.event}" fell ${Math.round(drop * 100)}%`);
    }
    // Uneven groups mean something is wrong with the set-up, so the result can't be trusted.
    const trusted = !sampleRatioCheck(exp).mismatch;
    const enough = (n: number): boolean => n >= rules.min_visitors;
    let winner: { key: string; uplift: number } | null = null;
    for (const x of trusted ? exp.variations.slice(1) : []) {
      const p = x.stopped || stop.has(x.key) ? null : against(primary.event, x.key);
      if (!p?.result.significant || !enough(p.base.visitors) || !enough(p.v.visitors)) continue;
      const uplift = p.result.uplift ?? 0;
      if (uplift < 0) stop.set(x.key, `"${primary.name}" was ${Math.round(-uplift * 100)}% lower`);
      else if (uplift > (winner?.uplift ?? 0)) winner = { key: x.key, uplift };
    }
    const variations = exp.variations.map((v) => (stop.has(v.key) ? { ...v, stopped: stop.get(v.key)! } : v));
    if (stop.size) {
      run("UPDATE experiments SET variations = ? WHERE id = ?", JSON.stringify(variations), exp.id);
      for (const [key, why] of stop) logActivity("experiment", `Autopilot stopped "${exp.variations.find((v) => v.key === key)?.name}" in "${exp.name}": ${why}`);
    }
    const finish = (key: string, rollout: boolean, why: string): void => {
      run("UPDATE experiments SET status = 'concluded', ended_at = datetime('now'), winner = ?, rollout = ? WHERE id = ?", key, rollout ? 1 : 0, exp.id);
      logActivity("experiment", `Autopilot concluded "${exp.name}": ${why}`);
    };
    const started = Date.parse(exp.started_at?.includes("T") ? exp.started_at : `${exp.started_at?.replace(" ", "T")}Z`);
    if (variations.slice(1).every((v) => v.stopped)) finish(exp.variations[0]!.key, false, "the current version stays");
    else if (winner && now - started >= rules.min_days * DAY) finish(winner.key, rules.rollout, `${exp.variations.find((v) => v.key === winner!.key)?.name} wins with +${Math.round(winner.uplift * 100)}%${rules.rollout ? ", now shown to everyone" : ""}`);
  }
}

/** Carry out planned rollouts whose time has come. */
export function applyRolloutPlans(now = new Date()): void {
  for (const f of all<FlagRow>("SELECT * FROM flags WHERE archived = 0 AND schedule != '[]'")) {
    const due = f.schedule.filter((s) => new Date(s.at) <= now);
    const step = due.at(-1);
    if (!step) continue;
    const environments = { ...f.environments, production: { rules: [], ...f.environments.production, enabled: step.rollout > 0, rollout: step.rollout } };
    run("UPDATE flags SET environments = ?, schedule = ?, updated_at = datetime('now') WHERE id = ?", JSON.stringify(environments), JSON.stringify(f.schedule.filter((s) => !due.includes(s))), f.id);
    logActivity("flag", `Flag "${f.name}" moved to ${step.rollout}% in production, as planned`);
  }
}

/**
 * Switch a feature off when it clearly hurts the number it must protect. Uses the
 * always-valid test, because this looks at the data every few minutes.
 */
export function checkGuardrails(): void {
  for (const f of all<FlagRow>("SELECT * FROM flags WHERE archived = 0 AND guardrail != 'null'")) {
    const prod = f.environments.production;
    if (!f.guardrail || !prod?.enabled) continue;
    const { event, max_drop } = f.guardrail;
    const m = flagImpact(f.key, compareSequential).metrics.find((x) => x.event === event);
    if (!m?.result.significant || (m.result.uplift ?? 0) > -max_drop / 100) continue;
    run("UPDATE flags SET environments = ?, schedule = '[]', updated_at = datetime('now') WHERE id = ?", JSON.stringify({ ...f.environments, production: { ...prod, enabled: false } }), f.id);
    logActivity("flag", `Flag "${f.name}" switched OFF in production: "${event}" fell ${Math.round(-m.result.uplift! * 100)}% for people who had it`);
  }
}

const STALE_DAYS = 30;
/** Why a flag can probably be removed from the code, or null. */
export function staleReason(f: FlagRow): string | null {
  const age = (Date.now() - Date.parse(`${f.updated_at.replace(" ", "T")}Z`)) / 86400000;
  const prod = f.environments.production;
  if (f.archived || age < STALE_DAYS || f.schedule.length) return null;
  if (!prod?.enabled) return `Off for ${Math.floor(age)} days`;
  return prod.rollout === 100 && !prod.rules.length ? `On for everyone for ${Math.floor(age)} days` : null;
}
export const findExperiment = (id: number): ExperimentRow | undefined => get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id);
