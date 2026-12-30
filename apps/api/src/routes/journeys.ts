// Journeys, and the reports on customers and products that lead to them.
import express from "express";
import { all, get, logActivity, run } from "@vireo/db";
import type { AudienceRow, CollectionRow, JourneyRow, JourneyStep, ProfileRow } from "@vireo/db";
import { DIMENSIONS, PHASES, SPENDS, STAGES, ZONES, companyReport, enrich, idsOf, isDimension, isImpactMetric, lifecycles, metricReport, opportunities } from "@vireo/engine";
import type { LifecycleFilter, Period } from "@vireo/engine";
import { matchesAudience } from "@vireo/core";
import { HttpError, bad, idParam, notFound, percent, queryString, safeLink, slugify, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { publicUrl } from "../services/journeys.ts";

export const router = express.Router();
const DAY = 86400000;
type Query = express.Request["query"];

// ------------------------------------------------------------------ lifecycles
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined => list.find((x) => x === v);
router.get(
  "/lifecycles",
  wrap((req, res) => {
    const q = req.query;
    const filter: LifecycleFilter = { stage: oneOf(STAGES, q.stage), phase: oneOf(PHASES, q.phase), spend: oneOf(SPENDS, q.spend), zone: oneOf(ZONES, q.zone) };
    if (q.audience) {
      filter.audience = get<AudienceRow>("SELECT * FROM audiences WHERE id = ?", Number(q.audience));
      if (!filter.audience) throw notFound("Audience");
    }
    res.json({ dimensions: DIMENSIONS, ...lifecycles(filter, isDimension(q.by) ? q.by : undefined) });
  }),
);

// ------------------------------------------------------------ company overview
/** Whole days, the last one still running. */
function period(q: Query): Period {
  const date = (v: unknown): number | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null);
  const [from, to] = [date(q.from), date(q.to)];
  if (q.from || q.to) {
    if (from === null || to === null || to < from) throw bad("Pick a start date and a later end date");
    if (to - from > 366 * DAY) throw bad("Pick a period of up to a year");
    return { from: new Date(from).toISOString(), to: new Date(to + DAY).toISOString() };
  }
  const end = new Date();
  return { from: new Date(end.getTime() - percent(q.days, 28, 1, 366) * DAY).toISOString(), to: end.toISOString() };
}
const how = (q: Query): "previous" | "year" => (q.compare === "year" ? "year" : "previous");
router.get("/company", wrap((req, res) => res.json(companyReport(period(req.query), how(req.query)))));
router.get(
  "/company/:metric",
  wrap((req, res) => {
    if (!isImpactMetric(req.params.metric)) throw notFound("Number");
    res.json(metricReport(req.params.metric, period(req.query), how(req.query)));
  }),
);

// ------------------------------------------------------- products to promote
router.get("/opportunities", wrap((req, res) => res.json(opportunities(percent(req.query.days, 90, 1, 366)))));
router.get("/collections", (req, res) => res.json(all("SELECT * FROM collections ORDER BY name")));
function collection(b: Body, id = 0): [string, string] {
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!name) throw bad("Give the collection a name");
  if (get("SELECT id FROM collections WHERE name = ? AND id != ?", name, id)) throw bad("A collection with this name already exists");
  const known = new Set(all<{ sku: string }>("SELECT sku FROM products").map((p) => p.sku));
  const skus = [...new Set((Array.isArray(b.skus) ? b.skus : []).map(String))].filter((s) => known.has(s)).slice(0, 100);
  if (!skus.length) throw bad("Pick at least one product");
  return [name, JSON.stringify(skus)];
}
router.post("/collections", wrap((req, res) => {
  const r = run("INSERT INTO collections (name, skus) VALUES (?,?)", ...collection(req.body ?? {}));
  res.status(201).json(get("SELECT * FROM collections WHERE id = ?", r.lastInsertRowid));
}));
router.put("/collections/:id", wrap((req, res) => {
  const id = idParam(req);
  if (!run("UPDATE collections SET name = ?, skus = ? WHERE id = ?", ...collection(req.body ?? {}, id), id).changes) throw notFound("Collection");
  res.json(get("SELECT * FROM collections WHERE id = ?", id));
}));
router.delete("/collections/:id", wrap((req, res) => {
  const c = get<CollectionRow>("SELECT * FROM collections WHERE id = ?", idParam(req));
  if (!c) throw notFound("Collection");
  if (all<{ fields: unknown }>("SELECT fields FROM content").some((x) => JSON.stringify(x.fields).includes(`"collection:${c.id}"`))) throw new HttpError(409, "A page still shows this collection. Change that page first.");
  run("DELETE FROM collections WHERE id = ?", c.id);
  res.status(204).end();
}));

// -------------------------------------------------------------------- journeys
const find = (id: number): JourneyRow => {
  const j = get<JourneyRow>("SELECT * FROM journeys WHERE id = ?", id);
  if (!j) throw notFound("Journey");
  return j;
};
function view(j: JourneyRow) {
  const members = all<{ status: string; n: number }>("SELECT status, COUNT(*) n FROM journey_members WHERE journey_id = ? GROUP BY status", j.id);
  const n = (s: string): number => members.find((m) => m.status === s)?.n ?? 0;
  const touches = all<{ step_id: string; n: number; clicks: number }>("SELECT step_id, COUNT(*) n, COUNT(clicked_at) clicks FROM journey_touches WHERE journey_id = ? GROUP BY step_id", j.id);
  const waiting = all<{ step: number; n: number }>("SELECT step, COUNT(*) n FROM journey_members WHERE journey_id = ? AND status = 'active' GROUP BY step", j.id);
  return {
    ...j, active: n("active"), done: n("done"), exited: n("exited"),
    stats: j.steps.map((s, i) => ({ id: s.id, waiting: waiting.find((w) => w.step === i)?.n ?? 0, sent: touches.find((t) => t.step_id === s.id)?.n ?? 0, clicks: touches.find((t) => t.step_id === s.id)?.clicks ?? 0 })),
  };
}
function validate(b: Body, old?: JourneyRow) {
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 120);
  if (!name) throw bad("Give the journey a name");
  const when = (k: "starts_at" | "ends_at"): string | null => {
    const v = b[k] === undefined ? old?.[k] : b[k];
    if (!v) return null;
    if (Number.isNaN(Date.parse(v))) throw bad("Enter a valid date");
    return new Date(v).toISOString();
  };
  const [starts, ends] = [when("starts_at"), when("ends_at")];
  if (starts && ends && ends <= starts) throw bad("The end must be after the start");
  const used = new Set<string>();
  const steps = ((b.steps ?? old?.steps ?? []) as Body[]).slice(0, 20).map((s, i): JourneyStep => {
    let id = /^[a-z0-9]{1,20}$/.test(s.id) ? String(s.id) : `s${i + 1}`;
    while (used.has(id)) id += "x";
    used.add(id);
    const text = (k: string, max: number): string => String(s[k] ?? "").trim().slice(0, max);
    const channel = oneOf(["message", "email", "webhook"], s.channel) ?? "message";
    const step: JourneyStep = { id, name: text("name", 80) || `Step ${i + 1}`, channel, wait_days: percent(s.wait_days, 0, 0, 365), headline: text("headline", 200), body: text("body", 5000), button: text("button", 60), url: text("url", 2000), style: oneOf(["side", "middle", "bar"], s.style) ?? "side" };
    if (step.url && !safeLink(step.url)) throw bad(`${step.name}: the link must start with https:// or /`);
    if (channel === "email" && step.url && !/^https?:/i.test(step.url)) throw bad(`${step.name}: a link in an email must start with https://`);
    return step;
  });
  const tags = [...new Set(((b.tags ?? old?.tags ?? []) as unknown[]).map((t) => String(t).trim().toLowerCase().slice(0, 30)).filter(Boolean))].slice(0, 10);
  const audience = (b.audience_id === undefined ? old?.audience_id : Number(b.audience_id)) || null;
  if (audience && !get("SELECT id FROM audiences WHERE id = ?", audience)) throw bad("That audience no longer exists");
  return [name, JSON.stringify(tags), audience, starts, ends, b.exit_event === undefined ? (old?.exit_event ?? "purchase") : slugify(b.exit_event), JSON.stringify(steps)] as const;
}
router.get("/journeys", (req, res) => res.json(all<JourneyRow>("SELECT * FROM journeys ORDER BY updated_at DESC, id DESC").map(view)));
router.get("/journeys/:id", wrap((req, res) => res.json(view(find(idParam(req))))));
router.post("/journeys", wrap((req, res) => {
  const id = Number(run("INSERT INTO journeys (name, tags, audience_id, starts_at, ends_at, exit_event, steps) VALUES (?,?,?,?,?,?,?)", ...validate(req.body ?? {})).lastInsertRowid);
  res.status(201).json(view(find(id)));
}));
router.put("/journeys/:id", wrap((req, res) => {
  const old = find(idParam(req));
  if (old.status === "live") throw new HttpError(409, "Pause the journey before you change it");
  const v = validate(req.body ?? {}, old);
  // People wait at a numbered step. Moving steps under them would skip or repeat one.
  const ids = (JSON.parse(v[6]) as JourneyStep[]).map((s) => s.id);
  if (old.steps.some((s, i) => ids[i] !== s.id) && get("SELECT 1 FROM journey_members WHERE journey_id = ? AND status = 'active'", old.id)) throw new HttpError(409, "People are in this journey. You can change the words or add steps at the end. To move or remove steps, make a copy.");
  run("UPDATE journeys SET name=?, tags=?, audience_id=?, starts_at=?, ends_at=?, exit_event=?, steps=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", ...v, old.id);
  res.json(view(find(old.id)));
}));
router.post("/journeys/:id/status", wrap((req, res) => {
  const j = find(idParam(req));
  const status = req.body?.status;
  if (status !== "live" && status !== "paused") throw bad("Start it or pause it");
  if (status === "live") {
    if (!j.steps.length) throw bad("Add at least one step");
    const empty = j.steps.find((s) => !s.headline);
    if (empty) throw bad(`"${empty.name}" has no headline or subject yet`);
    if (j.ends_at && j.ends_at <= new Date().toISOString()) throw bad("The end date is in the past");
  }
  run("UPDATE journeys SET status=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", status, j.id);
  logActivity("customer", `Journey "${j.name}" ${status === "live" ? "is live" : "paused"}`);
  res.json(view(find(j.id)));
}));
router.delete("/journeys/:id", wrap((req, res) => {
  const j = find(idParam(req));
  run("DELETE FROM journeys WHERE id = ?", j.id);
  logActivity("customer", `Journey "${j.name}" deleted`);
  res.status(204).end();
}));
/** How many people an audience has now, and how many of them can get an email. */
router.get("/journeys/reach/:audience", wrap((req, res) => {
  const id = Number(req.params.audience) || 0;
  const audience = id ? get<AudienceRow>("SELECT * FROM audiences WHERE id = ?", id) : undefined;
  if (id && !audience) throw notFound("Audience");
  const people = all<ProfileRow>("SELECT * FROM profiles").filter((p) => p.traits.unsubscribed !== "true" && matchesAudience(audience, enrich(idsOf(p.id)[0] ?? "", p.traits)));
  res.json({ customers: lifecycles({ audience }).customers, email: people.length });
}));
/** Emails that are due, for a company that loads lists by hand. */
router.get("/journeys/:id/emails.csv", wrap((req, res) => {
  const j = find(idParam(req));
  const cell = (v: string): string => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
  const rows = all<{ token: string; step_id: string; sent_at: string; name: string; email: string; traits: Record<string, string> }>("SELECT t.token, t.step_id, t.sent_at, p.name, p.email, p.traits FROM journey_touches t JOIN profiles p ON t.member = 'p' || p.id WHERE t.journey_id = ? ORDER BY t.sent_at", j.id);
  const lines = rows.flatMap((r) => {
    const s = j.steps.find((x) => x.id === r.step_id && x.channel === "email");
    if (!s || r.traits.unsubscribed === "true") return [];
    const fill = (t: string): string => t.replaceAll("{name}", r.name);
    return [[r.sent_at, r.email, r.name, s.name, fill(s.headline), fill(s.body), `${publicUrl()}/api/e/${r.token}`, `${publicUrl()}/unsubscribe#${r.token}`].map(cell).join(",")];
  });
  res.type("text/csv").attachment(`${slugify(j.name) || "journey"}-emails.csv`).send(`\uFEFFdue,email,name,step,subject,body,link,unsubscribe_link\n${lines.join("\n")}`);
}));
