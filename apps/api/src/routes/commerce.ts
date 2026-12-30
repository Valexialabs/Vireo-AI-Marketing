// Commerce: products, business customers with their own catalogue and prices, and orders.
import express from "express";
import { all, get, logActivity, run } from "@vireo/db";
import type { AccountRow, OrderRow, ProductRow, PromotionRow, QuoteRow } from "@vireo/db";
import { bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { imageId } from "../services/assets.ts";
import { acceptQuote, catalogFor, cents, declineQuote, findAccount, findQuote, linesTotal, listProducts, moveOrder, newPortalToken, placeOrder, portalAccount, priceLines, promoDiscount, requestQuote, sendQuote } from "../services/commerce.ts";

export const router = express.Router();

function money(v: unknown, label: string): number {
  const n = v === "" || v == null ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 10_000_000) throw bad(`${label} must be a number from 0`);
  return cents(n);
}

// ------------------------------------------------------------------ products
router.get("/commerce/products", (req, res) => res.json(listProducts()));

function validateProduct(b: Body, old?: ProductRow) {
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 160);
  const sku = String(b.sku ?? old?.sku ?? "").trim().toUpperCase();
  if (!name) throw bad("Give the product a name");
  if (!/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(sku)) throw bad("The SKU can use letters, numbers, dots, - and _");
  if (get("SELECT id FROM products WHERE sku = ? AND id != ?", sku, old?.id ?? 0)) throw bad(`SKU ${sku} is already used`);
  const stock = Number(b.stock ?? old?.stock ?? 0);
  if (!Number.isInteger(stock) || stock < 0) throw bad("Stock must be a whole number from 0");
  return {
    name, sku, stock,
    description: String(b.description ?? old?.description ?? "").trim().slice(0, 2000),
    category: String(b.category ?? old?.category ?? "").trim().slice(0, 60),
    price: money(b.price ?? old?.price, "Price"),
    active: (b.active === undefined ? (old ? !!old.active : true) : b.active === true) ? 1 : 0,
    asset_id: b.asset_id === undefined ? (old?.asset_id ?? null) : imageId(b.asset_id, old?.asset_id),
  };
}
const oneProduct = (id: number) => listProducts(`p.id = ${Number(id)}`)[0];

router.post(
  "/commerce/products",
  wrap((req, res) => {
    const p = validateProduct(req.body ?? {});
    const id = Number(run("INSERT INTO products (sku, name, description, category, price, stock, active, asset_id) VALUES (?,?,?,?,?,?,?,?)", p.sku, p.name, p.description, p.category, p.price, p.stock, p.active, p.asset_id).lastInsertRowid);
    logActivity("commerce", `Product "${p.name}" added`);
    res.status(201).json(oneProduct(id));
  }),
);
router.put(
  "/commerce/products/:id",
  wrap((req, res) => {
    const old = get<ProductRow>("SELECT * FROM products WHERE id = ?", idParam(req));
    if (!old) throw notFound("Product");
    const p = validateProduct(req.body ?? {}, old);
    run("UPDATE products SET sku=?, name=?, description=?, category=?, price=?, stock=?, active=?, asset_id=? WHERE id=?", p.sku, p.name, p.description, p.category, p.price, p.stock, p.active, p.asset_id, old.id);
    logActivity("commerce", `Product "${p.name}" updated`);
    res.json(oneProduct(old.id));
  }),
);
router.delete(
  "/commerce/products/:id",
  wrap((req, res) => {
    const p = get<ProductRow>("SELECT * FROM products WHERE id = ?", idParam(req));
    if (p) {
      run("DELETE FROM products WHERE id = ?", p.id);
      logActivity("commerce", `Product "${p.name}" deleted`);
    }
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ business customers
router.get("/commerce/accounts", (req, res) =>
  res.json(all<AccountRow>("SELECT a.*, (SELECT COUNT(*) FROM orders o WHERE o.account_id = a.id) AS order_count, (SELECT COALESCE(SUM(total),0) FROM orders o WHERE o.account_id = a.id AND o.status IN ('confirmed','shipped')) AS revenue FROM accounts a ORDER BY a.name").map(({ portal_hash, ...a }) => ({ ...a, portal: !!portal_hash }))),
);
router.get("/commerce/accounts/:id/catalog", wrap((req, res) => res.json(catalogFor(findAccount(idParam(req))))));

function validateAccount(b: Body, old?: AccountRow) {
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 160);
  const code = String(b.code ?? old?.code ?? "").trim().toUpperCase();
  if (!name) throw bad("Give the customer a name");
  if (!/^[A-Z0-9][A-Z0-9_-]{1,29}$/.test(code)) throw bad("The customer code needs 2 to 30 letters, numbers, - or _");
  if (get("SELECT id FROM accounts WHERE code = ? AND id != ?", code, old?.id ?? 0)) throw bad(`Customer code ${code} is already used`);
  const discount = Number(b.discount ?? old?.discount ?? 0);
  if (!Number.isFinite(discount) || discount < 0 || discount > 100) throw bad("The discount must be from 0 to 100%");
  const known = new Set(all<{ id: number }>("SELECT id FROM products").map((p) => p.id));
  const ids: unknown = b.product_ids === undefined ? (old?.product_ids ?? null) : b.product_ids;
  if (ids !== null && !Array.isArray(ids)) throw bad("The catalogue must be a list of products");
  const prices: Record<string, number> = {};
  for (const [id, price] of Object.entries((b.prices ?? old?.prices ?? {}) as Record<string, unknown>)) if (known.has(Number(id)) && price !== "" && price !== null) prices[Number(id)] = money(price, "Contract price");
  const limit: unknown = b.approval_limit === undefined ? (old?.approval_limit ?? null) : b.approval_limit;
  return { name, code, discount, prices, product_ids: ids === null ? null : [...new Set(ids.map(Number))].filter((id) => known.has(id)), email: String(b.email ?? old?.email ?? "").trim().slice(0, 200), approval_limit: limit === null || limit === "" ? null : money(limit, "Approval limit") };
}
router.post(
  "/commerce/accounts",
  wrap((req, res) => {
    const a = validateAccount(req.body ?? {});
    const id = run("INSERT INTO accounts (code, name, email, discount, product_ids, prices, approval_limit) VALUES (?,?,?,?,?,?,?)", a.code, a.name, a.email, a.discount, JSON.stringify(a.product_ids), JSON.stringify(a.prices), a.approval_limit).lastInsertRowid;
    logActivity("commerce", `Business customer "${a.name}" added`);
    res.status(201).json(findAccount(Number(id)));
  }),
);
router.put(
  "/commerce/accounts/:id",
  wrap((req, res) => {
    const old = findAccount(idParam(req));
    const a = validateAccount(req.body ?? {}, old);
    run("UPDATE accounts SET code=?, name=?, email=?, discount=?, product_ids=?, prices=?, approval_limit=? WHERE id=?", a.code, a.name, a.email, a.discount, JSON.stringify(a.product_ids), JSON.stringify(a.prices), a.approval_limit, old.id);
    logActivity("commerce", `Business customer "${a.name}" updated`);
    res.json(findAccount(old.id));
  }),
);
router.delete(
  "/commerce/accounts/:id",
  wrap((req, res) => {
    const a = findAccount(idParam(req));
    run("DELETE FROM accounts WHERE id = ?", a.id);
    logActivity("commerce", `Business customer "${a.name}" deleted`);
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ orders
router.get("/commerce/orders", (req, res) => res.json(all<OrderRow>("SELECT * FROM orders ORDER BY id DESC LIMIT 500")));
router.post(
  "/commerce/orders",
  wrap((req, res) => {
    const b: Body = req.body ?? {};
    res.status(201).json(placeOrder({ accountId: Number(b.account_id), po: po(b), items: b.items, promo: String(b.promo_code ?? "") }));
  }),
);
router.post("/commerce/orders/:id/status", wrap((req, res) => res.json(moveOrder(idParam(req), req.body?.status))));

const po = (b: Body): string => String(b?.po_number ?? "").trim().slice(0, 60);

// ------------------------------------------------------------------ promotions
router.get("/commerce/promotions", (req, res) => res.json(all<PromotionRow>("SELECT * FROM promotions ORDER BY id DESC").map((p) => ({ ...p, active: !!p.active }))));
function validatePromotion(b: Body, old?: PromotionRow) {
  const code = String(b.code ?? old?.code ?? "").trim().toUpperCase();
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 120);
  const kind = b.kind ?? old?.kind ?? "percent";
  if (!name) throw bad("Give the promotion a name");
  if (!/^[A-Z0-9][A-Z0-9_-]{2,29}$/.test(code)) throw bad("The code needs 3 to 30 letters, numbers, - or _");
  if (get("SELECT id FROM promotions WHERE code = ? AND id != ?", code, old?.id ?? 0)) throw bad(`Code ${code} is already used`);
  if (kind !== "percent" && kind !== "amount") throw bad("Pick percent or amount");
  const value = money(b.value ?? old?.value, "The discount");
  if (!value || (kind === "percent" && value > 100)) throw bad(kind === "percent" ? "The discount must be from 1 to 100%" : "The discount must be more than 0");
  const date = (v: unknown): string | null => {
    if (!v) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw bad("Enter dates as year-month-day");
    return String(v);
  };
  const starts = date(b.starts_on === undefined ? old?.starts_on : b.starts_on);
  const ends = date(b.ends_on === undefined ? old?.ends_on : b.ends_on);
  if (starts && ends && ends < starts) throw bad("The promotion ends before it starts");
  const uses: unknown = b.max_uses === undefined ? (old?.max_uses ?? null) : b.max_uses;
  const maxUses = uses === null || uses === "" ? null : Number(uses);
  if (maxUses !== null && (!Number.isInteger(maxUses) || maxUses < 1)) throw bad("The number of uses must be a whole number from 1");
  return [code, name, kind, value, money(b.min_total ?? old?.min_total ?? 0, "The minimum order"), String(b.category ?? old?.category ?? "").trim().slice(0, 60), starts, ends, maxUses, (b.active ?? (old ? !!old.active : true)) ? 1 : 0] as const;
}
router.post(
  "/commerce/promotions",
  wrap((req, res) => {
    const p = validatePromotion(req.body ?? {});
    const id = run("INSERT INTO promotions (code, name, kind, value, min_total, category, starts_on, ends_on, max_uses, active) VALUES (?,?,?,?,?,?,?,?,?,?)", ...p).lastInsertRowid;
    logActivity("commerce", `Promotion ${p[0]} added`);
    res.status(201).json(get("SELECT * FROM promotions WHERE id = ?", id));
  }),
);
router.put(
  "/commerce/promotions/:id",
  wrap((req, res) => {
    const old = get<PromotionRow>("SELECT * FROM promotions WHERE id = ?", idParam(req));
    if (!old) throw notFound("Promotion");
    run("UPDATE promotions SET code=?, name=?, kind=?, value=?, min_total=?, category=?, starts_on=?, ends_on=?, max_uses=?, active=? WHERE id=?", ...validatePromotion(req.body ?? {}, old), old.id);
    logActivity("commerce", `Promotion ${old.code} updated`);
    res.json(get("SELECT * FROM promotions WHERE id = ?", old.id));
  }),
);
router.delete(
  "/commerce/promotions/:id",
  wrap((req, res) => {
    run("DELETE FROM promotions WHERE id = ?", idParam(req));
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ quotes and the portal link
router.get("/commerce/quotes", (req, res) => res.json(all("SELECT q.*, a.name AS account_name FROM quotes q JOIN accounts a ON a.id = q.account_id ORDER BY q.id DESC LIMIT 200")));
router.post("/commerce/quotes/:id/send", wrap((req, res) => res.json(sendQuote(idParam(req), req.body?.prices, req.body?.valid_until))));
router.post("/commerce/quotes/:id/decline", wrap((req, res) => res.json(declineQuote(idParam(req)))));
router.post("/commerce/accounts/:id/portal", wrap((req, res) => res.json({ token: newPortalToken(findAccount(idParam(req))) })));
router.delete(
  "/commerce/accounts/:id/portal",
  wrap((req, res) => {
    run("UPDATE accounts SET portal_hash = NULL WHERE id = ?", findAccount(idParam(req)).id);
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ the portal itself
// Public. The secret comes in a header, never in the address, so it stays out of logs.
const buyer = (req: express.Request): AccountRow => portalAccount(req.get("x-portal-token"));
router.get(
  "/portal",
  wrap((req, res) => {
    const a = buyer(req);
    res.json({
      account: { name: a.name, code: a.code, approval_limit: a.approval_limit },
      catalog: catalogFor(a).map(({ id, sku, name, description, category, price, listPrice, stock, image }) => ({ id, sku, name, description, category, price, listPrice, stock, image })),
      orders: all<OrderRow>("SELECT * FROM orders WHERE account_id = ? ORDER BY id DESC LIMIT 50", a.id),
      quotes: all<QuoteRow>("SELECT * FROM quotes WHERE account_id = ? ORDER BY id DESC LIMIT 50", a.id),
    });
  }),
);
router.post(
  "/portal/price",
  wrap((req, res) => {
    const lines = priceLines(buyer(req), req.body?.items);
    const promo = String(req.body?.promo_code ?? "").trim() ? promoDiscount(req.body.promo_code, lines) : null;
    res.json({ subtotal: linesTotal(lines), discount: promo?.amount ?? 0, total: cents(linesTotal(lines) - (promo?.amount ?? 0)) });
  }),
);
router.post("/portal/orders", wrap((req, res) => res.status(201).json(placeOrder({ accountId: buyer(req).id, po: po(req.body), items: req.body?.items, promo: String(req.body?.promo_code ?? "") }))));
router.post("/portal/quotes", wrap((req, res) => res.status(201).json(requestQuote(buyer(req), req.body?.items, String(req.body?.message ?? "")))));
router.post("/portal/quotes/:id/accept", wrap((req, res) => res.status(201).json(acceptQuote(idParam(req), buyer(req).id, po(req.body)))));
router.post("/portal/quotes/:id/decline", wrap((req, res) => res.json(declineQuote(findQuote(idParam(req), buyer(req).id).id))));
