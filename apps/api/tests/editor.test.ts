// The page editor: drafts stay apart from the live page, blocks are safe, shared blocks and blocks for an audience.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-editor-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
delete process.env.ANTHROPIC_API_KEY;

const { seed } = await import("@vireo/engine/seed");
const { run } = await import("@vireo/db");
const { createApp } = await import("../src/app.ts");
const { publishScheduled } = await import("../src/routes/content.ts");
const { sdkKey } = await import("../src/services/sdkKey.ts");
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
  const res = await fetch(root + url, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, text, headers: res.headers, json: () => JSON.parse(text) };
};
const ok = async (method: string, url: string, body?: unknown) => {
  const r = await call(method, `/api${url}`, body);
  assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${r.text}`);
  return r.text ? r.json() : null;
};
const visitor = async (slug: string) => (await call("GET", `/p/${slug}`)).text;
const make = (title: string, blocks: object[], type = "page") => ok("POST", "/content", { title, type, fields: { blocks } });
const text = (headline: string, more: object = {}) => ({ kind: "text", headline, ...more });

test("changes to a live page stay a draft until they are published", async () => {
  const c = await make("Offer", [text("First")]);
  await ok("POST", `/content/${c.id}/publish`);
  const auto = (h: string, rev?: number) => ok("PUT", `/content/${c.id}`, { fields: { blocks: [text(h)] }, autosave: true, rev });
  const a = await auto("Second");
  const b = await auto("Third", a.rev);
  assert.equal(b.version, a.version, "autosave keeps writing to one draft");
  assert.match(await visitor("offer"), /First/);
  assert.equal((await ok("GET", "/content/delivery/offer")).fields.blocks[0].headline, "First");
  assert.match((await call("GET", `/api/content/${c.id}/canvas?live=1`)).text, /First/);
  assert.match((await call("GET", `/api/content/${c.id}/canvas`)).text, /Third/);
  assert.equal((await call("PUT", `/api/content/${c.id}`, { title: "Old copy", rev: a.rev })).status, 409);
  await ok("POST", `/content/${c.id}/discard`);
  assert.equal((await ok("GET", `/content/${c.id}`)).fields.blocks[0].headline, "First");
  assert.equal((await call("POST", `/api/content/${c.id}/discard`, {})).status, 400);
  await ok("POST", `/content/${c.id}/restore/${b.version}`);
  assert.match(await visitor("offer"), /First/);
  await ok("POST", `/content/${c.id}/publish`);
  assert.match(await visitor("offer"), /Third/);
  // The published words are never overwritten, not even after going offline.
  await ok("POST", `/content/${c.id}/unpublish`);
  assert.equal((await call("GET", "/p/offer")).status, 404);
  const before = await ok("GET", `/content/${c.id}`);
  assert.ok((await auto("Fourth")).version > before.version);
});

test("a live page stays up while its changes wait for a date", async () => {
  const c = await make("Timed", [text("Now")]);
  await ok("POST", `/content/${c.id}/publish`);
  await ok("POST", `/content/${c.id}/publish`, { publish_at: new Date(Date.now() + 3600_000).toISOString() });
  await ok("PUT", `/content/${c.id}`, { fields: { blocks: [text("Later")] }, autosave: true });
  publishScheduled();
  assert.match(await visitor("timed"), /Now/);
  run("UPDATE content SET publish_at = ? WHERE id = ?", new Date(Date.now() - 1000).toISOString(), c.id);
  publishScheduled();
  assert.match(await visitor("timed"), /Later/);
});

test("personalized content also waits for publish", async () => {
  const [camp] = await ok("GET", "/campaigns");
  const id = camp.fallback_content_id;
  const old = await ok("GET", `/content/${id}`);
  await ok("PUT", `/content/${id}`, { fields: { ...old.fields, headline: "Not yet" } });
  const seen = async () => (await call("POST", "/api/sdk/decide", { userId: "nobody-special", attributes: {} }, { "x-vireo-key": sdkKey() })).text;
  assert.doesNotMatch(await seen(), /Not yet/);
  await ok("POST", `/content/${id}/publish`);
  assert.match(await seen(), /Not yet/);
});

test("text can be bold and linked, but never carry code", async () => {
  const c = await make("Safe", [
    text('<script>x</script>', { body: "**Bold** and *soft*, [a link](https://e.com/a?b=1&c=2) [bad](javascript:alert(1)) \"quoted\"\n\n- one\n- two **<img onerror=x>**", style: { bg: "custom", color: 'red;"onload="x', align: "\"><script>" } }),
    { kind: "video", video: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }, { kind: "video", video: "https://evil.example/x" },
  ]);
  await ok("POST", `/content/${c.id}/publish`);
  const r = await call("GET", "/p/safe");
  assert.match(r.text, /<b>Bold<\/b> and <i>soft<\/i>, <a href="https:\/\/e\.com\/a\?b=1&#38;c=2">a link<\/a>/);
  assert.match(r.text, /<ul><li>one<\/li><li>two <b>&#60;img onerror=x&#62;<\/b><\/li><\/ul>/);
  assert.ok(!r.text.includes("<script>x") && !r.text.includes('href="javascript') && !r.text.includes("onload=\"x"));
  assert.ok(r.text.includes("youtube-nocookie.com/embed/dQw4w9WgXcQ") && !r.text.includes("evil.example"));
  assert.match(r.headers.get("content-security-policy")!, /frame-ancestors 'none'.*frame-src https:\/\/www\.youtube-nocookie\.com/);
  const canvas = await call("GET", `/api/content/${c.id}/canvas?edit=1`);
  assert.match(canvas.headers.get("content-security-policy")!, /default-src 'none'.*frame-ancestors 'self'/);
  assert.ok(!/<script/.test(canvas.text), "nothing runs in the editor");
  assert.match(canvas.text, /data-f="headline"/);
  assert.equal((await call("POST", `/api/content/${c.id}/canvas`, { blocks: [{ kind: "button", cta_url: "javascript:x" }] })).status, 400);
});

test("a shared block changes everywhere once published, and can't be deleted while in use", async () => {
  const b = await make("Promise", [text("Free returns")], "block");
  const p = await make("Shop", [text("Shop"), { kind: "shared", ref: b.id }]);
  await ok("POST", `/content/${p.id}/publish`);
  assert.doesNotMatch(await visitor("shop"), /Free returns/, "not published yet");
  await ok("POST", `/content/${b.id}/publish`);
  assert.match(await visitor("shop"), /Free returns/);
  assert.equal((await call("GET", `/p/${b.slug}`)).status, 404);
  await ok("PUT", `/content/${b.id}`, { fields: { blocks: [text("Free returns for a year")] } });
  assert.doesNotMatch(await visitor("shop"), /for a year/);
  await ok("POST", `/content/${b.id}/publish`);
  assert.match(await visitor("shop"), /for a year/);
  assert.match((await call("DELETE", `/api/content/${b.id}`)).text, /Shop/);
  assert.equal((await call("PUT", `/api/content/${b.id}`, { fields: { blocks: [{ kind: "shared", ref: b.id }] } })).status, 400);
});

test("a block for an audience reaches only those visitors", async () => {
  const a = await ok("POST", "/audiences", { name: "Phones", match: "all", conditions: [{ attribute: "device", operator: "equals", value: "mobile" }] });
  const c = await make("Mixed", [text("For all"), text("Only phones", { audience_id: a.id })]);
  await ok("POST", `/content/${c.id}/publish`);
  const html = await visitor("mixed");
  assert.match(html, /For all/);
  assert.doesNotMatch(html, /Only phones/);
  const ask = async (ua: string) => (await call("POST", "/api/sdk/page-blocks", { page: c.id, userId: "v1" }, { "x-vireo-key": sdkKey(), "user-agent": ua })).json();
  const phone = await ask("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile/15E148");
  assert.equal(phone.length, 1);
  assert.match(phone[0].html, /Only phones/);
  assert.deepEqual(await ask("Mozilla/5.0 (Windows NT 10.0)"), []);
  assert.equal((await call("POST", "/api/sdk/page-blocks", { page: c.id, userId: "v1" })).status, 401);
  assert.doesNotMatch((await call("GET", `/api/content/${c.id}/canvas?as=0`)).text, /Only phones/);
  assert.match((await call("GET", `/api/content/${c.id}/canvas?as=${a.id}`)).text, /Only phones/);
});

test("the site design reaches every page and refuses anything that isn't a design", async () => {
  await ok("PUT", "/content/design", { brand: "#ffcc00", name: "Hearth <b>", menu: [{ label: "Shop", url: "/p/shop" }], footer: "Bye" });
  const html = await visitor("mixed");
  assert.match(html, /--brand:#ffcc00;--on-brand:#111111/);
  assert.match(html, /Hearth &#60;b&#62;/);
  assert.match(html, /<nav aria-label="Menu"><a href="\/p\/shop">Shop<\/a>/);
  for (const bad of [{ brand: "red}body{display:none" }, { menu: [{ label: "x", url: "javascript:x" }] }, { logo: "javascript:x" }]) assert.equal((await call("PUT", "/api/content/design", bad)).status, 400);
});
