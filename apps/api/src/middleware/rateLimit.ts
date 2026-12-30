// In-memory fixed-window rate limiter, keyed by client IP. Good for a single
// instance; put a shared store (e.g. Redis) behind this interface to scale out.
import type { Request, RequestHandler } from "express";

export interface RateLimitOptions {
  windowMs: number;
  /** A function is read on every request, so an admin can change the limit live. */
  max: number | (() => number);
  /** Plural noun used in the error message, e.g. "sign-in attempts". */
  name?: string;
  key?: (req: Request) => string;
}

export function rateLimit({ windowMs, max: limit, name = "requests", key = (req) => req.ip ?? "unknown" }: RateLimitOptions): RequestHandler {
  const hits = new Map<string, { count: number; reset: number }>();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();

  return (req, res, next) => {
    const now = Date.now();
    const max = typeof limit === "function" ? limit() : limit;
    const k = key(req);
    let h = hits.get(k);
    if (!h || h.reset <= now) {
      h = { count: 0, reset: now + windowMs };
      hits.set(k, h);
    }
    h.count++;
    res.set("RateLimit-Limit", String(max));
    res.set("RateLimit-Remaining", String(Math.max(0, max - h.count)));
    if (h.count > max) {
      res.set("Retry-After", String(Math.ceil((h.reset - now) / 1000)));
      res.status(429).json({ error: `Too many ${name}. Try again in ${Math.ceil((h.reset - now) / 1000)}s.` });
      return;
    }
    next();
  };
}
