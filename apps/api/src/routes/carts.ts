// Contacts from the website (pop-ups, the wheel, the checkout) and the carts people left behind.
import express from "express";
import { randomInt } from "node:crypto";
import { all, get, logActivity, run, tx } from "@vireo/db";
import type { MessageEntryRow, SiteMessageRow } from "@vireo/db";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import type { Request } from "express";
import { leftCarts, saveCartSetup } from "../services/carts.ts";
import { digits } from "../services/delivery.ts";
import { cleanEmail, personByEmail } from "../services/people.ts";
import { isModuleOn } from "../services/permissions.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { sdkKey } from "../services/sdkKey.ts";
import { emit } from "../services/webhooks.ts";

export const router = express.Router();

// ------------------------------------------------------------------ for the team
router.get("/carts", wrap((req, res) => res.json(leftCarts())));
router.put("/carts", wrap((req, res) => {
  const s = saveCartSetup(req.body ?? {});
  logActivity("commerce", "Message for left carts saved");
  res.json(s);
}));
router.post("/carts/contacted", wrap((req, res) => {
  const who = String(req.body?.who ?? "");
  if (!leftCarts().list.some((c) => c.who === who)) throw notFound("Cart");
  run("INSERT INTO cart_followups (who, contacted_at) VALUES (?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(who) DO UPDATE SET contacted_at = excluded.contacted_at", who);
  res.json({ ok: true });
}));
router.get("/messages/:id/people", wrap((req, res) => {
  const m = get<SiteMessageRow>("SELECT * FROM site_messages WHERE id = ?", idParam(req));
  if (!m) throw notFound("Message");
  res.json(all<MessageEntryRow>("SELECT * FROM message_entries WHERE message_id = ? ORDER BY id DESC LIMIT 5000", m.id).map(({ user_id: _, message_id: __, ...e }) => ({ ...e, consent: !!e.consent })));
}));

// ------------------------------------------------------------------ for the website
const limit = rateLimit({ windowMs: 10 * 60_000, max: 30, name: "sign-ups" });
function visitor(req: Request): { b: Body; userId: string } {
  const b: Body = req.body ?? {};
  if ((req.get("x-vireo-key") || b.sdkKey) !== sdkKey()) throw new HttpError(401, "Invalid or missing SDK key");
  const userId = String(b.userId ?? "").slice(0, 128);
  if (!userId) throw bad("userId is required");
  return { b, userId };
}
const phoneOf = (v: unknown): string => { const d = digits(v); return d.length >= 7 ? d : ""; };
/** Kept with this browser only. A box they did not tick never takes back an earlier yes; an empty field keeps what was there. */
function remember(userId: string, c: { name: string; email: string; phone: string; consent: boolean }): void {
  run(`INSERT INTO visitor_contacts (user_id, name, email, phone, consent) VALUES (?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET
       name = CASE excluded.name WHEN '' THEN name ELSE excluded.name END, email = CASE excluded.email WHEN '' THEN email ELSE excluded.email END, phone = CASE excluded.phone WHEN '' THEN phone ELSE excluded.phone END,
       consent = MAX(consent, excluded.consent), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`, userId, c.name, c.email, c.phone, c.consent ? 1 : 0);
}

/** The checkout passes on who is ordering, so a left cart can be followed up. Without consent it is kept but never used for a reminder. */
router.post("/sdk/contact", limit, wrap((req, res) => {
  const { b, userId } = visitor(req);
  if (!isModuleOn("customers")) return res.json({ ok: true });
  const email = cleanEmail(b.email) ?? "", phone = phoneOf(b.phone);
  if (!email && !phone) throw bad("Send an email address or a phone number");
  remember(userId, { name: String(b.name ?? "").trim().slice(0, 120), email, phone, consent: b.consent === true });
  res.json({ ok: true });
}));

/** A sign-up in a pop-up, or a spin of the wheel. The server picks the prize, and everyone gets one go. */
router.post("/sdk/signup", limit, wrap((req, res) => {
  const { b, userId } = visitor(req);
  const m = get<SiteMessageRow>("SELECT * FROM site_messages WHERE key = ? AND status = 'running'", String(b.message ?? ""));
  const s = m?.settings;
  if (!m || !s || (s.widget !== "signup" && s.widget !== "spin") || !isModuleOn("customers")) throw notFound("This offer");
  const ask = s.ask ?? "email";
  const email = ask === "phone" ? "" : (cleanEmail(b.email) ?? ""), phone = ask === "email" ? "" : phoneOf(b.phone);
  if (ask !== "phone" && !email) throw bad("Enter a valid email address");
  if (ask !== "email" && !phone) throw bad("Enter a valid phone number");
  const consent = b.consent === true;
  const prizes = s.prizes ?? [];
  const result = (e: Pick<MessageEntryRow, "prize" | "code">) => ({ thanks: s.thanks || "Thank you!", code: e.code || null, prize: e.prize || null, index: s.widget === "spin" ? Math.max(0, prizes.findIndex((p) => p.text === e.prize)) : null });
  const before = get<MessageEntryRow>("SELECT * FROM message_entries WHERE message_id = ? AND (user_id = ? OR (email != '' AND email = ?) OR (phone != '' AND phone = ?)) ORDER BY id LIMIT 1", m.id, userId, email, phone);
  if (before) return res.json(result(before));
  let won: { text: string; code?: string } | undefined;
  if (s.widget === "spin") {
    const total = prizes.reduce((n, p) => n + (p.chance ?? 0), 0);
    let at = randomInt(Math.max(1, Math.round(total * 1000))) / 1000;
    won = prizes.find((p) => (at -= p.chance ?? 0) < 0) ?? prizes.find((p) => (p.chance ?? 0) > 0);
    if (!won) throw notFound("This offer");
  }
  const entry = { prize: won?.text ?? "", code: (won ? won.code : s.code) ?? "" };
  tx(() => {
    run("INSERT INTO message_entries (message_id, user_id, email, phone, prize, code, consent) VALUES (?,?,?,?,?,?,?)", m.id, userId, email, phone, entry.prize, entry.code, consent ? 1 : 0);
    remember(userId, { name: "", email, phone, consent });
    if (email) personByEmail(email, "", consent, { lead_source: m.name, ...(phone ? { phone } : {}) });
  });
  void emit("message.entry", `New sign-up in "${m.name}"${entry.prize ? `: ${entry.prize}` : ""}`, { message: m.name, email, phone, prize: entry.prize, code: entry.code, consent });
  res.status(201).json(result(entry));
}));
