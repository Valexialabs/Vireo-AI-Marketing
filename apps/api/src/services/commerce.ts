// B2B commerce rules: what each customer may order, at what price, and what happens to an order.
import { all, get, logActivity, run, tx } from "@vireo/db";
import type { AccountRow, OrderLine, OrderRow, OrderStatus, ProductRow, PromotionRow, QuoteRow } from "@vireo/db";
import { randomToken, sha256 } from "./crypto.ts";
import { HttpError, bad, notFound } from "../lib/http.ts";
import { assetUrl } from "./assets.ts";

export const cents = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

type WithImage = ProductRow & { file_key: string | null };
export const PRODUCT_SQL = "SELECT p.*, a.file_key FROM products p LEFT JOIN assets a ON a.id = p.asset_id";
export const presentProduct = ({ file_key, ...p }: WithImage) => ({ ...p, active: !!p.active, image: file_key ? assetUrl(file_key) : null });
export const listProducts = (where = "1=1") => all<WithImage>(`${PRODUCT_SQL} WHERE ${where} ORDER BY p.name`).map(presentProduct);

/** What the public website may see: products on sale at list price. No customer prices. */
export const storefront = () => listProducts("p.active = 1").map(({ sku, name, description, category, price, stock, image }) => ({ sku, name, description, category, price, inStock: stock > 0, image }));

/** Contract price first, then the customer's discount, then list price. */
export function priceFor(account: Pick<AccountRow, "discount" | "prices">, product: Pick<ProductRow, "id" | "price">): { price: number; reason: "contract" | "discount" | "list" } {
  const contract = account.prices[String(product.id)];
  if (contract !== undefined) return { price: contract, reason: "contract" };
  if (account.discount > 0) return { price: cents(product.price * (1 - account.discount / 100)), reason: "discount" };
  return { price: product.price, reason: "list" };
}

export function findAccount(id: number): AccountRow {
  const a = get<AccountRow>("SELECT * FROM accounts WHERE id = ?", id);
  if (!a) throw notFound("Customer");
  return a;
}

export const catalogFor = (account: AccountRow) =>
  listProducts("p.active = 1")
    .filter((p) => !account.product_ids || account.product_ids.includes(p.id))
    .map((p) => ({ ...p, listPrice: p.price, ...priceFor(account, p) }));

/** The visitor id this customer's orders are recorded under, for analytics and customer data. */
export const accountVisitorId = (code: string): string => `account_${code}`;

function confirm(order: Pick<OrderRow, "id" | "lines" | "total" | "account_code">): void {
  for (const l of order.lines) {
    const r = run("UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?", l.quantity, l.product_id, l.quantity);
    if (!r.changes) throw new HttpError(409, `Not enough stock of ${l.name}`);
  }
  run("UPDATE orders SET status = 'confirmed' WHERE id = ?", order.id);
  run("INSERT INTO events (user_id, type, name, value, attributes) VALUES (?, 'event', 'purchase', ?, ?)", accountVisitorId(order.account_code), order.total, JSON.stringify({ source: "commerce" }));
}

const today = (): string => new Date().toISOString().slice(0, 10);

/** The promotion behind a code, when customers can use it today. */
export const usablePromo = (code: string): PromotionRow | undefined => {
  const p = code ? get<PromotionRow>("SELECT * FROM promotions WHERE code = ? AND active = 1", code) : undefined;
  return p && (!p.starts_on || p.starts_on <= today()) && (!p.ends_on || p.ends_on >= today()) && (p.max_uses === null || p.uses < p.max_uses) ? p : undefined;
};

/** What a promotion code takes off these lines. Throws with the reason when it can't be used. */
export function promoDiscount(code: string, lines: OrderLine[]): { code: string; amount: number } {
  const p = get<PromotionRow>("SELECT * FROM promotions WHERE code = ?", code.trim().toUpperCase());
  const now = today();
  if (!p || !p.active) throw bad("This promotion code doesn't exist or is switched off");
  if (p.starts_on && now < p.starts_on) throw bad(`This code starts on ${p.starts_on}`);
  if (p.ends_on && now > p.ends_on) throw bad(`This code ended on ${p.ends_on}`);
  if (p.max_uses !== null && p.uses >= p.max_uses) throw bad("This code has been used up");
  const total = lines.reduce((s, l) => s + l.price * l.quantity, 0);
  if (total < p.min_total) throw bad(`This code needs an order of at least $${p.min_total}`);
  const inCategory = p.category ? new Set(all<{ id: number }>("SELECT id FROM products WHERE category = ?", p.category).map((x) => x.id)) : null;
  const base = lines.filter((l) => !inCategory || inCategory.has(l.product_id)).reduce((s, l) => s + l.price * l.quantity, 0);
  if (!base) throw bad(`This code is for ${p.category} products`);
  return { code: p.code, amount: cents(Math.min(base, p.kind === "percent" ? (base * p.value) / 100 : p.value)) };
}

/** Turn "product and quantity" from a form into priced lines this customer may order. */
export function priceLines(account: AccountRow, items: unknown): OrderLine[] {
  if (!Array.isArray(items)) throw bad("Add at least one product");
  const wanted = new Map<number, number>();
  for (const i of items as { product_id?: unknown; quantity?: unknown }[]) {
    const quantity = Number(i?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) throw bad("Quantities must be whole numbers from 1");
    const id = Number(i?.product_id);
    wanted.set(id, (wanted.get(id) ?? 0) + quantity);
  }
  if (!wanted.size) throw bad("Add at least one product");
  // Prices always come from here, never from the request.
  const catalog = new Map(catalogFor(account).map((p) => [p.id, p]));
  return [...wanted].map(([id, quantity]) => {
    const p = catalog.get(id);
    if (!p) throw bad(`A product is not in ${account.name}'s catalogue`);
    return { product_id: id, sku: p.sku, name: p.name, quantity, price: p.price };
  });
}
export const linesTotal = (lines: OrderLine[]): number => cents(lines.reduce((s, l) => s + l.price * l.quantity, 0));

/** `quoted` lines were priced by us in a quote, so they skip the price list and the approval limit. */
export function placeOrder(input: { accountId: number; po: string; items?: unknown; promo?: string; quoted?: OrderLine[] }): OrderRow {
  const account = findAccount(input.accountId);
  const lines = input.quoted ?? priceLines(account, input.items);
  for (const l of lines) {
    const stock = get<{ stock: number }>("SELECT stock FROM products WHERE id = ?", l.product_id)?.stock ?? 0;
    if (stock < l.quantity) throw new HttpError(409, `Only ${stock} of ${l.name} in stock`);
  }
  const promo = input.promo?.trim() ? promoDiscount(input.promo, lines) : null;
  const total = cents(linesTotal(lines) - (promo?.amount ?? 0));
  const waits = !input.quoted && account.approval_limit !== null && total > account.approval_limit;
  const id = tx(() => {
    const id = Number(run("INSERT INTO orders (account_id, account_name, account_code, po_number, lines, discount, promo_code, total, status) VALUES (?,?,?,?,?,?,?,?, 'awaiting_approval')", account.id, account.name, account.code, input.po, JSON.stringify(lines), promo?.amount ?? 0, promo?.code ?? "", total).lastInsertRowid);
    if (promo) run("UPDATE promotions SET uses = uses + 1 WHERE code = ?", promo.code);
    if (!waits) confirm({ id, lines, total, account_code: account.code });
    return id;
  });
  logActivity("commerce", `Order #${id} for ${account.name}: ${waits ? "waiting for approval" : "confirmed"}`);
  return get<OrderRow>("SELECT * FROM orders WHERE id = ?", id)!;
}

const NEXT: Record<OrderStatus, readonly OrderStatus[]> = { awaiting_approval: ["confirmed", "cancelled"], confirmed: ["shipped", "cancelled"], shipped: [], cancelled: [] };

export function moveOrder(id: number, to: unknown): OrderRow {
  const o = get<OrderRow>("SELECT * FROM orders WHERE id = ?", id);
  if (!o) throw notFound("Order");
  if (!NEXT[o.status].includes(to as OrderStatus)) throw new HttpError(409, `An order that is ${o.status.replace("_", " ")} can't be changed to that`);
  tx(() => {
    if (to === "confirmed") return confirm(o);
    if (to === "cancelled" && o.status === "confirmed") {
      for (const l of o.lines) run("UPDATE products SET stock = stock + ? WHERE id = ?", l.quantity, l.product_id);
      run("INSERT INTO events (user_id, type, name, value, attributes) VALUES (?, 'event', 'order_cancelled', ?, ?)", accountVisitorId(o.account_code), o.total, JSON.stringify({ source: "commerce" }));
    }
    if (to === "cancelled" && o.promo_code) run("UPDATE promotions SET uses = MAX(0, uses - 1) WHERE code = ?", o.promo_code);
    run("UPDATE orders SET status = ? WHERE id = ?", to as OrderStatus, o.id);
  });
  logActivity("commerce", `Order #${o.id} for ${o.account_name} ${String(to)}`);
  return get<OrderRow>("SELECT * FROM orders WHERE id = ?", o.id)!;
}

// ------------------------------------------------------------------ quotes
export function findQuote(id: number, accountId?: number): QuoteRow {
  const q = get<QuoteRow>("SELECT * FROM quotes WHERE id = ?", id);
  if (!q || (accountId !== undefined && q.account_id !== accountId)) throw notFound("Quote");
  return q;
}
export function requestQuote(account: AccountRow, items: unknown, message: string): QuoteRow {
  const lines = priceLines(account, items);
  const id = Number(run("INSERT INTO quotes (account_id, lines, total, message) VALUES (?,?,?,?)", account.id, JSON.stringify(lines), linesTotal(lines), message.trim().slice(0, 1000)).lastInsertRowid);
  logActivity("commerce", `${account.name} asked for a quote (#${id})`);
  return findQuote(id);
}
/** Send our price. Only prices change; what the customer asked for stays. */
export function sendQuote(id: number, prices: unknown, validUntil: unknown): QuoteRow {
  const q = findQuote(id);
  if (q.status !== "requested" && q.status !== "sent") throw new HttpError(409, `This quote is already ${q.status}`);
  const until = String(validUntil ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < today()) throw bad("Pick the last day this price is valid");
  const given = (prices ?? {}) as Record<string, unknown>;
  const lines = q.lines.map((l) => {
    const price = given[l.product_id] === undefined || given[l.product_id] === "" ? l.price : Number(given[l.product_id]);
    if (!Number.isFinite(price) || price < 0) throw bad(`Enter a price for ${l.name}`);
    return { ...l, price: cents(price) };
  });
  run("UPDATE quotes SET lines=?, total=?, valid_until=?, status='sent' WHERE id=?", JSON.stringify(lines), linesTotal(lines), until, q.id);
  logActivity("commerce", `Quote #${q.id} sent`);
  return findQuote(q.id);
}
export function declineQuote(id: number, accountId?: number): QuoteRow {
  const q = findQuote(id, accountId);
  if (q.status !== "requested" && q.status !== "sent") throw new HttpError(409, `This quote is already ${q.status}`);
  run("UPDATE quotes SET status='declined' WHERE id=?", q.id);
  logActivity("commerce", `Quote #${q.id} declined`);
  return findQuote(q.id);
}
export function acceptQuote(id: number, accountId: number, po: string): OrderRow {
  const q = findQuote(id, accountId);
  if (q.status !== "sent") throw new HttpError(409, q.status === "requested" ? "We haven't priced this quote yet" : `This quote is already ${q.status}`);
  if (q.valid_until && q.valid_until < today()) throw new HttpError(409, `This quote ended on ${q.valid_until}. Ask for a new one.`);
  const order = placeOrder({ accountId, po, quoted: q.lines });
  run("UPDATE quotes SET status='accepted', order_id=? WHERE id=?", order.id, q.id);
  return order;
}

// ------------------------------------------------------------------ self-service portal
/** Make a new private link for a business customer. The old one stops working. Only a hash is kept. */
export function newPortalToken(account: AccountRow): string {
  const token = randomToken(24);
  run("UPDATE accounts SET portal_hash = ? WHERE id = ?", sha256(token), account.id);
  logActivity("commerce", `Self-service link made for ${account.name}`);
  return token;
}
export function portalAccount(token: string | undefined): AccountRow {
  const a = token ? get<AccountRow>("SELECT * FROM accounts WHERE portal_hash = ?", sha256(token)) : undefined;
  if (!a) throw new HttpError(401, "This link doesn't work any more. Ask your contact for a new one.");
  return a;
}
