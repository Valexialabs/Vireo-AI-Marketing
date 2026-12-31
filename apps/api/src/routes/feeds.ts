// Product feeds: the catalogue as a file that Google, Meta and other shopping channels read by themselves.
import express from "express";
import type { Request, Response } from "express";
import { getSetting, logActivity, setSetting } from "@vireo/db";
import { bad, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { esc } from "../services/blocks.ts";
import { listProducts } from "../services/commerce.ts";
import { randomToken } from "../services/crypto.ts";
import { publicUrl } from "../services/journeys.ts";
import { isModuleOn } from "../services/permissions.ts";
import { setting } from "../services/settings.ts";
import { webAddress } from "./links.ts";

export const router = express.Router();
interface FeedSettings { on: boolean; token: string; brand: string; currency: string; address: string }
export function feedSettings(): FeedSettings {
  let s: Partial<FeedSettings> = {};
  try { s = JSON.parse(getSetting("feeds") ?? "{}") as Partial<FeedSettings>; } catch { /* start fresh */ }
  if (!s.token) setSetting("feeds", JSON.stringify((s = { ...s, token: randomToken(18) })));
  return { on: false, brand: setting("workspaceName"), currency: "USD", address: "", ...s } as FeedSettings;
}
type Product = ReturnType<typeof listProducts>[number];
const linkOf = (p: Product, s: FeedSettings): string => s.address.replaceAll("{sku}", encodeURIComponent(p.sku)).replaceAll("{sku_lower}", encodeURIComponent(p.sku.toLowerCase()));
/** The product's page in the shop, when the address pattern is filled in under Product Feeds. */
export const productLink = (sku: string): string | null => { const s = feedSettings(); return s.address ? linkOf({ sku } as Product, s) : null; };
const imageOf = (p: Product): string => (p.image ? (/^https?:/.test(p.image) ? p.image : `${publicUrl()}${p.image}`) : "");

const shouts = (name: string): boolean => {
  const letters = name.replace(/[^A-Za-z]/g, "");
  return (letters.length > 12 && letters === letters.toUpperCase()) || /!!|free (shipping|delivery)|best price/i.test(name);
};

/** What a shopping channel would refuse or show less often. "stop" means the product is left out. */
export function feedCheck() {
  const s = feedSettings();
  const rows = listProducts("p.active = 1").map((p) => {
    const problems: { stop: boolean; text: string }[] = [];
    if (!p.image) problems.push({ stop: true, text: "No picture" });
    if (!(p.price > 0)) problems.push({ stop: true, text: "The price is 0" });
    if (p.description.trim().length < 30) problems.push({ stop: !p.description.trim(), text: p.description.trim() ? "The description is very short" : "No description" });
    if (p.name.length > 150) problems.push({ stop: false, text: "The name is longer than 150 characters" });
    if (shouts(p.name)) problems.push({ stop: false, text: "The name is in capitals or reads like an ad" });
    if (!p.category) problems.push({ stop: false, text: "No category" });
    if (!p.stock) problems.push({ stop: false, text: "Out of stock" });
    return { product: p, problems, ok: !problems.some((x) => x.stop) };
  });
  return { settings: s, rows, ready: !!s.address };
}

router.get("/feeds", (req, res) => {
  const c = feedCheck();
  res.json({ settings: c.settings, ready: c.ready, google: `${publicUrl()}/feeds/${c.settings.token}/google.xml`, meta: `${publicUrl()}/feeds/${c.settings.token}/meta.csv`, isLocal: /localhost|127\.0\.0\.1/.test(publicUrl()), products: c.rows.map((r) => ({ id: r.product.id, sku: r.product.sku, name: r.product.name, image: r.product.image, price: r.product.price, ok: r.ok, problems: r.problems })) });
});
router.put("/feeds", wrap((req, res) => {
  const b: Body = req.body ?? {};
  const old = feedSettings();
  const currency = String(b.currency ?? old.currency).trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw bad("The currency is three letters, such as USD or EUR");
  const address = String(b.address ?? old.address).trim();
  if (address) {
    webAddress(address.replaceAll("{sku}", "x").replaceAll("{sku_lower}", "x"));
    if (!address.includes("{sku")) throw bad("Put {sku} where the product code goes in the address");
  }
  const on = b.on === undefined ? old.on : b.on === true;
  if (on && !address) throw bad("Fill in the address of your product pages first");
  setSetting("feeds", JSON.stringify({ on, currency, address, brand: String(b.brand ?? old.brand).trim().slice(0, 70), token: b.newAddress === true ? randomToken(18) : old.token }));
  logActivity("commerce", `Product feeds ${on ? "saved" : "saved and switched off"}`);
  res.json(feedSettings());
}));

const csv = (v: string): string => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
/** XML does not allow most control characters, not even written as codes. */
// eslint-disable-next-line no-control-regex
const xml = (v: string): string => esc(v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ""));
export function sendFeed(req: Request, res: Response): void {
  const c = feedCheck();
  const s = c.settings;
  const file = String(req.params.file);
  if (!s.on || !c.ready || req.params.token !== s.token || !isModuleOn("commerce") || (file !== "google.xml" && file !== "meta.csv")) {
    res.status(404).type("text").send("This feed does not exist, or it is switched off.");
    return;
  }
  const items = c.rows.filter((r) => r.ok).map(({ product: p }) => ({ id: p.sku, title: p.name.slice(0, 150), description: p.description.slice(0, 5000), link: linkOf(p, s), image_link: imageOf(p), availability: p.stock > 0 ? "in stock" : "out of stock", price: `${p.price.toFixed(2)} ${s.currency}`, brand: s.brand, condition: "new", product_type: p.category }));
  res.set("Cache-Control", "public, max-age=900");
  if (file === "meta.csv") {
    const heads = ["id", "title", "description", "availability", "condition", "price", "link", "image_link", "brand", "product_type"] as const;
    res.type("text/csv").send([heads.join(","), ...items.map((i) => heads.map((h) => csv(i[h])).join(","))].join("\r\n"));
    return;
  }
  const body = items.map((i) => `<item>${Object.entries(i).filter(([, v]) => v).map(([k, v]) => `<g:${k}>${xml(k === "availability" ? v.replace(/ /g, "_") : v)}</g:${k}>`).join("")}</item>`).join("\n");
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel><title>${xml(s.brand)}</title><link>${xml(publicUrl())}</link><description>Products</description>\n${body}\n</channel></rss>`);
}
