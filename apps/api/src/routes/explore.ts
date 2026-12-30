// Self-service analytics: funnels, retention, paths, segments, saved reports and alerts.
import express from "express";
import { all, get, logActivity, run } from "@vireo/db";
import type { MetricAlertRow, SavedReportRow } from "@vireo/db";
import { DIMENSIONS, dayChange, eventNames, funnel, isDimension, paths, retention, segments } from "@vireo/engine";
import { bad, idParam, notFound, percent, queryString, slugify, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";

export const router = express.Router();
const by = (v: unknown) => (isDimension(v) ? v : undefined);

router.get("/explore/events", (req, res) => res.json({ events: eventNames(), dimensions: DIMENSIONS }));
router.get(
  "/explore/funnel",
  wrap((req, res) => {
    const steps = (queryString(req.query.steps) ?? "").split(",").map(slugify).filter(Boolean);
    if (steps.length < 2 || steps.length > 8) throw bad("A funnel needs 2 to 8 steps");
    res.json(funnel(steps, { days: percent(req.query.days, 30, 1, 365), hours: percent(req.query.hours, 168, 1, 8760), by: by(req.query.by) }));
  }),
);
router.get("/explore/retention", wrap((req, res) => res.json(retention({ weeks: percent(req.query.weeks, 6, 2, 12), event: slugify(req.query.event) || undefined }))));
router.get("/explore/paths", wrap((req, res) => res.json(paths({ start: slugify(req.query.start) || "pageview", days: percent(req.query.days, 30, 1, 365) }))));
router.get(
  "/explore/segments",
  wrap((req, res) => {
    const event = slugify(req.query.event);
    if (!event) throw bad("Pick an event");
    res.json(segments({ event, by: by(req.query.by) ?? "device", days: percent(req.query.days, 30, 1, 365) }));
  }),
);

router.get("/explore/reports", (req, res) => res.json(all<SavedReportRow>("SELECT * FROM saved_reports ORDER BY id DESC")));
router.post(
  "/explore/reports",
  wrap((req, res) => {
    const name = String(req.body?.name ?? "").trim().slice(0, 120);
    if (!name) throw bad("Give the report a name");
    if (!["funnel", "retention", "paths", "segments"].includes(req.body.kind)) throw bad("Unknown report");
    const config = JSON.stringify(req.body.config ?? {});
    if (config.length > 4000) throw bad("This report is too large to save");
    res.status(201).json(get("SELECT * FROM saved_reports WHERE id = ?", run("INSERT INTO saved_reports (name, kind, config) VALUES (?,?,?)", name, req.body.kind, config).lastInsertRowid));
  }),
);
router.delete(
  "/explore/reports/:id",
  wrap((req, res) => {
    run("DELETE FROM saved_reports WHERE id = ?", idParam(req));
    res.status(204).end();
  }),
);

const show = (a: MetricAlertRow) => ({ ...a, enabled: !!a.enabled, now: dayChange(a.event) });
router.get("/explore/alerts", (req, res) => res.json(all<MetricAlertRow>("SELECT * FROM metric_alerts ORDER BY id DESC").map(show)));
function validate(b: Body, old?: MetricAlertRow) {
  const event = slugify(b.event ?? old?.event);
  const direction = b.direction ?? old?.direction ?? "drop";
  if (!event) throw bad("Pick an event to watch");
  if (direction !== "drop" && direction !== "rise") throw bad("Pick drop or rise");
  const change = percent(b.percent, old?.percent ?? 30, 5, 1000);
  return [String(b.name ?? old?.name ?? "").trim().slice(0, 120) || `${event} ${direction}s ${change}%`, event, direction, change, (b.enabled ?? (old ? !!old.enabled : true)) ? 1 : 0] as const;
}
router.post("/explore/alerts", wrap((req, res) => res.status(201).json(show(get<MetricAlertRow>("SELECT * FROM metric_alerts WHERE id = ?", run("INSERT INTO metric_alerts (name, event, direction, percent, enabled) VALUES (?,?,?,?,?)", ...validate(req.body ?? {})).lastInsertRowid)!))));
router.put(
  "/explore/alerts/:id",
  wrap((req, res) => {
    const old = get<MetricAlertRow>("SELECT * FROM metric_alerts WHERE id = ?", idParam(req));
    if (!old) throw notFound("Alert");
    run("UPDATE metric_alerts SET name=?, event=?, direction=?, percent=?, enabled=? WHERE id=?", ...validate(req.body ?? {}, old), old.id);
    res.json(show(get<MetricAlertRow>("SELECT * FROM metric_alerts WHERE id = ?", old.id)!));
  }),
);
router.delete(
  "/explore/alerts/:id",
  wrap((req, res) => {
    run("DELETE FROM metric_alerts WHERE id = ?", idParam(req));
    res.status(204).end();
  }),
);

/** Compare yesterday with a normal day. Each alert speaks at most once per day. */
export function checkAlerts(): void {
  for (const a of all<MetricAlertRow>("SELECT * FROM metric_alerts WHERE enabled = 1")) {
    const c = dayChange(a.event);
    if (!c || c.day === a.last_day) continue;
    const hit = a.direction === "drop" ? c.change <= -a.percent / 100 : c.change >= a.percent / 100;
    if (!hit) continue;
    const message = `"${a.event}" ${a.direction === "drop" ? "fell" : "rose"} ${Math.abs(Math.round(c.change * 100))}% on ${c.day}: ${c.value}, against ${c.typical} on a normal day`;
    run("UPDATE metric_alerts SET last_day = ?, last_message = ? WHERE id = ?", c.day, message, a.id);
    logActivity("alert", `${a.name}: ${message}`);
  }
}
