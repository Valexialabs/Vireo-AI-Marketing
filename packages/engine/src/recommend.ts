// Product recommendations and social proof, worked out from orders and visitor events.
import { all, get } from "@vireo/db";
import type { CollectionRow, ProductRow } from "@vireo/db";

export const ALGORITHMS = {
  popular: "Best sellers",
  trending: "Rising now: most viewed, added and bought this week",
  together: "Often bought together with a product",
  similar: "Same category and a similar price",
  recent: "Recently viewed by this visitor",
  for_you: "Picked for this visitor from what they look at and buy",
} as const;
/** "collection:3" shows the products of collection 3. */
export type Algorithm = keyof typeof ALGORITHMS | `collection:${number}`;
export const isAlgorithm = (v: unknown): v is Algorithm => typeof v === "string" && (Object.hasOwn(ALGORITHMS, v) || /^collection:\d{1,9}$/.test(v));

export interface Recommendation {
  sku: string;
  why: string;
}

type Scores = Map<string, number>;
const add = (m: Scores, sku: string, n: number): void => void m.set(sku, (m.get(sku) ?? 0) + n);
const DAY = 86400000;
const since = (days: number): string => new Date(Date.now() - days * DAY).toISOString();

interface Line { sku: string; quantity: number }
const baskets = (): Line[][] => all<{ lines: Line[] }>("SELECT lines FROM orders WHERE status != 'cancelled' ORDER BY id DESC LIMIT 5000").map((o) => o.lines);

/** Interest shown in each product: a purchase counts most, a view least. */
function activity(days: number, userId?: string): Scores {
  const m: Scores = new Map();
  const rows = all<{ sku: string; name: string; n: number }>(
    `SELECT json_extract(attributes, '$.sku') sku, name, COUNT(*) n FROM events
     WHERE type = 'event' AND ts >= ? AND name IN ('product_view','add_to_cart','purchase') AND json_extract(attributes, '$.sku') IS NOT NULL ${userId ? "AND user_id = ?" : ""} GROUP BY sku, name`,
    since(days), ...(userId ? [userId] : []),
  );
  for (const r of rows) add(m, r.sku, r.n * (r.name === "purchase" ? 5 : r.name === "add_to_cart" ? 3 : 1));
  return m;
}
function popular(): Scores {
  const m = activity(90);
  for (const b of baskets()) for (const l of b) add(m, l.sku, 5);
  return m;
}
/** Products bought by the same visitor or in the same order as this one. */
function together(sku: string): Scores {
  const m: Scores = new Map();
  for (const b of baskets()) if (b.some((l) => l.sku === sku)) for (const l of b) if (l.sku !== sku) add(m, l.sku, 1);
  for (const r of all<{ sku: string; n: number }>(
    `SELECT json_extract(b.attributes, '$.sku') sku, COUNT(DISTINCT b.user_id) n FROM events a JOIN events b ON b.user_id = a.user_id AND b.type = 'event' AND b.name = 'purchase'
     WHERE a.type = 'event' AND a.name = 'purchase' AND json_extract(a.attributes, '$.sku') = ? AND a.ts >= ? GROUP BY sku`, sku, since(180),
  )) if (r.sku && r.sku !== sku) add(m, r.sku, r.n);
  return m;
}
const ranked = (m: Scores): string[] => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([sku]) => sku);

/**
 * Products to show, best first. Sold-out and hidden products never appear. When an
 * algorithm has too little to go on, best sellers fill the rest and say so.
 */
export function recommend(algorithm: Algorithm, { userId, sku, limit = 4 }: { userId?: string; sku?: string; limit?: number } = {}): Recommendation[] {
  const products = new Map(all<ProductRow>("SELECT * FROM products WHERE active = 1 AND stock > 0 ORDER BY name").map((p) => [p.sku, p]));
  const out: Recommendation[] = [];
  const push = (skus: string[], why: string | ((sku: string) => string)): void => {
    for (const s of skus) if (out.length < limit && products.has(s) && s !== sku && !out.some((r) => r.sku === s)) out.push({ sku: s, why: typeof why === "string" ? why : why(s) });
  };
  const anchor = sku ? get<ProductRow>("SELECT * FROM products WHERE sku = ?", sku) : undefined;
  const similar = (to: ProductRow): string[] =>
    [...products.values()].filter((p) => p.category === to.category && p.sku !== to.sku).sort((a, b) => Math.abs(a.price - to.price) - Math.abs(b.price - to.price)).map((p) => p.sku);

  if (algorithm.startsWith("collection:")) {
    const c = get<CollectionRow>("SELECT * FROM collections WHERE id = ?", Number(algorithm.slice(11)));
    if (c) {
      push(c.skus, `in ${c.name}`);
      return out; // only what was picked by hand
    }
  }
  if (algorithm === "trending") push(ranked(activity(7)), "rising this week");
  if (algorithm === "together" && anchor) push(ranked(together(anchor.sku)), `bought with ${anchor.name}`);
  if ((algorithm === "similar" || algorithm === "together") && anchor) push(similar(anchor), `similar to ${anchor.name}`);
  if (algorithm === "recent" && userId) push(all<{ sku: string }>("SELECT json_extract(attributes, '$.sku') sku FROM events WHERE type = 'event' AND user_id = ? AND name = 'product_view' AND json_extract(attributes, '$.sku') IS NOT NULL GROUP BY sku ORDER BY MAX(id) DESC LIMIT 20", userId).map((r) => r.sku), "recently viewed");
  if (algorithm === "for_you" && userId) {
    const mine = activity(90, userId);
    const m: Scores = new Map();
    for (const [s, weight] of [...mine].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
      for (const [t, n] of together(s)) add(m, t, n * weight);
      const p = products.get(s);
      if (p) similar(p).slice(0, 4).forEach((t, i) => add(m, t, weight / (i + 2)));
    }
    for (const s of mine.keys()) m.delete(s);
    push(ranked(m), "fits what they looked at");
  }
  push(ranked(popular()), "best seller");
  push([...products.keys()], "in the catalogue");
  return out;
}

/** True numbers about interest in a product, or in the whole store. Nothing is made up or rounded up. */
export function socialProof(sku?: string): { viewers: number; purchases: number; stock: number | null } {
  const where = sku ? "AND json_extract(attributes, '$.sku') = ?" : "";
  const p = sku ? [sku] : [];
  const n = (sql: string, from: string): number => get<{ n: number }>(`${sql} AND type = 'event' AND ts >= ? ${where}`, from, ...p)?.n ?? 0;
  return {
    viewers: n("SELECT COUNT(DISTINCT user_id) n FROM events WHERE name IN ('pageview','product_view')", since(1 / 48)),
    purchases: n("SELECT COUNT(*) n FROM events WHERE name = 'purchase'", since(1)),
    stock: sku ? (get<{ stock: number }>("SELECT stock FROM products WHERE sku = ?", sku)?.stock ?? null) : null,
  };
}
