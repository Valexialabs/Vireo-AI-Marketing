import { test } from "node:test";
import assert from "node:assert/strict";
import { botBlocked, assertPublic } from "../src/readiness.ts";

test("robots.txt AI bot parsing", () => {
  const robots = "User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin\n";
  assert.equal(botBlocked(robots, "GPTBot"), true);
  assert.equal(botBlocked(robots, "ClaudeBot"), false);
  assert.equal(botBlocked("User-agent: *\nDisallow: /", "ClaudeBot"), true);
});

test("private and local addresses are refused", async () => {
  await assert.rejects(assertPublic("http://127.0.0.1/"), /Private/);
  await assert.rejects(assertPublic("http://localhost:4600/"), /Private/);
  await assert.rejects(assertPublic("file:///etc/passwd"), /http/);
});
