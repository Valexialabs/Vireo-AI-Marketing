// Statistics engine for experiment results.
// Frequentist two-proportion z-test plus a normal-approximation
// "probability to beat baseline", confidence intervals and sample sizing.
import type { Comparison, Counts } from "./types.ts";

/** Standard normal CDF (Abramowitz & Stegun 7.1.26 via erf). */
export function normCdf(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const a = [0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429];
  const poly = t * (a[0] + t * (a[1] + t * (a[2] + t * (a[3] + t * a[4]))));
  const erf = 1 - poly * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/** Inverse standard normal CDF (Acklam's approximation). */
export function normInv(p: number): number {
  if (p <= 0 || p >= 1) throw new Error("p must be in (0,1)");
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  let q: number, r: number;
  if (p < pl) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p <= 1 - pl) {
    q = p - 0.5;
    r = q * q;
    return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  q = Math.sqrt(-2 * Math.log(1 - p));
  return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
}

/**
 * Compare a variation against the baseline.
 */
export function compare(baseline: Counts, variant: Counts, alpha = 0.05): Comparison {
  const rate = variant.visitors > 0 ? variant.conversions / variant.visitors : 0;
  const baseRate = baseline.visitors > 0 ? baseline.conversions / baseline.visitors : 0;
  const empty: Comparison = { rate, uplift: null, pValue: null, confidence: null, probabilityToBeat: null, ciLow: null, ciHigh: null, significant: false };
  if (baseline === variant || baseline.visitors < 2 || variant.visitors < 2) return empty;

  const uplift = baseRate > 0 ? (rate - baseRate) / baseRate : null;
  const pooled = (baseline.conversions + variant.conversions) / (baseline.visitors + variant.visitors);
  const sePooled = Math.sqrt(pooled * (1 - pooled) * (1 / baseline.visitors + 1 / variant.visitors));
  const diff = rate - baseRate;
  if (sePooled === 0) return { ...empty, uplift };

  const z = diff / sePooled;
  const pValue = 2 * (1 - normCdf(Math.abs(z)));
  const seUnpooled = Math.sqrt((baseRate * (1 - baseRate)) / baseline.visitors + (rate * (1 - rate)) / variant.visitors);
  const zCrit = normInv(1 - alpha / 2);
  const ciLow = baseRate > 0 ? (diff - zCrit * seUnpooled) / baseRate : null;
  const ciHigh = baseRate > 0 ? (diff + zCrit * seUnpooled) / baseRate : null;
  const probabilityToBeat = seUnpooled > 0 ? normCdf(diff / seUnpooled) : diff > 0 ? 1 : 0;

  return {
    rate,
    uplift,
    pValue,
    confidence: 1 - pValue,
    probabilityToBeat,
    ciLow,
    ciHigh,
    significant: pValue < alpha,
  };
}

/** Spread of true differences we expect, as an absolute conversion rate. Fixed in advance, as the method requires. */
const TAU2 = 0.02 ** 2;

/**
 * Like compare(), but the answer stays valid however often you look at it
 * (mixture sequential probability ratio test, Johari et al.). It asks for more
 * evidence than the fixed test, and in return you may stop as soon as it is significant.
 */
export function compareSequential(baseline: Counts, variant: Counts, alpha = 0.05): Comparison {
  const fixed = compare(baseline, variant, alpha);
  if (fixed.pValue === null) return fixed;
  const base = baseline.conversions / baseline.visitors;
  const diff = fixed.rate - base;
  const v = (base * (1 - base)) / baseline.visitors + (fixed.rate * (1 - fixed.rate)) / variant.visitors;
  // The normal approximation behind the method needs a few conversions on each side.
  if (v <= 0 || Math.min(baseline.conversions, variant.conversions) < 5) return { ...fixed, pValue: 1, confidence: 0, ciLow: null, ciHigh: null, significant: false };
  const logRatio = 0.5 * Math.log(v / (v + TAU2)) + (TAU2 * diff * diff) / (2 * v * (v + TAU2));
  const pValue = Math.min(1, Math.exp(-logRatio));
  const margin = Math.sqrt(((v * (v + TAU2)) / TAU2) * (Math.log((v + TAU2) / v) - 2 * Math.log(alpha)));
  return { ...fixed, pValue, confidence: 1 - pValue, ciLow: base > 0 ? (diff - margin) / base : null, ciHigh: base > 0 ? (diff + margin) / base : null, significant: pValue < alpha };
}

/**
 * Evidence that the variant converts at a different rate than the baseline, for when one side has
 * almost no conversions and compareSequential can't judge (a broken checkout sells nothing at all).
 * Of all conversions, the variant should get its share of the visitors; this is how badly that fits
 * (beta-binomial mixture). Safe to check at any time: act when it is at least 1 / alpha.
 */
export function conversionEvidence(baseline: Counts, variant: Counts): number {
  const n = baseline.conversions + variant.conversions;
  if (!n || !baseline.visitors || !variant.visitors) return 0;
  const share = variant.visitors / (variant.visitors + baseline.visitors);
  const x = variant.conversions;
  let logBeta = -Math.log(n + 1); // B(x + 1, n - x + 1) = 1 / ((n + 1) * C(n, x))
  for (let i = 1; i <= x; i++) logBeta -= Math.log((n - x + i) / i);
  return Math.exp(Math.min(700, logBeta - x * Math.log(share) - (n - x) * Math.log(1 - share)));
}

/** Random draw from a Gamma(shape, 1) distribution, shape >= 1 (Marsaglia and Tsang). */
function gamma(shape: number, rand: () => number): number {
  const d = shape - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    const x = Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
    const t = (1 + c * x) ** 3;
    if (t > 0 && Math.log(1 - rand()) < 0.5 * x * x + d - d * t + d * Math.log(t)) return d * t;
  }
}

/**
 * Traffic split for a bandit (Thompson sampling): each option gets the share of
 * traffic equal to its chance of being the best, and never less than `floor` percent
 * so a slow starter can still recover. Whole numbers that add up to 100.
 */
export function banditWeights(options: readonly Counts[], { draws = 4000, floor = 5, rand = Math.random }: { draws?: number; floor?: number; rand?: () => number } = {}): number[] {
  const wins = options.map(() => 0);
  for (let i = 0; i < draws; i++) {
    let best = 0;
    let top = -1;
    options.forEach((o, j) => {
      const good = gamma(1 + o.conversions, rand);
      const rate = good / (good + gamma(1 + Math.max(0, o.visitors - o.conversions), rand));
      if (rate > top) [top, best] = [rate, j];
    });
    wins[best]!++;
  }
  const min = Math.min(floor, Math.floor(100 / options.length));
  const spare = 100 - min * options.length;
  const weights = wins.map((w) => min + Math.floor((w / draws) * spare));
  weights[wins.indexOf(Math.max(...wins))]! += 100 - weights.reduce((s, w) => s + w, 0);
  return weights;
}

/**
 * Visitors needed per variation to detect a relative minimum detectable effect.
 * @param baselineRate e.g. 0.05
 * @param mde relative lift, e.g. 0.1 for +10%
 */
export function sampleSize(baselineRate: number, mde: number, alpha = 0.05, power = 0.8): number | null {
  const p1 = baselineRate;
  const p2 = baselineRate * (1 + mde);
  if (p1 <= 0 || p1 >= 1 || p2 <= 0 || p2 >= 1) return null;
  const zA = normInv(1 - alpha / 2);
  const zB = normInv(power);
  const pBar = (p1 + p2) / 2;
  const n =
    (zA * Math.sqrt(2 * pBar * (1 - pBar)) + zB * Math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) ** 2 /
    (p2 - p1) ** 2;
  return Math.ceil(n);
}

/** Visitors, the sum of their values and the sum of the squared values. */
export interface Totals {
  n: number;
  sum: number;
  squares: number;
}

/**
 * Compare an average per visitor (revenue, margin...) against the baseline with Welch's test.
 * Uses the normal approximation, which is fine for the hundreds of visitors a test needs anyway.
 * `rate` is the average per visitor.
 */
export function compareMeans(baseline: Totals, variant: Totals, alpha = 0.05): Comparison {
  const mean = (g: Totals): number => (g.n > 0 ? g.sum / g.n : 0);
  const variance = (g: Totals): number => Math.max(0, (g.squares - g.n * mean(g) ** 2) / (g.n - 1));
  const base = mean(baseline);
  const rate = mean(variant);
  const empty: Comparison = { rate, uplift: null, pValue: null, confidence: null, probabilityToBeat: null, ciLow: null, ciHigh: null, significant: false };
  if (baseline.n < 2 || variant.n < 2) return empty;
  const diff = rate - base;
  // A percentage change only makes sense from a positive average.
  const relative = (x: number): number | null => (base > 0 ? x / base : null);
  const se = Math.sqrt(variance(baseline) / baseline.n + variance(variant) / variant.n);
  if (se === 0) return { ...empty, uplift: relative(diff) };
  const pValue = 2 * (1 - normCdf(Math.abs(diff / se)));
  const zCrit = normInv(1 - alpha / 2);
  return {
    rate,
    uplift: relative(diff),
    pValue,
    confidence: 1 - pValue,
    probabilityToBeat: normCdf(diff / se),
    ciLow: relative(diff - zCrit * se),
    ciHigh: relative(diff + zCrit * se),
    significant: pValue < alpha,
  };
}
