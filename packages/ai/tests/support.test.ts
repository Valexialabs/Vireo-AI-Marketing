// Built-in answers for the website help chat (no Claude needed).
import { test } from "node:test";
import assert from "node:assert/strict";
import { offlineSupport, SUPPORT_STARTERS } from "../src/support.ts";

const FALLBACK = /didn't quite catch that/;

test("starter questions and every suggested follow-up get a real answer", () => {
  const seen = new Set<string>();
  const queue = [...SUPPORT_STARTERS];
  while (queue.length) {
    const q = queue.shift()!;
    if (seen.has(q)) continue;
    seen.add(q);
    const r = offlineSupport(q);
    assert.doesNotMatch(r.reply, FALLBACK, `"${q}" fell through to the fallback`);
    queue.push(...r.suggestions);
  }
  assert.ok(seen.size >= 15, `expected many reachable questions, got ${seen.size}`);
});

test("questions route to the right topic", () => {
  assert.match(offlineSupport("Do the agents need an API key?").reply, /credentials/);
  assert.match(offlineSupport("What can the AI agents do?").reply, /13 AI agents/);
  assert.match(offlineSupport("tell me about the tab layout").reply, /digital experience platform/);
  assert.equal(offlineSupport("Is my data safe?").link?.href, "/legal/privacy");
  assert.match(offlineSupport("Can Vireo post for me?").reply, /place it yourself/);
  assert.match(offlineSupport("I have a Shopify store").reply, /Move In/);
  assert.match(offlineSupport("Which ads earn money?").reply, /Ad Returns/);
  assert.match(offlineSupport("how do loyalty points work").reply, /points for every order/);
  assert.match(offlineSupport("How do I run my first A/B test?").reply, /New experiment/);
  assert.equal(offlineSupport("can I see a demo").link?.href, "/showcase");
});

test("gibberish gets a friendly fallback with a link to help", () => {
  const r = offlineSupport("Mbmnv");
  assert.match(r.reply, FALLBACK);
  assert.equal(r.link?.href, "/help");
  assert.ok(r.suggestions.length > 0);
});
