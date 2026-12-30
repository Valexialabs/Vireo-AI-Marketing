// Customer reviews: collected on a public page or loaded from a file, checked by a person, answered, and shown on the website.
import express from "express";
import type { Response } from "express";
import { all, count, get, logActivity, run, tx } from "@vireo/db";
import type { ProductRow, ReviewRow } from "@vireo/db";
import { cell, column, readTable, replyToReview, reviewThemes, toNumber } from "@vireo/ai";
import { HttpError, bad, idParam, notFound, queryString, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { allows, isModuleOn } from "../services/permissions.ts";
import { cleanEmail } from "../services/people.ts";
import { pageLook, publicSends } from "./forms.ts";

export const router = express.Router();

type Row = ReviewRow & { product: string | null; sku: string | null };
const SQL = "SELECT r.*, p.name product, p.sku FROM reviews r LEFT JOIN products p ON p.id = r.product_id";
const find = (id: number): Row => {
  const r = get<Row>(`${SQL} WHERE r.id = ?`, id);
  if (!r) throw notFound("Review");
  return r;
};
const STATES = ["pending", "published", "hidden"];

export interface Stars { count: number; average: number | null; stars: number[] }
/** How many reviews, the average, and how many of each from 1 to 5 stars. */
export function stars(where = "status = 'published'", ...params: (string | number)[]): Stars {
  const rows = all<{ rating: number; n: number }>(`SELECT rating, COUNT(*) n FROM reviews WHERE ${where} GROUP BY rating`, ...params);
  const by = [1, 2, 3, 4, 5].map((s) => rows.find((r) => r.rating === s)?.n ?? 0);
  const n = by.reduce((a, b) => a + b, 0);
  return { count: n, average: n ? Math.round((by.reduce((s, c, i) => s + c * (i + 1), 0) / n) * 10) / 10 : null, stars: by };
}

/** Email addresses are only for people who may see customer data. */
function view(r: Row, res: Response) {
  const mayEmail = allows(principalOf(res).permissions, "customers", "view");
  const bought = !!r.email && count("SELECT COUNT(*) n FROM events e JOIN profile_ids i ON i.user_id = e.user_id JOIN profiles p ON p.id = i.profile_id WHERE p.email = ? AND e.name = 'purchase' AND e.type = 'event'", r.email) > 0;
  return { ...r, email: mayEmail ? r.email : "", known_buyer: bought };
}

router.get("/reviews", wrap((req, res) => {
  const status = queryString(req.query.status);
  if (status && !STATES.includes(status)) throw bad("Unknown status");
  const list = all<Row>(`${SQL} ${status ? "WHERE r.status = ?" : ""} ORDER BY r.id DESC LIMIT 300`, ...(status ? [status] : []));
  res.json({
    reviews: list.map((r) => view(r, res)),
    counts: Object.fromEntries(STATES.map((s) => [s, count("SELECT COUNT(*) n FROM reviews WHERE status = ?", s)])),
    summary: stars(),
    unanswered: count("SELECT COUNT(*) n FROM reviews WHERE status = 'published' AND rating <= 3 AND reply = ''"),
    products: all("SELECT p.id, p.name, COUNT(r.id) reviews, ROUND(AVG(r.rating), 1) average FROM products p LEFT JOIN reviews r ON r.product_id = p.id AND r.status = 'published' WHERE p.active = 1 GROUP BY p.id ORDER BY reviews DESC, p.name"),
  });
}));
router.put("/reviews/:id", wrap((req, res) => {
  const r = find(idParam(req));
  const status = req.body?.status ?? r.status;
  if (!STATES.includes(status)) throw bad("Unknown status");
  run("UPDATE reviews SET status = ?, reply = ? WHERE id = ?", status, String(req.body?.reply ?? r.reply).trim().slice(0, 2000), r.id);
  if (status !== r.status) logActivity("marketing", `Review by ${r.name} (${r.rating} stars) ${status === "published" ? "published" : status === "hidden" ? "hidden" : "set back to waiting"}`);
  res.json(view(find(r.id), res));
}));
router.delete("/reviews/:id", wrap((req, res) => {
  const r = find(idParam(req));
  run("DELETE FROM reviews WHERE id = ?", r.id);
  logActivity("marketing", `Review by ${r.name} (${r.rating} stars) deleted`);
  res.status(204).end();
}));

/** Load reviews from another tool. The same person, text and day is loaded only once. */
router.post("/reviews/import", wrap((req, res) => {
  const rows = readTable(String(req.body?.text ?? ""));
  const heads = { rating: column(rows, /^(rating|stars|score)$/i, /rating|stars/i), body: column(rows, /^(body|review|text|content|comment)$/i, /body|review.*(text|content)|comment/i), title: column(rows, /title|headline|subject/i), name: column(rows, /reviewer.*name|^name$|author|customer/i), email: column(rows, /e-?mail/i), sku: column(rows, /^sku$/i, /sku|product.*(handle|id)/i), product: column(rows, /product.*(name|title)|^product$/i), date: column(rows, /date|created/i) };
  if (!rows.length || !heads.rating) throw bad("The file needs a heading row with at least a column called rating");
  const status = req.body?.publish === true ? "published" : "pending";
  const products = all<ProductRow>("SELECT * FROM products");
  let added = 0, skipped = 0;
  tx(() => {
    for (const r of rows) {
      const rating = Math.round(toNumber(r[heads.rating!]) ?? 0);
      if (rating < 1 || rating > 5) { skipped++; continue; }
      const sku = cell(r, heads.sku).toUpperCase(), productName = cell(r, heads.product).toLowerCase();
      const product = products.find((p) => (sku && p.sku === sku) || (productName && p.name.toLowerCase() === productName));
      const at = Date.parse(cell(r, heads.date));
      const when = new Date(Number.isFinite(at) && at < Date.now() ? at : Date.now()).toISOString();
      const name = cell(r, heads.name).slice(0, 80) || "Customer", body = cell(r, heads.body).slice(0, 4000);
      if (get("SELECT id FROM reviews WHERE name = ? AND body = ? AND rating = ? AND COALESCE(product_id, 0) = ?", name, body, rating, product?.id ?? 0)) { skipped++; continue; }
      run("INSERT INTO reviews (product_id, name, email, rating, title, body, status, origin, created_at) VALUES (?,?,?,?,?,?,?,'import',?)", product?.id ?? null, name, cleanEmail(cell(r, heads.email)) ?? "", rating, cell(r, heads.title).slice(0, 160), body, status, when);
      added++;
    }
  });
  logActivity("marketing", `${added} reviews loaded from a file`);
  res.json({ added, skipped });
}));

router.post("/ai/reviews/:id/reply", wrap(async (req, res) => res.json(await replyToReview(find(idParam(req))))));
router.post("/ai/reviews/themes", wrap(async (req, res) => {
  const list = all<Row>(`${SQL} WHERE r.status != 'hidden' AND (r.body != '' OR r.title != '') ORDER BY r.id DESC LIMIT 150`);
  if (list.length < 3) throw new HttpError(409, "There are not enough reviews yet. Collect at least three.");
  res.json({ reviews: list.length, ...(await reviewThemes(list)) });
}));

// ------------------------------------------------------------------ the public page
/** What the website may show: never an email address. */
export function publishedReviews(sku?: string) {
  const p = sku ? get<ProductRow>("SELECT * FROM products WHERE sku = ? AND active = 1", sku.toUpperCase()) : undefined;
  if (sku && !p) throw notFound("Product");
  const list = all<Row>(`${SQL} WHERE r.status = 'published' ${p ? "AND r.product_id = ?" : ""} ORDER BY r.created_at DESC LIMIT 100`, ...(p ? [p.id] : []));
  return {
    product: p ? { sku: p.sku, name: p.name } : null,
    summary: p ? stars("status = 'published' AND product_id = ?", p.id) : stars(),
    reviews: list.map((r) => ({ name: r.name, rating: r.rating, title: r.title, body: r.body, reply: r.reply, product: r.product, date: r.created_at.slice(0, 10) })),
  };
}
const open = (): void => { if (!isModuleOn("marketing")) throw notFound("This page"); };
router.get("/public/reviews", wrap((req, res) => {
  open();
  res.json({ look: pageLook(), ...publishedReviews(queryString(req.query.product)), products: all("SELECT sku, name FROM products WHERE active = 1 ORDER BY name LIMIT 500") });
}));
router.post("/public/reviews", publicSends, wrap((req, res) => {
  open();
  const b: Body = req.body ?? {};
  if (b.website) return res.status(201).json({ ok: true }); // a robot filled in the hidden box
  const rating = Number(b.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw bad("Pick 1 to 5 stars");
  const name = String(b.name ?? "").trim().slice(0, 80);
  const body = String(b.body ?? "").trim().slice(0, 4000);
  if (!name) throw bad("Enter your name");
  if (body.length < 5) throw bad("Write a few words about your experience");
  const email = String(b.email ?? "").trim() ? cleanEmail(b.email) : "";
  if (email === null) throw bad("Enter a valid email address");
  const product = b.sku ? get<ProductRow>("SELECT * FROM products WHERE sku = ? AND active = 1", String(b.sku)) : undefined;
  if (b.sku && !product) throw bad("This product is no longer available");
  run("INSERT INTO reviews (product_id, name, email, rating, title, body) VALUES (?,?,?,?,?,?)", product?.id ?? null, name, email, rating, String(b.title ?? "").trim().slice(0, 160), body);
  logActivity("marketing", `New ${rating}-star review${product ? ` for ${product.name}` : ""} is waiting for a check`);
  res.status(201).json({ ok: true });
}));
