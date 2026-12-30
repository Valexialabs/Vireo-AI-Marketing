import { test } from "node:test";
import assert from "node:assert/strict";
import { assignVariation, bucket, inRollout } from "../src/bucketing.ts";
import { compare, normCdf, normInv, sampleSize } from "../src/stats.ts";
import { matchesAudience } from "../src/audiences.ts";
import type { AudienceRule } from "../src/types.ts";

test("bucketing is deterministic", () => {
  assert.equal(bucket("user-1", "exp"), bucket("user-1", "exp"));
  const vs = [{ key: "a", weight: 50 }, { key: "b", weight: 50 }];
  assert.equal(assignVariation("u42", "hero", 100, vs), assignVariation("u42", "hero", 100, vs));
});

test("bucketing respects weights and traffic allocation", () => {
  const vs = [{ key: "a", weight: 25 }, { key: "b", weight: 75 }];
  const counts: Record<string, number> = { a: 0, b: 0, none: 0 };
  for (let i = 0; i < 20000; i++) counts[assignVariation(`u${i}`, "exp", 50, vs) ?? "none"]!++;
  const { a = 0, b = 0, none = 0 } = counts;
  assert.ok(Math.abs(none / 20000 - 0.5) < 0.02, `traffic ${none}`);
  const inExp = a + b;
  assert.ok(Math.abs(a / inExp - 0.25) < 0.02, `weight a ${a / inExp}`);
});

test("rollout percentage", () => {
  let on = 0;
  for (let i = 0; i < 10000; i++) if (inRollout(`u${i}`, "flag", 30)) on++;
  assert.ok(Math.abs(on / 10000 - 0.3) < 0.02);
  assert.equal(inRollout("x", "flag", 0), false);
  assert.equal(inRollout("x", "flag", 100), true);
});

test("normal distribution helpers", () => {
  assert.ok(Math.abs(normCdf(1.96) - 0.975) < 0.001);
  assert.ok(Math.abs(normInv(0.975) - 1.96) < 0.001);
});

test("z-test detects a real lift and ignores noise", () => {
  const base = { visitors: 10000, conversions: 1000 };
  const strong = compare(base, { visitors: 10000, conversions: 1150 });
  assert.ok(strong.significant);
  assert.ok(Math.abs((strong.uplift ?? 0) - 0.15) < 1e-9);
  assert.ok(strong.ciLow !== null && strong.ciHigh !== null && strong.ciLow > 0 && strong.ciHigh > strong.ciLow);
  const weak = compare(base, { visitors: 10000, conversions: 1010 });
  assert.equal(weak.significant, false);
});

test("sample size matches textbook value", () => {
  // 5% baseline, 10% relative MDE, alpha .05, power .8 ≈ 31,234 per arm
  const n = sampleSize(0.05, 0.1) ?? 0;
  assert.ok(n > 31000 && n < 31500, `n=${n}`);
});

test("audience matching", () => {
  const aud: AudienceRule = { match: "all", conditions: [{ attribute: "device", operator: "equals", value: "Mobile" }, { attribute: "cart_value", operator: "gt", value: "100" }] };
  assert.equal(matchesAudience(aud, { device: "mobile", cart_value: 150 }), true);
  assert.equal(matchesAudience(aud, { device: "mobile", cart_value: 50 }), false);
  assert.equal(matchesAudience({ ...aud, match: "any" }, { device: "mobile", cart_value: 50 }), true);
  assert.equal(matchesAudience({ match: "all", conditions: [{ attribute: "country", operator: "in", value: "GB, DE" }] }, { country: "de" }), true);
  assert.equal(matchesAudience(null, {}), true);
});

