// Split-URL tests, winners for everyone, autopilot, money and segment results, counting bars and the page audit.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-conversion-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
delete process.env.ANTHROPIC_API_KEY;

const { count, run, tx } = await import("@vireo/db");
const { conversionEvidence } = await import("@vireo/core");
const { auditPage } = await import("@vireo/ai");
const { createApp } = await import("../src/app.ts");
const { sdkKey } = await import("../src/services/sdkKey.ts");
const { runAutopilot } = await import("../src/services/experimentation.ts");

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
const decide = async (userId: string, url?: string, headers?: Record<string, string>) => call("POST", "/sdk/decide", { userId, url }, 200, headers);
const make = async (name: string, extra: object = {}) => {
  const e = await call("POST", "/experiments", { name, variations: [{ name: "Now", key: "a" }, { name: "New", key: "b" }], metrics: [{ event: "purchase" }], ...extra });
  return call("POST", `/experiments/${e.id}/status`, { status: "running" });
};
const read = (e: Any) => call("GET", `/experiments/${e.id}`);
/** Visitors who already took part: [version, visitors, buyers, value of each order]. */
function visits(key: string, groups: [string, number, number, number?, string?][]): void {
  tx(() => {
    for (const [v, n, buyers, value = 10, event = "purchase"] of groups)
      for (let i = 0; i < n; i++) {
        const attrs = JSON.stringify({ device: i % 2 ? "mobile" : "desktop", cart_value: i });
        if (event === "purchase") run("INSERT INTO events (user_id, type, name, experiment_key, variation_key, attributes) VALUES (?,'impression','impression',?,?,?)", `${key}_${v}_${i}`, key, v, attrs);
        if (i < buyers) run("INSERT INTO events (user_id, type, name, experiment_key, variation_key, value, attributes) VALUES (?,'conversion',?,?,?,?,?)", `${key}_${v}_${i}`, event, key, v, value, attrs);
      }
  });
}
const pilot = { min_visitors: 500, min_days: 7, rollout: true, guard: null };
const daysAgo = (e: Any, n: number) => run("UPDATE experiments SET started_at = datetime('now', ?) WHERE id = ?", `-${n} day`, e.id);

test("a split-URL test sends one group to another page and counts only visitors of the first page", async () => {
  const body = (redirect: string, page_url = "/pricing") => ({ page_url, variations: [{ name: "Now", key: "a", redirect: "/ignored" }, { name: "New", key: "b", redirect }] });
  for (const bad of ["https://evil.example/x", "//evil.example", "javascript:alert(1)", "pricing"]) await call("POST", "/experiments", { name: "Bad", metrics: [{ event: "purchase" }], ...body(bad) }, 400);
  await call("POST", "/experiments", { name: "No page", metrics: [{ event: "purchase" }], ...body("/new", "") }, 400);
  const e = await make("Split page", body("/pricing-new?v=2"));
  assert.equal(e.variations[0].redirect, undefined, "the current page never sends anyone away");
  const seen = { a: 0, b: 0 };
  for (let i = 0; i < 60; i++) {
    const d = (await decide(`s_${i}`, "/pricing")).experiments.split_page;
    seen[d.variation as "a" | "b"]++;
    assert.equal(d.redirect, d.variation === "b" ? "/pricing-new?v=2" : undefined);
  }
  assert.ok(seen.a > 10 && seen.b > 10, JSON.stringify(seen));
  assert.equal((await decide("s_other", "/about")).experiments.split_page, undefined);
  await call("POST", "/sdk/track", { userId: "s_other", event: "purchase", value: 5 });
  await call("POST", "/sdk/track", { userId: "s_1", event: "purchase", value: 5 });
  assert.equal((await read(e)).results.metrics[0].variations.reduce((s: number, v: Any) => s + v.conversions, 0), 1);
});

test("the winner is shown to everyone after the test, without counting them", async () => {
  const e = await make("Winner test", { variations: [{ name: "Now", key: "a" }, { name: "New", key: "b", payload: { text: "Better" } }] });
  await call("POST", `/experiments/${e.id}/rollout`, { on: true }, 400);
  await call("POST", `/experiments/${e.id}/status`, { status: "concluded", winner: "b" });
  assert.equal((await decide("w_1")).experiments.winner_test, undefined, "only when asked");
  await call("POST", `/experiments/${e.id}/rollout`, { on: true });
  const before = count("SELECT COUNT(*) n FROM events WHERE experiment_key = 'winner_test'");
  for (let i = 0; i < 20; i++) {
    const d = (await decide(`w_${i}`)).experiments.winner_test;
    assert.deepEqual([d.variation, d.payload.text, d.rolled], ["b", "Better", true]);
  }
  await call("POST", "/sdk/track", { userId: "w_1", event: "purchase" });
  assert.equal(count("SELECT COUNT(*) n FROM events WHERE experiment_key = 'winner_test'"), before);
  await call("POST", `/experiments/${e.id}/status`, { status: "running" });
  assert.equal((await read(e)).rollout, 0, "a new round starts as a fair test");
  await call("POST", `/experiments/${e.id}/status`, { status: "concluded", winner: "a", rollout: true });
  assert.equal((await read(e)).rollout, 0, "the current version needs no rollout");
});

test("autopilot waits for enough days, then ends the test with the winner", async () => {
  await call("POST", "/experiments", { name: "x", mode: "bandit", autopilot: pilot, variations: [{ name: "A" }, { name: "B" }], metrics: [{ event: "purchase" }] }, 400);
  await call("POST", "/experiments", { name: "x", stats: "fixed", autopilot: pilot, variations: [{ name: "A" }, { name: "B" }], metrics: [{ event: "purchase" }] }, 400);
  const e = await make("Pilot win", { autopilot: pilot });
  visits(e.key, [["a", 5000, 500], ["b", 5000, 750]]);
  runAutopilot();
  assert.equal((await read(e)).status, "running", "too early");
  daysAgo(e, 8);
  runAutopilot();
  const done = await read(e);
  assert.deepEqual([done.status, done.winner, done.rollout], ["concluded", "b", 1]);
});

test("autopilot leaves an unclear or lopsided test alone", async () => {
  const unclear = await make("Pilot unclear", { autopilot: pilot });
  visits(unclear.key, [["a", 5000, 500], ["b", 5000, 515]]);
  const lopsided = await make("Pilot lopsided", { autopilot: pilot });
  visits(lopsided.key, [["a", 5000, 500], ["b", 3000, 600]]);
  const small = await make("Pilot small", { autopilot: { ...pilot, min_visitors: 6000 } });
  visits(small.key, [["a", 5000, 500], ["b", 5000, 750]]);
  for (const e of [unclear, lopsided, small]) daysAgo(e, 30);
  runAutopilot();
  for (const e of [unclear, lopsided, small]) assert.equal((await read(e)).status, "running", e.key);
  assert.equal((await read(lopsided)).uneven, true);
});

test("a version that hurts the number to protect is stopped at once; the others go on without moving anyone", async () => {
  const e = await make("Pilot guard", { metrics: [{ event: "cta_click" }], autopilot: { ...pilot, guard: { event: "purchase", max_drop: 10 } }, variations: ["a", "b", "c"].map((key) => ({ key, name: key.toUpperCase(), weight: 1 })) });
  assert.deepEqual(e.metrics.map((m: Any) => m.event), ["cta_click", "purchase"], "the number to protect is counted too");
  const before = await Promise.all(Array.from({ length: 60 }, async (_, i) => (await decide(`g_${i}`)).experiments.pilot_guard.variation));
  visits(e.key, [["a", 400, 40], ["b", 400, 0], ["c", 400, 41]]); // B's checkout is broken: nobody buys at all
  runAutopilot();
  const now = await read(e);
  assert.equal(now.status, "running");
  assert.match(now.variations[1].stopped, /purchase.*100%/);
  assert.equal(now.variations[2].stopped, undefined);
  for (let i = 0; i < 60; i++) assert.equal((await decide(`g_${i}`)).experiments.pilot_guard?.variation, before[i] === "b" ? undefined : before[i]);
  const saved = await call("PUT", `/experiments/${e.id}`, { ...now, variations: now.variations.map(({ stopped: _s, ...v }: Any) => v) });
  assert.ok(saved.variations[1].stopped, "saving the form keeps it stopped");
  await call("POST", `/experiments/${e.id}/reset`, {});
  assert.equal((await read(e)).variations[1].stopped, undefined);
});

test("when every new version loses, the current one stays", async () => {
  const e = await make("Pilot loss", { autopilot: pilot });
  visits(e.key, [["a", 5000, 750], ["b", 5000, 500]]);
  runAutopilot();
  const d = await read(e);
  assert.deepEqual([d.status, d.winner, d.rollout], ["concluded", "a", 0]);
});

test("the evidence for a dead checkout rarely raises a false alarm, however often it is checked", () => {
  assert.ok(conversionEvidence({ visitors: 400, conversions: 40 }, { visitors: 400, conversions: 0 }) > 1000);
  assert.ok(conversionEvidence({ visitors: 400, conversions: 4 }, { visitors: 400, conversions: 2 }) < 20);
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  let alarms = 0;
  for (let r = 0; r < 2000; r++) {
    let x = 0;
    for (let n = 1; n <= 150; n++) {
      if (rand() < 0.5) x++;
      if (conversionEvidence({ visitors: 1000, conversions: n - x }, { visitors: 1000, conversions: x }) >= 20) { alarms++; break; }
    }
  }
  assert.ok(alarms / 2000 < 0.05, `false alarms: ${alarms / 20}%`);
});

test("money: revenue per visitor counts people who bought nothing, and order value doesn't", async () => {
  const e = await make("Money test");
  visits(e.key, [["a", 1000, 100, 50], ["b", 1000, 90, 80]]);
  run("INSERT INTO events (user_id, type, name, experiment_key, variation_key, value, attributes) VALUES (?,'conversion','purchase',?,'a',50,'{}')", `${e.key}_a_0`, e.key); // a second order by the same person
  const { money } = await read(e);
  assert.deepEqual(money.map((m: Any) => [m.orders, m.revenue, m.aov]), [[101, 5050, 50], [90, 7200, 80]]);
  assert.ok(Math.abs(money[1].perVisitor.rate - 7.2) < 1e-9);
  assert.ok(Math.abs(money[1].perVisitor.uplift - (7.2 - 5.05) / 5.05) < 1e-9);
  const other = await make("No money", { metrics: [{ event: "signup" }] });
  assert.equal((await read(other)).money, null);
});

test("segments split the result by facts with a few values", async () => {
  const e = await make("Segment test");
  visits(e.key, [["a", 200, 20], ["b", 200, 60]]);
  const s = await call("GET", `/experiments/${e.id}/segments?by=device`);
  assert.deepEqual([s.by, s.attributes], ["device", ["device"]], "the cart total has a value per visitor");
  assert.deepEqual(s.segments.map((x: Any) => x.visitors), [200, 200]);
  assert.equal((await call("GET", `/experiments/${e.id}/segments?by=x'--`)).by, "device");
});

test("counting bars need a real end date or amount, and a countdown never starts again", async () => {
  const bar = (settings: object) => ({ name: "Sale ends", kind: "bar", settings: { headline: "Ends in {time}", every_days: 0, ...settings } });
  await call("POST", "/messages", bar({ widget: "countdown" }), 400);
  await call("POST", "/messages", bar({ widget: "shipping", goal: 0 }), 400);
  const m = await call("POST", "/messages", bar({ widget: "countdown", ends_at: new Date(Date.now() + 60_000).toISOString() }));
  await call("POST", `/messages/${m.id}/status`, { status: "running" });
  assert.equal((await decide("c_1")).messages.sale_ends.settings.widget, "countdown");
  await call("PUT", `/messages/${m.id}`, { ...m, settings: { ...m.settings, ends_at: new Date(Date.now() - 1000).toISOString() } });
  assert.equal((await decide("c_1")).messages.sale_ends, undefined);
  const plain = await call("PUT", `/messages/${m.id}`, { ...m, settings: { ...m.settings, widget: "" } });
  assert.deepEqual([plain.settings.widget, plain.settings.ends_at], [undefined, undefined]);
});

test("the country comes from the CDN when the page doesn't send it", async () => {
  const a = await call("POST", "/audiences", { name: "India", match: "all", conditions: [{ attribute: "country", operator: "equals", value: "IN" }] });
  await make("India only", { audience_id: a.id });
  const from = async (user: string, headers: Record<string, string>) => !!(await decide(user, undefined, { "user-agent": "Mozilla/5.0 Chrome", ...headers })).experiments.india_only;
  assert.deepEqual([await from("i1", { "cf-ipcountry": "IN" }), await from("i2", { "x-vercel-ip-country": "SE" }), await from("i3", {})], [true, false, false]);
});

test("the page audit scores what is on the page", () => {
  const good = auditPage("https://shop.example/mug", `<html><head><title>Mug</title><meta name="viewport" content="width=device-width"><meta name="description" content="A hand-glazed stoneware mug that keeps your coffee warm for longer."></head><body><h1>Coffee that stays warm</h1><p>$42</p><button>Add to cart</button><p>Free returns within 60 days. Contact us.</p><p>4.8 stars, 1,284 reviews. Trusted by 9,000 customers.</p><p>Free delivery. Ships within 2 business days.</p><h2>FAQ</h2></body></html>`);
  assert.equal(good.score, 100, JSON.stringify(good.checks.filter((c) => !c.pass)));
  const poor = auditPage("https://shop.example/x", "<html><body><div>Welcome</div></body></html>");
  assert.ok(poor.score < 40, String(poor.score));
  assert.equal(poor.thin, true);
  assert.equal(poor.areas.length, 7);
});
