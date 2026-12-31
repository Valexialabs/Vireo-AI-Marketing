// Order files, the chance that an order comes back, cash-on-delivery rules, returns and the rewards bar.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-delivery-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
delete process.env.ANTHROPIC_API_KEY;

const { all, count, get, run, setSetting, tx } = await import("@vireo/db");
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
const load = (text: string, apply = true, expect?: number) => call("POST", "/delivery/import", { text, apply }, expect);
const order = (ref: string): Any => get("SELECT * FROM shop_orders WHERE ref = ?", ref);
const day = (ago: number): string => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);

const SHOP = `Name,Email,Fulfillment Status,Total,Created at,Lineitem quantity,Lineitem name,Lineitem price,Shipping Name,Shipping Zip,Shipping Phone,Cancelled at,Payment Method
#1001,asha@example.com,fulfilled,90.00,${day(6)} 10:00:00 +0530,2,Mug,30.00,Asha Rao,'110001,'+91 98765 43210,,Cash on Delivery (COD)
#1001,,,,,1,Plate,40.00,,,,,
#1002,ben@example.com,,55.50,${day(5)} 11:00:00 +0530,1,Plate,55.50,Ben Roy,560001,9876500000,,Razorpay
#1003,cara@example.com,,20,${day(4)} 11:00:00 +0530,1,Mug,20,Cara D,560001,09876511111,,cod
#1004,dev@example.com,,20,${day(4)} 11:00:00 +0530,1,Mug,20,Dev,560001,9876522222,${day(3)} 09:00:00 +0530,cod`;

test("a preview saves nothing; a shop file with several lines per order loads once", async () => {
  const p = await load(SHOP, false);
  assert.deepEqual([p.applied, p.orders, p.added], [false, 4, 4]);
  assert.equal(count("SELECT COUNT(*) n FROM shop_orders"), 0);
  assert.equal((await load(SHOP)).added, 4);
  const o = order("1001");
  assert.deepEqual([o.payment, o.total, o.pincode, o.phone, o.status, o.name], ["cod", 90, "110001", "919876543210", "shipped", "Asha Rao"]);
  assert.deepEqual(o.lines, [{ name: "Mug", quantity: 2, price: 30 }, { name: "Plate", quantity: 1, price: 40 }]);
  assert.deepEqual([order("1002").payment, order("1002").status, order("1004").status], ["prepaid", "open", "cancelled"]);
  const again = await load(SHOP);
  assert.deepEqual([again.added, again.changed], [0, 0], "the same file twice changes nothing");
});

test("the courier's file completes the orders and never takes one back a step", async () => {
  const r = await load(`Order ID,Status,Courier Name,Delivered Date\n1001,Delivered,FastShip,${day(2).split("-").reverse().join("/")}\n1003,RTO Delivered,FastShip,\n9999,Delivered,FastShip,`);
  assert.deepEqual([r.added, r.changed, r.skipped], [0, 2, 1]);
  const o = order("1001");
  assert.deepEqual([o.status, o.courier, o.total, o.lines.length], ["delivered", "FastShip", 90, 2]);
  assert.equal(order("1003").status, "came_back");
  await load(SHOP);
  assert.equal(order("1001").status, "delivered");
  assert.equal(order("1003").status, "came_back");
});

test("dates in both orders, and files that can't be used", async () => {
  await load("Order Number,Order Date,Status\nD1,13/02/2026,Undelivered\nD2,03/04/2026,Out for delivery");
  assert.deepEqual([order("D1").ordered_on, order("D2").ordered_on, order("D1").status], ["2026-02-13", "2026-04-03", "shipped"]);
  await load("Order Number,Order Date\nM1,02/13/2026\nM2,03/04/2026");
  assert.deepEqual([order("M1").ordered_on, order("M2").ordered_on], ["2026-02-13", "2026-03-04"]);
  assert.match((await load("Order Number,Order Date\nG1,03/04/2026", false)).notes.join(), /day, month, year/);
  await load("Total,Email\n5,a@example.com", true, 400);
  await load("", true, 400);
  run("DELETE FROM shop_orders WHERE ref IN ('D1','D2','M1','M2')");
});

const ask = (b: object, headers?: Record<string, string>, expect = 200) => call("POST", "/sdk/cod", b, expect, headers);
test("the chance follows the shop's own history, and small groups don't decide alone", async () => {
  await load(`Order,Date,Payment,Total,Name,Phone,Pincode,Product\nO1,${day(1)},COD,50,Omar Ali,9000000001,400001,Lamp\nO2,${day(1)},COD,50,,9000000002,700001,Lamp\nO3,${day(1)},COD,50,,9111111111,700001,Lamp`);
  const few = (await call("GET", "/delivery")).open.find((o: Any) => o.ref === "O1");
  assert.equal(few.chance, null, "too few finished orders for a chance");
  tx(() => {
    for (let i = 0; i < 200; i++) run("INSERT INTO shop_orders (ref, ordered_on, payment, total, phone, pincode, courier, lines, status) VALUES (?,?,'cod',?,?,?,?,?,?)", `H${i}`, day(20), 50, `80000${String(i).padStart(5, "0")}`, i < 60 ? "400001" : "700001", i % 2 ? "Quick" : "Slow", '[{"name":"Lamp","quantity":1,"price":50}]', (i < 60 ? i % 2 === 0 : i % 10 === 0) ? "came_back" : "delivered");
    for (let i = 0; i < 2; i++) run("INSERT INTO shop_orders (ref, ordered_on, payment, total, phone, pincode, status) VALUES (?,?,'cod',50,'919111111111','700001','came_back')", `R${i}`, day(20));
    run("INSERT INTO shop_orders (ref, ordered_on, payment, total, pincode, status) VALUES ('X1',?,'cod',50,'999999','came_back')", day(20));
  });
  forget();
  const r = await call("GET", "/delivery");
  const [bad, good, refuser] = ["O1", "O2", "O3"].map((x) => r.open.find((o: Any) => o.ref === x));
  assert.ok(bad.chance > 0.35 && bad.chance < 0.6, `bad postcode ${bad.chance}`);
  assert.ok(good.chance < 0.18, `good postcode ${good.chance}`);
  assert.ok(refuser.chance > 0.4 && refuser.refused === 2, `refused before ${refuser.chance}`);
  assert.match(bad.reasons.join(), /Postcode 400001: 30 of 60 came back/);
  assert.equal(r.open[0].chance, Math.max(...r.open.map((o: Any) => o.chance)), "the riskiest first");
  await call("PUT", "/delivery", { rules: { on: true, confirmAt: 35, prepaidAt: 90, refusals: 0 } });
  assert.equal((await ask({ total: 50, pincode: "999999" })).cod, "allow", "the shop's average is 23%: one bad order does not condemn a postcode");
  assert.ok(r.groups.pincode.every((g: Any) => g.n >= 5));
});

test("costs, messages and rules", async () => {
  await call("PUT", "/delivery", { rules: { confirmAt: 60, prepaidAt: 50 } }, 400);
  await call("PUT", "/delivery", { rules: { pins: "11-0!, ***" } }, 400);
  await call("PUT", "/delivery", { costs: { forward: -1 } }, 400);
  await call("PUT", "/delivery", { currency: "₹", dial: "+91", confirmText: "Hi {name}, {order} for {total}?", costs: { forward: 60, back: "50", packing: 10, stock: "" }, rules: { on: true, maxTotal: "500", pins: "5600*, 110002", refusals: 2, confirmAt: 25, prepaidAt: 60, message: "Pay online please" } });
  const r = await call("GET", "/delivery");
  assert.equal(r.lost.each, 120);
  assert.equal(r.lost.cost, 120 * r.total.back);
  const o = r.open.find((x: Any) => x.ref === "O1");
  assert.equal(o.whatsapp, `https://wa.me/919000000001?text=${encodeURIComponent("Hi Omar, O1 for ₹50?")}`);
  assert.equal((await ask({ total: 50, pincode: "560 034" })).cod, "prepaid");
  assert.deepEqual(await ask({ total: 501, pincode: "700001" }), { cod: "prepaid", message: "Pay online please", fee: 0, saving: 0, payNow: 0 });
  assert.equal((await ask({ total: 50, pincode: "700001", phone: "+91 91111 11111" })).cod, "prepaid", "refused twice before");
  assert.deepEqual(await ask({ total: 50, pincode: "400001" }), { cod: "confirm", message: "", fee: 0, saving: 0, payNow: 0 });
  assert.equal((await ask({ total: 50, pincode: "700001" })).cod, "allow");
  await ask({ pincode: "700001" }, {}, 400);
  await ask({ total: 5 }, { "x-vireo-key": "wrong" }, 401);
  await call("PUT", "/delivery", { rules: { on: false } });
  assert.equal((await ask({ total: 5000, pincode: "560034" })).cod, "allow", "rules off: nobody is stopped");
  assert.equal((await call("GET", "/delivery")).setup.rules.pins.length, 2, "the rest of the rules stays");
});

test("home says which orders and returns wait, only to people who may see them", async () => {
  const waiting = async (): Promise<string> => (await call("GET", "/growth-plan")).attention.map((a: Any) => a.to).join();
  await call("PUT", "/delivery", { rules: { confirmAt: 25, prepaidAt: 60 } });
  assert.ok((await call("GET", "/delivery")).risky > 0);
  assert.match(await waiting(), /\/app\/delivery/);
  setSetting("access.modules_off", '["customers"]');
  assert.doesNotMatch(await waiting(), /delivery|returns/);
  setSetting("access.modules_off", "[]");
});

test("confirm and cancel only while the order is still here", async () => {
  await call("POST", `/delivery/orders/${order("O1").id}`, { action: "confirm" });
  await call("POST", `/delivery/orders/${order("O2").id}`, { action: "cancel" });
  await call("POST", `/delivery/orders/${order("O2").id}`, { action: "confirm" }, 409);
  await call("POST", `/delivery/orders/${order("O1").id}`, { action: "ship" }, 400);
  const r = await call("GET", "/delivery");
  assert.ok(r.open.find((o: Any) => o.ref === "O1").confirmed);
  assert.ok(!r.open.some((o: Any) => o.ref === "O2"));
});

// ------------------------------------------------------------------ returns
const mine = { order: "#1001", contact: "ASHA@example.com" };
test("a customer finds only their own order, within the time limit", async () => {
  await call("GET", "/public/returns", undefined, 404);
  await call("PUT", "/returns", { wants: [] }, 400);
  await call("PUT", "/returns", { on: true, days: 14, bonus: 10, autoUpTo: 0 });
  assert.equal((await call("GET", "/public/returns")).bonus, 10);
  const wrong = [await call("POST", "/public/returns/find", { order: "1001", contact: "ben@example.com" }, 404), await call("POST", "/public/returns/find", { order: "nope", contact: "ben@example.com" }, 404), await call("POST", "/public/returns/find", { order: "1001", contact: "" }, 404), await call("POST", "/public/returns/find", { order: "1001", contact: "43210" }, 404)];
  assert.equal(new Set(wrong.map((w) => JSON.stringify(w.error ?? w))).size, 1, "one answer for every mistake");
  const f = await call("POST", "/public/returns/find", mine);
  assert.deepEqual(f.items.map((i: Any) => i.each), [27, 36], "100 of products, 90 paid");
  assert.equal((await call("POST", "/public/returns/find", { order: "1001", contact: "9876543210" })).order, "1001", "phone without country code");
  await call("POST", "/public/returns/find", { order: "1002", contact: "ben@example.com" }, 409);
  run("UPDATE shop_orders SET delivered_on = ? WHERE ref = '1001'", day(15));
  await call("POST", "/public/returns/find", mine, 409);
  run("UPDATE shop_orders SET delivered_on = ? WHERE ref = '1001'", day(14));
});

test("store credit: ask, approve, finish, and a code that works once", async () => {
  const send = (b: object, expect?: number) => call("POST", "/public/returns", { ...mine, quantities: { 0: 1 }, reason: "Too small", wants: "credit", ...b }, expect);
  await send({ quantities: { 0: 3 } }, 400);
  await send({ quantities: {} }, 400);
  await send({ reason: "Because" }, 400);
  await send({ wants: "cash" }, 400);
  await send({ wants: "exchange" }, 400);
  await send({ website: "http://spam" });
  assert.equal(count("SELECT COUNT(*) n FROM return_requests"), 0);
  assert.equal((await send({}, 201)).status, "requested");
  await send({}, 409);
  assert.equal((await call("POST", "/public/returns/find", mine)).status, "requested");
  const [r] = (await call("GET", "/returns")).requests;
  assert.deepEqual([r.amount, r.bonus, r.ref], [27, 10, "1001"]);
  await call("PUT", "/returns", { bonus: 0 });
  await call("POST", `/returns/${r.id}/status`, { status: "done" }, 409);
  await call("POST", `/returns/${r.id}/status`, { status: "approved" });
  const done = await call("POST", `/returns/${r.id}/status`, { status: "done" });
  assert.match(done.code, /^BACK-[A-Z0-9]{8}$/);
  const promo = get<Any>("SELECT * FROM promotions WHERE code = ?", done.code);
  assert.deepEqual([promo.kind, promo.value, promo.max_uses], ["amount", 29.7, 1], "the bonus promised when they asked");
  await call("POST", `/returns/${r.id}/status`, { status: "done" }, 409);
  const t = (await call("GET", "/returns")).totals;
  assert.deepEqual([t.waiting, t.recent, t.value, t.kept], [0, 1, 27, 27]);
});

test("small returns approve themselves, and a declined one can be asked again", async () => {
  await call("PUT", "/returns", { autoUpTo: 60 });
  await load(`Order,Date,Status,Total,Phone\nN1,${day(3)},Delivered,60,9222222222\nN2,${day(3)},Delivered,61,9222222222`);
  const send = (o: string) => call("POST", "/public/returns", { order: o, contact: "+919222222222", quantities: { 0: 1 }, reason: "Damaged", wants: "refund" }, 201);
  assert.equal((await send("N1")).status, "approved");
  assert.equal((await send("N2")).status, "requested");
  const r = (await call("GET", "/returns")).requests.find((x: Any) => x.ref === "N2");
  await call("POST", `/returns/${r.id}/status`, { status: "declined" });
  assert.equal((await send("N2")).status, "requested");
});

test("removing a person clears them from orders and returns", async () => {
  run("INSERT INTO profiles (email, name) VALUES ('asha@example.com', 'Asha')");
  run("UPDATE return_requests SET note = 'call me' WHERE order_id = ?", order("1001").id);
  await call("DELETE", `/profiles/${get<Any>("SELECT id FROM profiles WHERE email = 'asha@example.com'").id}`);
  const o = order("1001");
  assert.deepEqual([o.name, o.email, o.phone, o.total], ["", "", "", 90]);
  assert.deepEqual(all<Any>("SELECT note FROM return_requests WHERE order_id = ?", o.id).map((r) => r.note), [""]);
});

test("only people who may see customers see the orders, and switching the area off closes the pages", async () => {
  for (const [m, p] of [["GET", "/delivery"], ["PUT", "/delivery"], ["POST", "/delivery/import"], ["POST", "/delivery/orders/1"], ["GET", "/returns"], ["PUT", "/returns"], ["POST", "/returns/1/status"]] as const) {
    assert.ok(denial(needFor(m, p), false, defaultPermissions()), `${m} ${p} is closed by default`);
    const level = m === "GET" ? "view" : "edit";
    assert.equal(denial(needFor(m, p), false, { ...defaultPermissions(), commerce: level, customers: level }), null);
    assert.ok(denial(needFor(m, p), false, { ...defaultPermissions(), commerce: "edit", customers: "none" }));
  }
  await call("PUT", "/delivery", { rules: { on: true, maxTotal: 10 } });
  assert.equal((await ask({ total: 50 })).cod, "prepaid");
  setSetting("access.modules_off", '["commerce"]');
  assert.equal((await ask({ total: 50 })).cod, "allow");
  await call("GET", "/public/returns", undefined, 404);
  setSetting("access.modules_off", "[]");
  await call("GET", "/public/returns");
});

test("the rewards bar checks its steps", async () => {
  const bar = (settings: object, expect?: number) => call("POST", "/messages", { name: "Rewards", kind: "bar", trigger: "load", settings: { widget: "rewards", currency: "$", headline: "Add {left} more for: {reward}", ...settings }, holdback: 0 }, expect);
  await bar({ steps: [] }, 400);
  await bar({ steps: [{ at: 50, text: "" }] }, 400);
  await bar({ steps: [{ at: 50, text: "A" }, { at: 50, text: "B" }] }, 400);
  const m = await bar({ steps: [{ at: 80, text: "Gift" }, { at: 50, text: "Free delivery" }] });
  assert.deepEqual(m.settings.steps, [{ at: 50, text: "Free delivery" }, { at: 80, text: "Gift" }]);
});
