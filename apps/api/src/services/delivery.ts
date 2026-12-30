// Deliveries: reads order files from the shop and the courier, works out which cash-on-delivery
// orders are likely to come back, and decides who may pay on delivery.
import { all, get, getSetting, run, setSetting } from "@vireo/db";
import type { ShopLine, ShopOrderRow } from "@vireo/db";
import { cell, column, readTable, toNumber } from "@vireo/ai";
import { bad } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { cents } from "./commerce.ts";
import { cleanEmail } from "./people.ts";

// ------------------------------------------------------------------ settings
export interface DeliverySetup {
  currency: string;
  /** Country code for WhatsApp, for phone numbers written without one. */
  dial: string;
  confirmText: string;
  costs: { forward: number; back: number; packing: number; stock: number };
  rules: { on: boolean; maxTotal: number | null; pins: string[]; refusals: number; confirmAt: number; prepaidAt: number; message: string };
}
const DEFAULT: DeliverySetup = {
  currency: "$", dial: "",
  confirmText: "Hi {name}, thank you for your order {order} of {total}, to be paid on delivery. Please reply YES so we can send it.",
  costs: { forward: 0, back: 0, packing: 0, stock: 0 },
  rules: { on: false, maxTotal: null, pins: [], refusals: 2, confirmAt: 25, prepaidAt: 50, message: "Please pay online for this order." },
};
export function deliverySetup(): DeliverySetup {
  try {
    const s = JSON.parse(getSetting("delivery") ?? "{}") as Partial<DeliverySetup>;
    return { ...DEFAULT, ...s, costs: { ...DEFAULT.costs, ...s.costs }, rules: { ...DEFAULT.rules, ...s.rules } };
  } catch {
    return DEFAULT;
  }
}
const amount = (v: unknown, label: string, max = 10_000_000): number => {
  const n = v === "" || v == null ? 0 : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw bad(`${label} must be a number from 0${max < 1000 ? ` to ${max}` : ""}`);
  return n;
};
export function saveSetup(b: Body): DeliverySetup {
  const old = deliverySetup();
  const [c, r]: [Body, Body] = [{ ...old.costs, ...b.costs }, { ...old.rules, ...b.rules }];
  const pins = (Array.isArray(r.pins) ? r.pins : String(r.pins ?? "").split(/[\s,;]+/)).map((p: unknown) => pin(p)).filter(Boolean).slice(0, 5000);
  const wrong = pins.find((p: string) => !/^[A-Z0-9]{2,10}\*?$/.test(p));
  if (wrong) throw bad(`"${wrong}" is not a postcode. Write 110001, or 1100* for all that start with 1100.`);
  const next: DeliverySetup = {
    currency: String(b.currency ?? old.currency).trim().slice(0, 4) || "$",
    dial: String(b.dial ?? old.dial).replace(/\D/g, "").slice(0, 4),
    confirmText: String(b.confirmText ?? old.confirmText).trim().slice(0, 600) || DEFAULT.confirmText,
    costs: { forward: amount(c.forward, "Sending cost"), back: amount(c.back, "Cost of the way back"), packing: amount(c.packing, "Packing cost"), stock: amount(c.stock, "Damaged goods") },
    rules: { on: r.on === true, maxTotal: r.maxTotal === null || r.maxTotal === "" ? null : amount(r.maxTotal, "The largest order") || null, pins, refusals: Math.round(amount(r.refusals, "Refused orders", 50)), confirmAt: amount(r.confirmAt, "The chance to ask first", 100), prepaidAt: amount(r.prepaidAt, "The chance to ask for payment", 100), message: String(r.message ?? "").trim().slice(0, 300) || DEFAULT.rules.message },
  };
  if (next.rules.prepaidAt < next.rules.confirmAt) throw bad("The chance for paying online must be the higher one");
  setSetting("delivery", JSON.stringify(next));
  return next;
}
export const amountText = (n: number, s = deliverySetup()): string => `${s.currency}${n.toLocaleString("en-US", { maximumFractionDigits: n % 1 ? 2 : 0 })}`;

// ------------------------------------------------------------------ order files
const pin = (v: unknown): string => String(v ?? "").toUpperCase().replace(/[^A-Z0-9*]/g, "").slice(0, 11);
export const digits = (v: unknown): string => String(v ?? "").replace(/\D/g, "").slice(0, 15);
/** The same phone with and without a country code. */
export const samePhone = (v: unknown): string => { const d = digits(v); return d.length >= 7 ? d.slice(-10) : ""; };
export const cleanRef = (v: unknown): string => String(v ?? "").trim().replace(/^['#\s]+/, "").slice(0, 60);

const statusOf = (s: string): ShopOrderRow["status"] =>
  /cancel|restocked/i.test(s) ? "cancelled"
    : /\brto\b|return|refused|came back/i.test(s) ? "came_back"
      : /undelivered|not delivered|out for|attempt/i.test(s) ? "shipped"
        : /delivered/i.test(s) ? "delivered"
          : /unfulfilled|unshipped|not shipped/i.test(s) ? "open"
            : /ship|transit|dispatch|fulfilled|partial|picked up/i.test(s) ? "shipped" : "open";
const RANK: Record<ShopOrderRow["status"], number> = { open: 0, shipped: 1, delivered: 2, came_back: 2, cancelled: 2 };

/** Reads days however the file writes them. 13/11/2026 tells us the day comes first; 11/13/2026 the month. */
function dayReader(values: string[]): { read: (s: string) => string | null; guessed: boolean } {
  const parts = values.flatMap((v) => { const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(v); return m ? [[Number(m[1]), Number(m[2])] as const] : []; });
  const monthFirst = !parts.some(([a]) => a > 12) && parts.some(([, b]) => b > 12);
  const valid = (y: number, m: number, d: number): string | null => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
  return {
    guessed: parts.length > 0 && !monthFirst && !parts.some(([a]) => a > 12),
    read: (s) => {
      const iso = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/.exec(s);
      if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]));
      const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(s);
      if (m) return monthFirst ? valid(Number(m[3]), Number(m[1]), Number(m[2])) : valid(Number(m[3]), Number(m[2]), Number(m[1]));
      const t = /[a-z]{3}/i.test(s) ? Date.parse(`${s.replace(/\s+\d{1,2}:.*$/, "")} UTC`) : NaN;
      return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
    },
  };
}

export interface LoadReport { orders: number; added: number; changed: number; skipped: number; statuses: Record<string, number>; notes: string[] }
/** Add new orders and complete the ones we know. An empty cell never wipes out what was there. */
export function loadOrders(text: string): LoadReport {
  const rows = readTable(text, 50_000);
  if (!rows.length) throw bad("The file is empty, or it has no heading row");
  const h = {
    ref: column(rows, /^order ?(number|id|no\.?|name|#)?$/i, /^(channel |shop |reference )?order.*(number|id|no\.?)$/i, /^name$/i),
    date: column(rows, /^(created at|order(ed)? ?(date|on|at|created at)|date)$/i, /order.*date|created/i), delivered: column(rows, /^delivered( ?(at|on|date))?$/i, /deliver(ed|y) (date|on|at)/i),
    status: column(rows, /^(delivery|shipment|courier|current|tracking) ?status$/i, /^(order )?status$/i, /^fulfillment status$/i), cancelled: column(rows, /^cancell?ed at$/i),
    payment: column(rows, /^payment ?(method|mode|type)$/i, /^(payment|mode|cod)$/i), total: column(rows, /^(order )?total$/i, /^(order|invoice|cod) ?(total|value|amount)$/i, /^(amount|value)$/i),
    name: column(rows, /^(shipping|customer|consignee|buyer) ?name$/i, /^(customer|billing name)$/i), email: column(rows, /^(customer |billing )?e-?mail( address)?$/i), phone: column(rows, /^(shipping|customer|consignee) ?(phone|mobile)( number| no\.?)?$/i, /^(phone|mobile|contact)( number| no\.?)?$/i, /phone|mobile/i),
    pin: column(rows, /^(shipping|customer|delivery) ?(zip|pin ?code|post(al)? ?code)( code)?$/i, /^(zip|pin|pin ?code|post(al)? ?code)( code)?$/i, /pin ?code|zip|post(al)? ?code/i), courier: column(rows, /^(courier|carrier|shipping company)( (name|company|partner))?$/i),
    item: column(rows, /^line ?item name$/i, /^(product|item)( name| title)?s?$/i), quantity: column(rows, /^line ?item quantity$/i, /^(quantity|qty)$/i), price: column(rows, /^line ?item price$/i, /^((item|unit|product) )?price$/i),
  };
  if (!h.ref) throw bad("The file needs a column with the order number");
  // "Name" is the order number in Shopify's file, and the customer in most others.
  if (!h.name) { const plain = column(rows, /^name$/i); if (plain !== h.ref) h.name = plain; }
  const out: LoadReport = { orders: 0, added: 0, changed: 0, skipped: 0, statuses: {}, notes: [] };
  const note = (t: string): void => { if (!out.notes.includes(t)) out.notes.push(t); };
  const day = dayReader(rows.map((r) => cell(r, h.date)));
  if (day.guessed) note("Dates like 03/04/2026 were read as day, month, year.");
  // Shopify writes one line per product, and fills in the order only on the first.
  const orders = new Map<string, typeof rows>();
  for (const r of rows) { const ref = cleanRef(cell(r, h.ref)); if (!ref) { out.skipped++; continue; } const k = ref.toLowerCase(); orders.set(k, [...(orders.get(k) ?? []), r]); }
  for (const list of orders.values()) {
    out.orders++;
    const first = (k: string | null): string => list.map((r) => cell(r, k)).find(Boolean) ?? "";
    const ref = cleanRef(first(h.ref));
    const old = get<ShopOrderRow>("SELECT * FROM shop_orders WHERE ref = ?", ref);
    const on = day.read(first(h.date));
    if (!old && !on) { out.skipped++; note("New orders without a clear date are left out."); continue; }
    const pay = first(h.payment);
    const cash = /^cod$/i.test(h.payment ?? "") ? /^(yes|true|1|y|cod)$/i.test(pay) : /\bcod\b|cash|on delivery/i.test(pay);
    const total = toNumber(first(h.total) || undefined);
    const status = first(h.cancelled) ? "cancelled" : statusOf(first(h.status));
    const lines: ShopLine[] = list.filter((r) => cell(r, h.item)).slice(0, 100).map((r) => ({ name: cell(r, h.item).slice(0, 160), quantity: Math.max(1, Math.round(toNumber(r[h.quantity ?? ""]) ?? 1)), price: h.price ? toNumber(r[h.price]) : null }));
    const next = {
      ordered_on: on ?? old!.ordered_on, delivered_on: day.read(first(h.delivered)) ?? old?.delivered_on ?? null,
      payment: pay ? (cash ? "cod" : "prepaid") : (old?.payment ?? "unknown"), total: total !== null && total >= 0 ? cents(total) : (old?.total ?? 0),
      name: first(h.name).slice(0, 120) || old?.name || "", email: cleanEmail(first(h.email)) ?? old?.email ?? "", phone: digits(first(h.phone)) || old?.phone || "", pincode: pin(first(h.pin)).replace("*", "") || old?.pincode || "", courier: first(h.courier).slice(0, 60) || old?.courier || "",
      lines: JSON.stringify(lines.length ? lines : (old?.lines ?? [])),
      // An older file never takes an order back a step.
      status: old && RANK[status] < RANK[old.status] ? old.status : h.status || h.cancelled ? status : (old?.status ?? "open"),
    };
    out.statuses[next.status] = (out.statuses[next.status] ?? 0) + 1;
    if (!old) {
      run(`INSERT INTO shop_orders (ref, ${Object.keys(next).join(", ")}) VALUES (?${",?".repeat(Object.keys(next).length)})`, ref, ...Object.values(next));
      out.added++;
    } else if (Object.entries(next).some(([k, v]) => v !== (k === "lines" ? JSON.stringify(old.lines) : old[k as keyof ShopOrderRow]))) {
      run(`UPDATE shop_orders SET ${Object.keys(next).map((k) => `${k} = ?`).join(", ")} WHERE id = ?`, ...Object.values(next), old.id);
      out.changed++;
    }
  }
  if (!h.payment) note("There is no payment column, so cash on delivery can't be told from paid online.");
  if (!h.status) note("There is no delivery status column. Load the courier's file too, to see what came back.");
  if (!h.phone && !h.email) note("There is no phone or email column, so customers can't be asked and can't return an order themselves.");
  if (out.statuses.came_back) note("“Returned” in a file counts as: not delivered and sent back.");
  forget();
  return out;
}

// ------------------------------------------------------------------ the chance that an order comes back
interface Tally { n: number; back: number }
interface Model { all: Tally; pins: Map<string, Tally>; items: Map<string, Tally>; sizes: Map<string, Tally>; people: Map<string, Tally>; cuts: [number, number] }
/** Fewer finished orders than this and a chance would be a guess. */
export const NEEDED = 50;
let model: { at: number; m: Model } | null = null;
export const forget = (): void => { model = null; };
type Who = Pick<ShopOrderRow, "total" | "pincode" | "phone" | "email"> & { lines?: ShopLine[] };
const peopleKeys = (o: Pick<Who, "phone" | "email">): string[] => [samePhone(o.phone), o.email.toLowerCase()].filter(Boolean);
const sizeOf = (total: number, [a, b]: Model["cuts"]): string => (total <= a ? "small" : total <= b ? "middle" : "large");

function learn(): Model {
  if (model && Date.now() - model.at < 5 * 60_000) return model.m;
  const rows = all<ShopOrderRow>("SELECT * FROM shop_orders WHERE payment = 'cod' AND status IN ('delivered','came_back') AND ordered_on >= date('now','-365 day')");
  const totals = rows.map((r) => r.total).sort((a, b) => a - b);
  const m: Model = { all: { n: 0, back: 0 }, pins: new Map(), items: new Map(), sizes: new Map(), people: new Map(), cuts: [totals[Math.floor(totals.length / 3)] ?? 0, totals[Math.floor((totals.length * 2) / 3)] ?? 0] };
  const add = (map: Map<string, Tally>, key: string, back: number): void => { if (!key) return; const t = map.get(key) ?? { n: 0, back: 0 }; t.n++; t.back += back; map.set(key, t); };
  for (const r of rows) {
    const back = r.status === "came_back" ? 1 : 0;
    m.all.n++; m.all.back += back;
    add(m.pins, r.pincode, back);
    add(m.sizes, sizeOf(r.total, m.cuts), back);
    for (const name of new Set(r.lines.map((l) => l.name))) add(m.items, name, back);
    for (const k of peopleKeys(r)) add(m.people, k, back);
  }
  model = { at: Date.now(), m };
  return m;
}
const logit = (p: number): number => Math.log(p / (1 - p));

export interface Risk { chance: number | null; reasons: string[]; refused: number }
/**
 * Starts from how often cash-on-delivery orders come back in this shop, and moves up or down for the postcode,
 * product, order size and customer. Small groups are pulled towards the shop's own average, so two bad orders
 * from one postcode don't condemn it.
 */
export function riskOf(o: Who): Risk {
  const m = learn();
  const mine = peopleKeys(o).map((k) => m.people.get(k)).filter((t) => !!t).sort((a, b) => b.back - a.back)[0];
  const refused = mine?.back ?? 0;
  const base = (m.all.back + 1) / (m.all.n + 2);
  let score = logit(base);
  const reasons: string[] = [];
  const weigh = (t: Tally | undefined, weight: number, say: (rate: string) => string): void => {
    if (!t) return;
    const rate = (t.back + weight * base) / (t.n + weight);
    const move = logit(rate) - logit(base);
    score += move;
    if (Math.abs(move) > 0.35) reasons.push(say(`${t.back} of ${t.n} came back`));
  };
  weigh(mine, 1, (r) => `This customer: ${r}`);
  weigh(m.pins.get(o.pincode), 15, (r) => `Postcode ${o.pincode}: ${r}`);
  weigh(m.sizes.get(sizeOf(o.total, m.cuts)), 15, (r) => `${sizeOf(o.total, m.cuts) === "large" ? "Large" : sizeOf(o.total, m.cuts) === "small" ? "Small" : "Middle-sized"} orders: ${r}`);
  const item = (o.lines ?? []).map((l) => [l.name, m.items.get(l.name)] as const).filter(([, t]) => t).sort(([, a], [, b]) => b!.back / b!.n - a!.back / a!.n)[0];
  weigh(item?.[1], 15, (r) => `${item![0]}: ${r}`);
  return { chance: m.all.n >= NEEDED && m.all.back > 0 ? 1 / (1 + Math.exp(-score)) : null, reasons, refused };
}

export interface CodAnswer { cod: "allow" | "confirm" | "prepaid"; why: string }
export function decideCod(o: Who, rules = deliverySetup().rules, risk = riskOf(o)): CodAnswer {
  if (!rules.on) return { cod: "allow", why: "The rules are off" };
  const code = pin(o.pincode);
  if (code && rules.pins.some((p) => (p.endsWith("*") ? code.startsWith(p.slice(0, -1)) : p === code))) return { cod: "prepaid", why: "This postcode is on your list" };
  if (rules.maxTotal !== null && o.total > rules.maxTotal) return { cod: "prepaid", why: "Above your largest order" };
  if (rules.refusals && risk.refused >= rules.refusals) return { cod: "prepaid", why: `Refused ${risk.refused} orders before` };
  const chance = risk.chance === null ? null : risk.chance * 100;
  if (chance !== null && chance >= rules.prepaidAt) return { cod: "prepaid", why: "High chance of coming back" };
  if (chance !== null && chance >= rules.confirmAt) return { cod: "confirm", why: "Ask the customer first" };
  return { cod: "allow", why: "No reason to stop it" };
}

// ------------------------------------------------------------------ the report
type Group = { label: string } & Tally;
export function deliveryReport(days: number) {
  const setup = deliverySetup();
  const rows = all<ShopOrderRow>("SELECT * FROM shop_orders WHERE status IN ('delivered','came_back') AND ordered_on >= date('now', ?)", `-${days} day`);
  const tally = (list: ShopOrderRow[]): Tally => ({ n: list.length, back: list.filter((r) => r.status === "came_back").length });
  const group = (keys: (r: ShopOrderRow) => string[], min = 1): Group[] => {
    const m = new Map<string, Group>();
    for (const r of rows) for (const k of new Set(keys(r))) { if (!k) continue; const g = m.get(k) ?? { label: k, n: 0, back: 0 }; g.n++; if (r.status === "came_back") g.back++; m.set(k, g); }
    return [...m.values()].filter((g) => g.n >= min).sort((a, b) => b.back / b.n - a.back / a.n || b.n - a.n).slice(0, 12);
  };
  const back = rows.filter((r) => r.status === "came_back");
  const each = setup.costs.forward + setup.costs.back + setup.costs.packing + setup.costs.stock;
  const open = all<ShopOrderRow>("SELECT * FROM shop_orders WHERE status = 'open' AND payment = 'cod' ORDER BY ordered_on DESC, id DESC LIMIT 2000").map((o) => {
    const risk = riskOf(o);
    const phone = o.phone.length <= 10 ? `${setup.dial}${o.phone.replace(/^0+/, "")}` : o.phone;
    const words: Record<string, string> = { name: o.name.split(/\s+/)[0] || "there", order: o.ref, total: amountText(o.total, setup) };
    return {
      id: o.id, ref: o.ref, ordered_on: o.ordered_on, name: o.name, total: o.total, pincode: o.pincode, confirmed: !!o.confirmed, ...risk, advice: decideCod(o, { ...setup.rules, on: true }, risk),
      whatsapp: o.phone.length >= 7 ? `https://wa.me/${phone}?text=${encodeURIComponent(setup.confirmText.replace(/\{(name|order|total)\}/g, (_, k: string) => words[k]!))}` : null,
    };
  }).sort((a, b) => Number(a.confirmed) - Number(b.confirmed) || (b.chance ?? 0) - (a.chance ?? 0) || b.refused - a.refused);
  return {
    setup, days, total: tally(rows), cod: tally(rows.filter((r) => r.payment === "cod")), prepaid: tally(rows.filter((r) => r.payment === "prepaid")),
    lost: { each, cost: cents(each * back.length), sales: cents(back.reduce((s, r) => s + r.total, 0)) },
    groups: { pincode: group((r) => [r.pincode], 5), courier: group((r) => [r.courier]), product: group((r) => r.lines.map((l) => l.name), 5) },
    history: { have: learn().all.n, needed: NEEDED, back: learn().all.back }, open: open.slice(0, 200), openCount: open.length,
    orders: get<{ n: number }>("SELECT COUNT(*) n FROM shop_orders")!.n,
  };
}
