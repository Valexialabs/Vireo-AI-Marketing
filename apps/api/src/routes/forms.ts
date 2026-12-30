// Forms and surveys: a hosted page that collects leads or a 0 to 10 score, and adds people to Customer Data.
import express from "express";
import { all, count, get, logActivity, run, tx } from "@vireo/db";
import type { FormEntryRow, FormField, FormRow } from "@vireo/db";
import { bad, idParam, notFound, slugify, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { usablePromo } from "../services/commerce.ts";
import { getDesign, readableOn } from "../services/design.ts";
import { publicUrl } from "../services/journeys.ts";
import { cleanEmail, emailVisitorId, personByEmail } from "../services/people.ts";
import { isModuleOn } from "../services/permissions.ts";
import { setting } from "../services/settings.ts";
import { emit } from "../services/webhooks.ts";

export const router = express.Router();

const find = (id: number): FormRow => {
  const f = get<FormRow>("SELECT * FROM forms WHERE id = ?", id);
  if (!f) throw notFound("Form");
  return f;
};
const TYPES: readonly FormField["type"][] = ["text", "long_text", "phone", "choice"];
function cleanFields(v: unknown): FormField[] {
  const fields = (Array.isArray(v) ? v : []).slice(0, 20).map((f: Body): FormField => {
    const label = String(f?.label ?? "").trim().slice(0, 120);
    const key = slugify(f?.key || label) || `question_${sum(label)}`;
    if (!label) throw bad("Every question needs a text");
    if (!TYPES.includes(f.type)) throw bad("Unknown kind of question");
    const options = (Array.isArray(f.options) ? f.options : []).map((o) => String(o).trim().slice(0, 100)).filter(Boolean).slice(0, 30);
    if (f.type === "choice" && options.length < 2) throw bad(`"${label}" needs at least two answers to choose from`);
    return { key, label, type: f.type, required: f.required === true, ...(f.type === "choice" ? { options } : {}) };
  });
  if (new Set(fields.map((f) => f.key)).size !== fields.length) throw bad("Two questions have the same text");
  if (fields.some((f) => ["name", "email", "score"].includes(f.key))) throw bad("Name, email and score are already on the form");
  return fields;
}
/** A stable key for a question written without Latin letters. */
const sum = (s: string): number => [...s].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 1_000_003, 7);

function validate(b: Body, old?: FormRow) {
  const t = (k: "name" | "title" | "intro" | "button" | "thanks", max: number): string => String(b[k] ?? old?.[k] ?? "").trim().slice(0, max);
  const kind = old?.kind ?? b.kind;
  if (kind !== "lead" && kind !== "survey") throw bad("Pick a form or a survey");
  const name = t("name", 120);
  const title = t("title", 160);
  if (!name || !title) throw bad("Fill in the name and the title");
  const slug = String(b.slug ?? old?.slug ?? "").trim().toLowerCase() || `${slugify(name).replace(/_/g, "-").slice(0, 40) || "form"}-${Date.now().toString(36).slice(-4)}`;
  if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(slug)) throw bad("The address can use letters, numbers and -");
  if (get("SELECT id FROM forms WHERE slug = ? AND id != ?", slug, old?.id ?? 0)) throw bad("Another form already uses this address");
  const reward = String(b.reward_code ?? old?.reward_code ?? "").trim().toUpperCase();
  if (reward && !get("SELECT id FROM promotions WHERE code = ?", reward)) throw bad(`There is no promotion code ${reward}. Make it in Commerce first.`);
  return [slug, name, kind, title, t("intro", 1000), JSON.stringify(b.fields === undefined ? (old?.fields ?? []) : cleanFields(b.fields)), t("button", 40) || "Send", t("thanks", 500) || "Thank you!", reward, (b.active === undefined ? !!old?.active : b.active === true) ? 1 : 0] as const;
}
export const createForm = (b: Body): FormRow => find(Number(run("INSERT INTO forms (slug, name, kind, title, intro, fields, button, thanks, reward_code, active) VALUES (?,?,?,?,?,?,?,?,?,?)", ...validate(b)).lastInsertRowid));

/** Net promoter score: the share who give 9 or 10, minus the share who give 0 to 6. */
export function nps(formId?: number): { answers: number; promoters: number; passives: number; detractors: number; score: number | null } {
  const r = get<{ n: number; p: number | null; d: number | null }>(`SELECT COUNT(*) n, SUM(score >= 9) p, SUM(score <= 6) d FROM form_entries WHERE score IS NOT NULL${formId ? " AND form_id = ?" : ""}`, ...(formId ? [formId] : []))!;
  const [p, d] = [r.p ?? 0, r.d ?? 0];
  return { answers: r.n, promoters: p, passives: r.n - p - d, detractors: d, score: r.n ? Math.round(((p - d) / r.n) * 100) : null };
}
const view = (f: FormRow) => ({ ...f, active: !!f.active, address: `${publicUrl()}/f/${f.slug}`, entries: count("SELECT COUNT(*) n FROM form_entries WHERE form_id = ?", f.id), nps: f.kind === "survey" ? nps(f.id) : null });

router.get("/forms", (req, res) => res.json(all<FormRow>("SELECT * FROM forms ORDER BY id DESC").map(view)));
router.get("/forms/:id/entries", wrap((req, res) => {
  const f = find(idParam(req));
  const entries = all<FormEntryRow & { name: string | null; email: string | null }>("SELECT e.*, p.name, p.email FROM form_entries e LEFT JOIN profiles p ON p.id = e.profile_id WHERE e.form_id = ? ORDER BY e.id DESC LIMIT 5000", f.id);
  res.json({ form: view(f), entries: entries.map((e) => ({ ...e, consent: !!e.consent })) });
}));
router.post("/forms", wrap((req, res) => {
  const f = createForm(req.body ?? {});
  logActivity("customer", `Form "${f.name}" made`);
  res.status(201).json(view(f));
}));
router.put("/forms/:id", wrap((req, res) => {
  const old = find(idParam(req));
  run("UPDATE forms SET slug=?, name=?, kind=?, title=?, intro=?, fields=?, button=?, thanks=?, reward_code=?, active=? WHERE id=?", ...validate(req.body ?? {}, old), old.id);
  const f = find(old.id);
  if (f.active !== old.active) logActivity("customer", `Form "${f.name}" ${f.active ? "opened" : "closed"}`);
  res.json(view(f));
}));
router.delete("/forms/:id", wrap((req, res) => {
  const f = find(idParam(req));
  run("DELETE FROM forms WHERE id = ?", f.id);
  logActivity("customer", `Form "${f.name}" and its answers deleted`);
  res.status(204).end();
}));
router.delete("/forms/:id/entries/:entry", wrap((req, res) => {
  if (!run("DELETE FROM form_entries WHERE id = ? AND form_id = ?", Number(req.params.entry), idParam(req)).changes) throw notFound("Answer");
  res.status(204).end();
}));

// ------------------------------------------------------------------ the public page
export const pageLook = () => {
  const d = getDesign();
  return { workspace: setting("workspaceName"), brand: d.brand, onBrand: readableOn(d.brand) };
};
const openForm = (slug: unknown): FormRow => {
  const f = isModuleOn("customers") ? get<FormRow>("SELECT * FROM forms WHERE slug = ? AND active = 1", String(slug)) : undefined;
  if (!f) throw notFound("This form");
  return f;
};
/** People send a form once or twice; robots send it all day. */
export const publicSends = rateLimit({ windowMs: 10 * 60_000, max: 20, name: "messages" });

router.get("/public/forms/:slug", wrap((req, res) => {
  const f = openForm(req.params.slug);
  res.json({ look: pageLook(), kind: f.kind, title: f.title, intro: f.intro, fields: f.fields, button: f.button });
}));
router.post("/public/forms/:slug", publicSends, wrap((req, res) => {
  const f = openForm(req.params.slug);
  const b: Body = req.body ?? {};
  const done = { thanks: f.thanks, code: usablePromo(f.reward_code)?.code ?? null };
  // People never see this box. A robot fills it in, and is told that all went well.
  if (b.website) return res.json({ thanks: f.thanks, code: null });
  const email = cleanEmail(b.email);
  if (!email && (f.kind === "lead" || String(b.email ?? "").trim())) throw bad("Enter a valid email address");
  const score = f.kind === "survey" ? Number(b.score ?? NaN) : null;
  if (score !== null && (!Number.isInteger(score) || score < 0 || score > 10)) throw bad("Pick a number from 0 to 10");
  const answers: Record<string, string> = {};
  for (const q of f.fields) {
    const v = String(b.answers?.[q.key] ?? "").trim().slice(0, 2000);
    if (!v && q.required) throw bad(`Fill in "${q.label}"`);
    if (v && q.type === "choice" && !q.options?.includes(v)) throw bad(`Pick one of the answers for "${q.label}"`);
    if (v) answers[q.key] = v;
  }
  const consent = b.consent === true;
  const utm: Record<string, string> = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign"]) if (typeof b.tags?.[k] === "string" && b.tags[k]) utm[k] = b.tags[k].slice(0, 80);
  tx(() => {
    const who = email ? personByEmail(email, String(b.name ?? ""), consent, { lead_source: f.name }).profile.id : null;
    run("INSERT INTO form_entries (form_id, profile_id, answers, score, consent, source) VALUES (?,?,?,?,?,?)", f.id, who, JSON.stringify(answers), score, consent ? 1 : 0, [utm.utm_source, utm.utm_campaign].filter(Boolean).join(" / "));
    if (email) run("INSERT INTO events (user_id, type, name, value, attributes) VALUES (?, 'event', 'form_submit', ?, ?)", emailVisitorId(email), score, JSON.stringify({ form: f.slug, ...utm }));
  });
  void emit("form.entry", `New answer on "${f.name}"${score === null ? "" : `: ${score} out of 10`}`, { form: f.name, score, email, name: String(b.name ?? "").slice(0, 120), answers });
  res.json(done);
}));
