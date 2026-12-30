// Email campaigns: who gets which subject line, tracked links, and what they clicked.
// Vireo makes the list and measures the result. The company's own email service sends it.
import express from "express";
import type { Request } from "express";
import { all, get, logActivity, run, tx } from "@vireo/db";
import type { AudienceRow, EmailCampaignRow, ProfileRow } from "@vireo/db";
import { compare, matchesAudience } from "@vireo/core";
import { enrich, idsOf } from "@vireo/engine";
import { config } from "../config.ts";
import { HttpError, bad, idParam, notFound, safeLink, slugify, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { randomToken } from "../services/crypto.ts";

export const router = express.Router();

const find = (id: number): EmailCampaignRow => {
  const e = get<EmailCampaignRow>("SELECT * FROM email_campaigns WHERE id = ?", id);
  if (!e) throw notFound("Email");
  return e;
};
/** People who match the audience and did not opt out. */
function recipients(audienceId: number | null): ProfileRow[] {
  const audience = audienceId ? get<AudienceRow>("SELECT * FROM audiences WHERE id = ?", audienceId) : null;
  if (audienceId && !audience) throw bad("That audience no longer exists");
  return all<ProfileRow>("SELECT * FROM profiles ORDER BY id").filter((p) => p.traits.unsubscribed !== "true" && matchesAudience(audience, enrich(idsOf(p.id)[0] ?? "", p.traits)));
}
function results(e: EmailCampaignRow) {
  const rows = all<{ version: string; n: number; clicks: number }>("SELECT version, COUNT(*) n, COUNT(clicked_at) clicks FROM email_recipients WHERE email_id = ? GROUP BY version ORDER BY version", e.id);
  const of = (v: string) => { const r = rows.find((x) => x.version === v); return { visitors: r?.n ?? 0, conversions: r?.clicks ?? 0 }; };
  const [a, b] = [of("a"), of("b")];
  return { ...e, results: [{ version: "a", subject: e.subject_a, sent: a.visitors, clicks: a.conversions, test: null }, ...(e.subject_b ? [{ version: "b", subject: e.subject_b, sent: b.visitors, clicks: b.conversions, test: compare(a, b) }] : [])] };
}

function validate(b: Body, old?: EmailCampaignRow) {
  const t = (k: keyof EmailCampaignRow, max: number): string => String(b[k] ?? old?.[k] ?? "").trim().slice(0, max);
  const v = { name: t("name", 120), a: t("subject_a", 200), b: t("subject_b", 200), body: t("body", 20_000), link: safeLink(t("link", 2000)) };
  if (!v.name || !v.a || !v.body) throw bad("Fill in the name, the subject and the text");
  if (!v.link || !/^https?:/i.test(v.link)) throw bad("The link must be a full address that starts with https://");
  return [v.name, v.a, v.b, v.body, v.link, (b.audience_id === undefined ? old?.audience_id : Number(b.audience_id)) || null] as const;
}

router.get("/email", (req, res) => res.json(all<EmailCampaignRow>("SELECT * FROM email_campaigns ORDER BY id DESC").map((e) => ({ ...results(e), reach: e.status === "draft" ? recipients(e.audience_id).length : undefined }))));
router.post(
  "/email",
  wrap((req, res) => {
    const id = run("INSERT INTO email_campaigns (name, subject_a, subject_b, body, link, audience_id) VALUES (?,?,?,?,?,?)", ...validate(req.body ?? {})).lastInsertRowid;
    res.status(201).json(results(find(Number(id))));
  }),
);
router.put(
  "/email/:id",
  wrap((req, res) => {
    const old = find(idParam(req));
    if (old.status !== "draft") throw new HttpError(409, "The list was already made, so this email can't change. Copy it instead.");
    run("UPDATE email_campaigns SET name=?, subject_a=?, subject_b=?, body=?, link=?, audience_id=? WHERE id=?", ...validate(req.body ?? {}, old), old.id);
    res.json(results(find(old.id)));
  }),
);
/** Fix the list: who gets it, and which half gets which subject line. */
router.post(
  "/email/:id/ready",
  wrap((req, res) => {
    const e = find(idParam(req));
    if (e.status !== "draft") throw new HttpError(409, "The list was already made");
    const people = recipients(e.audience_id);
    if (!people.length) throw bad("Nobody matches this audience yet. Add customer profiles or pick another audience.");
    tx(() => {
      // Shuffle, then alternate: both versions get the same number of people, picked at random.
      const order = people.map((p) => ({ p, r: Math.random() })).sort((x, y) => x.r - y.r);
      order.forEach(({ p }, i) => run("INSERT INTO email_recipients (token, email_id, profile_id, version) VALUES (?,?,?,?)", randomToken(12), e.id, p.id, e.subject_b && i % 2 ? "b" : "a"));
      run("UPDATE email_campaigns SET status='ready', ready_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", e.id);
    });
    logActivity("customer", `Email "${e.name}" is ready for ${people.length} people`);
    res.json(results(find(e.id)));
  }),
);
/** The list to load into an email service. */
router.get(
  "/email/:id/export.csv",
  wrap((req, res) => {
    const e = find(idParam(req));
    const base = config.site.publicUrl.replace(/\/$/, "") || `${req.protocol}://${req.get("host")}`;
    // A cell that starts with = + - or @ would run as a formula in a spreadsheet.
    const cell = (v: string): string => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const rows = all<{ token: string; version: string; name: string; email: string; traits: Record<string, string> }>("SELECT r.token, r.version, p.name, p.email, p.traits FROM email_recipients r JOIN profiles p ON p.id = r.profile_id WHERE r.email_id = ? ORDER BY p.email", e.id).filter((r) => r.traits.unsubscribed !== "true");
    const lines = rows.map((r) => [r.email, r.name, r.version, r.version === "b" ? e.subject_b : e.subject_a, e.body.replaceAll("{name}", r.name), `${base}/api/e/${r.token}`, `${base}/unsubscribe#${r.token}`].map(cell).join(","));
    res.type("text/csv").attachment(`${slugify(e.name) || "email"}.csv`).send(`\uFEFFemail,name,version,subject,body,link,unsubscribe_link\n${lines.join("\n")}`);
  }),
);
router.delete(
  "/email/:id",
  wrap((req, res) => {
    const e = find(idParam(req));
    run("DELETE FROM email_campaigns WHERE id = ?", e.id);
    logActivity("customer", `Email "${e.name}" deleted`);
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ public links
/** Links from journey emails work the same way. */
const touchOf = (token: unknown) => get<{ token: string; member: string; url: string; name: string; clicked_at: string | null }>(
  "SELECT t.token, t.member, t.clicked_at, j.name, json_extract(s.value, '$.url') url FROM journey_touches t JOIN journeys j ON j.id = t.journey_id, json_each(j.steps) s WHERE t.token = ? AND json_extract(s.value, '$.id') = t.step_id AND json_extract(s.value, '$.channel') = 'email'", String(token ?? ""));
const recipientOf = (token: unknown) => get<{ token: string; email_id: number; profile_id: number; clicked_at: string | null }>("SELECT * FROM email_recipients WHERE token = ?", String(token ?? ""));
router.get(
  "/e/:token",
  wrap((req: Request, res) => {
    const t = touchOf(req.params.token);
    const r = t ? undefined : recipientOf(req.params.token);
    if (!r && !t) throw notFound("Link");
    const e = r ? find(r.email_id) : { name: t!.name, link: t!.url };
    if (!/^https?:/i.test(e.link)) throw notFound("Link");
    const clicked = (profileId: number): void => {
      const visitor = idsOf(profileId)[0];
      if (visitor) run("INSERT INTO events (user_id, type, name, attributes) VALUES (?, 'event', 'email_click', ?)", visitor, JSON.stringify({ source: "email", email: e.name }));
    };
    if (t && !t.clicked_at) {
      run("UPDATE journey_touches SET clicked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE token = ?", t.token);
      clicked(Number(t.member.slice(1)));
    }
    if (r && !r.clicked_at) {
      run("UPDATE email_recipients SET clicked_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE token = ?", r.token);
      clicked(r.profile_id);
    }
    const to = new URL(e.link);
    to.searchParams.set("utm_source", "vireo");
    to.searchParams.set("utm_medium", "email");
    to.searchParams.set("utm_campaign", slugify(e.name));
    res.redirect(302, to.toString());
  }),
);
/** A button press, not a link: some mail programs open every link by themselves. */
router.post(
  "/e/unsubscribe",
  wrap((req, res) => {
    const t = touchOf(req.body?.token);
    const r = recipientOf(req.body?.token);
    const p = get<ProfileRow>("SELECT * FROM profiles WHERE id = ?", t ? Number(t.member.slice(1)) : (r?.profile_id ?? 0));
    if (!p) throw notFound("Link");
    run("UPDATE profiles SET traits = ? WHERE id = ?", JSON.stringify({ ...p.traits, unsubscribed: "true" }), p.id);
    res.json({ ok: true });
  }),
);
