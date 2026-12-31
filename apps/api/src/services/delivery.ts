// Deliveries: reads order files from the shop and the courier, works out which cash-on-delivery
// orders are likely to come back, and decides who may pay on delivery.
import { all, get, getSetting, run, setSetting } from "@vireo/db";
import type { ShopLine, ShopOrderRow } from "@vireo/db";
import { cell, column, readTable, toNumber } from "@vireo/ai";
import { HttpError, bad } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { cents } from "./commerce.ts";
import { publicUrl } from "./journeys.ts";
import { cleanEmail } from "./people.ts";

// ------------------------------------------------------------------ settings
export interface DeliverySetup {
  currency: string;
  /** Country code for WhatsApp, for phone numbers written without one. */
  dial: string;
  confirmText: string;
  /** Messages about paying online after all, a parcel that could not be handed over, and one that is late. */
  payText: string;
  helpText: string;
  lateText: string;
  costs: { forward: number; back: number; packing: number; stock: number };
  rules: { on: boolean; maxTotal: number | null; pins: string[]; refusals: number; confirmAt: number; prepaidAt: number; message: string };
  /** What the checkout can offer: a price for cash, a discount for paying online, and paying a part now. 0: not used. */
  offers: { cashFee: number; onlinePercent: number; onlineMax: number; partPercent: number; payLink: string };
  /** The page where customers follow their order. */
  tracking: { on: boolean; link: string; phone: string; products: boolean; lateDays: number };
}
const DEFAULT: DeliverySetup = {
  currency: "$", dial: "",
  confirmText: "Hi {name}, thank you for your order {order} of {total}, to be paid on delivery. Please reply YES so we can send it.",
  payText: "Hi {name}, pay online for your order {order} and save {saving}: {newtotal} instead of {total}. {link}",
  helpText: "Hi {name}, the courier could not hand over your order {order}. Is your address right, and which day suits you? {track}",
  lateText: "Hi {name}, your order {order} takes longer than planned. We are asking the courier and will let you know. {track}",
  costs: { forward: 0, back: 0, packing: 0, stock: 0 },
  offers: { cashFee: 0, onlinePercent: 0, onlineMax: 0, partPercent: 0, payLink: "" },
  tracking: { on: false, link: "", phone: "", products: true, lateDays: 7 },
  rules: { on: false, maxTotal: null, pins: [], refusals: 2, confirmAt: 25, prepaidAt: 50, message: "Please pay online for this order." },
};
export function deliverySetup(): DeliverySetup {
  try {
    const s = JSON.parse(getSetting("delivery") ?? "{}") as Partial<DeliverySetup>;
    return { ...DEFAULT, ...s, costs: { ...DEFAULT.costs, ...s.costs }, rules: { ...DEFAULT.rules, ...s.rules }, offers: { ...DEFAULT.offers, ...s.offers }, tracking: { ...DEFAULT.tracking, ...s.tracking } };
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
  const [c, r, f, t]: [Body, Body, Body, Body] = [{ ...old.costs, ...b.costs }, { ...old.rules, ...b.rules }, { ...old.offers, ...b.offers }, { ...old.tracking, ...b.tracking }];
  const text = (k: "confirmText" | "payText" | "helpText" | "lateText"): string => String(b[k] ?? old[k]).trim().slice(0, 600) || DEFAULT[k];
  const address = (v: unknown, label: string): string => { const u = String(v ?? "").trim().slice(0, 500); if (u && !/^https?:\/\/[^\s]+$/i.test(u)) throw bad(`${label} must start with https://`); return u; };
  const pins = (Array.isArray(r.pins) ? r.pins : String(r.pins ?? "").split(/[\s,;]+/)).map((p: unknown) => pin(p)).filter(Boolean).slice(0, 5000);
  const wrong = pins.find((p: string) => !/^[A-Z0-9]{2,10}\*?$/.test(p));
  if (wrong) throw bad(`"${wrong}" is not a postcode. Write 110001, or 1100* for all that start with 1100.`);
  const next: DeliverySetup = {
    currency: String(b.currency ?? old.currency).trim().slice(0, 4) || "$",
    dial: String(b.dial ?? old.dial).replace(/\D/g, "").slice(0, 4),
    confirmText: text("confirmText"), payText: text("payText"), helpText: text("helpText"), lateText: text("lateText"),
    offers: { cashFee: amount(f.cashFee, "The price for cash on delivery"), onlinePercent: amount(f.onlinePercent, "The discount for paying online", 90), onlineMax: amount(f.onlineMax, "The largest discount"), partPercent: amount(f.partPercent, "The part to pay now", 99), payLink: address(f.payLink, "Your payment page") },
    tracking: { on: t.on === true, link: address(t.link, "The courier's tracking page"), phone: digits(t.phone), products: t.products !== false, lateDays: Math.max(1, Math.round(amount(t.lateDays, "The number of days", 90))) },
    costs: { forward: amount(c.forward, "Sending cost"), back: amount(c.back, "Cost of the way back"), packing: amount(c.packing, "Packing cost"), stock: amount(c.stock, "Damaged goods") },
    rules: { on: r.on === true, maxTotal: r.maxTotal === null || r.maxTotal === "" ? null : amount(r.maxTotal, "The largest order") || null, pins, refusals: Math.round(amount(r.refusals, "Refused orders", 50)), confirmAt: amount(r.confirmAt, "The chance to ask first", 100), prepaidAt: amount(r.prepaidAt, "The chance to ask for payment", 100), message: String(r.message ?? "").trim().slice(0, 300) || DEFAULT.rules.message },
  };
  if (next.rules.prepaidAt < next.rules.confirmAt) throw bad("The chance for paying online must be the higher one");
  setSetting("delivery", JSON.stringify(next));
  return next;
}
/** What paying online saves on this order. */
export const onlineSaving = (total: number, { offers: o }: DeliverySetup): number => cents(Math.min((total * o.onlinePercent) / 100, o.onlineMax || Infinity, total));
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
      : /undelivered|not delivered|out for|attempt|\bndr\b|failed delivery|delivery (failed|exception)/i.test(s) ? "shipped"
        : /delivered/i.test(s) ? "delivered"
          : /unfulfilled|unshipped|not shipped/i.test(s) ? "open"
            : /ship|transit|dispatch|fulfilled|partial|picked up/i.test(s) ? "shipped" : "open";
/** The courier stood at the door and left again, or could not find it. */
const failed = (s: string): boolean => /undelivered|not delivered|attempt|\bndr\b|failed delivery|delivery (failed|exception)/i.test(s) && !/\brto\b|return|cancel/i.test(s);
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

export interface LoadReport { orders: number; added: number; changed: number; skipped: number; statuses: Record<string, number>; notes: string[]; problems: { order: string; problem: string; name: string; email: string; phone: string; courier: string; tracking: string }[] }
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
    tracking: column(rows, /^(awb|tracking|waybill|consignment)( ?(number|no\.?|code|id|#))?$/i, /awb|tracking (number|no|code|id)|waybill/i), shipped: column(rows, /^(shipped|dispatched|picked ?up|pickup)( ?(at|on|date))?$/i, /(ship(ped|ping|ment)?|dispatch(ed)?|pick ?up) (date|on|at)/i), why: column(rows, /^(ndr|undelivered|failure|failed|attempt|delivery)? ?(reason|remarks?)$/i, /ndr|(undelivered|failure|failed|attempt).*(reason|remark)/i),
    item: column(rows, /^line ?item name$/i, /^(product|item)( name| title)?s?$/i), quantity: column(rows, /^line ?item quantity$/i, /^(quantity|qty)$/i), price: column(rows, /^line ?item price$/i, /^((item|unit|product) )?price$/i),
  };
  if (!h.ref) throw bad("The file needs a column with the order number");
  // "Name" is the order number in Shopify's file, and the customer in most others.
  if (!h.name) { const plain = column(rows, /^name$/i); if (plain !== h.ref) h.name = plain; }
  const out: LoadReport = { orders: 0, added: 0, changed: 0, skipped: 0, statuses: {}, notes: [], problems: [] };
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
    const said = first(h.status);
    const status = first(h.cancelled) ? "cancelled" : statusOf(said);
    const reached = old && RANK[status] < RANK[old.status] ? old.status : h.status || h.cancelled ? status : (old?.status ?? "open");
    const lines: ShopLine[] = list.filter((r) => cell(r, h.item)).slice(0, 100).map((r) => ({ name: cell(r, h.item).slice(0, 160), quantity: Math.max(1, Math.round(toNumber(r[h.quantity ?? ""]) ?? 1)), price: h.price ? toNumber(r[h.price]) : null }));
    const next = {
      ordered_on: on ?? old!.ordered_on, delivered_on: day.read(first(h.delivered)) ?? old?.delivered_on ?? null,
      payment: old?.paid ? "prepaid" as const : pay ? (cash ? "cod" : "prepaid") : (old?.payment ?? "unknown"), total: total !== null && total >= 0 ? cents(total) : (old?.total ?? 0),
      name: first(h.name).slice(0, 120) || old?.name || "", email: cleanEmail(first(h.email)) ?? old?.email ?? "", phone: digits(first(h.phone)) || old?.phone || "", pincode: pin(first(h.pin)).replace("*", "") || old?.pincode || "", courier: first(h.courier).slice(0, 60) || old?.courier || "",
      lines: JSON.stringify(lines.length ? lines : (old?.lines ?? [])),
      // An older file never takes an order back a step.
      status: reached,
      tracking: first(h.tracking).replace(/^'/, "").replace(/[^\w-]/g, "").slice(0, 60) || old?.tracking || "", shipped_on: day.read(first(h.shipped)) ?? old?.shipped_on ?? null,
      // The shop's file only knows "fulfilled", so only news from the courier clears a problem.
      problem: reached !== "shipped" || /transit|out for|dispatch|picked/i.test(said) && !failed(said) ? "" : failed(said) ? (first(h.why) || said).slice(0, 160) : (old?.problem ?? ""),
    };
    if (next.problem && next.problem !== old?.problem) out.problems.push({ order: ref, problem: next.problem, name: next.name, email: next.email, phone: next.phone, courier: next.courier, tracking: next.tracking });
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
export const forget = (): void => { model = null; ways = null; };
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

export interface CodAnswer { cod: "allow" | "confirm" | "prepaid"; why: string; /** Never by cash here, also not a part of it. */ never?: boolean }
export function decideCod(o: Who, rules = deliverySetup().rules, risk = riskOf(o)): CodAnswer {
  if (!rules.on) return { cod: "allow", why: "The rules are off" };
  const code = pin(o.pincode);
  if (code && rules.pins.some((p) => (p.endsWith("*") ? code.startsWith(p.slice(0, -1)) : p === code))) return { cod: "prepaid", why: "This postcode is on your list", never: true };
  if (rules.maxTotal !== null && o.total > rules.maxTotal) return { cod: "prepaid", why: "Above your largest order" };
  if (rules.refusals && risk.refused >= rules.refusals) return { cod: "prepaid", why: `Refused ${risk.refused} orders before` };
  const chance = risk.chance === null ? null : risk.chance * 100;
  if (chance !== null && chance >= rules.prepaidAt) return { cod: "prepaid", why: "High chance of coming back" };
  if (chance !== null && chance >= rules.confirmAt) return { cod: "confirm", why: "Ask the customer first" };
  return { cod: "allow", why: "No reason to stop it" };
}

/** What the checkout shows next to the answer: a price for cash, what paying online saves, and what to pay now to keep the rest for the door. */
export function codOffers(total: number, a: CodAnswer, s = deliverySetup()): { fee: number; saving: number; payNow: number } {
  if (!s.rules.on) return { fee: 0, saving: 0, payNow: 0 };
  return { fee: a.cod === "prepaid" ? 0 : s.offers.cashFee, saving: onlineSaving(total, s), payNow: a.cod === "prepaid" && !a.never ? cents((total * s.offers.partPercent) / 100) : 0 };
}

// ------------------------------------------------------------------ how long it takes, and with whom
interface Way { days: number[]; couriers: Map<string, Tally & { days: number[] }> }
let ways: { at: number; m: Map<string, Way> } | null = null;
/** Fewer deliveries than this say nothing about the next one. */
const ENOUGH = 10;
const area = (pincode: string): string => (pincode.length >= 5 ? pincode.slice(0, 3) : pincode);
const gap = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
function learnWays(): Map<string, Way> {
  if (ways && Date.now() - ways.at < 5 * 60_000) return ways.m;
  const m = new Map<string, Way>();
  for (const r of all<Pick<ShopOrderRow, "ordered_on" | "delivered_on" | "pincode" | "courier" | "status">>("SELECT ordered_on, delivered_on, pincode, courier, status FROM shop_orders WHERE status IN ('delivered','came_back') AND ordered_on >= date('now','-365 day')")) {
    const took = r.status === "delivered" && r.delivered_on ? gap(r.ordered_on, r.delivered_on) : -1;
    for (const key of new Set(["", r.pincode && `=${r.pincode}`, r.pincode && `~${area(r.pincode)}`])) {
      const w: Way = m.get(key) ?? { days: [], couriers: new Map() };
      const c = w.couriers.get(r.courier) ?? { n: 0, back: 0, days: [] };
      c.n++;
      if (r.status === "came_back") c.back++;
      if (took >= 0 && took <= 90) { w.days.push(took); c.days.push(took); }
      w.couriers.set(r.courier, c);
      m.set(key, w);
    }
  }
  for (const w of m.values()) w.days.sort((a, b) => a - b);
  ways = { at: Date.now(), m };
  return m;
}
const at = (sorted: number[], share: number): number => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]!;
/** From this postcode if there are enough deliveries, else from the area around it, else from the whole shop. */
function daysTo(pincode: string): number[] | null {
  const m = learnWays();
  return [`=${pincode}`, `~${area(pincode)}`, ""].map((k) => m.get(k)?.days).find((d) => d && d.length >= ENOUGH) ?? null;
}
const later = (day: string, n: number): string => new Date(Date.parse(day) + n * 86400000).toISOString().slice(0, 10);
/** When an order arrives: half of the past orders were there on the first day, 85% on the last. */
export function arrival(pincode: string, ordered = new Date().toISOString().slice(0, 10)): { from: string; to: string } | null {
  const d = daysTo(pin(pincode));
  return d && { from: later(ordered, at(d, 0.5)), to: later(ordered, at(d, 0.85)) };
}

export interface CourierPick { area: string; n: number; courier: string; back: number; days: number | null; others: { back: number; days: number | null } }
/** The courier with the fewest parcels back, where one day faster counts as much as 1% fewer. Only where two or more can be compared. */
function bestIn(key: string): CourierPick | null {
  const w = learnWays().get(key);
  const list = [...(w?.couriers ?? [])].filter(([name, c]) => name && c.n >= ENOUGH);
  if (list.length < 2) return null;
  const sum = list.reduce((s, [, c]) => ({ n: s.n + c.n, back: s.back + c.back }), { n: 0, back: 0 });
  const base = sum.back / sum.n;
  const mean = (d: number[]): number | null => (d.length ? Math.round((d.reduce((a, b) => a + b, 0) / d.length) * 10) / 10 : null);
  const score = (c: Tally & { days: number[] }): number => (c.back + ENOUGH * base) / (c.n + ENOUGH) + (mean(c.days) ?? mean(w!.days) ?? 0) / 100;
  const [[name, best], ...rest] = list.sort(([, a], [, b]) => score(a) - score(b)) as [(typeof list)[number], ...typeof list];
  if (score(rest[0]![1]) - score(best) < 0.01) return null; // too close to call
  const o = rest.reduce((s, [, c]) => ({ n: s.n + c.n, back: s.back + c.back, days: [...s.days, ...c.days] }), { n: 0, back: 0, days: [] as number[] });
  return { area: key.slice(1), n: sum.n, courier: name, back: best.back / best.n, days: mean(best.days), others: { back: o.back / o.n, days: mean(o.days) } };
}
const courierFor = (pincode: string): string | null => (pincode ? (bestIn(`=${pincode}`) ?? bestIn(`~${area(pincode)}`))?.courier ?? null : null);

// ------------------------------------------------------------------ writing to customers
export function waLink(phone: string, text: string, s: DeliverySetup): string | null {
  if (phone.length < 7) return null;
  return `https://wa.me/${phone.length <= 10 ? `${s.dial}${phone.replace(/^0+/, "")}` : phone}?text=${encodeURIComponent(text.replace(/ +/g, " ").trim())}`;
}
export const fillText = (text: string, words: Record<string, string>): string => text.replace(/\{([a-z]+)\}/g, (all, k: string) => words[k] ?? all);
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || "there";
export const trackAddress = (ref = ""): string => `${publicUrl()}/track${ref ? `?order=${encodeURIComponent(ref)}` : ""}`;

/** Parcels to do something about: the courier could not hand them over, or they are out longer than nearly all others were. */
function parcels(s: DeliverySetup) {
  const today = new Date().toISOString().slice(0, 10);
  return all<ShopOrderRow>("SELECT * FROM shop_orders WHERE status = 'shipped' AND ordered_on >= date('now','-90 day') ORDER BY ordered_on LIMIT 5000").flatMap((o) => {
    const usual = daysTo(o.pincode);
    const limit = Math.max(1, usual ? at(usual, 0.9) : s.tracking.lateDays);
    const out = gap(o.ordered_on, today);
    if (!o.problem && out <= limit) return [];
    const words = { name: firstName(o.name), order: o.ref, total: amountText(o.total, s), track: s.tracking.on ? trackAddress(o.ref) : "" };
    // After a message we wait two days. Still not there: it is back on the list.
    return [{ id: o.id, ref: o.ref, name: o.name, total: o.total, pincode: o.pincode, courier: o.courier, tracking: o.tracking, payment: o.payment, problem: o.problem, out, limit, asked: !!o.asked_on && gap(o.asked_on, today) < 2, link: trackLink(o, s), whatsapp: waLink(o.phone, fillText(o.problem ? s.helpText : s.lateText, words), s) }];
  }).sort((a, b) => Number(!b.asked) - Number(!a.asked) || Number(!!b.problem) - Number(!!a.problem) || b.out - b.limit - (a.out - a.limit));
}
export const trackLink = (o: Pick<ShopOrderRow, "tracking">, s: DeliverySetup): string | null => (s.tracking.link && o.tracking ? (s.tracking.link.includes("{tracking}") ? s.tracking.link.replaceAll("{tracking}", encodeURIComponent(o.tracking)) : s.tracking.link) : null);

/** The order, when the number belongs with this email or phone. One answer for every mistake, so nobody can fish for orders. */
export function theirOrder(b: Body): ShopOrderRow {
  const contact = String(b.contact ?? "").trim().toLowerCase();
  const o = get<ShopOrderRow>("SELECT * FROM shop_orders WHERE ref = ?", cleanRef(b.order));
  const phone = contact.includes("@") ? "" : samePhone(contact);
  if (!o || !((contact.includes("@") && o.email.toLowerCase() === contact) || (phone && samePhone(o.phone) === phone))) throw new HttpError(404, "We can't find this order. Check the number, and use the email address or phone number you ordered with.");
  return o;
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
    const saving = onlineSaving(o.total, setup);
    const words = { name: firstName(o.name), order: o.ref, total: amountText(o.total, setup), saving: amountText(saving, setup), newtotal: amountText(cents(o.total - saving), setup), link: setup.offers.payLink };
    return {
      id: o.id, ref: o.ref, ordered_on: o.ordered_on, name: o.name, total: o.total, pincode: o.pincode, confirmed: !!o.confirmed, ...risk, advice: decideCod(o, { ...setup.rules, on: true }, risk),
      whatsapp: waLink(o.phone, fillText(setup.confirmText, words), setup), offer: saving > 0 ? waLink(o.phone, fillText(setup.payText, words), setup) : null, courier: courierFor(o.pincode),
    };
  }).sort((a, b) => Number(a.confirmed) - Number(b.confirmed) || (b.chance ?? 0) - (a.chance ?? 0) || b.refused - a.refused);
  const late = parcels(setup);
  const areas = [...learnWays().keys()].filter((k) => k.startsWith("~")).flatMap((k) => bestIn(k) ?? []).sort((a, b) => b.n - a.n).slice(0, 12);
  const usual = daysTo("");
  return {
    parcels: late.slice(0, 200), parcelCount: late.filter((p) => !p.asked).length, areas, speed: usual && { half: at(usual, 0.5), most: at(usual, 0.85), n: usual.length }, trackAddress: trackAddress(),
    sent: get<{ n: number }>("SELECT COUNT(*) n FROM shop_orders WHERE status = 'shipped'")!.n,
    setup, days, total: tally(rows), cod: tally(rows.filter((r) => r.payment === "cod")), prepaid: tally(rows.filter((r) => r.payment === "prepaid")),
    lost: { each, cost: cents(each * back.length), sales: cents(back.reduce((s, r) => s + r.total, 0)) },
    groups: { pincode: group((r) => [r.pincode], 5), courier: group((r) => [r.courier]), product: group((r) => r.lines.map((l) => l.name), 5) },
    history: { have: learn().all.n, needed: NEEDED, back: learn().all.back }, open: open.slice(0, 200), openCount: open.length, risky: open.filter((o) => !o.confirmed && o.advice.cod !== "allow").length,
    orders: get<{ n: number }>("SELECT COUNT(*) n FROM shop_orders")!.n, finished: get<{ n: number }>("SELECT COUNT(*) n FROM shop_orders WHERE status IN ('delivered','came_back')")!.n,
  };
}
