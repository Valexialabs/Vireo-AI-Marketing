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


test("shop calculators", async () => {
  const m = await import("../src/shopMath.ts");
  const r = m.rtoCost({ codOrders: 1000, codRate: 25, prepaidOrders: 500, prepaidRate: 2, forward: 70, back: 60, packing: 20, stock: 0, fewer: 20 });
  assert.deepEqual([r.parcels, r.each, r.month, r.year, r.saved], [260, 150, 39000, 468000, 7800]);
  assert.deepEqual(m.gst(1000, 18, false, true), { net: 1000, tax: 180, total: 1180, cgst: 90, sgst: 90, igst: 0 });
  assert.deepEqual(m.gst(1180, 18, true, false), { net: 1000, tax: 180, total: 1180, cgst: 0, sgst: 0, igst: 180 });
  assert.deepEqual(m.discount(1000, 20, 10, 20), { pay: 700, saved: 300, percent: 30 });
  assert.equal(m.discount(100, 0, 0, 500).pay, 0);
  assert.equal(m.discountProfit(100, 80, 60).moreSales, 100);
  assert.equal(m.discountProfit(100, 50, 60).moreSales, null);
  assert.deepEqual(m.lifetimeValue(1000, 3, 2, 40, 800), { revenue: 6000, profit: 2400, ratio: 3, paidBackAfter: 2 });
  const s = m.shippingCost({ grams: 700, length: 30, width: 20, height: 10, divisor: 5000, first: 40, next: 30, cod: 35, codPercent: 2, value: 1000, tax: 18 });
  assert.deepEqual([s.size, s.charged, s.freight, s.cash, s.total], [1.2, 1.5, 100, 35, 159.3]);
  assert.equal(m.whatsappLink("+91 98765 43210", "Hi & bye"), "https://wa.me/919876543210?text=Hi%20%26%20bye");
  assert.equal(m.whatsappLink("123", ""), null);
});
