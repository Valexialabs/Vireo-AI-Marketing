// Campaign links: a short address that adds the campaign tags, counts clicks and has a QR code.
import express from "express";
import type { Request, Response } from "express";
import { all, get, getSetting, logActivity, run, setSetting } from "@vireo/db";
import type { LinkRow } from "@vireo/db";
import { qrSvg } from "@vireo/core";
import { bad, idParam, notFound, queryString, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { randomToken, sha256 } from "../services/crypto.ts";
import { publicUrl } from "../services/journeys.ts";

export const router = express.Router();

const find = (id: number): LinkRow => {
  const l = get<LinkRow>("SELECT * FROM links WHERE id = ?", id);
  if (!l) throw notFound("Link");
  return l;
};
export const shortUrl = (code: string): string => `${publicUrl()}/go/${code}`;
/** The full address with its campaign tags. Tags that are already in the address stay. */
export function taggedUrl(l: Pick<LinkRow, "url" | "utm_source" | "utm_medium" | "utm_campaign">): string {
  const u = new URL(l.url);
  for (const k of ["utm_source", "utm_medium", "utm_campaign"] as const) if (l[k] && !u.searchParams.has(k)) u.searchParams.set(k, l[k]);
  return u.toString();
}
const tag = (v: unknown): string => String(v ?? "").trim().toLowerCase().replace(/\s+/g, "_").replace(/[^\p{L}\p{N}_.-]/gu, "").slice(0, 80);

export function webAddress(v: unknown): string {
  try {
    const u = new URL(String(v ?? "").trim());
    if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password && u.href.length <= 2000) return u.toString();
  } catch { /* told below */ }
  throw bad("Enter a full web address that starts with https://");
}
function newCode(): string {
  for (;;) {
    const code = randomToken(8).replace(/[-_01OIl]/g, "").slice(0, 6).toLowerCase();
    if (code.length === 6 && !get("SELECT id FROM links WHERE code = ?", code)) return code;
  }
}
function validate(b: Body, old?: LinkRow) {
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 120);
  if (!name) throw bad("Give the link a name");
  const wanted = String(b.code ?? old?.code ?? "").trim().toLowerCase();
  if (wanted && !/^[a-z0-9][a-z0-9-]{1,39}$/.test(wanted)) throw bad("The short name can use letters, numbers and - (2 to 40 characters)");
  if (wanted && get("SELECT id FROM links WHERE code = ? AND id != ?", wanted, old?.id ?? 0)) throw bad(`The short name "${wanted}" is already used`);
  const t = (k: "utm_source" | "utm_medium" | "utm_campaign"): string => tag(b[k] ?? old?.[k]);
  return [wanted || newCode(), name, webAddress(b.url ?? old?.url), t("utm_source"), t("utm_medium"), t("utm_campaign"), (b.active === undefined ? (old?.active ?? 1) : b.active === true ? 1 : 0)] as const;
}
export function createLink(b: Body): LinkRow {
  return find(Number(run("INSERT INTO links (code, name, url, utm_source, utm_medium, utm_campaign, active) VALUES (?,?,?,?,?,?,?)", ...validate(b)).lastInsertRowid));
}

function view(l: LinkRow) {
  const c = get<{ n: number; people: number; scans: number; last: string | null }>("SELECT COUNT(*) n, COUNT(DISTINCT visitor) people, COALESCE(SUM(scan), 0) scans, MAX(ts) last FROM link_clicks WHERE link_id = ?", l.id)!;
  // Orders carry the tags of the visit they were made in, so several links with the same tags share their orders.
  const o = l.utm_campaign
    ? get<{ n: number; v: number | null }>("SELECT COUNT(*) n, SUM(value) v FROM events WHERE type = 'event' AND name = 'purchase' AND ts >= ? AND lower(json_extract(attributes, '$.utm_campaign')) = ? AND (? = '' OR lower(json_extract(attributes, '$.utm_source')) = ?)", l.created_at, l.utm_campaign, l.utm_source, l.utm_source)!
    : { n: 0, v: 0 };
  return { ...l, active: !!l.active, short: shortUrl(l.code), full: taggedUrl(l), clicks: c.n, people: c.people, scans: c.scans, lastClick: c.last, orders: o.n, revenue: Math.round(o.v ?? 0) };
}

router.get("/links", (req, res) => res.json(all<LinkRow>("SELECT * FROM links ORDER BY id DESC").map(view)));
router.get(
  "/links/:id",
  wrap((req, res) => {
    const l = find(idParam(req));
    const days = all<{ x: string; clicks: number }>("SELECT substr(ts, 1, 10) x, COUNT(*) clicks FROM link_clicks WHERE link_id = ? AND ts >= ? GROUP BY 1", l.id, new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10));
    const by = new Map(days.map((d) => [d.x, d.clicks]));
    const daily = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10)).map((x) => ({ x, clicks: by.get(x) ?? 0 }));
    res.json({ ...view(l), daily, devices: all("SELECT device label, COUNT(*) value FROM link_clicks WHERE link_id = ? GROUP BY 1 ORDER BY 2 DESC", l.id) });
  }),
);
router.get("/links/:id/qr", wrap((req, res) => {
  const l = find(idParam(req));
  res.json({ svg: qrSvg(`${shortUrl(l.code)}?q=1`, queryString(req.query.color)), address: shortUrl(l.code) });
}));
router.post("/links", wrap((req, res) => {
  const l = createLink(req.body ?? {});
  logActivity("marketing", `Campaign link "${l.name}" made`);
  res.status(201).json(view(l));
}));
router.put("/links/:id", wrap((req, res) => {
  const old = find(idParam(req));
  run("UPDATE links SET code=?, name=?, url=?, utm_source=?, utm_medium=?, utm_campaign=?, active=? WHERE id=?", ...validate(req.body ?? {}, old), old.id);
  res.json(view(find(old.id)));
}));
router.delete("/links/:id", wrap((req, res) => {
  const l = find(idParam(req));
  run("DELETE FROM links WHERE id = ?", l.id);
  logActivity("marketing", `Campaign link "${l.name}" deleted`);
  res.status(204).end();
}));

// ------------------------------------------------------------------ the public side
const ROBOT = /bot\b|bot\/|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|curl|wget|python|headless|monitor/i;
function daySalt(): string {
  let salt = getSetting("links_salt");
  if (!salt) setSetting("links_salt", (salt = randomToken(24)));
  return `${salt}${new Date().toISOString().slice(0, 10)}`;
}
/** Send a visitor on, and count the click. The visitor code can't be turned back into an address, and changes every day. */
export function followLink(req: Request, res: Response): void {
  const l = get<LinkRow>("SELECT * FROM links WHERE code = ?", String(req.params.code));
  if (!l || !l.active) {
    res.status(404).type("text").send("This link does not exist, or it is switched off.");
    return;
  }
  const ua = req.get("user-agent") ?? "";
  if (req.method === "GET" && ua && !ROBOT.test(ua)) {
    const device = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "Tablet" : /Mobi|iPhone|Android/i.test(ua) ? "Phone" : "Computer";
    run("INSERT INTO link_clicks (link_id, visitor, scan, device) VALUES (?,?,?,?)", l.id, sha256(`${daySalt()}|${req.ip}|${ua}`).slice(0, 16), req.query.q === "1" ? 1 : 0, device);
  }
  res.set("Cache-Control", "no-store").redirect(302, taggedUrl(l));
}
