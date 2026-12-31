// Returns: a page where customers ask for an exchange, store credit or a refund, and the list the team works through.
import express from "express";
import { all, count, get, getSetting, logActivity, run, setSetting, tx } from "@vireo/db";
import type { ReturnRow, ShopLine, ShopOrderRow } from "@vireo/db";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { recommend } from "@vireo/engine";
import { cents, storefront } from "../services/commerce.ts";
import { randomToken } from "../services/crypto.ts";
import { amountText, deliverySetup, theirOrder as theirs } from "../services/delivery.ts";
import { publicUrl } from "../services/journeys.ts";
import { isModuleOn } from "../services/permissions.ts";
import { emit } from "../services/webhooks.ts";
import { pageLook, publicSends } from "./forms.ts";

export const router = express.Router();

type Wants = ReturnRow["wants"];
const WANTS: readonly Wants[] = ["exchange", "credit", "refund"];
const LABEL: Record<Wants, string> = { exchange: "an exchange", credit: "store credit", refund: "a refund" };
interface Policy { on: boolean; days: number; wants: Wants[]; bonus: number; autoUpTo: number; /** Taken off a refund, never off an exchange or store credit. */ fee: number; /** Products that can't go back: a word or name from the title. */ never: string[]; reasons: string[]; intro: string }
const DEFAULT: Policy = { on: false, days: 14, wants: [...WANTS], bonus: 10, autoUpTo: 0, fee: 0, never: [], reasons: ["Too small", "Too big", "Not as described", "Damaged", "Wrong product", "Changed my mind"], intro: "" };
function policy(): Policy {
  try {
    return { ...DEFAULT, ...(JSON.parse(getSetting("returns") ?? "{}") as Partial<Policy>) };
  } catch {
    return DEFAULT;
  }
}
function cleanPolicy(b: Body): Policy {
  const p: Body = { ...policy(), ...b };
  const n = (v: unknown, label: string, min: number, max: number): number => { const x = v === "" || v == null ? NaN : Number(v); if (!Number.isFinite(x) || x < min || x > max) throw bad(`${label} must be from ${min} to ${max.toLocaleString("en-US")}`); return x; };
  const wants = WANTS.filter((w) => Array.isArray(p.wants) && p.wants.includes(w));
  if (!wants.length) throw bad("Offer at least one of exchange, store credit or refund");
  const reasons = [...new Set((Array.isArray(p.reasons) ? p.reasons : String(p.reasons).split("\n")).map((r: unknown) => String(r).trim().slice(0, 80)).filter(Boolean))].slice(0, 15) as string[];
  if (!reasons.length) throw bad("Write at least one reason");
  return { on: p.on === true, days: Math.round(n(p.days, "The number of days", 1, 365)), wants, bonus: n(p.bonus, "The bonus", 0, 100), autoUpTo: n(p.autoUpTo, "The amount", 0, 10_000_000), fee: n(p.fee || 0, "The return fee", 0, 1_000_000), never: [...new Set((Array.isArray(p.never) ? p.never : String(p.never).split("\n")).map((x: unknown) => String(x).trim().slice(0, 160)).filter(Boolean))].slice(0, 200) as string[], reasons, intro: String(p.intro ?? "").trim().slice(0, 600) };
}

// ------------------------------------------------------------------ for the team
type Listed = ReturnRow & Pick<ShopOrderRow, "ref" | "name" | "email" | "phone">;
const LIST = "SELECT r.*, o.ref, o.name, o.email, o.phone FROM return_requests r JOIN shop_orders o ON o.id = r.order_id";
router.get("/returns", wrap((req, res) => {
  const requests = all<Listed>(`${LIST} ORDER BY CASE r.status WHEN 'requested' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, r.id DESC LIMIT 500`);
  const recent = all<ReturnRow>("SELECT * FROM return_requests WHERE status != 'declined' AND created_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-90 day')");
  const tally = (keys: (r: ReturnRow) => string[]) => { const m = new Map<string, number>(); for (const r of recent) for (const k of new Set(keys(r))) m.set(k, (m.get(k) ?? 0) + 1); return [...m].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value).slice(0, 8); };
  const value = (list: ReturnRow[]): number => cents(list.reduce((s, r) => s + r.amount, 0));
  res.json({
    policy: policy(), address: `${publicUrl()}/returns`, currency: deliverySetup().currency, requests,
    delivered: count("SELECT COUNT(*) n FROM shop_orders WHERE status = 'delivered'"),
    totals: { waiting: count("SELECT COUNT(*) n FROM return_requests WHERE status = 'requested'"), recent: recent.length, value: value(recent), kept: value(recent.filter((r) => r.wants !== "refund")) },
    reasons: tally((r) => [r.reason]), products: tally((r) => r.lines.map((l) => l.name)),
  });
}));
router.put("/returns", wrap((req, res) => {
  const p = cleanPolicy(req.body ?? {});
  setSetting("returns", JSON.stringify(p));
  logActivity("commerce", `Return rules saved, page ${p.on ? "on" : "off"}`);
  res.json(p);
}));

const NEXT: Record<ReturnRow["status"], readonly string[]> = { requested: ["approved", "declined"], approved: ["done", "declined"], declined: [], done: [] };
router.post("/returns/:id/status", wrap((req, res) => {
  const to = String(req.body?.status);
  const done = tx(() => {
    const r = get<Listed>(`${LIST} WHERE r.id = ?`, idParam(req));
    if (!r) throw notFound("Return");
    if (!NEXT[r.status].includes(to)) throw new HttpError(409, "This return can't be changed to that");
    let code = "";
    if (to === "done" && r.wants === "credit") {
      code = `BACK-${randomToken(12).replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8)}`;
      const ends = new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10);
      run("INSERT INTO promotions (code, name, kind, value, ends_on, max_uses) VALUES (?,?,'amount',?,?,1)", code, `Store credit for order ${r.ref}`.slice(0, 120), cents(r.amount * (1 + r.bonus / 100)), ends);
    }
    run("UPDATE return_requests SET status = ?, code = ? WHERE id = ?", to, code, r.id);
    return get<Listed>(`${LIST} WHERE r.id = ?`, r.id)!;
  });
  logActivity("commerce", `Return for order ${done.ref} ${to}`);
  if (to === "done") void emit("return.done", `Return for order ${done.ref} finished: ${LABEL[done.wants]}`, { order: done.ref, email: done.email, wants: done.wants, amount: done.amount, fee: done.fee, code: done.code || null });
  res.json(done);
}));

// ------------------------------------------------------------------ the customer's page
export const returnsOpen = (): boolean => policy().on && isModuleOn("commerce") && isModuleOn("customers");
function open(): Policy {
  if (!returnsOpen()) throw notFound("This page");
  return policy();
}
const stays = (l: ShopLine, p: Policy): boolean => p.never.some((w) => l.name.toLowerCase().includes(w.toLowerCase()));
/** What they could take instead: other products from the same category. */
function ideas(o: ShopOrderRow): string[] {
  const shop = storefront();
  const own = o.lines.map((l) => l.name.toLowerCase());
  const sku = shop.find((p) => own.includes(p.name.toLowerCase()))?.sku;
  return sku ? recommend("similar", { sku, limit: 6 }).flatMap((r) => shop.find((p) => p.sku === r.sku)?.name ?? []).filter((n) => !own.includes(n.toLowerCase())).slice(0, 4) : [];
}
router.get("/public/returns", wrap((req, res) => {
  const { days, wants, bonus, fee, reasons, intro } = open();
  res.json({ look: pageLook(), currency: deliverySetup().currency, days, wants, bonus, fee, reasons, intro });
}));

/** Without products in the file, the whole order goes back as one. */
const linesOf = (o: ShopOrderRow): ShopLine[] => (o.lines.length ? o.lines : [{ name: `Order ${o.ref}`, quantity: 1, price: o.total }]);
function eligible(o: ShopOrderRow, p: Policy): void {
  if (o.status !== "delivered") throw new HttpError(409, "This order has not been delivered yet, or was cancelled.");
  const last = new Date(Date.parse(o.delivered_on ?? o.ordered_on) + p.days * 86400000).toISOString().slice(0, 10);
  if (last < new Date().toISOString().slice(0, 10)) throw new HttpError(409, `Orders can go back within ${p.days} days. For this order that was until ${last}.`);
}
const existing = (o: ShopOrderRow): ReturnRow | undefined => get<ReturnRow>("SELECT * FROM return_requests WHERE order_id = ? AND status != 'declined' ORDER BY id DESC", o.id);
/** What these products cost the customer: never more than they paid, also after a discount. */
function worth(o: ShopOrderRow, picked: ShopLine[]): number {
  const sum = (l: ShopLine[]): number => l.reduce((s, x) => s + (x.price ?? 0) * x.quantity, 0);
  const all = sum(linesOf(o));
  const units = (l: ShopLine[]): number => l.reduce((s, x) => s + x.quantity, 0);
  if (linesOf(o).some((l) => l.price === null) || !all) return cents((o.total * units(picked)) / units(linesOf(o)));
  return cents(sum(picked) * Math.min(1, o.total / all));
}

router.post("/public/returns/find", publicSends, wrap((req, res) => {
  const p = open();
  const o = theirs(req.body ?? {});
  const r = existing(o);
  if (r) return res.json({ order: o.ref, status: r.status, wants: r.wants });
  eligible(o, p);
  if (linesOf(o).every((l) => stays(l, p))) throw new HttpError(409, "The products in this order can't be sent back.");
  res.json({ order: o.ref, status: null, ideas: p.wants.includes("exchange") ? ideas(o) : [], items: linesOf(o).map((l) => ({ name: l.name, quantity: l.quantity, stays: stays(l, p), each: worth(o, [{ ...l, quantity: 1 }]) })) });
}));
router.post("/public/returns", publicSends, wrap((req, res) => {
  const p = open();
  const b: Body = req.body ?? {};
  if (b.website) return res.json({ status: "requested" });
  const o = theirs(b);
  eligible(o, p);
  if (existing(o)) throw new HttpError(409, "There is already a return for this order");
  if (!p.wants.includes(b.wants)) throw bad("Pick what you would like");
  if (!p.reasons.includes(b.reason)) throw bad("Pick a reason");
  const given: Body = b.quantities ?? {};
  const picked = linesOf(o).flatMap((l, i) => {
    const q = Number(given[i] ?? 0);
    if (!Number.isInteger(q) || q < 0 || q > l.quantity) throw bad(`Pick a number from 0 to ${l.quantity} for ${l.name}`);
    if (q && stays(l, p)) throw bad(`${l.name} can't be sent back`);
    return q ? [{ ...l, quantity: q }] : [];
  });
  if (!picked.length) throw bad("Pick at least one product");
  const note = String(b.note ?? "").trim().slice(0, 1000);
  if (b.wants === "exchange" && !note) throw bad("Tell us what you would like instead, such as a size or colour");
  const total = worth(o, picked);
  const status = p.autoUpTo > 0 && total <= p.autoUpTo ? "approved" : "requested";
  const fee = b.wants === "refund" ? Math.min(p.fee, total) : 0;
  run("INSERT INTO return_requests (order_id, lines, amount, bonus, fee, reason, note, wants, status) VALUES (?,?,?,?,?,?,?,?,?)", o.id, JSON.stringify(picked), total, b.wants === "credit" ? p.bonus : 0, fee, b.reason, note, b.wants, status);
  void emit("return.requested", `Order ${o.ref}: customer asks for ${LABEL[b.wants as Wants]} (${amountText(total)})`, { order: o.ref, email: o.email, wants: b.wants, reason: b.reason, amount: total, fee, status });
  res.status(201).json({ status, wants: b.wants });
}));
