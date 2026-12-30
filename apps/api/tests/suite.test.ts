// The content, commerce, customer and warehouse products, end to end, with sign-in switched off.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-suite-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
// Left over credentials must not bring the sign-in page back.
process.env.VIREO_ADMIN_PASSWORD = "correct horse battery staple";
process.env.VIREO_SESSION_SECRET = "x".repeat(40);
delete process.env.ANTHROPIC_API_KEY;
process.env.VIREO_SUPPORT_CHAT_AI = "false";

const { seed } = await import("@vireo/engine/seed");
const { db, get, run } = await import("@vireo/db");
const { createApp } = await import("../src/app.ts");
const { parseCsv } = await import("../src/lib/csv.ts");
seed();

let server: http.Server;
let base = "";
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());

const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + url, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text, headers: res.headers };
};
const ok = async (method: string, url: string, body?: unknown) => {
  const r = await call(method, url, body);
  assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${r.text}`);
  return r.json;
};
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("with sign-in off the workspace opens without an account", async () => {
  const me = await ok("GET", "/auth/me");
  assert.equal(me.signIn, false);
  await ok("GET", "/dashboard");
});

test("sample data fills every new product", async () => {
  for (const url of ["/plan", "/assets", "/commerce/products", "/commerce/accounts", "/commerce/orders", "/warehouse/metrics"]) assert.ok((await ok("GET", url)).length > 0, url);
  assert.ok((await ok("GET", "/profiles")).total > 0);
});

test("assets: type comes from the bytes, files are public, used files can't be deleted", async () => {
  assert.equal((await call("POST", "/assets", { name: "x.png", data: Buffer.from("<script>alert(1)</script>").toString("base64") })).status, 400);
  const a = await ok("POST", "/assets", { name: "dot.png", data: PNG, alt: "A dot" });
  const file = await fetch(base.replace(/\/api$/, "") + a.url);
  assert.equal(file.status, 200);
  assert.equal(file.headers.get("content-type"), "image/png");
  const p = await ok("POST", "/commerce/products", { name: "Dot", sku: "DOT-1", price: 5, stock: 1, asset_id: a.id });
  assert.equal((await call("DELETE", `/assets/${a.id}`)).status, 409);
  await ok("DELETE", `/commerce/products/${p.id}`);
  assert.equal((await call("DELETE", `/assets/${a.id}`)).status, 204);
});

test("planner: nothing reaches the CMS without approval", async () => {
  const p = await ok("POST", "/plan", { title: "Suite test page", type: "page" });
  assert.equal((await call("POST", `/plan/${p.id}/submit`)).status, 400, "needs words first");
  await ok("PUT", `/plan/${p.id}`, { headline: "Hello", body: "Some text" });
  await ok("POST", `/plan/${p.id}/submit`);
  assert.equal((await call("POST", `/plan/${p.id}/send`)).status, 409);
  assert.equal((await call("POST", `/plan/${p.id}/decision`, { decision: "changes" })).status, 400, "say what to change");
  await ok("POST", `/plan/${p.id}/decision`, { decision: "approve" });
  assert.equal((await ok("PUT", `/plan/${p.id}`, { body: "Other text" })).stage, "writing", "an edit cancels the approval");
  await ok("POST", `/plan/${p.id}/submit`);
  await ok("POST", `/plan/${p.id}/decision`, { decision: "approve" });
  const sent = await ok("POST", `/plan/${p.id}/send`);
  assert.ok(sent.content_id);
  assert.equal(get<{ status: string }>("SELECT status FROM content WHERE id = ?", sent.content_id)!.status, "draft");
});

test("commerce: own prices, approval limit and stock", async () => {
  const a = await ok("POST", "/commerce/products", { name: "Test chair", sku: "TC-1", price: 100, stock: 10 });
  const b = await ok("POST", "/commerce/products", { name: "Test table", sku: "TT-1", price: 200, stock: 10 });
  const hidden = await ok("POST", "/commerce/products", { name: "Test lamp", sku: "TL-1", price: 50, stock: 10 });
  const acc = await ok("POST", "/commerce/accounts", { name: "Suite Co", code: "SUITE", email: "buyer@example.com", discount: 10, approval_limit: 500, product_ids: [a.id, b.id], prices: { [b.id]: 150 } });
  const order = (items: object[]) => call("POST", "/commerce/orders", { account_id: acc.id, items });
  const stock = () => get<{ stock: number }>("SELECT stock FROM products WHERE id = ?", a.id)!.stock;

  const small = await order([{ product_id: a.id, quantity: 2, price: 1 }, { product_id: b.id, quantity: 1 }]);
  assert.equal(small.json.total, 330, "2 x 90 with discount + 150 contract; the sent price is ignored");
  assert.equal(small.json.status, "confirmed");
  assert.equal(stock(), 8);

  const big = await order([{ product_id: a.id, quantity: 7 }]);
  assert.equal(big.json.status, "awaiting_approval");
  assert.equal(stock(), 8, "stock waits for approval");
  await ok("POST", `/commerce/orders/${big.json.id}/status`, { status: "confirmed" });
  assert.equal(stock(), 1);
  await ok("POST", `/commerce/orders/${big.json.id}/status`, { status: "cancelled" });
  assert.equal(stock(), 8, "cancelling puts it back");
  assert.equal((await call("POST", `/commerce/orders/${big.json.id}/status`, { status: "shipped" })).status, 409);

  assert.equal((await order([{ product_id: hidden.id, quantity: 1 }])).status, 400, "not in their catalogue");
  assert.equal((await order([{ product_id: a.id, quantity: 99 }])).status, 409);
  assert.equal((await order([{ product_id: a.id, quantity: -1 }])).status, 400);
});

test("the public catalogue never shows customer prices", async () => {
  assert.equal((await call("GET", "/sdk/catalog")).status, 401);
  const { sdkKey } = await import("../src/services/sdkKey.ts");
  const key = sdkKey();
  const r = await call("GET", "/sdk/catalog", undefined, { "x-vireo-key": key });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json[0]).sort(), ["category", "description", "image", "inStock", "name", "price", "sku"]);
});

test("customers: ids join into one person and an id has one owner", async () => {
  for (const [u, v] of [["suite-phone", 40], ["suite-laptop", 60]] as const) run("INSERT INTO events (user_id, type, name, value) VALUES (?, 'event', 'purchase', ?)", u, v);
  const c = await ok("POST", "/profiles", { name: "Sam Suite", email: "Sam@example.com", traits: { plan: "enterprise" }, ids: ["suite-phone"] });
  const joined = await ok("POST", `/profiles/${c.profile.id}/ids`, { userId: "suite-laptop" });
  assert.deepEqual(joined.computed, { orders: 2, lifetime_value: 100 });
  assert.equal(joined.attributes.plan, "enterprise");
  const { enrich } = await import("@vireo/engine");
  assert.equal(enrich("suite-phone", { plan: "free" }).plan, "enterprise", "the profile wins over the page");
  assert.equal((await call("POST", "/profiles", { name: "Copy", email: "sam@example.com" })).status, 400);
  const other = await ok("POST", "/profiles", { name: "Other", email: "other@example.com", ids: ["suite-phone"] });
  assert.deepEqual(other.ids, ["suite-phone"]);
  assert.deepEqual((await ok("GET", `/profiles/${c.profile.id}`)).ids, ["suite-laptop"]);
});

test("warehouse: a CSV decides a test, and rows from before the visit don't count", async () => {
  const [t] = await ok("GET", "/warehouse/experiments");
  const exp = get<{ variations: { key: string }[] }>("SELECT * FROM experiments WHERE key = ?", t.key)!;
  const winner = exp.variations[1]!.key;
  const seen = db.prepare("SELECT user_id u, variation_key v FROM events WHERE experiment_key = ? AND type = 'impression' GROUP BY user_id").all(t.key) as { u: string; v: string }[];
  const csv = (date: string) => ["user_id,value,date", ...seen.map((s, i) => `${s.u},${(s.v === winner ? 30 : 20) + (i % 5)},${date}`)].join("\r\n");
  const m = await ok("POST", "/warehouse/metrics", { name: "Suite margin", kind: "value", csv: csv("2099-01-01") });
  assert.equal(m.rows, seen.length);
  const good = (await ok("GET", `/warehouse/results/${t.key}/${m.id}`)).variations[1];
  assert.ok(good.significant && good.uplift > 0.3);
  const old = await ok("POST", "/warehouse/metrics", { name: "Suite margin", kind: "value", csv: csv("2001-01-01") });
  assert.equal((await ok("GET", `/warehouse/results/${t.key}/${old.id}`)).variations[1].matched, 0);
  const bad = await call("POST", "/warehouse/metrics", { name: "Bad", kind: "value", csv: "user_id,value\na,ten" });
  assert.equal(bad.status, 400);
  assert.match(bad.text, /Line 2/);
  assert.match((await call("GET", `/warehouse/visitors/${t.key}`)).text, /^user_id,variation,first_seen\n/);
});

test("flags: a partial rollout is measured against the visitors without it", async () => {
  const f = await ok("POST", "/flags", { name: "Suite flag", key: "suite_flag" });
  for (let i = 0; i < 400; i++) {
    const on = i % 2;
    run("INSERT INTO flag_exposures (flag_key, user_id, enabled, first_seen) VALUES ('suite_flag', ?, ?, '2026-01-01T00:00:00.000Z')", `sf-${i}`, on);
    if (i % 10 < (on ? 8 : 2)) run("INSERT INTO events (user_id, type, name) VALUES (?, 'event', 'signup')", `sf-${i}`);
  }
  const r = await ok("GET", `/flags/${f.id}/impact`);
  assert.equal(r.on, 200);
  assert.equal(r.off, 200);
  assert.equal(r.metrics[0].event, "signup");
  assert.ok(r.metrics[0].result.significant && r.metrics[0].result.uplift > 0);
});

test("CSV parser handles quotes, line breaks and a BOM", () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","1\n2"\n\n'), [["a", "b"], ['x, "y"', "1\n2"]]);
});
