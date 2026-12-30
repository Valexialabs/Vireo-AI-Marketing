// Delivery risk: orders that come back unpaid, what they cost, and who may pay on delivery.
import express from "express";
import { get, logActivity, run, tx } from "@vireo/db";
import type { ShopOrderRow } from "@vireo/db";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { decideCod, deliveryReport, deliverySetup, digits, forget, loadOrders, saveSetup } from "../services/delivery.ts";
import type { LoadReport } from "../services/delivery.ts";
import { isModuleOn } from "../services/permissions.ts";
import { sdkKey } from "../services/sdkKey.ts";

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
  if (apply) logActivity("commerce", `Order file loaded: ${out!.added} new, ${out!.changed} updated`);
  res.json({ ...out!, applied: apply });
}));

router.post("/delivery/orders/:id", wrap((req, res) => {
  const o = get<ShopOrderRow>("SELECT * FROM shop_orders WHERE id = ?", idParam(req));
  if (!o) throw notFound("Order");
  if (o.status !== "open") throw new HttpError(409, "This order has already left, or was cancelled");
  const action = req.body?.action;
  if (action === "confirm") run("UPDATE shop_orders SET confirmed = 1 WHERE id = ?", o.id);
  else if (action === "cancel") run("UPDATE shop_orders SET status = 'cancelled' WHERE id = ?", o.id);
  else throw bad("Pick confirm or cancel");
  logActivity("commerce", `Order ${o.ref} ${action === "confirm" ? "confirmed by the customer" : "cancelled before sending"}`);
  res.json({ ok: true });
}));

/**
 * For the website's checkout: may this order be paid on delivery? The answer never says why, and there is a
 * tight limit, so nobody can use it to find out about other people.
 */
router.post("/sdk/cod", rateLimit({ windowMs: 10 * 60_000, max: 40, name: "checkout questions" }), wrap((req, res) => {
  if ((req.get("x-vireo-key") || req.body?.sdkKey) !== sdkKey()) throw new HttpError(401, "Invalid or missing SDK key");
  if (!isModuleOn("commerce") || !isModuleOn("customers")) return res.json({ cod: "allow", message: "" });
  const b = req.body ?? {};
  const total = Number(b.total);
  if (!Number.isFinite(total) || total < 0) throw bad("total is required");
  const { rules } = deliverySetup();
  const { cod } = decideCod({ total, pincode: String(b.pincode ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10), phone: digits(b.phone), email: String(b.email ?? "").trim().toLowerCase().slice(0, 254), lines: [] }, rules);
  res.json({ cod, message: cod === "prepaid" ? rules.message : "" });
}));
