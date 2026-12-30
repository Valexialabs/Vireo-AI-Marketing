// Moving in from another shop: the export files of Shopify and WooCommerce, or any table with clear headings.
import express from "express";
import { all, get, logActivity, run, tx } from "@vireo/db";
import type { ProductRow } from "@vireo/db";
import { cell, column, readTable, toNumber } from "@vireo/ai";
import { bad, wrap } from "../lib/http.ts";
import { cents } from "../services/commerce.ts";
import { cleanEmail, emailVisitorId, personByEmail } from "../services/people.ts";

export const router = express.Router();
type Table = ReturnType<typeof readTable>;
const MAX = 20_000;

/** What will happen, before anything is saved: the same steps run both times, and a preview is rolled back. */
interface Report { found: number; added: number; changed: number; skipped: number; notes: string[]; sample: Record<string, string | number>[] }
const report = (found: number): Report => ({ found, added: 0, changed: 0, skipped: 0, notes: [], sample: [] });
const show = (r: Report, row: Record<string, string | number>): void => { if (r.sample.length < 8) r.sample.push(row); };
const note = (r: Report, text: string): void => { if (!r.notes.includes(text) && r.notes.length < 6) r.notes.push(text); };

const text = (html: string): string => html.replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|li|div|h\d)>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();

function products(rows: Table): Report {
  const out = report(rows.length);
  const h = {
    handle: column(rows, /^handle$/i), name: column(rows, /^(title|name|product name)$/i, /product.*(name|title)/i), sku: column(rows, /^(variant )?sku$/i, /sku|product code/i), body: column(rows, /^body/i, /^description$/i, /short description|description/i),
    type: column(rows, /^type$/i), category: column(rows, /^categor(y|ies)$/i, /product (type|category)|categor/i), sale: column(rows, /^sale price$/i), price: column(rows, /^(variant )?price$/i, /regular price/i, /price/i),
    stock: column(rows, /inventory qty|^stock$|stock quantity|^quantity$/i, /stock|inventory/i), status: column(rows, /^(status|published)$/i), option: column(rows, /^option1 value$/i),
  };
  // In a WooCommerce file "Type" says simple or variable; in Shopify it is the kind of product.
  const category = h.handle ? (h.type ?? h.category) : h.category;
  if (!h.price || (!h.name && !h.handle)) throw bad("The file needs at least a column with the name and a column with the price");
  let last = { handle: "", name: "", body: "", category: "", status: "" };
  const seen = new Set<string>();
  for (const [i, r] of rows.entries()) {
    const handle = cell(r, h.handle);
    // Shopify writes the name only on the first line of a product; the lines below are its sizes and colours.
    if (!h.handle || handle !== last.handle) last = { handle, name: cell(r, h.name) || handle, body: text(cell(r, h.body)), category: cell(r, category).split(/[,>|]/)[0]!.trim(), status: cell(r, h.status) };
    const price = toNumber(r[h.sale ?? ""] || undefined) ?? toNumber(r[h.price]);
    if (price === null || price < 0 || !last.name) {
      if (Object.values(r).filter(Boolean).length > 3) note(out, "Lines without a price or a name are left out (such as extra pictures).");
      out.skipped++;
      continue;
    }
    const option = cell(r, h.option);
    const name = (option && !/^default title$/i.test(option) ? `${last.name} – ${option}` : last.name).slice(0, 160);
    const sku = (cell(r, h.sku) || `${last.handle || last.name}${option && !/^default title$/i.test(option) ? `-${option}` : ""}`).toUpperCase().replace(/^'/, "").replace(/[^A-Z0-9._-]+/g, "-").replace(/^[^A-Z0-9]+/, "").slice(0, 40).replace(/-+$/, "") || `ITEM-${i + 1}`;
    if (seen.has(sku)) { out.skipped++; note(out, `The product code ${sku} is in the file more than once; the first one counts.`); continue; }
    seen.add(sku);
    const active = !last.status || /^(active|1|true|yes|published)$/i.test(last.status) ? 1 : 0;
    const stock = Math.max(0, Math.round(toNumber(r[h.stock ?? ""]) ?? 0));
    const old = get<ProductRow>("SELECT * FROM products WHERE sku = ?", sku);
    if (old) {
      run("UPDATE products SET name = ?, description = ?, category = ?, price = ?, stock = ?, active = ? WHERE id = ?", name, last.body.slice(0, 2000) || old.description, last.category.slice(0, 60) || old.category, cents(price), h.stock ? stock : old.stock, h.status ? active : old.active, old.id);
      out.changed++;
    } else {
      run("INSERT INTO products (sku, name, description, category, price, stock, active) VALUES (?,?,?,?,?,?,?)", sku, name, last.body.slice(0, 2000), last.category.slice(0, 60), cents(price), stock, active);
      out.added++;
    }
    show(out, { Code: sku, Name: name, Category: last.category, Price: cents(price), Stock: h.stock ? stock : "not in the file" });
  }
  if (!h.stock) note(out, "There is no stock in this file. New products start at 0.");
  note(out, "Pictures are not copied. Add them in Assets.");
  return out;
}

const YES = /^(yes|true|1|subscribed)$/i;
const emailColumn = (rows: Table): string => {
  const c = column(rows, /^e-?mail( address)?$/i, /e-?mail \(billing\)|billing.*e-?mail/i, /^(?!.*(accept|marketing|consent)).*e-?mail/i);
  if (!c) throw bad("The file needs a column with the email address");
  return c;
};
const consentColumn = (rows: Table): string | null => column(rows, /accepts? (e-?mail )?marketing|e-?mail marketing|consent|subscribed/i);
const nameOf = (r: Table[number], rows: Table): string => {
  const [first, last, whole] = [column(rows, /^first.?name/i, /first name/i), column(rows, /^last.?name/i, /last name/i), column(rows, /^(full )?name$|customer name|billing name/i)];
  return `${cell(r, first)} ${cell(r, last)}`.trim() || (/^#?\d+$/.test(cell(r, whole)) ? "" : cell(r, whole));
};

function customers(rows: Table, agreed: boolean): Report {
  const out = report(rows.length);
  const [email, consent, country] = [emailColumn(rows), consentColumn(rows), column(rows, /country/i)];
  let quiet = 0;
  for (const r of rows) {
    const e = cleanEmail(cell(r, email));
    if (!e) { out.skipped++; note(out, "Lines without a valid email address are left out."); continue; }
    const ok = consent ? YES.test(cell(r, consent)) : agreed;
    const { isNew } = personByEmail(e, nameOf(r, rows), ok, cell(r, country) ? { country: cell(r, country).slice(0, 60) } : {});
    if (isNew) { out.added++; if (!ok) quiet++; } else out.skipped++;
    show(out, { Name: nameOf(r, rows) || "–", Email: e, "Marketing emails": ok ? "yes" : "no", Status: isNew ? "new" : "already here, not changed" });
  }
  if (quiet) note(out, `${quiet} people did not agree to marketing emails, so they won't get any.`);
  return out;
}

function orders(rows: Table): Report {
  const out = report(rows.length);
  const h = { ref: column(rows, /^(name|order|order (number|id|name)|number)$/i, /order.*(number|id)/i), at: column(rows, /^(created at|date|order date|paid at)$/i, /date|created/i), total: column(rows, /^(total|order total( amount)?)$/i, /order total|^total/i), status: column(rows, /^(financial status|order status|status)$/i), source: column(rows, /^utm_source$/i), medium: column(rows, /^utm_medium$/i), campaign: column(rows, /^utm_campaign$/i) };
  const [email, consent] = [emailColumn(rows), consentColumn(rows)];
  if (!h.ref || !h.at || !h.total) throw bad("The file needs columns with the order number, the date, the total and the email address");
  for (const r of rows) {
    const [ref, e, total, at] = [cell(r, h.ref), cleanEmail(cell(r, email)), toNumber(r[h.total]), Date.parse(cell(r, h.at))];
    // Shopify repeats the order number for every extra product, with the other columns empty.
    if (!ref || !e || total === null) { out.skipped++; continue; }
    if (Number.isNaN(at) || at > Date.now() + 86400000) { out.skipped++; note(out, "Orders without a clear date are left out."); continue; }
    if (h.status && !/^(paid|partially.?refunded|completed|processing|wc-completed|wc-processing|fulfilled|shipped)$/i.test(cell(r, h.status))) { out.skipped++; note(out, "Orders that are not paid, or were refunded or cancelled, are left out."); continue; }
    if (get("SELECT ref FROM imported_orders WHERE ref = ?", ref)) { out.skipped++; note(out, "Orders that were loaded before are not counted again."); continue; }
    personByEmail(e, nameOf(r, rows), !!consent && YES.test(cell(r, consent)));
    const tags = Object.fromEntries((["source", "medium", "campaign"] as const).flatMap((k) => (cell(r, h[k]) ? [[`utm_${k}`, cell(r, h[k]).slice(0, 80)]] : [])));
    const id = run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?, ?, 'event', 'purchase', ?, ?)", new Date(at).toISOString(), emailVisitorId(e), cents(total), JSON.stringify({ source: "store_import", order: ref.slice(0, 60), ...tags })).lastInsertRowid;
    run("INSERT INTO imported_orders (ref, event_id) VALUES (?,?)", ref, id);
    out.added++;
    show(out, { Order: ref, Date: new Date(at).toISOString().slice(0, 10), Customer: e, Total: cents(total) });
  }
  return out;
}

class Preview extends Error {}
const KINDS = { products, customers, orders } as const;
router.post("/store-import/:kind", wrap((req, res) => {
  const kind = String(req.params.kind);
  if (!Object.hasOwn(KINDS, kind)) throw bad("Pick products, customers or orders");
  const rows = readTable(String(req.body?.text ?? ""), MAX);
  if (!rows.length) throw bad("The file is empty, or it has no heading row");
  const apply = req.body?.apply === true;
  let out: Report | undefined;
  try {
    tx(() => {
      out = KINDS[kind as keyof typeof KINDS](rows, req.body?.agreed === true);
      if (!apply) throw new Preview();
    });
  } catch (e) {
    if (!(e instanceof Preview)) throw e;
  }
  if (rows.length === MAX) note(out!, `Only the first ${MAX.toLocaleString("en-US")} lines were read. Split the file and load the rest too.`);
  if (apply) logActivity(kind === "products" ? "commerce" : "customer", `Loaded from another shop: ${out!.added} new ${kind}${out!.changed ? `, ${out!.changed} updated` : ""}`);
  res.json({ ...out!, applied: apply, already: all<{ n: number }>(`SELECT COUNT(*) n FROM ${{ products: "products", customers: "profiles", orders: "imported_orders" }[kind as keyof typeof KINDS]}`)[0]!.n });
}));
