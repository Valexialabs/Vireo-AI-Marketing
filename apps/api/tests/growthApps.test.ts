// Growth apps end to end: every app with its own example, editing, permissions, Slack, and Claude (a local stand-in).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-apps-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
process.env.VIREO_SESSION_SECRET = "x".repeat(40);
process.env.VIREO_SUPPORT_CHAT_AI = "false";
process.env.ANTHROPIC_API_KEY = "test-key";

// ------------------------------------------------------------------ stand-ins for Claude and Slack
/* eslint-disable @typescript-eslint/no-explicit-any */
const asked: any[] = [];
const slackCalls: { method: string; body: any }[] = [];
let answer: (body: any) => { status?: number; content?: unknown[] } = () => ({ status: 500 });
/** An answer that fits any schema, so every app's Claude path can run. */
function fill(s: any, key = ""): any {
  if (s.enum) return s.enum[0];
  if (s.type === "object") return Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, fill(v, k)]));
  if (s.type === "array") return [fill(s.items, key)];
  if (s.type === "integer" || s.type === "number") return 1;
  return `Text for ${key}`;
}
const standIn = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const body = JSON.parse(raw || "{}");
    res.setHeader("content-type", "application/json");
    if (req.url!.startsWith("/slack/")) {
      slackCalls.push({ method: req.url!.slice(7), body });
      return res.end(JSON.stringify(req.headers.authorization === "Bearer xoxb-good-token-123" ? { ok: true, team: "Test team" } : { ok: false, error: "invalid_auth" }));
    }
    asked.push(body);
    const a = answer(body);
    res.statusCode = a.status ?? 200;
    res.end(JSON.stringify(a.status ? { type: "error", error: { type: "api_error", message: "down" } } : { id: "msg_1", type: "message", role: "assistant", model: "stand-in", content: a.content, stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }));
  });
});
await new Promise<void>((r) => standIn.listen(0, "127.0.0.1", r));
const standInUrl = `http://127.0.0.1:${(standIn.address() as AddressInfo).port}`;
process.env.ANTHROPIC_BASE_URL = standInUrl;
process.env.VIREO_SLACK_API_URL = `${standInUrl}/slack`;

const { seed } = await import("@vireo/engine/seed");
const { get, run, setSetting } = await import("@vireo/db");
const { APPS } = await import("@vireo/ai");
const { createApp } = await import("../src/app.ts");
const { needFor, denial, defaultPermissions } = await import("../src/services/permissions.ts");
const { canUse, runDueApps, closeUnfinishedApps } = await import("../src/services/growthApps.ts");
seed();

let server: http.Server;
let base = "";
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  setSetting("cfg.agentDailyLimit", "10000");
});
after(() => { server.close(); standIn.close(); });

const call = async (method: string, url: string, body?: unknown) => {
  const res = await fetch(base + url, { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
};
const finished = async (id: number): Promise<any> => {
  for (let i = 0; i < 600; i++) {
    const { json } = await call("GET", `/apps/projects/${id}`);
    if (json.status !== "running") return json;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error("The app never finished");
};
const start = async (app: string, input: unknown, useAI = false): Promise<any> => {
  const r = await call("POST", `/apps/${app}/projects`, { input, useAI });
  assert.equal(r.status, 202, `${app}: ${JSON.stringify(r.json)}`);
  return finished(r.json.id);
};
const sample = (id: string): Record<string, unknown> => Object.fromEntries(APPS.find((a) => a.id === id)!.inputs.map((f) => [f.key, f.sample ?? (f.kind === "toggle" ? false : "")]));
const block = (p: any, id: string): any => p.result.blocks.find((b: any) => b.id === id);
/** These read real websites, so they are not part of the automatic tests. */
const NEEDS_WEB = new Set(["ad-spy", "ai-seo-tool", "enrichment-tables", "page-audit"]);

test("the gallery lists all 23 apps", async () => {
  const { json } = await call("GET", "/apps");
  assert.equal(json.apps.length, 23);
  assert.equal(new Set(json.apps.map((a: any) => a.id)).size, 23);
  assert.ok(json.apps.every((a: any) => a.run === undefined && a.inputs.length && a.categories.length));
});

test("every app that works without the internet gives a result from its example, without Claude", async () => {
  const { runApp, cleanInput } = await import("@vireo/ai");
  await Promise.all(APPS.filter((a) => !NEEDS_WEB.has(a.id)).map(async (a) => {
    const input = { ...sample(a.id), ...(a.id === "tam-map" ? { known: "lumenlabs.example" } : {}) };
    const r = await runApp(a, cleanInput(a, input), { useAI: false });
    assert.equal(r.source, "offline", a.id);
    assert.ok(r.result.summary.length > 10, a.id);
    assert.ok(r.result.blocks.length, a.id);
    assert.equal(new Set(r.result.blocks.map((b) => b.id)).size, r.result.blocks.length, `${a.id}: block ids`);
    assert.doesNotMatch(JSON.stringify(r.result), /undefined|NaN|\[object/, a.id);
  }));
  assert.equal(asked.length, 0, "Claude was not asked");
});

test("google ads: finds waste, winners and the right totals", async () => {
  const p = await start("google-ads", sample("google-ads"));
  assert.equal(p.status, "done");
  const kpi = Object.fromEntries(block(p, "kpi").items.map((i: any) => [i.label, i.value]));
  assert.equal(kpi.Spend, "1,141"); // 1140.50
  assert.equal(kpi.Results, "28");
  assert.equal(kpi.Wasted, "496"); // free crm 312, what is a crm 64, hubspot pricing 120
  const titles = block(p, "moves").items.map((i: any) => i.title);
  assert.ok(titles.includes('Stop paying for "free crm"'));
  assert.ok(titles.includes('Add "crm for agencies" as its own keyword'));
  assert.equal(p.history.length, 1);
});

test("a decision is saved, and stays when the app runs again", async () => {
  const p = await start("google-ads", sample("google-ads"));
  const moves = block(p, "moves");
  moves.items[0].status = "approved";
  const saved = await call("PUT", `/apps/projects/${p.id}`, { block: { id: "moves", items: moves.items } });
  assert.equal(saved.status, 200);
  await call("POST", `/apps/projects/${p.id}/run`, { useAI: false });
  const again = await finished(p.id);
  assert.equal(block(again, "moves").items[0].status, "approved");
  assert.equal(again.history.length, 2);
});

test("the lead database merges doubles, leaves customers out and keeps earlier companies", async () => {
  const p = await start("tam-database", sample("tam-database"));
  const names = (x: any) => block(x, "database").rows.map((r: any) => r.company).sort();
  assert.deepEqual(names(p), ["Brightcart", "Lumen Labs"]);
  assert.equal(block(p, "database").rows.find((r: any) => r.company === "Lumen Labs").email, "ana@lumenlabs.example");
  run("UPDATE app_projects SET input = ? WHERE id = ?", JSON.stringify({ ...sample("tam-database"), table: "Company,Website\nOak & Co,oak.example" }), p.id);
  await call("POST", `/apps/projects/${p.id}/run`, { useAI: false });
  assert.deepEqual(names(await finished(p.id)), ["Brightcart", "Lumen Labs", "Oak & Co"]);
});

test("missing or wrong input is refused in plain words", async () => {
  assert.match((await call("POST", "/apps/seo/projects", { input: {} })).json.error, /Fill in/);
  assert.equal((await call("POST", "/apps/nope/projects", { input: {} })).status, 404);
  assert.equal((await call("POST", "/apps/static-ads/projects", { input: { offer: "x", image: "https://evil.example/a.png" } })).status, 400);
  const p = await start("google-ads", { report: "A,B\n1,2" });
  assert.equal(p.status, "failed");
  assert.match(p.note, /column with the cost/);
});

test("edits are checked: only known parts, colours and files", async () => {
  const p = await start("ai-ad-studio", sample("ai-ad-studio"));
  const ads = block(p, "ads").items;
  const put = (items: unknown) => call("PUT", `/apps/projects/${p.id}`, { block: { id: "ads", items } });
  ads[0].layers[0].text = "New text";
  ads[0].extra = "dropped";
  const good = await put(ads);
  assert.equal(good.status, 200);
  assert.equal(block(good.json, "ads").items[0].layers[0].text, "New text");
  assert.equal(block(good.json, "ads").items[0].extra, undefined);
  assert.equal((await put([{ ...ads[0], bg: "url(https://evil.example)" }])).status, 400);
  assert.equal((await put([{ ...ads[0], layers: [{ ...ads[0].layers[0], src: "//evil.example/x.png" }] }])).status, 400);
  assert.equal((await call("PUT", `/apps/projects/${p.id}`, { repeat: "daily" })).status, 400, "this app does not repeat");
});

test("an article becomes a draft in Content with one block per heading", async () => {
  const p = await start("seo", sample("seo"));
  const sent = await call("POST", `/apps/projects/${p.id}/send`, { block: "article" });
  assert.equal(sent.status, 201);
  const c = get<any>("SELECT * FROM content WHERE id = ?", sent.json.id);
  assert.equal(c.status, "draft");
  assert.equal(c.fields.blocks.length, 6);
  assert.equal(c.fields.blocks[1].headline, "Who this is for");
  assert.equal((await call("GET", `/content/${sent.json.id}`)).status, 200);
});

test("repeating projects run when they are due; cut-off runs are closed", async () => {
  const p = await start("analytics-dashboard", sample("analytics-dashboard"));
  assert.ok((await call("PUT", `/apps/projects/${p.id}`, { repeat: "weekly" })).json.next_run_at);
  answer = () => ({ status: 400 });
  run("UPDATE app_projects SET next_run_at = '2020-01-01T00:00:00Z' WHERE id = ?", p.id);
  await runDueApps();
  const now = await finished(p.id);
  assert.equal(now.history.length, 2);
  assert.ok(now.next_run_at > new Date().toISOString());
  run("UPDATE app_projects SET status = 'running' WHERE id = ?", p.id);
  closeUnfinishedApps();
  assert.equal((await finished(p.id)).status, "failed");
  assert.equal((await call("DELETE", `/apps/projects/${p.id}`)).status, 204);
  assert.equal((await call("GET", `/apps/projects/${p.id}`)).status, 404);
});

test("with Claude: every app copes with an answer in the right shape", async () => {
  const { runApp, cleanInput } = await import("@vireo/ai");
  answer = (b) => {
    const schema = b.output_config?.format?.schema;
    if (schema) return { content: [{ type: "text", text: JSON.stringify(fill(schema)) }] };
    if (b.tools?.some((t: any) => t.type?.startsWith("web_search"))) return { content: [{ type: "text", text: "HubSpot is a good choice." }, { type: "web_search_tool_result", tool_use_id: "x", content: [{ type: "web_search_result", url: "https://reviews.example/crm", title: "CRM reviews", encrypted_content: "" }] }] };
    return { content: [{ type: "text", text: "All good." }] };
  };
  setSetting("cfg.agentMaxConcurrent", "50");
  for (const a of APPS.filter((x) => !NEEDS_WEB.has(x.id))) {
    const r = await runApp(a, cleanInput(a, { ...sample(a.id), ...(a.id === "tam-map" ? { known: "lumenlabs.example" } : {}) }));
    // One example already has every website and the other only cleans lists, so there is nothing to ask.
    assert.equal(r.source, ["enrich-linkedin-engagers", "tam-database"].includes(a.id) ? "offline" : "claude", `${a.id}: ${r.note}`);
    assert.doesNotMatch(JSON.stringify(r.result), /undefined|NaN|\[object/, a.id);
  }
  assert.ok(asked.every((b) => b.max_tokens <= 21_000));
});

test("ai search counts names in the answers itself", async () => {
  const p = await start("ai-search", { ...sample("ai-search"), brand: "Pipedrive" }, true);
  assert.equal(p.source, "claude");
  const share = Object.fromEntries(block(p, "share").items.map((i: any) => [i.label, i.value]));
  assert.deepEqual([share.HubSpot, share.Pipedrive, share.Zoho], [2, 0, 0]);
  assert.equal(block(p, "sources").items[0].label, "reviews.example");
});

test("facts Claude makes up are not shown as proven", async () => {
  const p = await start("ai-crm", sample("ai-crm"), true);
  const row = block(p, "deals").rows[0];
  assert.equal(row.email, "");
  assert.equal(row.value, "");
  assert.equal(row.quote, "Not found, please check");
});

test("the agent rewrites one part, and says so when it can't", async () => {
  const p = await start("static-ads", { ...sample("static-ads") });
  const ask = () => call("POST", `/apps/projects/${p.id}/refine`, { block: "ads", request: "Shorter" });
  answer = () => ({ content: [{ type: "text", text: JSON.stringify({ texts: [{ n: 0, text: "Short." }, { n: 999, text: "ignored" }] }) }] });
  assert.equal(block((await ask()).json, "ads").items[0].layers[0].text, "Short.");
  answer = () => ({ status: 400 });
  const failed = await ask();
  assert.equal(failed.status, 503);
  assert.doesNotMatch(failed.json.error, /built-in/);
});

test("when Claude fails or the daily limit is reached, the app still finishes and says why", async () => {
  const a = await start("post-to-video", sample("post-to-video"), true);
  assert.equal(a.status, "done");
  assert.equal(a.source, "offline");
  assert.match(a.note, /Claude API error/);
  setSetting("cfg.agentDailyLimit", "0");
  assert.match((await start("post-to-video", sample("post-to-video"), true)).note, /daily limit/i);
  setSetting("cfg.agentDailyLimit", "10000");
});

test("access: apps with contacts need Customer data, Slack settings need an admin", () => {
  const p = defaultPermissions();
  assert.equal(denial(needFor("POST", "/apps/seo/projects"), false, p), null);
  assert.ok(denial(needFor("POST", "/apps/seo/projects"), false, { ...p, apps: "view" }));
  assert.equal(denial(needFor("GET", "/apps/projects/1"), false, { ...p, apps: "view" }), null);
  assert.ok(denial(needFor("PUT", "/admin/slack"), false, p));
  const crm = APPS.find((a) => a.id === "ai-crm");
  assert.equal(canUse(crm, p), false);
  assert.equal(canUse(crm, { ...p, customers: "view" }), true);
  assert.equal(canUse(APPS.find((a) => a.id === "ai-marketing-agent"), { ...p, agents: "none" }), false);
});

test("slack: checks the token, answers signed questions once, ignores the rest", async () => {
  const SECRET = "a".repeat(32);
  assert.equal((await call("PUT", "/admin/slack", { token: "xoxb-wrong-token-123", signingSecret: SECRET })).status, 400);
  assert.deepEqual((await call("PUT", "/admin/slack", { token: "xoxb-good-token-123", signingSecret: SECRET })).json, { connected: true, team: "Test team" });
  assert.doesNotMatch(String(get<any>("SELECT value FROM settings WHERE key = 'slack.token'")?.value), /xoxb/);
  const send = (body: unknown, { key = SECRET, time = Math.floor(Date.now() / 1000) } = {}) => {
    const raw = JSON.stringify(body);
    return fetch(`${base}/slack/events`, { method: "POST", headers: { "content-type": "application/json", "x-slack-request-timestamp": String(time), "x-slack-signature": `v0=${createHmac("sha256", key).update(`v0:${time}:${raw}`).digest("hex")}` }, body: raw });
  };
  assert.deepEqual(await (await send({ type: "url_verification", challenge: "abc" })).json(), { challenge: "abc" });
  assert.equal((await send({}, { key: "wrong" })).status, 401);
  assert.equal((await send({}, { time: 1000 })).status, 401);
  slackCalls.length = 0;
  const question = { type: "event_callback", event_id: "E1", event: { type: "app_mention", text: "<@U1> What needs attention?", channel: "C1", ts: "1.2" } };
  assert.equal((await send(question)).status, 200);
  await send(question); // Slack repeats itself
  await send({ type: "event_callback", event_id: "E2", event: { type: "message", channel_type: "im", bot_id: "B1", text: "me", channel: "C1", ts: "1.3" } });
  for (let i = 0; i < 200 && !slackCalls.length; i++) await new Promise((r) => setTimeout(r, 50));
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(slackCalls.length, 1);
  assert.equal(slackCalls[0]!.body.thread_ts, "1.2");
  assert.ok(slackCalls[0]!.body.text.length > 20);
  assert.deepEqual((await call("DELETE", "/admin/slack")).json, { connected: false, team: "" });
});

test("a project without a name gets words, not a number or a subtitle time", async () => {
  const { createProject } = await import("../src/services/growthApps.ts");
  const name = async (app: string, input: object) => (await call("GET", `/apps/projects/${createProject(APPS.find((x) => x.id === app)!, input, "", "test")}`)).json.name;
  assert.equal(await name("google-ads", sample("google-ads")), "Google Ads"); // its only short text is the target, 40
  assert.equal(await name("ai-video-editor", { transcript: "WEBVTT\n\n00:00.000 --> 00:02.000\nHello there", goal: "The best minute" }), "The best minute");
  assert.equal(await name("seo", sample("seo")), "CRM for startups");
});
