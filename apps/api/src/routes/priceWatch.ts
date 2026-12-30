// Price watch: reads the price on competitors' public product pages once a day and tells you when it changes.
import express from "express";
import { all, count, get, logActivity, run, tx } from "@vireo/db";
import type { PriceWatchRow } from "@vireo/db";
import { fetchText, toNumber } from "@vireo/ai";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { emit } from "../services/webhooks.ts";
import { webAddress } from "./links.ts";

export const router = express.Router();
const MAX = 200;
const find = (id: number): PriceWatchRow => {
  const w = get<PriceWatchRow>("SELECT * FROM price_watches WHERE id = ?", id);
  if (!w) throw notFound("Price");
  return w;
};

/** The price a shop states for search engines: structured data first, then meta tags. Prices in plain text are too easy to get wrong. */
export function readPrice(html: string): { price: number; currency: string } | null {
  const ok = (price: unknown, currency: unknown) => {
    const n = toNumber(String(price ?? ""));
    return n !== null && n > 0 && n < 10_000_000 ? { price: n, currency: /^[A-Za-z]{3}$/.test(String(currency ?? "")) ? String(currency).toUpperCase() : "" } : null;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const walk = (v: any, depth = 0): { price: number; currency: string } | null => {
    if (!v || typeof v !== "object" || depth > 12) return null;
    if (Array.isArray(v)) {
      for (const x of v) { const r = walk(x, depth + 1); if (r) return r; }
      return null;
    }
    if (/Offer/.test(String(v["@type"]))) {
      const spec = Array.isArray(v.priceSpecification) ? v.priceSpecification[0] : v.priceSpecification;
      const r = ok(v.price ?? v.lowPrice ?? spec?.price, v.priceCurrency ?? spec?.priceCurrency);
      if (r) return r;
    }
    // The page's own product comes before the ones it recommends.
    for (const k of ["offers", "hasVariant", "mainEntity", "@graph", ...Object.keys(v)]) {
      if (/isRelatedTo|isSimilarTo|review/i.test(k)) continue;
      const r = walk(v[k], depth + 1);
      if (r) return r;
    }
    return null;
  };
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const r = walk(JSON.parse(m[1]!.trim()));
      if (r) return r;
    } catch { /* a shop with broken data; try the next block */ }
  }
  const attr = (tag: string | undefined, name: string): string | undefined => tag?.match(new RegExp(`\\b${name}=["']([^"']*)["']`, "i"))?.[1];
  const meta = (name: string): string | undefined => attr(html.match(new RegExp(`<meta[^>]+(?:property|name|itemprop)=["']${name}["'][^>]*>`, "i"))?.[0], "content");
  return ok(meta("(?:product|og):price:amount"), meta("(?:product|og):price:currency")) ?? ok(meta("price") ?? attr(html.match(/<[a-z]+[^>]+itemprop=["']price["'][^>]*>/i)?.[0], "content"), meta("priceCurrency"));
}

/** May we read this path? The rules for us, or else for everyone; the longest rule that fits wins. */
export function robotsAllow(robots: string, path: string): boolean {
  const groups: { agents: string[]; rules: { allow: boolean; path: string }[] }[] = [];
  for (const line of robots.split(/\r?\n/)) {
    const m = line.replace(/#.*/, "").match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const [key, value] = [m[1]!.toLowerCase(), m[2]!];
    if (key === "user-agent") {
      if (!groups.length || groups.at(-1)!.rules.length) groups.push({ agents: [], rules: [] });
      groups.at(-1)!.agents.push(value.toLowerCase());
    } else groups.at(-1)?.rules.push({ allow: key === "allow", path: value });
  }
  const ours = groups.filter((g) => g.agents.some((a) => a.startsWith("vireo")));
  const fits = (rule: string): boolean => {
    // Matched piece by piece rather than as a pattern, so a hostile file can't make this slow.
    const end = rule.endsWith("$");
    const parts = (end ? rule.slice(0, -1) : rule).split("*");
    if (!path.startsWith(parts[0]!)) return false;
    let at = parts[0]!.length;
    for (const [i, p] of parts.slice(1).entries()) {
      const found = end && i === parts.length - 2 ? (path.length - p.length >= at && path.endsWith(p) ? path.length - p.length : -1) : path.indexOf(p, at);
      if (found < 0) return false;
      at = found + p.length;
    }
    return !end || at === path.length;
  };
  const best = (ours.length ? ours : groups.filter((g) => g.agents.includes("*"))).flatMap((g) => g.rules).filter((x) => x.path && fits(x.path)).sort((a, b) => b.path.length - a.path.length || Number(b.allow) - Number(a.allow))[0];
  return best?.allow ?? true;
}

async function check(w: PriceWatchRow): Promise<void> {
  const now = new Date().toISOString();
  const failed = (why: string): void => void run("UPDATE price_watches SET error = ?, checked_at = ? WHERE id = ?", why, now, w.id);
  const robots = await fetchText(new URL("/robots.txt", w.url).toString());
  if (robots.ok && !robotsAllow(robots.text, `${new URL(w.url).pathname}${new URL(w.url).search}`)) return failed("This website asks robots not to read this page, so we don't.");
  const page = await fetchText(w.url);
  if (!page.ok) return failed(page.status ? `The page answered with error ${page.status}.` : page.error && /private|local|http/i.test(page.error) ? page.error : "The page could not be reached.");
  const found = readPrice(page.text);
  if (!found) return failed("No price found. The shop does not state it in a way that can be read safely.");
  const old = w.price;
  const changed = old === null || Math.abs(old - found.price) >= 0.005;
  tx(() => {
    run("UPDATE price_watches SET price = ?, currency = ?, error = NULL, checked_at = ? WHERE id = ?", found.price, found.currency, now, w.id);
    if (changed) run("INSERT INTO price_points (watch_id, price) VALUES (?,?)", w.id, found.price);
  });
  if (changed && old !== null) {
    const message = `${w.name}: price went ${found.price > old ? "up" : "down"} from ${old} to ${found.price} ${found.currency}`.trim();
    logActivity("marketing", message);
    emit("price.changed", message, { name: w.name, url: w.url, before: old, now: found.price, currency: found.currency });
  }
}
/** Read the prices that are a day old, a few at a time. */
export async function checkPrices(): Promise<void> {
  for (const w of all<PriceWatchRow>("SELECT * FROM price_watches WHERE checked_at IS NULL OR checked_at < ? ORDER BY checked_at LIMIT 10", new Date(Date.now() - 23 * 3600_000).toISOString())) await check(w);
}

function view(w: PriceWatchRow) {
  const mine = w.product_id ? get<{ name: string; price: number }>("SELECT name, price FROM products WHERE id = ?", w.product_id) : undefined;
  return { ...w, mine: mine ?? null, gap: mine && w.price ? Math.round(((mine.price - w.price) / w.price) * 1000) / 1000 : null, history: all("SELECT ts x, price FROM price_points WHERE watch_id = ? ORDER BY id DESC LIMIT 60", w.id).reverse() };
}
function validate(b: Body, old?: PriceWatchRow) {
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 120);
  if (!name) throw bad("Give it a name, such as the shop and the product");
  const url = webAddress(b.url ?? old?.url);
  if (get("SELECT id FROM price_watches WHERE url = ? AND id != ?", url, old?.id ?? 0)) throw bad("You already watch this page");
  const product = (b.product_id === undefined ? old?.product_id : Number(b.product_id)) || null;
  if (product && !get("SELECT id FROM products WHERE id = ?", product)) throw bad("That product no longer exists");
  return [name, url, product] as const;
}
const checks = rateLimit({ windowMs: 60_000, max: 20, name: "price checks" });

router.get("/price-watch", (req, res) => res.json({ watches: all<PriceWatchRow>("SELECT * FROM price_watches ORDER BY name").map(view), products: all("SELECT id, name, price FROM products WHERE active = 1 ORDER BY name") }));
router.post("/price-watch", checks, wrap(async (req, res) => {
  if (count("SELECT COUNT(*) n FROM price_watches") >= MAX) throw new HttpError(409, `You can watch ${MAX} pages. Remove one first.`);
  const id = Number(run("INSERT INTO price_watches (name, url, product_id) VALUES (?,?,?)", ...validate(req.body ?? {})).lastInsertRowid);
  await check(find(id));
  res.status(201).json(view(find(id)));
}));
router.put("/price-watch/:id", wrap((req, res) => {
  const old = find(idParam(req));
  const v = validate(req.body ?? {}, old);
  tx(() => {
    run("UPDATE price_watches SET name = ?, url = ?, product_id = ? WHERE id = ?", ...v, old.id);
    // Another page is another history.
    if (v[1] !== old.url) {
      run("UPDATE price_watches SET price = NULL, error = NULL, checked_at = NULL WHERE id = ?", old.id);
      run("DELETE FROM price_points WHERE watch_id = ?", old.id);
    }
  });
  res.json(view(find(old.id)));
}));
router.post("/price-watch/:id/check", checks, wrap(async (req, res) => {
  const w = find(idParam(req));
  await check(w);
  res.json(view(find(w.id)));
}));
router.delete("/price-watch/:id", wrap((req, res) => {
  run("DELETE FROM price_watches WHERE id = ?", find(idParam(req)).id);
  res.status(204).end();
}));
