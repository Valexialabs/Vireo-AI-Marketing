// Deterministic traffic bucketing. The same user always lands in the same
// bucket for a given key, so no assignment state needs to be stored.
import type { WeightedVariation } from "./types.ts";

/** MurmurHash3 (x86, 32-bit). */
export function murmur3(key: string, seed = 1): number {
  let h = seed >>> 0;
  const len = key.length;
  const blocks = len >> 2;
  const c1 = 0xcc9e2d51;
  const c2 = 0x1b873593;
  for (let i = 0; i < blocks; i++) {
    let k =
      (key.charCodeAt(i * 4) & 0xff) |
      ((key.charCodeAt(i * 4 + 1) & 0xff) << 8) |
      ((key.charCodeAt(i * 4 + 2) & 0xff) << 16) |
      ((key.charCodeAt(i * 4 + 3) & 0xff) << 24);
    k = Math.imul(k, c1);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, c2);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  let k = 0;
  const tail = blocks * 4;
  switch (len & 3) {
    case 3:
      k ^= (key.charCodeAt(tail + 2) & 0xff) << 16;
    // falls through
    case 2:
      k ^= (key.charCodeAt(tail + 1) & 0xff) << 8;
    // falls through
    case 1:
      k ^= key.charCodeAt(tail) & 0xff;
      k = Math.imul(k, c1);
      k = (k << 15) | (k >>> 17);
      k = Math.imul(k, c2);
      h ^= k;
  }
  h ^= len;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Bucket value in [0, 10000). */
export function bucket(userId: string, salt: string): number {
  return murmur3(`${salt}:${userId}`) % 10000;
}

/**
 * Pick a variation for a user.
 * @param trafficAllocation percent of eligible users to include (0-100)
 * @param variations weights are relative
 * @returns variation key, or null when the user is outside the traffic allocation
 */
export function assignVariation(userId: string, experimentKey: string, trafficAllocation: number, variations: readonly WeightedVariation[] | null | undefined): string | null {
  if (!variations?.length) return null;
  const inTraffic = bucket(userId, `${experimentKey}:traffic`) < trafficAllocation * 100;
  if (!inTraffic) return null;
  const total = variations.reduce((s, v) => s + Math.max(0, Number(v.weight) || 0), 0);
  if (total <= 0) return null;
  const point = (bucket(userId, `${experimentKey}:variation`) / 10000) * total;
  let acc = 0;
  for (const v of variations) {
    acc += Math.max(0, Number(v.weight) || 0);
    if (point < acc) return v.key;
  }
  return variations[variations.length - 1]!.key;
}

/** Is this visitor in the slice of the group this test owns? Slices never overlap, so nobody is in two tests of a group. */
export function inGroupSlice(userId: string, group: string, from: number, size: number): boolean {
  const b = bucket(userId, `group:${group}`);
  return b >= from * 100 && b < (from + size) * 100;
}

/** Percentage rollout check for feature flags. */
export function inRollout(userId: string, flagKey: string, percent: number): boolean {
  return bucket(userId, `${flagKey}:rollout`) < percent * 100;
}
