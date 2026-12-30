// Experiments: CRUD, lifecycle, simulator and CSV export.
import express from "express";
import { all, get, run, tx, logActivity } from "@vireo/db";
import type { AudienceRow, ExperimentMode, ExperimentRow, Metric, Variation } from "@vireo/db";
import { cleanAutopilot, cleanChanges, cleanRedirect, groupSlice, rebalance } from "../services/experimentation.ts";
import { bad, notFound, wrap, KEY_RE, slugify, audienceMap, percent, queryString } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { experimentResults, experimentSummaryRow, moneyResults, simulate, listEventsForExport } from "@vireo/engine";
import { sampleRatioCheck, segmentBreakdown } from "@vireo/ai";
import { idParam as id } from "../lib/http.ts";

export const router = express.Router();

function validateExperiment(b: Body, existing?: ExperimentRow) {
  const name = b.name?.trim() || existing?.name;
  if (!name) throw bad("Experiment name is required");
  const key = existing ? existing.key : (b.key?.trim() || slugify(name));
  if (!KEY_RE.test(key)) throw bad("Key must be 2-64 lowercase letters, numbers, - or _");
  const variations: Variation[] = (b.variations || existing?.variations || []).map((v: Body, i: number) => ({
    key: slugify(v.key || v.name) || `v${i}`,
    name: v.name?.trim() || (i === 0 ? "Control" : `Variation ${i}`),
    weight: Math.max(0, Number(v.weight ?? 50)),
    payload: v.payload && typeof v.payload === "object" ? v.payload : {},
    ...(v.changes?.length ? { changes: cleanChanges(v.changes) } : {}),
    ...(v.combo && typeof v.combo === "object" ? { combo: Object.fromEntries(Object.entries(v.combo).slice(0, 6).map(([k, o]) => [String(k).slice(0, 40), String(o).slice(0, 80)])) } : {}),
  })).map((v: Variation, i: number) => {
    const redirect = i ? cleanRedirect((b.variations ?? existing?.variations)?.[i]?.redirect) : "";
    // Only autopilot stops a version; a form can't, and can't undo it either.
    const stopped = existing?.variations.find((x) => x.key === v.key)?.stopped;
    return { ...v, ...(redirect ? { redirect } : {}), ...(stopped ? { stopped } : {}) };
  });
  const mode: ExperimentMode = ["ab", "bandit", "multivariate"].includes(b.mode) ? b.mode : (existing?.mode ?? "ab");
  const stats: ExperimentRow["stats"] = ["fixed", "sequential"].includes(b.stats) ? b.stats : (existing?.stats ?? "sequential");
  if (variations.length > 32) throw bad("Use up to 32 variations. Take out a part or an option.");
  if (mode === "multivariate") {
    const parts = (v: Variation): string => Object.keys(v.combo ?? {}).sort().join("|");
    if (!parts(variations[0] ?? { key: "", name: "", weight: 0 }) || variations.some((v) => parts(v) !== parts(variations[0]!))) throw bad("Give every combination the same parts");
  }
  if (variations.some((v) => v.changes?.length) && !String(b.page_url ?? existing?.page_url ?? "").trim()) throw bad("Page edits need a page address, for example /pricing");
  if (variations.some((v) => v.redirect) && !String(b.page_url ?? existing?.page_url ?? "").replace(/\*/g, "").trim()) throw bad("To send visitors to another page, first fill in the page they come from, for example /pricing");
  const group = slugify(b.group_name ?? existing?.group_name ?? "");
  const groupSize = group ? percent(b.group_size, existing?.group_size ?? 50, 1) : 100;
  if (variations.length < 2) throw bad("An experiment needs at least two variations (control + one)");
  if (new Set(variations.map((v) => v.key)).size !== variations.length) throw bad("Variation keys must be unique");
  const metrics: Metric[] = (b.metrics || existing?.metrics || []).map((m: Body, i: number) => ({
    event: slugify(m.event),
    name: m.name?.trim() || m.event,
    primary: i === 0,
  })).filter((m: Metric) => m.event);
  if (!metrics.length) throw bad("Add at least one metric (the first one is primary)");
  const autopilot = cleanAutopilot(b.autopilot === undefined ? existing?.autopilot : b.autopilot);
  if (autopilot && mode === "bandit") throw bad("Auto-optimize already moves visitors by itself. Turn autopilot off or choose an A/B test.");
  if (autopilot && stats !== "sequential") throw bad("Autopilot checks all the time, so results must be valid at any time. Change that under Advanced.");
  // The number to protect has to be counted too.
  if (autopilot?.guard && !metrics.some((m) => m.event === autopilot.guard!.event)) metrics.push({ event: autopilot.guard.event, name: autopilot.guard.event, primary: false });
  const traffic = Math.min(100, Math.max(0, Number(b.traffic_allocation ?? existing?.traffic_allocation ?? 100)));
  const audienceId = b.audience_id ? Number(b.audience_id) : null;
  const same = existing && existing.group_name === group && existing.group_size === groupSize;
  const groupFrom = !group ? 0 : same ? existing.group_from : groupSlice(group, groupSize, existing?.id);
  return { key, name, hypothesis: b.hypothesis ?? existing?.hypothesis ?? "", page_url: String(b.page_url ?? existing?.page_url ?? "").trim(), traffic, audienceId, variations, metrics, mode, stats, group, groupFrom, groupSize, autopilot };
}

router.get(
  "/experiments",
  wrap((req, res) => {
    const rows = all<ExperimentRow>("SELECT * FROM experiments ORDER BY id DESC").map((e) => ({ ...e, summary: experimentSummaryRow(e) }));
    res.json(rows);
  }),
);
router.get(
  "/experiments/:id",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    const audience = e.audience_id ? get<AudienceRow>("SELECT * FROM audiences WHERE id = ?", e.audience_id) : null;
    res.json({ ...e, audience, results: experimentResults(e), money: moneyResults(e), uneven: e.mode !== "bandit" && sampleRatioCheck(e).mismatch });
  }),
);
/** How each version did for one kind of visitor, for example per device. */
router.get(
  "/experiments/:id/segments",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    // Facts with a handful of values; a cart total or an id would give a group per visitor.
    const attributes = all<{ key: string }>(
      `SELECT j.key key FROM (SELECT attributes FROM events WHERE experiment_key = ? AND type = 'impression' ORDER BY id DESC LIMIT 5000) e, json_each(e.attributes) j
       WHERE j.type IN ('text','integer','true','false') GROUP BY j.key HAVING COUNT(DISTINCT j.value) BETWEEN 2 AND 20 ORDER BY j.key`, e.key,
    ).map((r) => r.key).filter((k) => /^[a-z][a-z0-9_]{0,40}$/.test(k));
    const asked = queryString(req.query.by);
    const by = asked && attributes.includes(asked) ? asked : attributes.includes("device") ? "device" : attributes[0];
    res.json({ attributes, by: by ?? null, segments: by ? segmentBreakdown(e, by).segments.slice(0, 12) : [] });
  }),
);
router.post(
  "/experiments",
  wrap((req, res) => {
    const x = validateExperiment(req.body);
    if (get("SELECT id FROM experiments WHERE key = ?", x.key)) throw bad(`An experiment with key "${x.key}" already exists`);
    const r = run(
      "INSERT INTO experiments (key, name, hypothesis, page_url, traffic_allocation, audience_id, variations, metrics, mode, stats, group_name, group_from, group_size, autopilot) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      x.key, x.name, x.hypothesis, x.page_url, x.traffic, x.audienceId, JSON.stringify(x.variations), JSON.stringify(x.metrics), x.mode, x.stats, x.group, x.groupFrom, x.groupSize, JSON.stringify(x.autopilot),
    );
    logActivity("experiment", `Experiment "${x.name}" created`);
    res.status(201).json(get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", r.lastInsertRowid));
  }),
);
router.put(
  "/experiments/:id",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    const x = validateExperiment(req.body, e);
    if (e.status === "running" && JSON.stringify(x.variations.map((v) => v.key)) !== JSON.stringify(e.variations.map((v) => v.key))) {
      throw bad("Pause the experiment before adding or removing variations");
    }
    // Changing who takes part, or how, halfway would mix two different tests in one result.
    if (e.status === "running" && (x.mode !== e.mode || x.group !== e.group_name || x.groupSize !== e.group_size)) throw bad("Pause the experiment before changing its type or its group");
    if (e.status === "running" && e.mode === "bandit") x.variations.forEach((v, i) => (v.weight = e.variations[i]!.weight));
    run(
      "UPDATE experiments SET name=?, hypothesis=?, page_url=?, traffic_allocation=?, audience_id=?, variations=?, metrics=?, mode=?, stats=?, group_name=?, group_from=?, group_size=?, autopilot=? WHERE id=?",
      x.name, x.hypothesis, x.page_url, x.traffic, x.audienceId, JSON.stringify(x.variations), JSON.stringify(x.metrics), x.mode, x.stats, x.group, x.groupFrom, x.groupSize, JSON.stringify(x.autopilot), e.id,
    );
    res.json(get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", e.id));
  }),
);
router.post(
  "/experiments/:id/status",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    const { status, winner } = req.body;
    const allowed: Record<string, string[]> = { draft: ["running"], running: ["paused", "concluded"], paused: ["running", "concluded"], concluded: ["running"] };
    if (!allowed[e.status]?.includes(status)) throw bad(`Cannot move from ${e.status} to ${status}`);
    if (winner && !e.variations.some((v) => v.key === winner)) throw bad("Unknown winning variation");
    // A finished test gave its place in the group away; it needs a free one to start again.
    if (e.status === "concluded" && e.group_name) run("UPDATE experiments SET group_from = ? WHERE id = ?", groupSlice(e.group_name, e.group_size, e.id), e.id);
    run(
      `UPDATE experiments SET status=?, started_at=COALESCE(started_at, CASE WHEN ?='running' THEN datetime('now') END),
         ended_at=CASE WHEN ?='concluded' THEN datetime('now') ELSE NULL END, winner=CASE WHEN ?='concluded' THEN ? ELSE winner END WHERE id=?`,
      status, status, status, status, winner || null, e.id,
    );
    // Showing the winner to everyone only makes sense for a new version; the current one is what people see anyway.
    const rollout = status === "concluded" && !!winner && winner !== e.variations[0]?.key && req.body.rollout === true;
    run("UPDATE experiments SET rollout = ? WHERE id = ?", rollout ? 1 : 0, e.id);
    const verb = ({ running: "started", paused: "paused", concluded: "concluded" } as Record<string, string>)[status];
    logActivity("experiment", `Experiment "${e.name}" ${verb}${winner ? ` — winner: ${e.variations.find((v) => v.key === winner)?.name}` : ""}${rollout ? ", now shown to everyone" : ""}`);
    res.json(get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", e.id));
  }),
);
/** Show the winner of a finished test to everyone, or stop doing that. */
router.post(
  "/experiments/:id/rollout",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    const on = req.body.on === true;
    if (on && (e.status !== "concluded" || !e.variations.slice(1).some((v) => v.key === e.winner))) throw bad("Conclude the test with a new version as the winner first");
    run("UPDATE experiments SET rollout = ? WHERE id = ?", on ? 1 : 0, e.id);
    logActivity("experiment", `The winner of "${e.name}" is ${on ? "now shown to everyone" : "no longer shown to everyone"}`);
    res.json(get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", e.id));
  }),
);
router.post(
  "/experiments/:id/simulate",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    const visitors = Math.min(50000, Math.max(10, Number(req.body.visitors) || 1000));
    const out = simulate(e, audienceMap(), { visitors, days: Number(req.body.days) || 7, baseRate: Number(req.body.baseRate) || 0.08 });
    if (e.mode === "bandit") rebalance(e);
    logActivity("simulation", `Simulated ${visitors.toLocaleString()} visitors on "${e.name}"`);
    res.json(out);
  }),
);
router.post(
  "/experiments/:id/reset",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    run("DELETE FROM events WHERE experiment_key = ?", e.key);
    // Without results there is no reason left to keep a version out.
    run("UPDATE experiments SET variations = ? WHERE id = ?", JSON.stringify(e.variations.map(({ stopped: _stopped, ...v }) => v)), e.id);
    logActivity("experiment", `Results reset for "${e.name}"`);
    res.json({ ok: true });
  }),
);
router.get(
  "/experiments/:id/export.csv",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    const rows = listEventsForExport(e.key);
    const esc = (v: unknown): string => (v == null ? "" : `"${String(typeof v === "object" ? JSON.stringify(v) : v).replace(/"/g, '""')}"`);
    const header = "ts,user_id,type,name,variation_key,value,attributes";
    const body = rows.map((r) => [r.ts, r.user_id, r.type, r.name, r.variation_key, r.value, r.attributes].map(esc).join(",")).join("\n");
    res.type("text/csv").attachment(`${e.key}-events.csv`).send(`${header}\n${body}`);
  }),
);
router.delete(
  "/experiments/:id",
  wrap((req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (e) {
      tx(() => {
        run("DELETE FROM events WHERE experiment_key = ?", e.key);
        run("DELETE FROM experiments WHERE id = ?", e.id);
      });
      logActivity("experiment", `Experiment "${e.name}" deleted`);
    }
    res.status(204).end();
  }),
);
