// Left carts: people who put something in the cart, did not buy, and told us how to reach them.
import { all, count, getSetting, setSetting } from "@vireo/db";
import type { ProfileRow, VisitorContactRow } from "@vireo/db";
import { bad } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { cents, storefront } from "./commerce.ts";
import { deliverySetup, digits, fillText, firstName, waLink } from "./delivery.ts";

export interface CartSetup { text: string; link: string; code: string }
const DEFAULT: CartSetup = { text: "Hi {name}, you left {items} in your cart. Shall we keep it for you? {link}", link: "", code: "" };
export function cartSetup(): CartSetup {
  try {
    return { ...DEFAULT, ...(JSON.parse(getSetting("left_carts") ?? "{}") as Partial<CartSetup>) };
  } catch {
    return DEFAULT;
  }
}
export function saveCartSetup(b: Body): CartSetup {
  const p: Body = { ...cartSetup(), ...b };
  const link = String(p.link ?? "").trim().slice(0, 500);
  if (link && !/^https?:\/\/[^\s]+$/i.test(link)) throw bad("The address of your cart must start with https://");
  const next = { text: String(p.text ?? "").trim().slice(0, 600) || DEFAULT.text, link, code: String(p.code ?? "").trim().slice(0, 40) };
  setSetting("left_carts", JSON.stringify(next));
  return next;
}

const MINUTE = 60_000, DAY = 86_400_000;
/** Younger than this and they may still be shopping; older and a reminder comes too late. */
const WAIT = 30 * MINUTE, KEEP = 14 * DAY;
interface Cart { who: string; profile: number | null; visitors: Set<string>; items: Map<string, number>; at: string; value: number | null }

/** One cart per person, from what the website told us. A purchase empties it. */
function carts(): Map<string, Cart> {
  const m = new Map<string, Cart>();
  const rows = all<{ user_id: string; name: string; ts: string; sku: string | null; quantity: unknown; cart: unknown; profile_id: number | null }>(
    `SELECT e.user_id, e.name, e.ts, json_extract(e.attributes, '$.sku') sku, json_extract(e.attributes, '$.quantity') quantity, json_extract(e.attributes, '$.cart_value') cart, i.profile_id
     FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' AND e.name IN ('add_to_cart','remove_from_cart','purchase') AND e.ts >= ? ORDER BY e.id`, new Date(Date.now() - KEEP).toISOString());
  for (const r of rows) {
    const who = r.profile_id ? `p${r.profile_id}` : `v${r.user_id}`;
    if (r.name === "purchase") { m.delete(who); continue; }
    const c = m.get(who) ?? { who, profile: r.profile_id, visitors: new Set<string>(), items: new Map<string, number>(), at: r.ts, value: null };
    const sku = String(r.sku ?? "");
    const n = Math.min(100, Math.max(1, Math.round(Number(r.quantity)) || 1));
    c.visitors.add(r.user_id);
    if (r.name === "add_to_cart") { c.items.set(sku, (c.items.get(sku) ?? 0) + n); c.at = r.ts; }
    else if ((c.items.get(sku) ?? 0) > n) c.items.set(sku, c.items.get(sku)! - n);
    else c.items.delete(sku);
    if (Number(r.cart) > 0) c.value = Number(r.cart);
    if (c.items.size) m.set(who, c); else m.delete(who);
  }
  return m;
}

export interface LeftCart { who: string; name: string; email: string; phone: string; items: { name: string; quantity: number }[]; value: number; at: string; contacted: string | null; whatsapp: string | null; mail: string | null }
export function leftCarts() {
  const setup = cartSetup(), shop = new Map(storefront().map((p) => [p.sku, p])), delivery = deliverySetup();
  const profiles = new Map(all<ProfileRow>("SELECT * FROM profiles").map((p) => [p.id, p]));
  const known = new Map(all<VisitorContactRow>("SELECT * FROM visitor_contacts").map((c) => [c.user_id, c]));
  const written = new Map(all<{ who: string; contacted_at: string }>("SELECT * FROM cart_followups").map((f) => [f.who, f.contacted_at]));
  const list: LeftCart[] = [];
  let unknown = 0;
  for (const c of carts().values()) {
    if (Date.now() - Date.parse(c.at) < WAIT) continue;
    const p = c.profile ? profiles.get(c.profile) : undefined;
    // Only people who may be written to: customers who did not unsubscribe, and visitors who said yes.
    const own = [...c.visitors].map((v) => known.get(v)).find((x) => x?.consent);
    if (p?.traits.unsubscribed === "true" || (!p && !own)) { unknown++; continue; }
    const phone = digits(p?.traits.phone) || (own?.phone ?? ""), email = p?.email ?? own?.email ?? "";
    if (!phone && !email) { unknown++; continue; }
    const items = [...c.items].map(([sku, quantity]) => ({ name: shop.get(sku)?.name ?? (sku || "a product"), quantity }));
    const priced = [...c.items].reduce((s, [sku, n]) => s + (shop.get(sku)?.price ?? 0) * n, 0);
    const name = p?.name ?? own?.name ?? "";
    const names = items.slice(0, 3).map((i) => i.name).join(", ") + (items.length > 3 ? ` and ${items.length - 3} more` : "");
    const text = fillText(setup.text, { name: firstName(name), items: names, link: setup.link, code: setup.code });
    const last = written.get(c.who);
    list.push({ who: c.who, name, email, phone, items, value: cents(priced || c.value || 0), at: c.at, contacted: last && last > c.at ? last : null, whatsapp: waLink(phone, text, delivery), mail: email ? `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent("Your cart is waiting")}&body=${encodeURIComponent(text)}` : null });
  }
  list.sort((a, b) => Number(!!a.contacted) - Number(!!b.contacted) || b.value - a.value);
  return { setup, currency: delivery.currency, dial: delivery.dial, list: list.slice(0, 300), unknown, waiting: cents(list.filter((c) => !c.contacted).reduce((s, c) => s + c.value, 0)), won: won(), tracked: count("SELECT COUNT(*) n FROM events WHERE type = 'event' AND name = 'add_to_cart'") > 0 };
}

/** People who bought within a week after we wrote to them. It says what happened next, not that the message caused it. */
function won(): { written: number; bought: number; value: number } {
  const rows = all<{ n: number; v: number | null }>(
    `SELECT COUNT(e.id) n, SUM(e.value) v FROM cart_followups f
     LEFT JOIN profile_ids i ON f.who = 'p' || i.profile_id
     LEFT JOIN events e ON e.user_id = COALESCE(i.user_id, substr(f.who, 2)) AND e.type = 'event' AND e.name = 'purchase' AND e.ts > f.contacted_at AND e.ts <= strftime('%Y-%m-%dT%H:%M:%fZ', f.contacted_at, '+7 day')
     WHERE f.contacted_at >= strftime('%Y-%m-%dT%H:%M:%fZ','now','-30 day') GROUP BY f.who`);
  return { written: rows.length, bought: rows.filter((r) => r.n).length, value: cents(rows.reduce((s, r) => s + (r.v ?? 0), 0)) };
}
