// Delivery risk: orders that come back unpaid, what they cost, and who may pay on delivery.
import express from "express";
import { get, logActivity, run, tx } from "@vireo/db";
import type { ShopOrderRow } from "@vireo/db";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { arrival, codOffers, decideCod, deliveryReport, deliverySetup, digits, forget, loadOrders, saveSetup, theirOrder, trackLink, waLink } from "../services/delivery.ts";
import type { LoadReport } from "../services/delivery.ts";
import { isModuleOn } from "../services/permissions.ts";
import { sdkKey } from "../services/sdkKey.ts";
import { emit } from "../services/webhooks.ts";
import { recommend } from "@vireo/engine";
import { storefront } from "../services/commerce.ts";
import { productLink } from "./feeds.ts";
import { pageLook, publicSends } from "./forms.ts";
import { returnsOpen } from "./returns.ts";

export const router = express.Router();

router.get("/delivery", wrap((req, res) => {
  const days = Number(req.query.days ?? 90);
  res.json(deliveryReport([30, 90, 365].includes(days) ? days : 90));
}));
router.put("/delivery", wrap((req, res) => {
  const s = saveSetup(req.body ?? {});
  logActivity("commerce", `Delivery rules saved, ${s.rules.on ? "on" : "off"}`);
  res.json(s);
}));

class Preview extends Error {}
/** The same steps run for a preview and for real; a preview is rolled back. */
router.post("/delivery/import", wrap((req, res) => {
  const apply = req.body?.apply === true;
  let out: LoadReport | undefined;
  try {
    tx(() => {
      out = loadOrders(String(req.body?.text ?? ""));
      if (!apply) throw new Preview();
    });
  } catch (e) {
    if (!(e instanceof Preview)) throw e;
  } finally {
    forget();
  }
  const { problems, ...report } = out!;
  // Your WhatsApp or email service can write to them by itself. A first, very large file does not send thousands.
  if (apply) for (const p of problems.slice(0, 200)) void emit("order.problem", `Order ${p.order} could not be delivered: ${p.problem}`, p);
  if (apply) logActivity("commerce", `Order file loaded: ${out!.added} new, ${out!.changed} updated`);
  res.json({ ...report, problems: problems.length, applied: apply });
}));

router.post("/delivery/orders/:id", wrap((req, res) => {
  const o = get<ShopOrderRow>("SELECT * FROM shop_orders WHERE id = ?", idParam(req));
  if (!o) throw notFound("Order");
  const action = req.body?.action;
  if (action === "asked") {
    if (o.status !== "shipped") throw new HttpError(409, "This parcel is not on its way");
    run("UPDATE shop_orders SET asked_on = date('now') WHERE id = ?", o.id);
    return res.json({ ok: true });
  }
  if (o.status !== "open") throw new HttpError(409, "This order has already left, or was cancelled");
  if (action === "confirm") run("UPDATE shop_orders SET confirmed = 1 WHERE id = ?", o.id);
  else if (action === "cancel") run("UPDATE shop_orders SET status = 'cancelled' WHERE id = ?", o.id);
  else if (action === "paid") run("UPDATE shop_orders SET payment = 'prepaid', paid = 1 WHERE id = ?", o.id);
  else throw bad("Pick confirm, paid or cancel");
  logActivity("commerce", `Order ${o.ref} ${action === "confirm" ? "confirmed by the customer" : action === "paid" ? "paid online instead of on delivery" : "cancelled before sending"}`);
  res.json({ ok: true });
}));

/**
 * For the website's checkout: may this order be paid on delivery? The answer never says why, and there is a
 * tight limit, so nobody can use it to find out about other people.
 */
router.post("/sdk/cod", rateLimit({ windowMs: 10 * 60_000, max: 40, name: "checkout questions" }), wrap((req, res) => {
  if ((req.get("x-vireo-key") || req.body?.sdkKey) !== sdkKey()) throw new HttpError(401, "Invalid or missing SDK key");
  if (!isModuleOn("commerce") || !isModuleOn("customers")) return res.json({ cod: "allow", message: "", fee: 0, saving: 0, payNow: 0 });
  const b = req.body ?? {};
  const total = Number(b.total);
  if (!Number.isFinite(total) || total < 0) throw bad("total is required");
  const setup = deliverySetup();
  const answer = decideCod({ total, pincode: String(b.pincode ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10), phone: digits(b.phone), email: String(b.email ?? "").trim().toLowerCase().slice(0, 254), lines: [] }, setup.rules);
  res.json({ cod: answer.cod, message: answer.cod === "prepaid" ? setup.rules.message : "", ...codOffers(total, answer, setup) });
}));

/** For product pages and the checkout: when would an order placed now arrive? Null while there are too few deliveries to say. */
router.get("/sdk/delivery-date", wrap((req, res) => {
  if (req.get("x-vireo-key") !== sdkKey()) throw new HttpError(401, "Invalid or missing SDK key");
  res.json(isModuleOn("commerce") ? arrival(String(req.query.pincode ?? "")) : null);
}));

// ------------------------------------------------------------------ the page where customers follow an order
function trackingOpen() {
  const s = deliverySetup();
  if (!s.tracking.on || !isModuleOn("commerce") || !isModuleOn("customers")) throw notFound("This page");
  return s;
}
router.get("/public/tracking", wrap((req, res) => { trackingOpen(); res.json({ look: pageLook() }); }));
router.post("/public/tracking", publicSends, wrap((req, res) => {
  const s = trackingOpen();
  const o = theirOrder(req.body ?? {});
  const shop = storefront();
  const bought = o.lines.flatMap((l) => shop.find((p) => p.name.toLowerCase() === l.name.toLowerCase()) ?? []);
  // Only products with a page of their own: a picture nobody can click helps nobody.
  const more = s.tracking.products && o.status !== "cancelled" ? recommend(bought[0] ? "together" : "popular", { sku: bought[0]?.sku, limit: 8 }).flatMap((r) => { const p = shop.find((x) => x.sku === r.sku), url = productLink(r.sku); return p && url && !bought.includes(p) ? [{ name: p.name, price: p.price, image: p.image, url }] : []; }).slice(0, 3) : [];
  const due = o.status === "open" || o.status === "shipped" ? arrival(o.pincode, o.ordered_on) : null;
  res.json({
    order: o.ref, status: o.status, ordered_on: o.ordered_on, shipped_on: o.shipped_on, delivered_on: o.delivered_on, problem: !!o.problem, courier: o.courier, tracking: o.tracking, link: trackLink(o, s),
    // A day that has already gone by is no answer.
    due: due && due.to >= new Date().toISOString().slice(0, 10) ? due : null, late: !!due && due.to < new Date().toISOString().slice(0, 10),
    items: o.lines.map((l) => ({ name: l.name, quantity: l.quantity })), ask: waLink(s.tracking.phone, `Hello, I have a question about my order ${o.ref}.`, s), returns: o.status === "delivered" && returnsOpen(), more, currency: s.currency,
  });
}));
