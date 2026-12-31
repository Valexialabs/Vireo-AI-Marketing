// Paying online instead of cash, parcels that go wrong, delivery dates, the order page, sign-ups, the wheel, left carts and return fees.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-checkout-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
delete process.env.ANTHROPIC_API_KEY;

const { count, get, run, setSetting, tx } = await import("@vireo/db");
const { createApp } = await import("../src/app.ts");
const { sdkKey } = await import("../src/services/sdkKey.ts");
const { forget } = await import("../src/services/delivery.ts");
const { defaultPermissions, denial, needFor } = await import("../src/services/permissions.ts");

let server: http.Server;
let base = "";
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function call(method: string, url: string, body?: unknown, expect?: number, headers: Record<string, string> = {}): Promise<Any> {
  const r = await fetch(base + url, { method, headers: { "x-vireo-key": sdkKey(), "content-type": "application/json", ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert.ok(expect ? r.status === expect : r.ok, `${method} ${url}: ${r.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const load = (text: string) => call("POST", "/delivery/import", { text, apply: true });
const order = (ref: string): Any => get("SELECT * FROM shop_orders WHERE ref = ?", ref);
const day = (ago: number): string => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
const HEAD = "Order,Date,Payment,Total,Name,Phone,Pincode,Status,Courier,AWB,NDR Reason";

test("offers at the checkout: a price for cash, a discount online, a part now", async () => {
  await call("PUT", "/delivery", { offers: { onlinePercent: 95 } }, 400);
  await call("PUT", "/delivery", { offers: { payLink: "javascript:alert(1)" } }, 400);
  await call("PUT", "/delivery", { currency: "₹", dial: "91", offers: { cashFee: 40, onlinePercent: 10, onlineMax: 100, partPercent: 20, payLink: "https://pay.example.com" }, rules: { on: true, maxTotal: 2000, pins: "5600*" } });
  const ask = (b: object) => call("POST", "/sdk/cod", b);
  assert.deepEqual(await ask({ total: 500, pincode: "110001" }), { cod: "allow", message: "", fee: 40, saving: 50, payNow: 0 });
  const big = await ask({ total: 3000, pincode: "110001" });
  assert.deepEqual([big.cod, big.fee, big.saving, big.payNow], ["prepaid", 0, 100, 600], "the discount stops at its limit");
  assert.equal((await ask({ total: 500, pincode: "560001" })).payNow, 0, "no part payment where there is no cash at all");
  await call("PUT", "/delivery", { rules: { on: false } });
  assert.deepEqual(await ask({ total: 500 }), { cod: "allow", message: "", fee: 0, saving: 0, payNow: 0 });
});

test("an open order can be paid online after all, and the shop's file does not turn it back", async () => {
  const file = `${HEAD}\nP1,${day(1)},COD,1500,Asha Rao,9000000001,110001,Unfulfilled,,,`;
  await load(file);
  const o = (await call("GET", "/delivery")).open.find((x: Any) => x.ref === "P1");
  assert.match(decodeURIComponent(o.offer), /save ₹100: ₹1,400 instead of ₹1,500\. https:\/\/pay\.example\.com$/);
  await call("POST", `/delivery/orders/${o.id}`, { action: "paid" });
  await load(file.replace("Unfulfilled", "Fulfilled"));
  assert.deepEqual([order("P1").payment, order("P1").status], ["prepaid", "shipped"]);
});

test("failed deliveries: noticed, kept until the courier says more, and resting after a message", async () => {
  await load(`${HEAD}\nF1,${day(3)},COD,700,Ben,9000000002,110001,Undelivered,Quick,AB-123,Customer not available\nF2,${day(3)},COD,700,Cara,9000000003,110001,In Transit,Quick,AB-124,`);
  assert.deepEqual([order("F1").status, order("F1").problem, order("F1").tracking], ["shipped", "Customer not available", "AB-123"]);
  await load(`${HEAD}\nF1,${day(3)},COD,700,Ben,9000000002,110001,Fulfilled,,,`);
  assert.equal(order("F1").problem, "Customer not available", "the shop's file knows nothing about it");
  await call("PUT", "/delivery", { tracking: { on: true, link: "https://courier.example.com/{tracking}", phone: "+91 90000 00000" } });
  let d = await call("GET", "/delivery");
  const p = d.parcels.find((x: Any) => x.ref === "F1");
  assert.equal(p.link, "https://courier.example.com/AB-123");
  assert.match(decodeURIComponent(p.whatsapp), /Hi Ben, .*F1.*\/track\?order=F1/);
  assert.ok(!d.parcels.some((x: Any) => x.ref === "F2"), "three days is not late");
  const before = d.parcelCount;
  await call("POST", `/delivery/orders/${p.id}`, { action: "asked" });
  d = await call("GET", "/delivery");
  assert.equal(d.parcelCount, before - 1);
  run("UPDATE shop_orders SET asked_on = ? WHERE ref = 'F1'", day(2));
  assert.equal((await call("GET", "/delivery")).parcelCount, before, "back after two days");
  await load(`${HEAD}\nF1,${day(3)},COD,700,Ben,9000000002,110001,Out for delivery,Quick,,`);
  assert.equal(order("F1").problem, "");
  await load(`${HEAD}\nL1,${day(9)},Prepaid,700,Dev,9000000004,110001,In Transit,Quick,,`);
  assert.ok((await call("GET", "/delivery")).parcels.some((x: Any) => x.ref === "L1" && !x.problem && x.limit === 7));
  await call("POST", `/delivery/orders/${order("P1").id}`, { action: "confirm" }, 409);
});

test("delivery dates and the best courier come from past deliveries", async () => {
  const when = (pin: string) => call("GET", `/sdk/delivery-date?pincode=${pin}`);
  assert.equal(await when("400001"), null, "too few to say");
  tx(() => {
    for (let i = 0; i < 80; i++) {
      const quick = i % 2 === 0, back = quick ? i % 20 === 0 : i % 4 === 1, took = quick ? 2 + (i % 4) / 2 : 6;
      run("INSERT INTO shop_orders (ref, ordered_on, delivered_on, payment, total, pincode, courier, status) VALUES (?,?,?,'cod',500,?,?,?)", `W${i}`, day(30), back ? null : day(30 - took), i % 3 ? "400001" : "400099", quick ? "Quick" : "Slow", back ? "came_back" : "delivered");
    }
  });
  forget();
  const d = await call("GET", "/delivery");
  const a = d.areas.find((x: Any) => x.area === "400");
  assert.deepEqual([a.courier, a.n, a.back], ["Quick", 80, 0.1]);
  assert.ok(a.others.back > 0.4 && a.days < a.others.days);
  const w = await when("400 001");
  assert.ok(w.from >= day(-2) && w.to === day(-6), JSON.stringify(w));
  assert.deepEqual(Object.keys(w), ["from", "to"]);
  await call("GET", "/sdk/delivery-date", undefined, 401, { "x-vireo-key": "no" });
  await load(`${HEAD}\nC1,${day(0)},COD,700,Ed,9000000005,400001,Unfulfilled,,,`);
  assert.equal((await call("GET", "/delivery")).open.find((x: Any) => x.ref === "C1").courier, "Quick");
});

test("the order page shows only their own order, and never the courier's note", async () => {
  await load(`${HEAD}\nF1,${day(3)},COD,700,Ben,9000000002,110001,Undelivered,Quick,AB-123,Customer rude`);
  const see = (b: object, expect?: number) => call("POST", "/public/tracking", b, expect);
  await see({ order: "F1", contact: "9000000009" }, 404);
  const o = await see({ order: "#F1", contact: "+91 90000 00002" });
  assert.deepEqual([o.status, o.problem, o.tracking, o.link], ["shipped", true, "AB-123", "https://courier.example.com/AB-123"]);
  assert.match(o.ask, /^https:\/\/wa\.me\/919000000000\?/);
  assert.ok(!JSON.stringify(o).includes("rude") && !JSON.stringify(o).includes("Ben"));
  assert.equal((await see({ order: "L1", contact: "9000000004" })).status, "shipped");
  await call("PUT", "/delivery", { tracking: { on: false } });
  await call("GET", "/public/tracking", undefined, 404);
  await see({ order: "F1", contact: "9000000002" }, 404);
});

const PRIZES = [{ text: "5% off", code: "SPIN5", chance: 0 }, { text: "Free gift", code: "GIFT", chance: 3 }];
const message = async (name: string, settings: object, expect?: number) => {
  const m = await call("POST", "/messages", { name, kind: "popup", trigger: "load", holdback: 0, settings: { headline: "Hi", ...settings } }, expect);
  if (!expect) await call("POST", `/messages/${m.id}/status`, { status: "running" });
  return m;
};
test("the wheel: the server picks, codes stay secret, one go each", async () => {
  await message("Bad", { widget: "spin", prizes: [PRIZES[0]] }, 400);
  await message("Bad", { widget: "spin", prizes: [PRIZES[0], { text: "B", chance: 0 }] }, 400);
  const m = await message("Wheel", { widget: "spin", ask: "email", prizes: PRIZES });
  const seen = (await call("POST", "/sdk/decide", { userId: "v1" })).messages[m.key];
  assert.deepEqual(seen.settings.prizes, [{ text: "5% off" }, { text: "Free gift" }]);
  assert.ok(!JSON.stringify(seen).includes("GIFT"));
  const spin = (b: object, expect?: number) => call("POST", "/sdk/signup", { message: m.key, userId: "v1", email: "Eve@example.com", ...b }, expect);
  await spin({ email: "nope" }, 400);
  await spin({ message: "other" }, 404);
  const r = await spin({ consent: true });
  assert.deepEqual([r.prize, r.code, r.index], ["Free gift", "GIFT", 1]);
  assert.deepEqual(await spin({ userId: "v2" }), r, "the same address on another device gets the same prize");
  await spin({ email: "other@example.com" });
  assert.equal(count("SELECT COUNT(*) n FROM message_entries"), 1);
  const [p] = await call("GET", `/messages/${m.id}/people`);
  assert.deepEqual([p.email, p.prize, p.consent, p.user_id], ["eve@example.com", "Free gift", true, undefined]);
  await call("POST", `/messages/${m.id}/status`, { status: "paused" });
  await spin({ userId: "v3", email: "x@example.com" }, 404);
});

test("a sign-up keeps its code secret, asks for a phone, and leaves known customers alone", async () => {
  run("INSERT INTO profiles (name, email, traits) VALUES ('Old Friend', 'old@example.com', '{\"unsubscribed\":\"true\"}')");
  const m = await message("List", { widget: "signup", ask: "both", code: "WELCOME" });
  assert.ok(!JSON.stringify(await call("POST", "/sdk/decide", { userId: "s1" })).includes("WELCOME"));
  const join = (b: object, expect?: number) => call("POST", "/sdk/signup", { message: m.key, userId: "s1", ...b }, expect);
  await join({ email: "new@example.com", phone: "12" }, 400);
  assert.equal((await join({ email: "new@example.com", phone: "+91 98888 77777", consent: true })).code, "WELCOME");
  const p = get<Any>("SELECT * FROM profiles WHERE email = 'new@example.com'");
  assert.deepEqual([p.traits.phone, p.traits.unsubscribed], ["919888877777", undefined]);
  await join({ userId: "s2", email: "old@example.com", phone: "9777777777", consent: true });
  assert.equal(get<Any>("SELECT * FROM profiles WHERE email = 'old@example.com'").traits.unsubscribed, "true");
  assert.equal(count("SELECT COUNT(*) n FROM profile_ids WHERE user_id IN ('s1','s2')"), 0, "a typed address never opens somebody's profile");
  setSetting("access.modules_off", '["customers"]');
  assert.equal((await call("POST", "/sdk/decide", { userId: "s9" })).messages[m.key], undefined);
  await join({ userId: "s9", email: "s9@example.com", phone: "9777777770" }, 404);
  setSetting("access.modules_off", "[]");
});

test("left carts: only people who agreed, and only after a while", async () => {
  run("INSERT INTO products (sku, name, price, stock) VALUES ('MUG','Mug',30,5), ('CUP','Cup',20,5)");
  const add = (user: string, sku: string, ago: number, name = "add_to_cart", value: number | null = null) => run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?,?,'event',?,?,?)", new Date(Date.now() - ago * 60000).toISOString(), user, name, value, JSON.stringify({ sku }));
  add("s1", "MUG", 90); add("s1", "MUG", 80); add("s1", "CUP", 70); add("s1", "CUP", 65, "remove_from_cart");
  add("c1", "MUG", 5); add("c2", "MUG", 90); add("c3", "MUG", 90); add("c3", "MUG", 60, "purchase", 30); add("c4", "MUG", 90);
  await call("POST", "/sdk/contact", { userId: "c1", phone: "9111111111", consent: true });
  await call("POST", "/sdk/contact", { userId: "c2", phone: "9222222222" });
  await call("POST", "/sdk/contact", { userId: "c3", phone: "9333333333", consent: true });
  await call("POST", "/sdk/contact", { userId: "c4", phone: "12" }, 400);
  await call("PUT", "/carts", { link: "ftp://x" }, 400);
  await call("PUT", "/carts", { link: "https://shop.example.com/cart", text: "Hi {name}: {items} {link}" });
  const d = await call("GET", "/carts");
  assert.deepEqual(d.list.map((c: Any) => [c.email, c.phone, c.value]), [["new@example.com", "919888877777", 60]]);
  assert.equal(d.unknown, 2, "c2 did not agree, c4 is unknown; c1 is too fresh and c3 bought");
  assert.equal(decodeURIComponent(d.list[0].whatsapp), "https://wa.me/919888877777?text=Hi there: Mug https://shop.example.com/cart");
  await call("POST", "/carts/contacted", { who: "vc2" }, 404);
  await call("POST", "/carts/contacted", { who: d.list[0].who });
  const after = await call("GET", "/carts");
  assert.ok(after.list[0].contacted);
  assert.deepEqual([after.waiting, after.won.written, after.won.bought], [0, 1, 0]);
  await new Promise((r) => setTimeout(r, 5));
  add("s1", "MUG", 0, "purchase", 60);
  const won = await call("GET", "/carts");
  assert.deepEqual([won.list.length, won.won.bought, won.won.value], [0, 1, 60]);
});

test("a return fee only for refunds, and products that stay", async () => {
  await call("PUT", "/returns", { fee: -1 }, 400);
  await call("PUT", "/returns", { on: true, days: 30, bonus: 10, fee: 50, never: "gift card" });
  await load(`Order,Date,Status,Total,Phone,Product,Qty,Price\nQ1,${day(3)},Delivered,300,9444444444,Mug,1,200\nQ1,${day(3)},Delivered,300,9444444444,Gift Card 100,1,100\nQ2,${day(3)},Delivered,30,9444444444,Mug,1,30\nQ3,${day(3)},Delivered,30,9444444444,Mug,1,30`);
  const who = (o: string) => ({ order: o, contact: "9444444444" });
  const f = await call("POST", "/public/returns/find", who("Q1"));
  assert.deepEqual(f.items.map((i: Any) => i.stays), [false, true]);
  const send = (o: string, b: object, expect = 201) => call("POST", "/public/returns", { ...who(o), reason: "Too big", wants: "refund", quantities: { 0: 1 }, ...b }, expect);
  await send("Q1", { quantities: { 1: 1 } }, 400);
  await send("Q1", {}); await send("Q2", {}); await send("Q3", { wants: "credit" });
  const fee = (o: string): number => (get("SELECT r.fee FROM return_requests r JOIN shop_orders o ON o.id = r.order_id WHERE o.ref = ?", o) as Any).fee;
  assert.deepEqual([fee("Q1"), fee("Q2"), fee("Q3")], [50, 30, 0], "never more than the refund itself");
});

test("the new lists are closed to people without customer access, and deleting a person clears them", async () => {
  for (const [m, p] of [["GET", "/carts"], ["PUT", "/carts"], ["POST", "/carts/contacted"]] as const) {
    assert.ok(denial(needFor(m, p), false, { ...defaultPermissions(), commerce: "edit", customers: "none" }), p);
    assert.equal(denial(needFor(m, p), false, { ...defaultPermissions(), commerce: "edit", customers: "edit" }), null);
  }
  assert.ok(denial(needFor("GET", "/messages/1/people"), false, { ...defaultPermissions(), personalization: "edit", customers: "none" }));
  await call("DELETE", `/profiles/${get<Any>("SELECT id FROM profiles WHERE email = 'new@example.com'").id}`);
  assert.equal(count("SELECT (SELECT COUNT(*) FROM message_entries WHERE email = 'new@example.com') + (SELECT COUNT(*) FROM visitor_contacts WHERE email = 'new@example.com') n"), 0);
});
