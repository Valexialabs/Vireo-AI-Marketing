// OAuth 2.0 sign-in, roles, permissions and the admin console, end to end:
// a real server against a real (mock) OpenID Connect provider.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DEMO_CLIENT, startMockOAuth } from "./mock-oauth.ts";
import type { MockUser } from "./mock-oauth.ts";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-access-")), "test.db");
process.env.VIREO_SIGN_IN = "true";
process.env.VIREO_ADMIN_PASSWORD = "correct horse battery staple";
process.env.VIREO_SESSION_SECRET = "y".repeat(40);
process.env.VIREO_ADMIN_EMAILS = "owner@acme.test";
delete process.env.ANTHROPIC_API_KEY;

const { seed } = await import("@vireo/engine/seed");
const { db } = await import("@vireo/db");
const { createApp } = await import("../src/app.ts");
const { needFor } = await import("../src/services/permissions.ts");
seed();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;
let server: http.Server;
let idp: Awaited<ReturnType<typeof startMockOAuth>>;
let base = "";
let nextUser: MockUser;
const person = (name: string, extra: Partial<MockUser> = {}): MockUser => ({ sub: `sub-${name}`, email: `${name}@acme.test`, email_verified: true, name, ...extra });

before(async () => {
  idp = await startMockOAuth({ autoUser: () => nextUser });
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => {
  server.close();
  idp.server.close();
});

async function call(cookie: string, method: string, url: string, body?: unknown) {
  const res = await fetch(base + url, { method, redirect: "manual", headers: { ...(body ? { "content-type": "application/json" } : {}), cookie }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let json: J = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, json, text, headers: res.headers };
}
const cookieFrom = (h: Headers, name: string): string => h.getSetCookie().find((c) => c.startsWith(`${name}=`) && !c.startsWith(`${name}=;`))?.split(";")[0] ?? "";

/** Walk the whole flow the way a browser does. */
async function oauth(user: MockUser, returnTo = "/app/flags") {
  nextUser = user;
  const start = await call("", "GET", `/api/auth/oauth/oidc/start?returnTo=${encodeURIComponent(returnTo)}`);
  const flow = cookieFrom(start.headers, "vireo_oauth");
  const consent = await fetch(start.headers.get("location")!, { redirect: "manual" });
  const callback = new URL(consent.headers.get("location")!);
  const done = await call(flow, "GET", callback.pathname + callback.search);
  return { location: done.headers.get("location"), session: cookieFrom(done.headers, "vireo_session"), flow, callback };
}

let password = "";
let owner = "";
let user = "";
const userId = (email: string): number => (db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: number }).id;

test("an admin turns on an OAuth provider; the secret is encrypted and never returned", async () => {
  password = cookieFrom((await call("", "POST", "/api/auth/login", { password: "correct horse battery staple" })).headers, "vireo_session");
  assert.equal((await call(password, "PUT", "/api/admin/providers/oidc", { enabled: true, clientId: "x" })).status, 400, "incomplete settings can't be turned on");
  const r = await call(password, "PUT", "/api/admin/providers/oidc", { enabled: true, clientId: DEMO_CLIENT.id, clientSecret: DEMO_CLIENT.secret, issuer: idp.issuer, label: "Acme SSO" });
  assert.equal(r.status, 200, r.text);
  assert.ok(!r.text.includes(DEMO_CLIENT.secret));
  assert.equal(r.json.hasSecret, true);
  assert.ok(!(db.prepare("SELECT client_secret FROM oauth_providers").get() as { client_secret: string }).client_secret.includes(DEMO_CLIENT.secret));
  assert.equal((await call(password, "PUT", "/api/admin/providers/oidc", { issuer: "http://localhost:1" })).status, 400);
  assert.equal((await call(password, "GET", "/api/admin/providers")).json.find((p: J) => p.id === "oidc").issuer, idp.issuer, "a broken change is not saved");
  assert.deepEqual((await call("", "GET", "/api/auth/me")).json.providers, [{ id: "oidc", label: "Acme SSO" }]);
});

test("Microsoft's shared tenants are refused", async () => {
  for (const issuer of ["common", "organizations", "consumers"]) assert.equal((await call(password, "PUT", "/api/admin/providers/microsoft", { enabled: true, clientId: "a", clientSecret: "b", issuer })).status, 400);
});

test("a server-named admin signs in with OAuth and lands where they started", async () => {
  const r = await oauth(person("owner"));
  assert.equal(r.location, "/app/flags");
  owner = r.session;
  const me = (await call(owner, "GET", "/api/auth/me")).json;
  assert.equal(me.user.role, "admin");
  assert.equal(me.user.email, "owner@acme.test");
});

test("return addresses outside the app are ignored", async () => {
  for (const evil of ["https://evil.example", "//evil.example", "/app/../../x\\y", "/apple"]) assert.equal((await oauth(person("owner"), evil)).location, "/app");
});

test("a callback without this browser's state is refused", async () => {
  const { callback, flow } = await oauth(person("owner"));
  assert.equal((await call("", "GET", callback.pathname + callback.search)).headers.get("location"), "/app?auth_error=expired");
  callback.searchParams.set("state", "forged");
  assert.equal((await call(flow, "GET", callback.pathname + callback.search)).headers.get("location"), "/app?auth_error=expired");
});

test("new people wait for approval, then get the user permissions", async () => {
  const first = await oauth(person("maya"));
  assert.equal(first.location, "/app?auth_error=pending");
  assert.equal(first.session, "");
  const list = (await call(owner, "GET", "/api/admin/users")).json;
  assert.equal(list.pending, 1);
  assert.equal((await call(owner, "PUT", `/api/admin/users/${userId("maya@acme.test")}`, { status: "active" })).status, 200);
  user = (await oauth(person("maya"))).session;
  assert.equal((await call(user, "GET", "/api/auth/me")).json.user.role, "user");
  assert.equal((await call(user, "GET", "/api/flags")).status, 200);
  assert.equal((await call(user, "POST", "/api/flags", { name: "Nope" })).status, 403);
  assert.equal((await call(user, "POST", "/api/audiences", { name: "Fine" })).status, 201);
});

test("unverified emails can't claim an account", async () => {
  assert.equal((await oauth({ sub: "attacker", email: "owner@acme.test", email_verified: false })).location, "/app?auth_error=unverified");
  assert.equal((await oauth({ sub: "attacker", email: "owner@acme.test" })).location, "/app?auth_error=unverified");
});

test("sign-up policy and allowed domains are enforced", async () => {
  const set = (values: J) => call(owner, "PUT", "/api/admin/settings", { values });
  assert.equal((await set({ signupPolicy: "open", allowedDomains: "@Partner.test" })).status, 200);
  assert.equal((await oauth(person("zed"))).location, "/app?auth_error=domain");
  assert.equal((await oauth({ sub: "p", email: "pat@partner.test", email_verified: true })).location, "/app/flags");
  await set({ signupPolicy: "invite", allowedDomains: "" });
  assert.equal((await oauth(person("zed"))).location, "/app?auth_error=not_invited");
  await call(owner, "POST", "/api/admin/users", { email: "Zed@acme.test" });
  assert.equal((await oauth(person("zed"))).location, "/app/flags");
});

test("users can't reach any admin route", async () => {
  for (const [m, u] of [["GET", "/admin/users"], ["PUT", "/admin/access"], ["GET", "/admin/providers"], ["PUT", "/admin/settings"], ["GET", "/audit"], ["GET", "/audit/export.csv"], ["GET", "/webhooks"], ["POST", "/webhooks"], ["GET", "/settings/security"], ["POST", "/settings/sdk-key/rotate"]] as const) {
    assert.equal((await call(user, m, `/api${u}`, m === "GET" ? undefined : {})).status, 403, `${m} ${u}`);
  }
  assert.equal(needFor("GET", "/something-new"), "admin", "unlisted routes are admin only");
});

test("permission changes apply to people already signed in", async () => {
  const id = userId("maya@acme.test");
  await call(owner, "PUT", `/api/admin/users/${id}`, { permissions: { flags: "edit", experiments: "none" } });
  assert.equal((await call(user, "POST", "/api/flags", { name: "Maya flag" })).status, 201);
  assert.equal((await call(user, "GET", "/api/experiments")).status, 403);
  const dash = (await call(user, "GET", "/api/dashboard")).json;
  assert.equal(dash.counts.experiments, 0);
  assert.equal(dash.running.length, 0);
  assert.ok(dash.activity.every((a: J) => !["experiment", "security", "access", "settings"].includes(a.kind)));
  const audit = (await call(owner, "GET", "/api/audit?q=Maya%20flag")).json.entries;
  assert.match(audit[0].actor, /maya@acme\.test/);
});

test("Home only shows numbers from areas a person can open", async () => {
  const id = userId("maya@acme.test");
  const before = (await call(owner, "GET", "/api/admin/users")).json.users.find((u: J) => u.id === id).permissions;
  await call(owner, "PUT", `/api/admin/users/${id}`, { permissions: { ...before, analytics: "none", marketing: "none", planner: "none", content: "none", customers: "view" } });
  const dash = (await call(user, "GET", "/api/dashboard")).json;
  assert.deepEqual([Object.keys(dash.month), dash.rating, dash.upcoming, dash.daily], [["leads"], null, [], []]);
  await call(owner, "PUT", `/api/admin/users/${id}`, { permissions: before });
});

test("agents, automations and reviews can't be used to get around permissions", async () => {
  const run = await call(user, "POST", "/api/agents/experiment_designer/run", { task: "Design a checkout test", useAI: false, allowWrites: true });
  assert.equal(run.status, 200);
  assert.equal(run.json.actions.length, 0);
  assert.match(run.json.note, /edit access to Experiments/);

  const id = userId("maya@acme.test");
  await call(owner, "PUT", `/api/admin/users/${id}`, { permissions: { experiments: "none", automations: "edit", review: "edit" } });
  const auto = { name: "Sneaky", agent_id: "experiment_designer", task: "Design tests", cadence: "daily", use_ai: false, allow_writes: true };
  assert.equal((await call(user, "POST", "/api/automations", auto)).status, 403);
  const mine = await call(user, "POST", "/api/automations", { ...auto, allow_writes: false });
  assert.equal(mine.status, 201);
  assert.equal((await call(user, "PUT", `/api/automations/${mine.json.id}`, { allow_writes: true })).status, 403);

  const draft = await call(owner, "POST", "/api/agents/experiment_designer/run", { task: "Design a checkout test", useAI: false });
  const expId = draft.json.actions[0].id;
  assert.ok(!(await call(user, "GET", "/api/review")).json.pending.some((p: J) => p.type === "experiment"));
  assert.equal((await call(user, "POST", `/api/review/experiment/${expId}/approve`, {})).status, 403);
  assert.equal((await call(owner, "GET", `/api/experiments/${expId}`)).json.status, "draft");
});

test("an area can be switched off for everyone while the live site keeps working", async () => {
  const { defaults } = (await call(owner, "GET", "/api/admin/access")).json;
  await call(owner, "PUT", "/api/admin/access", { defaults: { ...defaults, content: "view" }, modulesOff: ["flags"] });
  assert.equal((await call(owner, "GET", "/api/flags")).status, 403);
  assert.equal((await call(user, "POST", "/api/content", { title: "x" })).status, 403);
  const { sdkKey } = (await call("", "GET", "/api/sdk/key")).json;
  assert.equal((await fetch(`${base}/api/sdk/decide`, { method: "POST", headers: { "content-type": "application/json", "x-vireo-key": sdkKey }, body: JSON.stringify({ userId: "v" }) })).status, 200);
  await call(owner, "PUT", "/api/admin/access", { defaults, modulesOff: [] });
  assert.equal((await call(owner, "GET", "/api/flags")).status, 200);
});

test("suspending someone ends their session at once", async () => {
  const id = userId("maya@acme.test");
  assert.equal((await call(user, "GET", "/api/audiences")).status, 200);
  await call(owner, "PUT", `/api/admin/users/${id}`, { status: "suspended" });
  assert.equal((await call(user, "GET", "/api/audiences")).status, 401);
  assert.equal((await oauth(person("maya"))).location, "/app?auth_error=suspended");
  await call(owner, "PUT", `/api/admin/users/${id}`, { status: "active" });
  assert.equal((await call(user, "GET", "/api/audiences")).status, 401, "old session stays dead");
});

test("people manage only their own sessions", async () => {
  const a = (await oauth(person("maya"))).session;
  const b = (await oauth(person("maya"))).session;
  const mine = (await call(a, "GET", "/api/auth/account")).json.sessions;
  assert.equal(mine.length, 2);
  const ownerSession = (await call(owner, "GET", "/api/auth/account")).json.sessions[0].id;
  assert.equal((await call(a, "DELETE", `/api/auth/account/sessions/${ownerSession}`)).status, 404);
  assert.equal((await call(a, "DELETE", `/api/auth/account/sessions/${mine.find((s: J) => !s.current).id}`)).status, 204);
  assert.equal((await call(b, "GET", "/api/audiences")).status, 401);
  await call(a, "POST", "/api/auth/logout", {});
  assert.equal((await call(a, "GET", "/api/audiences")).status, 401);
});

test("admins can't lock themselves out", async () => {
  const id = userId("owner@acme.test");
  assert.equal((await call(owner, "PUT", `/api/admin/users/${id}`, { role: "user" })).status, 400);
  assert.equal((await call(password, "PUT", `/api/admin/users/${id}`, { status: "suspended" })).status, 400, "server-named admins are fixed");
  assert.equal((await call(password, "DELETE", `/api/admin/users/${id}`)).status, 400);
  assert.equal((await call(password, "PUT", "/api/admin/settings", { values: { passwordLogin: false } })).status, 400, "needs a working OAuth admin");
  assert.equal((await call(owner, "PUT", "/api/admin/settings", { values: { passwordLogin: false } })).status, 200);
  assert.equal((await call(password, "GET", "/api/dashboard")).status, 401, "password sessions end");
  assert.equal((await call("", "POST", "/api/auth/login", { password: "correct horse battery staple" })).status, 403);
  assert.equal((await call(owner, "PUT", "/api/admin/providers/oidc", { enabled: false })).status, 409, "last way in stays on");
  assert.equal((await call(owner, "GET", "/api/admin/providers")).json.find((p: J) => p.id === "oidc").enabled, true, "the refused change was undone");
  await call(owner, "PUT", "/api/admin/settings", { values: { passwordLogin: null } });
});

test("settings are validated together and apply live", async () => {
  assert.equal((await call(owner, "PUT", "/api/admin/settings", { values: { workspaceName: "Acme", sessionHours: 0 } })).status, 400);
  assert.notEqual((await call("", "GET", "/api/site")).json.workspace, "Acme", "nothing saved when one value is wrong");
  await call(owner, "PUT", "/api/admin/settings", { values: { workspaceName: "Acme", agentDailyLimit: 7, supportChat: false } });
  assert.equal((await call("", "GET", "/api/site")).json.workspace, "Acme");
  assert.equal((await call(owner, "GET", "/api/settings/security")).json.agentUsage.dailyLimit, 7);
  assert.equal((await call("", "GET", "/api/support/config")).json.enabled, false);
  assert.equal((await call(owner, "PUT", "/api/admin/settings", { values: { constructor: "x" } })).status, 400);
});

test("GitHub sign-in uses the verified primary email", async (t) => {
  await call(owner, "PUT", "/api/admin/providers/github", { enabled: true, clientId: "gh", clientSecret: "gh-secret" });
  const real = globalThis.fetch;
  let verified = false;
  t.mock.method(globalThis, "fetch", (async (url: string, init: RequestInit) => {
    if (url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "t" });
    if (url === "https://api.github.com/user") return Response.json({ id: 42, login: "octo", email: "public@else.test" });
    if (url === "https://api.github.com/user/emails") return Response.json([{ email: "other@acme.test", primary: false, verified: true }, { email: "zed@acme.test", primary: true, verified }]);
    return real(url, init);
  }) as typeof fetch);
  const go = async () => {
    const start = await call("", "GET", "/api/auth/oauth/github/start");
    const to = new URL(start.headers.get("location")!);
    assert.equal(to.host, "github.com");
    assert.equal(to.searchParams.get("code_challenge_method"), "S256");
    return call(cookieFrom(start.headers, "vireo_oauth"), "GET", `/api/auth/oauth/github/callback?code=c&state=${to.searchParams.get("state")}`);
  };
  assert.equal((await go()).headers.get("location"), "/app?auth_error=unverified");
  verified = true;
  const ok = await go();
  assert.equal(ok.headers.get("location"), "/app");
  assert.equal((await call(cookieFrom(ok.headers, "vireo_session"), "GET", "/api/auth/me")).json.user.email, "zed@acme.test", "linked to the existing account");
});
