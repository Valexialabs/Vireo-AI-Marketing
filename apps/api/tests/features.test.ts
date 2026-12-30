// Combination and auto-optimizing tests, messages, exploring, page building, quotes and the
// buyer portal, email, agent studio, AI visitors and MCP, end to end with sign-in off.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-features-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
delete process.env.ANTHROPIC_API_KEY;
process.env.VIREO_SUPPORT_CHAT_AI = "false";

const { seed } = await import("@vireo/engine/seed");
const { all, get, run, tx } = await import("@vireo/db");
const { banditWeights, compareSequential, compare } = await import("@vireo/core");
const { createApp } = await import("../src/app.ts");
const { sdkKey } = await import("../src/services/sdkKey.ts");
const { applyRolloutPlans, checkGuardrails } = await import("../src/services/experimentation.ts");
const { checkAlerts } = await import("../src/routes/explore.ts");
seed();

let server: http.Server;
let root = "";
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  root = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(`${root}/api${url}`, { method, redirect: "manual", headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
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
const ok = async (method: string, url: string, body?: unknown, headers?: Record<string, string>) => {
  const r = await call(method, url, body, headers);
  assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${r.text}`);
  return r.json;
};
const fails = async (status: number, method: string, url: string, body?: unknown, headers?: Record<string, string>) => {
  const r = await call(method, url, body, headers);
  assert.equal(r.status, status, `${method} ${url}: ${r.text}`);
  return r.json;
};
const sdk = () => ({ "x-vireo-key": sdkKey() });
const decide = (userId: string, extra: object = {}) => ok("POST", "/sdk/decide", { userId, attributes: {}, ...extra }, sdk());
const track = (userId: string, event: string, extra: object = {}) => ok("POST", "/sdk/track", { userId, event, ...extra }, sdk());

test("the always-valid test is stricter than the classic one, and the bandit follows the better option", () => {
  const a = { visitors: 1000, conversions: 100 };
  const b = { visitors: 1000, conversions: 131 };
  assert.equal(compare(a, b).significant, true);
  assert.equal(compareSequential(a, b).significant, false);
  assert.equal(compareSequential({ visitors: 20000, conversions: 2000 }, { visitors: 20000, conversions: 2600 }).significant, true);
  const w = banditWeights([a, { visitors: 1000, conversions: 180 }]);
  assert.ok(w[1]! > 85 && w[0]! >= 5, String(w));
});

test("sample data shows what each part of a combination test adds", async () => {
  const list = await ok("GET", "/experiments");
  const mvt = list.find((e: { key: string }) => e.key === "product_page_parts");
  const d = await ok("GET", `/experiments/${mvt.id}`);
  assert.deepEqual(d.results.parts.map((p: { part: string }) => p.part), ["Photo", "Button"]);
  const photo = d.results.parts[0].options;
  assert.equal(photo.reduce((s: number, o: { visitors: number }) => s + o.visitors, 0), d.results.totalVisitors);
  assert.ok(photo[1].uplift > 0);
});

test("tests in one exclusive group never share a visitor", async () => {
  const make = (name: string, size: number) => ({ name, group_name: "checkout", group_size: size, variations: [{ name: "A", key: "a" }, { name: "B", key: "b" }], metrics: [{ event: "purchase" }] });
  const one = await ok("POST", "/experiments", make("Group one", 50));
  const two = await ok("POST", "/experiments", make("Group two", 50));
  await fails(409, "POST", "/experiments", make("Group three", 20));
  for (const e of [one, two]) await ok("POST", `/experiments/${e.id}/status`, { status: "running" });
  let seen = 0;
  for (let i = 0; i < 150; i++) {
    const d = (await decide(`g_${i}`)).experiments;
    assert.ok(!(d.group_one && d.group_two), `g_${i} is in both`);
    if (d.group_one || d.group_two) seen++;
  }
  assert.equal(seen, 150);
});

test("page edits reach only their page and can't carry a script", async () => {
  const body = (changes: object[]) => ({ name: "Edit test", page_url: "/pricing", variations: [{ name: "A", key: "a", weight: 0 }, { name: "B", key: "b", weight: 100, changes }], metrics: [{ event: "signup" }] });
  await fails(400, "POST", "/experiments", body([{ selector: "a", kind: "link", value: "javascript:alert(1)" }]));
  await fails(400, "POST", "/experiments", body([{ selector: "h1", kind: "color", value: "red;background:url(//x)" }]));
  await fails(400, "POST", "/experiments", body([{ selector: "h1", kind: "html", value: "<b>" }]));
  const e = await ok("POST", "/experiments", body([{ selector: "h1", kind: "text", value: "New" }]));
  await ok("POST", `/experiments/${e.id}/status`, { status: "running" });
  assert.equal((await decide("p1", { url: "/pricing" })).experiments.edit_test.changes[0].value, "New");
  assert.equal((await decide("p2", { url: "/about" })).experiments.edit_test, undefined);
});

test("a rollout plan moves the flag, and the safety switch turns a harmful one off", async () => {
  const f = await ok("POST", "/flags", { name: "Risky", owner: "Maya", environments: { production: { enabled: true, rollout: 50, rules: [] } }, schedule: [{ at: new Date(Date.now() + 3600_000).toISOString(), rollout: 60 }], guardrail: { event: "purchase", max_drop: 10 } });
  applyRolloutPlans();
  assert.equal((await ok("GET", "/flags")).find((x: { id: number }) => x.id === f.id).environments.production.rollout, 50);
  applyRolloutPlans(new Date(Date.now() + 7200_000));
  assert.equal((await ok("GET", "/flags")).find((x: { id: number }) => x.id === f.id).environments.production.rollout, 60);
  checkGuardrails();
  assert.equal((await ok("GET", "/flags")).find((x: { id: number }) => x.id === f.id).environments.production.enabled, true);
  const past = new Date(Date.now() - 3600_000).toISOString();
  // One write to disk: thousands of separate ones can outlast the server's idle connections on a busy computer.
  tx(() => {
    for (let i = 0; i < 3000; i++) {
      run("INSERT INTO flag_exposures (flag_key, user_id, enabled, first_seen) VALUES ('risky',?,?,?)", `r_${i}`, i % 2, past);
      if (i % 2 ? i % 20 === 1 : i % 4 === 0) run("INSERT INTO events (ts, user_id, type, name, attributes) VALUES (?,?,'event','purchase','{}')", new Date().toISOString(), `r_${i}`);
    }
  });
  checkGuardrails();
  assert.equal((await ok("GET", "/flags")).find((x: { id: number }) => x.id === f.id).environments.production.enabled, false);
  await ok("POST", `/flags/${f.id}/archive`, { archived: true });
  assert.ok(!(await decide("arch")).flags.risky?.enabled);
});

test("messages reach visitors, keep a held-back group and count clicks", async () => {
  await fails(400, "POST", "/messages", { name: "Bad link", settings: { headline: "Hi", url: "javascript:alert(1)" } });
  const m = await ok("POST", "/messages", { name: "Hello there", kind: "bar", holdback: 50, settings: { headline: "Hi" } });
  assert.ok(!JSON.stringify((await decide("m_x")).messages ?? []).includes("hello_there"));
  await ok("POST", `/messages/${m.id}/status`, { status: "running" });
  let shown = 0;
  for (let i = 0; i < 120; i++) {
    const got = (await decide(`m_${i}`)).messages.hello_there;
    assert.equal((await decide(`m_${i}`)).messages.hello_there.held, got.held, "a visitor stays in their group");
    if (!got.held) shown++;
    await track(`m_${i}`, got.held ? "message_held" : "message_shown", { properties: { message: "hello_there" } });
  }
  assert.ok(shown > 35 && shown < 85, String(shown));
  const impact = await ok("GET", `/messages/${m.id}/impact`);
  assert.equal(impact.on + impact.off, 120);
  assert.equal(impact.on, shown);
  await track("m_1", "message_click", { properties: { message: "hello_there" } });
  assert.equal((await ok("GET", "/messages")).find((x: { id: number }) => x.id === m.id).clicked, 1);
});

test("recommendations learn from views and purchases", async () => {
  for (const u of ["rec_a", "rec_b"]) for (const sku of ["LIN-PIL", "PER-DUV"]) await track(u, "purchase", { value: 10, properties: { sku } });
  await track("rec_c", "product_view", { properties: { sku: "PER-DUV" } });
  const recent = await ok("GET", "/recommendations?algorithm=recent&userId=rec_c");
  assert.equal(recent.picks[0].sku, "PER-DUV");
  for (const a of ["popular", "trending", "similar", "together", "for_you"]) assert.ok((await ok("GET", `/recommendations?algorithm=${a}&sku=PER-DUV&userId=rec_c`)).picks.every((p: { sku: string; product: unknown }) => p.product), a);
  assert.equal((await fetch(`${root}/api/sdk/recommend?algorithm=popular`)).status, 401);
});

test("funnels keep the order of steps, and reports and alerts work", async () => {
  const at = (min: number) => new Date(Date.now() - 86400000 + min * 60_000).toISOString();
  const add = (u: string, name: string, min: number) => run("INSERT INTO events (ts, user_id, type, name, attributes) VALUES (?,?,'event',?,'{}')", at(min), u, name);
  add("f1", "step_a", 0); add("f1", "step_b", 10); add("f1", "step_c", 20);
  add("f2", "step_b", 0); add("f2", "step_a", 10); // wrong order
  add("f3", "step_a", 0); add("f3", "step_b", 5);
  const [g] = await ok("GET", "/explore/funnel?steps=step_a,step_b,step_c&days=30&hours=24");
  assert.deepEqual(g.steps.map((s: { users: number }) => s.users), [3, 2, 1]);
  assert.equal((await ok("GET", "/explore/funnel?steps=step_a,step_c&days=30&hours=1&by=device"))[0].steps[1].users, 1);
  await fails(400, "GET", "/explore/funnel?steps=step_a");
  assert.equal((await ok("GET", "/explore/paths?start=step_a")).users, 3);
  const weeks = await ok("GET", "/explore/retention?weeks=4");
  assert.equal(weeks.length, 4);
  assert.ok((await ok("GET", "/explore/segments?event=purchase&by=device")).length >= 3);

  for (let d = 2; d <= 8; d++) for (let i = 0; i < 20; i++) run("INSERT INTO events (ts, user_id, type, name, attributes) VALUES (?,?,'event','heartbeat','{}')", new Date(Date.now() - d * 86400000).toISOString(), `h${i}`);
  const alert = await ok("POST", "/explore/alerts", { event: "heartbeat", direction: "drop", percent: 50 });
  assert.equal(alert.now.change, -1);
  checkAlerts();
  checkAlerts();
  assert.match((await ok("GET", "/explore/alerts")).find((a: { id: number }) => a.id === alert.id).last_message, /fell 100%/);
  assert.equal(all("SELECT id FROM activity WHERE kind = 'alert' AND message LIKE '%heartbeat%'").length, 1);
});

test("a page built from blocks is public once published, escaped, and in the right language", async () => {
  const page = async (p: string) => { const r = await fetch(`${root}/p/${p}`); return { status: r.status, text: await r.text(), headers: r.headers }; };
  const c = await ok("POST", "/content", { title: "Block page", type: "page", fields: { blocks: [{ kind: "hero", headline: "<img src=x onerror=alert(1)>" }, { kind: "faq", headline: "Q", items: [{ question: "Why?", answer: "</script><script>alert(1)</script>" }] }] } });
  assert.equal((await page(c.slug)).status, 404);
  await ok("POST", `/content/${c.id}/publish`);
  const live = await page(c.slug);
  assert.equal(live.status, 200);
  assert.ok(!live.text.includes("<img src=x") && !live.text.includes("<script>alert(1)"), "escaped");
  await fails(400, "PUT", `/content/${c.id}`, { fields: { blocks: [{ kind: "hero", cta_url: "javascript:alert(1)" }] } });
  assert.match((await page("linen-guide?lang=de")).text, /Leinen, das bleibt/);
  const t = await ok("POST", `/content/${c.id}/translate`, { language: "fr" });
  assert.equal(t.status, "draft");
  assert.equal(t.translation_of, c.id);
  await fails(400, "POST", `/content/${c.id}/translate`, { language: "fr" });
  assert.equal((await ok("POST", `/content/${c.id}/duplicate`)).slug, `${c.slug}-copy`);
  assert.ok((await ok("GET", "/content?q=flax")).some((x: { slug: string }) => x.slug === "linen-guide"));
});

test("own content types check their required fields, and copy is checked against the brand", async () => {
  const e = await ok("POST", "/content", { title: "Open day", type: "event", fields: { starts_on: "2027-01-10" } });
  assert.match((await fails(400, "POST", `/content/${e.id}/publish`)).error, /Place/);
  await ok("PUT", `/content/${e.id}`, { fields: { starts_on: "2027-01-10", place: "Main store" } });
  await ok("POST", `/content/${e.id}/publish`);
  const model = (await ok("GET", "/content/models"))[0];
  await fails(400, "DELETE", `/content/models/${model.id}`);
  const bad = await ok("POST", "/content/check", { text: "Our cheap, world-class towels." });
  const good = await ok("POST", "/content/check", { text: "Towels that dry fast. Hang them up and they are ready by the evening." });
  assert.ok(bad.score < good.score && bad.issues.length >= 2, JSON.stringify(bad));
});

test("an image that isn't approved can't be used in new places", async () => {
  const [a] = await ok("GET", "/assets");
  await ok("PUT", `/assets/${a.id}`, { approved: false });
  const [p] = await ok("GET", "/commerce/products");
  await fails(400, "PUT", `/commerce/products/${p.id}`, { ...p, asset_id: a.id });
  assert.equal((await ok("PUT", `/assets/${a.id}`, { approved: true, expires_on: "2020-01-01" })).usable, false);
});

test("a buyer orders and gets a quote through their private link, and sees nothing of others", async () => {
  const accounts = await ok("GET", "/commerce/accounts");
  const [hotel, cafe] = ["HARBOUR", "CORNER"].map((c) => accounts.find((a: { code: string }) => a.code === c));
  assert.ok(!("portal_hash" in hotel));
  await fails(401, "GET", "/portal");
  await fails(401, "GET", "/portal", undefined, { "x-portal-token": "guess" });
  const { token } = await ok("POST", `/commerce/accounts/${hotel.id}/portal`);
  const h = { "x-portal-token": token };
  const me = await ok("GET", "/portal", undefined, h);
  assert.equal(me.account.name, "Harbour Hotels");
  assert.ok(me.orders.every((o: { account_id: number }) => o.account_id === hotel.id));
  assert.ok(!JSON.stringify(me).includes("Corner Cafe"));
  const duvet = me.catalog.find((p: { sku: string }) => p.sku === "PER-DUV");
  assert.equal(duvet.price, 112);
  // The price comes from the contract, never from the buyer.
  const order = await ok("POST", "/portal/orders", { items: [{ product_id: duvet.id, quantity: 1, price: 1 }], promo_code: "welcome10" }, h);
  assert.equal(order.total, 100.8);
  assert.equal(order.discount, 11.2);
  await fails(400, "POST", "/portal/orders", { items: [{ product_id: duvet.id, quantity: 1 }], promo_code: "NOPE" }, h);
  const q = await ok("POST", "/portal/quotes", { items: [{ product_id: duvet.id, quantity: 2 }], message: "Cheaper?" }, h);
  await fails(409, "POST", `/portal/quotes/${q.id}/accept`, {}, h);
  await ok("POST", `/commerce/quotes/${q.id}/send`, { prices: { [duvet.id]: 100 }, valid_until: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) });
  const other = { "x-portal-token": (await ok("POST", `/commerce/accounts/${cafe.id}/portal`)).token };
  await fails(404, "POST", `/portal/quotes/${q.id}/accept`, {}, other);
  assert.equal((await ok("POST", `/portal/quotes/${q.id}/accept`, {}, h)).total, 200);
  await fails(409, "POST", `/portal/quotes/${q.id}/accept`, {}, h);
  await call("DELETE", `/commerce/accounts/${hotel.id}/portal`);
  await fails(401, "GET", "/portal", undefined, h);
});

test("an email list is split fairly, counts clicks and respects an unsubscribe", async () => {
  const e = await ok("POST", "/email", { name: "News", subject_a: "One", subject_b: "=cmd()", body: "Hi {name}", link: "https://www.example.com/x?a=1" });
  await fails(400, "POST", "/email", { name: "Bad", subject_a: "One", body: "x", link: "javascript:alert(1)" });
  const ready = await ok("POST", `/email/${e.id}/ready`);
  assert.ok(Math.abs(ready.results[0].sent - ready.results[1].sent) <= 1);
  await fails(409, "PUT", `/email/${e.id}`, { name: "Later" });
  const csv = (await call("GET", `/email/${e.id}/export.csv`)).text;
  assert.ok(csv.includes(`"'=cmd()"`), "no formulas in the spreadsheet");
  const token = /\/api\/e\/([\w-]+)/.exec(csv)![1]!;
  const go = await call("GET", `/e/${token}`);
  assert.equal(go.status, 302);
  assert.match(go.headers.get("location")!, /^https:\/\/www\.example\.com\/x\?a=1&utm_source=vireo/);
  await call("GET", `/e/${token}`);
  const after = (await ok("GET", "/email")).find((x: { id: number }) => x.id === e.id);
  assert.equal(after.results[0].clicks + after.results[1].clicks, 1);
  await ok("POST", "/e/unsubscribe", { token });
  assert.ok(!(await call("GET", `/email/${e.id}/export.csv`)).text.includes(token));
});

test("own agents run, workflows pass reports on, and used agents can't be deleted", async () => {
  const a = await ok("POST", "/studio/agents", { name: "Tester", base_agent: "analytics_insights", instructions: "Look at traffic." });
  const s = await ok("GET", "/studio");
  assert.ok(s.all.some((x: { id: string }) => x.id === a.agent_id));
  const w = await ok("POST", "/studio/workflows", { name: "Two steps", trigger: "manual", steps: [{ agent_id: a.agent_id, task: "Check traffic" }, { agent_id: "roadmap_planner", task: "Plan" }] });
  await fails(400, "POST", "/studio/workflows", { name: "Empty", steps: [] });
  await fails(409, "DELETE", `/studio/agents/${a.id}`);
  assert.equal((await call("POST", `/studio/workflows/${w.id}/run`)).status, 202);
  let last;
  for (let i = 0; i < 100; i++) {
    [last] = await ok("GET", `/studio/workflows/${w.id}/runs`);
    if (last.status !== "running") break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(last.status, "done", JSON.stringify(last));
  assert.equal(last.results.length, 2);
  const report = get<{ score: number }>("SELECT score FROM agent_runs WHERE id = ?", last.results[0].run_id)!;
  assert.ok(report.score >= 0 && report.score <= 100);
});

test("AI visits come in from pages and logs, and llms.txt is public", async () => {
  await fetch(`${root}/p/linen-guide`, { headers: { "user-agent": "Mozilla/5.0; compatible; ClaudeBot/1.0" } });
  const log = `1.2.3.4 - - [${"10/Dec/2026:10:00:00 +0000"}] "GET /pricing HTTP/1.1" 200 5 "-" "Mozilla/5.0 (compatible; GPTBot/1.2)"\n1.2.3.4 - - [10/Dec/2026:10:00:01 +0000] "GET / HTTP/1.1" 200 5 "-" "Mozilla/5.0 Chrome"`;
  const r = await ok("POST", "/agentx/import", { text: log });
  assert.equal(r.visits, 1);
  assert.equal((await ok("POST", "/agentx/import", { text: log })).visits, 0, "the same log twice counts once");
  assert.ok((await ok("GET", "/agentx?days=30")).bots.some((b: { bot: string }) => b.bot === "ClaudeBot"));
  const { text } = await ok("POST", "/agentx/llms/draft");
  assert.match(text, /^# /);
  await ok("PUT", "/agentx/llms", { text });
  assert.equal((await (await fetch(`${root}/llms.txt`)).text()).trim(), text.trim());
  await fails(400, "POST", "/agentx/actions", { key: "bad", description: "x", kind: "open", target: "javascript:alert(1)" });
});

test("AI apps need the key, and can only make drafts when that is allowed", async () => {
  const rpc = (body: object, key?: string) => call("POST", "/mcp", { jsonrpc: "2.0", id: 1, ...body }, key ? { authorization: `Bearer ${key}` } : {});
  assert.equal((await rpc({ method: "tools/list" })).status, 401);
  const { key } = await ok("POST", "/settings/mcp/key");
  assert.equal((await rpc({ method: "tools/list" }, "vmcp_wrong")).status, 401);
  const init = await rpc({ method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }, key);
  assert.equal(init.json.result.protocolVersion, "2025-06-18");
  const names = async () => (await rpc({ method: "tools/list" }, key)).json.result.tools.map((t: { name: string }) => t.name);
  const writes = (await ok("GET", "/settings/mcp")).tools.filter((t: { write: boolean }) => t.write).map((t: { name: string }) => t.name);
  assert.ok(writes.length && !(await names()).some((n: string) => writes.includes(n)));
  const denied = await rpc({ method: "tools/call", params: { name: writes[0], arguments: {} } }, key);
  assert.ok(denied.json.error || denied.json.result.isError);
  await ok("PUT", "/settings/mcp", { writes: true });
  assert.ok((await names()).includes(writes[0]));
  assert.ok(!(await ok("GET", "/settings/mcp")).key);
  await ok("DELETE", "/settings/mcp");
  assert.equal((await rpc({ method: "tools/list" }, key)).status, 401);
});
