// Lifecycles, profiles, the company overview, product opportunities, journeys and personalization versions.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-customers-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
process.env.VIREO_SUPPORT_CHAT_AI = "false";
delete process.env.ANTHROPIC_API_KEY;

const { get, run } = await import("@vireo/db");
const { seedCustomers, resetDatabase, seed } = await import("@vireo/engine/seed");
const { createApp } = await import("../src/app.ts");
const { runJourneys } = await import("../src/services/journeys.ts");
const { sdkKey } = await import("../src/services/sdkKey.ts");

let server: http.Server;
let base = "";
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
after(() => server.close());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function call(method: string, url: string, body?: unknown): Promise<{ status: number; data: any }> {
  const r = await fetch(base + url, { method, redirect: "manual", headers: { "content-type": "application/json", "x-vireo-key": sdkKey() }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, data: text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ok = async (method: string, url: string, body?: unknown): Promise<any> => { const r = await call(method, url, body); assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const DAY = 86400000;
const did = (user: string, name: string, daysAgo: number, value: number | null = null, attrs: object = {}): void =>
  void run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?,?,'event',?,?,?)", new Date(Date.now() - daysAgo * DAY).toISOString(), user, name, value, JSON.stringify({ device: "mobile", ...attrs }));

test("lifecycles: stages, conversion, waiting time and spend", async () => {
  // Nobody yet
  const empty = await ok("GET", "/lifecycles");
  assert.equal(empty.customers, 0);
  assert.equal(empty.stages[0].converted, null);
  did("looker", "pageview", 2);
  did("cart", "pageview", 1); did("cart", "add_to_cart", 1);
  did("single", "pageview", 20); did("single", "purchase", 10, 100);
  did("quiet", "purchase", 80, 50);
  for (const [d, v] of [[60, 40], [40, 40], [20, 40], [5, 280]] as const) did("fan", "purchase", d, v);
  // Two devices, one person: their orders count together.
  did("phone", "purchase", 30, 60); did("laptop", "purchase", 25, 60);
  await ok("POST", "/profiles", { name: "Two Devices", email: "two@example.com", ids: ["phone", "laptop"] });
  // Someone who only appears in a simulated test is not a customer.
  run("INSERT INTO events (user_id, type, name, experiment_key) VALUES ('sim', 'impression', 'impression', 'x')");

  const r = await ok("GET", "/lifecycles?by=device");
  assert.equal(r.customers, 6);
  const [none, one, repeat, loyal] = r.stages;
  assert.deepEqual([none.customers, one.customers, repeat.customers, loyal.customers], [2, 2, 1, 1]);
  assert.equal(none.converted, 4 / 6); // four of six ever bought
  assert.equal(one.converted, 2 / 4);
  assert.equal(repeat.converted, 1 / 2);
  assert.equal(loyal.converted, null);
  assert.deepEqual([none.days, one.days, repeat.days], [2.5, 12.5, 35]);
  assert.deepEqual([one.revenue, one.orderValue, one.lifetimeValue], [150, 75, 75]);
  assert.deepEqual([loyal.revenue, loyal.orderValue, loyal.lifetimeValue], [400, 100, 400]);
  assert.deepEqual([none.phases.awareness, none.phases.intent, one.phases.recent, one.phases.at_risk], [1, 1, 1, 1]);
  assert.equal(r.topSpend, 400); // the top fifth of four buyers is one person
  assert.equal(r.split[0].customers, 6);
  assert.equal(r.people[0].userId, "fan");
});

test("a lifecycle choice becomes an audience the website uses", async () => {
  const r = await ok("GET", "/lifecycles?stage=one&phase=at_risk");
  assert.deepEqual(r.people.map((p: { userId: string }) => p.userId), ["quiet"]);
  const a = await ok("POST", "/audiences", { name: "Gone quiet", match: "all", conditions: r.segment });
  assert.equal((await ok("GET", `/lifecycles?audience=${a.id}`)).customers, 1);
  // Two alternatives can't be joined with one more rule.
  const any = await ok("POST", "/audiences", { name: "Any", match: "any", conditions: [{ attribute: "device", operator: "equals", value: "mobile" }, { attribute: "plan", operator: "equals", value: "pro" }] });
  assert.equal((await ok("GET", `/lifecycles?audience=${any.id}&stage=one`)).segment, null);
  assert.equal((await call("GET", "/lifecycles?audience=999")).status, 404);
});

test("profile: compared with other buyers, likelihood, win-back zone and the marketing list", async () => {
  const fan = await ok("GET", "/profiles/visitors/fan");
  assert.equal(fan.standing.stage, "loyal");
  assert.equal(fan.standing.ranks.buyers, 4);
  assert.equal(fan.standing.ranks.lifetimeValue.value, 400);
  assert.equal(fan.standing.ranks.lifetimeValue.higherThan, 3 / 4);
  assert.equal(fan.standing.zone, "engaged");
  assert.equal(fan.reachable, "unknown");
  assert.equal((await ok("GET", "/profiles/visitors/quiet")).standing.zone, "win_back"); // 80 days away, patience 30
  const cart = await ok("GET", "/profiles/visitors/cart");
  assert.equal(cart.standing.ranks, null);
  assert.equal(cart.standing.likelihood.level, "very_likely");
  const two = (await ok("GET", "/profiles?q=two")).profiles[0];
  const v = await ok("GET", `/profiles/${two.id}`);
  assert.equal(v.computed.orders, 2);
  assert.equal(v.reachable, "email");
  assert.equal((await ok("POST", `/profiles/${two.id}/subscription`, { on: false })).reachable, "unsubscribed");
  assert.equal((await ok("POST", `/profiles/${two.id}/subscription`, { on: true })).reachable, "email");
});

test("company overview: this period against the one before", async () => {
  const r = await ok("GET", "/company?days=28");
  const of = (list: { key: string; now: number; before: number }[], key: string) => { const x = list.find((i) => i.key === key)!; return [x.now, x.before]; };
  // Orders in the last 28 days: single 100, fan 40 + 280, laptop 60. The 28 before: fan 40, phone 60.
  assert.deepEqual(of(r.horizon, "revenue"), [480, 100]);
  assert.deepEqual(of(r.horizon, "orderValue"), [120, 50]);
  assert.deepEqual(of(r.impact, "newBuyers"), [1, 1]); // single; two devices
  assert.deepEqual(of(r.impact, "newRepeat"), [1, 1]); // two devices; fan
  assert.deepEqual(of(r.impact, "newLoyal"), [1, 0]);
  assert.deepEqual(of(r.impact, "churned"), [0, 1]); // quiet went silent 50 days ago
  const m = await ok("GET", "/company/newBuyers?days=28");
  assert.equal(m.series.reduce((s: number, d: { now: number }) => s + d.now, 0), 1);
  assert.equal(m.campaigns[0].campaign, "No campaign");
  assert.ok(m.next.conditions.length > 0);
  assert.equal((await call("GET", "/company/nonsense")).status, 404);
  assert.equal((await call("GET", "/company?from=2026-02-10&to=2026-02-01")).status, 400);
});

test("company overview: orders belong to the campaign that brought the visit", async () => {
  const user = "from_ad";
  await ok("POST", "/sdk/track", { userId: user, event: "pageview", attributes: { utm_campaign: "spring", utm_medium: "cpc", utm_source: "google" } });
  await ok("POST", "/sdk/track", { userId: user, event: "purchase", value: 70 });
  await new Promise((r) => setTimeout(r, 5)); // the report leaves out this very millisecond
  const m = await ok("GET", "/company/newBuyers");
  const line = m.campaigns.find((c: { campaign: string }) => c.campaign === "spring");
  assert.deepEqual([line.source, line.medium, line.now.customers, line.now.revenue, line.now.orders], ["google", "cpc", 1, 70, 1]);
});

test("product opportunities and collections", async () => {
  for (const [sku, name] of [["A", "Hidden"], ["B", "Seen"], ["C", "Middle"]]) run("INSERT INTO products (sku, name, price, stock) VALUES (?,?,10,5)", sku!, name!);
  for (let i = 0; i < 9; i++) did(`s${i}`, "product_view", 3, null, { sku: i < 6 ? "B" : i < 8 ? "C" : "A" });
  for (let i = 0; i < 6; i++) did(`b${i}`, "purchase", 3, 10, { sku: i < 5 ? "A" : "C" });
  const list = await ok("GET", "/opportunities");
  assert.deepEqual(list.map((o: { sku: string; level: string }) => [o.sku, o.level]), [["A", "gem"], ["C", "average"], ["B", "poor"]]);
  const c = await ok("POST", "/collections", { name: "Gems", skus: ["C", "A", "nope"] });
  assert.deepEqual(c.skus, ["C", "A"]);
  const picks = await ok("GET", `/sdk/recommend?algorithm=collection:${c.id}`);
  assert.deepEqual(picks.map((p: { sku: string }) => p.sku), ["C", "A"]);
  assert.equal((await call("POST", "/collections", { name: "Gems", skus: ["A"] })).status, 400);
  const page = await ok("POST", "/content", { title: "Uses it", type: "page", fields: { blocks: [{ kind: "products", algorithm: `collection:${c.id}` }] } });
  assert.equal((await call("DELETE", `/collections/${c.id}`)).status, 409);
  await ok("DELETE", `/content/${page.id}`);
  await ok("DELETE", `/collections/${c.id}`);
});

const step = (o: object) => ({ name: "Step", channel: "message", wait_days: 0, headline: "Hello", body: "", button: "Go", url: "/x", style: "side", ...o });
const due = (id: number): void => void run("UPDATE journey_members SET due_at = '2020-01-01T00:00:00.000Z' WHERE journey_id = ? AND status = 'active'", id);
const decide = async (userId: string, attributes: object = {}) => (await ok("POST", "/sdk/decide", { userId, attributes })).messages;

test("journeys: website messages go step by step and stop at the goal", async () => {
  const a = await ok("POST", "/audiences", { name: "VIP", match: "all", conditions: [{ attribute: "vip", operator: "equals", value: "yes" }] });
  const j = await ok("POST", "/journeys", { name: "Welcome", tags: ["Hello"], audience_id: a.id, steps: [step({ id: "one" }), step({ id: "two", wait_days: 3, style: "bar" })] });
  assert.equal(j.status, "draft");
  assert.deepEqual(await decide("vera", { vip: "yes" }), {}); // a draft reaches nobody
  await ok("POST", `/journeys/${j.id}/status`, { status: "live" });
  assert.equal((await call("PUT", `/journeys/${j.id}`, { name: "No" })).status, 409);
  assert.deepEqual(await decide("other"), {});
  const key = `journey_${j.id}_one`;
  const first = await decide("vera", { vip: "yes" });
  assert.equal(first[key].settings.position, "side");
  const tell = (event: string, message: string) => ok("POST", "/sdk/track", { userId: "vera", event, properties: { message } });
  await tell("message_shown", key);
  await tell("message_shown", key); // sent twice: still one step
  await tell("message_click", key);
  assert.deepEqual(await decide("vera"), {}); // the next one waits three days
  due(j.id);
  assert.equal((await decide("vera"))[`journey_${j.id}_two`].kind, "bar");
  let v = await ok("GET", `/journeys/${j.id}`);
  assert.deepEqual([v.active, v.stats[0].sent, v.stats[0].clicks], [1, 1, 1]);
  await ok("POST", "/sdk/track", { userId: "vera", event: "purchase", value: 5 });
  assert.deepEqual(await decide("vera", { vip: "yes" }), {});
  v = await ok("GET", `/journeys/${j.id}`);
  assert.deepEqual([v.active, v.exited], [0, 1]);
  // People in the middle of it: steps can't be moved under them.
  await decide("viktor", { vip: "yes" });
  await ok("POST", `/journeys/${j.id}/status`, { status: "paused" });
  assert.deepEqual(await decide("viktor", { vip: "yes" }), {});
  assert.equal((await call("PUT", `/journeys/${j.id}`, { steps: [...v.steps].reverse() })).status, 409);
  await ok("PUT", `/journeys/${j.id}`, { steps: [...v.steps, step({ id: "three" })] });
});

test("journeys: emails go to people who can get them, with their own links", async () => {
  const p = await ok("POST", "/profiles", { name: "Eva Mail", email: "eva@example.com", ids: ["eva"], traits: { club: "yes" } });
  await ok("POST", "/profiles", { name: "Opted Out", email: "out@example.com", ids: ["out"], traits: { club: "yes", unsubscribed: "true" } });
  const a = await ok("POST", "/audiences", { name: "Club", match: "all", conditions: [{ attribute: "club", operator: "equals", value: "yes" }] });
  assert.equal((await ok("GET", `/journeys/reach/${a.id}`)).email, 1);
  assert.equal((await call("POST", "/journeys", { name: "X", steps: [step({ channel: "email", url: "/x" })] })).status, 400);
  const j = await ok("POST", "/journeys", { name: "Club news", audience_id: a.id, steps: [step({ id: "m", channel: "email", headline: "Hi {name}", url: "https://www.example.com/news" })] });
  await ok("POST", `/journeys/${j.id}/status`, { status: "live" });
  runJourneys();
  runJourneys(); // nothing twice
  const v = await ok("GET", `/journeys/${j.id}`);
  assert.deepEqual([v.stats[0].sent, v.done], [1, 2]); // both went through, one got the email
  const csv = String(await ok("GET", `/journeys/${j.id}/emails.csv`));
  assert.ok(csv.includes("Hi Eva Mail") && !csv.includes("out@example.com"));
  const token = get<{ token: string }>("SELECT token FROM journey_touches WHERE journey_id = ?", j.id)!.token;
  assert.equal((await call("GET", `/e/${token}`)).status, 302);
  assert.equal((await ok("GET", `/journeys/${j.id}`)).stats[0].clicks, 1);
  assert.equal((await ok("GET", `/profiles/${p.profile.id}`)).emails.length, 1);
  await ok("POST", "/e/unsubscribe", { token });
  assert.equal((await ok("GET", `/profiles/${p.profile.id}`)).reachable, "unsubscribed");
});

test("personalization: versions share the visitors and are measured against the held back group", async () => {
  const c = async (title: string) => { const x = await ok("POST", "/content", { title, type: "banner", fields: { headline: title } }); await ok("POST", `/content/${x.id}/publish`); return x.id as number; };
  const [x, y] = [await c("Blue"), await c("Red")];
  const a = await ok("POST", "/audiences", { name: "Testers", match: "all", conditions: [{ attribute: "tester", operator: "equals", value: "1" }] });
  const camp = await ok("POST", "/campaigns", { name: "Colours", key: "colours", holdback: 20, experiences: [{ audience_id: a.id, content_id: x, name: "Button colour", variations: [{ key: "a", name: "Blue", content_id: x, weight: 50 }, { key: "b", name: "Red", content_id: y, weight: 50 }] }] });
  await ok("POST", `/campaigns/${camp.id}/status`, { status: "running" });
  const seen: Record<string, number> = {};
  for (let i = 0; i < 200; i++) {
    const d = (await ok("POST", "/sdk/decide", { userId: `t${i}`, attributes: { tester: "1" } })).personalization.colours;
    const k = d.content?.title ?? "held";
    seen[k] = (seen[k] ?? 0) + 1;
  }
  assert.ok(seen.Blue! > 50 && seen.Red! > 50 && seen.held! > 20, JSON.stringify(seen));
  const [e] = (await ok("GET", `/campaigns/${camp.id}/results`)).experiences;
  assert.deepEqual(e.versions.map((v: { visitors: number }) => v.visitors), [seen.held, seen.Blue, seen.Red]);
  await ok("PUT", `/campaigns/${camp.id}`, { experiences: [{ ...camp.experiences[0], paused: true }] });
  assert.equal((await ok("POST", "/sdk/decide", { userId: "t1", attributes: { tester: "1" } })).personalization.colours, undefined);
});

test("a slide-in card is a page edit with checked settings", async () => {
  const make = (value: object) => call("POST", "/experiments", { name: `Card ${Math.random()}`, page_url: "/", metrics: [{ event: "card_click" }], variations: [{ name: "Control" }, { name: "Card", changes: [{ kind: "card", value: JSON.stringify(value) }] }] });
  const r = await make({ headline: "Subscribe", button: "Join", url: "/join", side: "right", background: "#fff" });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(JSON.parse(r.data.variations[1].changes[0].value).headline, "Subscribe");
  assert.equal((await make({ headline: "x", url: "javascript:alert(1)" })).status, 400);
  assert.equal((await make({ headline: "x", background: "red;position:fixed" })).status, 400);
});

test("sample customers fill every stage, load once, and a reset clears them", async () => {
  resetDatabase();
  seed();
  const r = await ok("GET", "/lifecycles");
  for (const s of r.stages) assert.ok(s.customers > 20, `${s.stage}: ${s.customers}`);
  assert.equal(seedCustomers(), false);
  assert.ok((await ok("GET", "/company")).impact.every((m: { now: number; before: number }) => m.now > 0 && m.before >= 0));
  resetDatabase();
  assert.equal((await ok("GET", "/journeys")).length, 0);
  assert.equal(get<{ n: number }>("SELECT COUNT(*) n FROM settings WHERE key LIKE 'sample.%'")!.n, 0);
});
