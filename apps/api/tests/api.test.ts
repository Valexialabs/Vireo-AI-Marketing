// End-to-end API tests: a real server on a random port with a temporary,
// seeded database and admin sign-in enabled. No Claude credentials needed.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-api-")), "test.db");
process.env.VIREO_SIGN_IN = "true";
process.env.VIREO_ADMIN_PASSWORD = "correct horse battery staple";
process.env.VIREO_SESSION_SECRET = "x".repeat(40);
delete process.env.ANTHROPIC_API_KEY;
process.env.VIREO_SUPPORT_CHAT_AI = "false"; // never call Claude from tests, even with a local sign-in

const { seed } = await import("@vireo/engine/seed");
const { validateConfig } = await import("../src/config.ts");
const { createApp } = await import("../src/app.ts");
const { startWebhooks } = await import("../src/services/webhooks.ts");
validateConfig();
seed();
startWebhooks();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = Record<string, any>;
const portOf = (s: http.Server): number => (s.address() as AddressInfo).port;

let server: http.Server;
let base = "";
let cookie = "";
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${portOf(server)}`;
});
after(() => server.close());

const call = async (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await fetch(base + url, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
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

test("health is public and security headers are set", async () => {
  const r = await call("GET", "/api/health");
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("x-frame-options"), "DENY");
  assert.match(r.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  assert.equal(r.headers.get("x-powered-by"), null);
});

test("admin API requires sign-in", async () => {
  assert.equal((await call("GET", "/api/dashboard")).status, 401);
  assert.equal((await call("POST", "/api/auth/login", { password: "wrong" })).status, 401);
  const ok = await call("POST", "/api/auth/login", { password: "correct horse battery staple" });
  assert.equal(ok.status, 200);
  const set = ok.headers.get("set-cookie") ?? "";
  assert.match(set, /HttpOnly/i);
  cookie = set.split(";")[0];
  assert.equal((await call("GET", "/api/dashboard")).status, 200);
  assert.equal((await call("GET", "/api/auth/me")).json.authenticated, true);
});

test("tampered session cookies are rejected", async () => {
  const forged = cookie.replace(/.$/, (c) => (c === "A" ? "B" : "A"));
  const r = await fetch(`${base}/api/dashboard`, { headers: { cookie: forged } });
  assert.equal(r.status, 401);
});

test("cross-site writes are blocked", async () => {
  const r = await call("POST", "/api/flags", { name: "Evil" }, { origin: "https://evil.example" });
  assert.equal(r.status, 403);
  const form = await fetch(`${base}/api/flags`, { method: "POST", headers: { cookie, "content-type": "application/x-www-form-urlencoded" }, body: "name=Evil" });
  assert.equal(form.status, 415);
});

test("SDK endpoints work with the SDK key and without a session", async () => {
  const { sdkKey } = (await call("GET", "/api/settings/sdk-key")).json;
  const saved = cookie;
  cookie = "";
  const r = await call("POST", "/api/sdk/decide", { userId: "u1" }, { "x-vireo-key": sdkKey });
  assert.equal(r.status, 200);
  assert.ok(r.json.experiments);
  assert.equal((await call("POST", "/api/sdk/decide", { userId: "u1" }, { "x-vireo-key": "nope" })).status, 401);
  cookie = saved;
});

test("agent drafts flow through the review queue", async () => {
  const run = await call("POST", "/api/agents/experiment_designer/run", { task: "Design a checkout test to lift purchases", useAI: false, allowWrites: true });
  assert.equal(run.status, 200);
  const id = run.json.actions[0].id;
  const q = await call("GET", "/api/review");
  assert.ok(q.json.pending.some((p: J) => p.type === "experiment" && p.id === id));
  const ok = await call("POST", `/api/review/experiment/${id}/approve`, {});
  assert.equal(ok.status, 200);
  assert.equal((await call("GET", `/api/experiments/${id}`)).json.status, "running");
  assert.ok(!(await call("GET", "/api/review")).json.pending.some((p: J) => p.id === id && p.type === "experiment"));
});

test("automations can be created and run on demand", async () => {
  const a = await call("POST", "/api/automations", { name: "Weekly flags", agent_id: "release_guardian", task: "Audit all flags", cadence: "weekly", use_ai: false });
  assert.equal(a.status, 201);
  const r = await call("POST", `/api/automations/${a.json.id}/run`, {});
  assert.equal(r.status, 200);
  assert.equal(r.json.trigger, "automation");
  assert.equal((await call("GET", "/api/automations")).json.automations[0].last_run_id, r.json.id);
});

test("webhooks are delivered with a valid signature", async () => {
  const received: { headers: http.IncomingHttpHeaders; body: string }[] = [];
  const sink = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c: Buffer) => (body += c));
    req.on("end", () => {
      received.push({ headers: req.headers, body });
      res.end("ok");
    });
  }).listen(0);
  await new Promise((r) => sink.once("listening", r));
  const created = await call("POST", "/api/webhooks", { name: "Test sink", url: `http://127.0.0.1:${portOf(sink)}/hook`, events: ["flag.activity"] });
  assert.equal(created.status, 201);
  const secret = created.json.signingSecret;
  assert.ok(secret.startsWith("whsec_"));
  assert.ok(!(await call("GET", "/api/webhooks")).json.webhooks[0].secret.startsWith(secret)); // never shown again in full
  await call("POST", "/api/flags", { name: "Webhook trigger flag" });
  for (let i = 0; i < 50 && !received.length; i++) await new Promise((r) => setTimeout(r, 50));
  sink.close();
  assert.equal(received.length, 1);
  const { headers, body } = received[0];
  assert.equal(headers["x-vireo-event"], "flag.activity");
  const expected = `sha256=${createHmac("sha256", secret).update(`${headers["x-vireo-timestamp"]}.${body}`).digest("hex")}`;
  assert.equal(headers["x-vireo-signature"], expected);
});

test("security status and audit log are available", async () => {
  const s = await call("GET", "/api/settings/security");
  assert.ok(s.json.checks.find((c: J) => c.id === "auth").ok);
  const audit = await call("GET", "/api/audit?kind=security");
  assert.ok(audit.json.entries.some((e: J) => /signed in/.test(e.message)));
  const csv = await call("GET", "/api/audit/export.csv");
  assert.match(csv.text, /^ts,kind,message/);
});

test("sign-in is rate limited", async () => {
  let last: Awaited<ReturnType<typeof call>> | undefined;
  for (let i = 0; i < 12; i++) last = await call("POST", "/api/auth/login", { password: "wrong" });
  assert.equal(last?.status, 429);
});

test("every response carries a request id, and a safe incoming id is kept", async () => {
  const fresh = await call("GET", "/api/health");
  assert.match(fresh.headers.get("x-request-id") ?? "", /^[0-9a-f-]{36}$/);
  const kept = await call("GET", "/api/health", undefined, { "x-request-id": "lb-abc.123" });
  assert.equal(kept.headers.get("x-request-id"), "lb-abc.123");
});

test("metrics expose Prometheus counters and group ids in routes", async () => {
  await call("GET", "/api/experiments/1");
  const r = await call("GET", "/api/metrics");
  assert.equal(r.status, 200);
  assert.match(r.text, /# TYPE vireo_http_requests_total counter/);
  assert.match(r.text, /route="\/api\/experiments\/:id"/);
  assert.match(r.text, /vireo_http_request_duration_seconds_bucket/);
});

test("the browser SDK key is readable without sign-in (showcase store)", async () => {
  const saved = cookie;
  cookie = "";
  const r = await call("GET", "/api/sdk/key");
  cookie = saved;
  assert.equal(r.status, 200);
  assert.match(r.json.sdkKey, /^vk_/);
});

test("the website help chat works without sign-in and answers from built-in replies", async () => {
  const saved = cookie;
  cookie = "";
  const cfg = await call("GET", "/api/support/config");
  assert.equal(cfg.status, 200);
  assert.equal(cfg.json.enabled, true);
  const r = await call("POST", "/api/support/chat", { message: "How do feature flags work?", history: [{ role: "assistant", content: "Hi" }] });
  assert.equal(r.status, 200);
  assert.equal(r.json.source, "offline");
  assert.match(r.json.reply, /flag/i);
  assert.equal(r.json.link.href, "/guide");
  const unknown = await call("POST", "/api/support/chat", { message: "Mbmnv" });
  assert.match(unknown.json.reply, /didn't quite catch that/);
  const empty = await call("POST", "/api/support/chat", { message: "  " });
  assert.equal(empty.status, 400);
  const long = await call("POST", "/api/support/chat", { message: "x".repeat(501) });
  assert.equal(long.status, 400);
  const foreign = await call("POST", "/api/support/chat", { message: "hi" }, { origin: "https://evil.example" });
  assert.equal(foreign.status, 403);
  cookie = saved;
});
