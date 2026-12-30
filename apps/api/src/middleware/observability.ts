// Observability without extra dependencies:
//  - every request gets an X-Request-Id (kept if a proxy already set one);
//  - production writes one JSON log line per request (easy to ship to any log tool);
//  - /api/metrics serves Prometheus text: request counts, latency histogram, process stats.
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { config } from "../config.ts";

const BUCKETS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10];

/** key = `${method} ${route} ${statusClass}` */
const requests = new Map<string, number>();
/** key = `${method} ${route}` → bucket counts (cumulative at export), sum, count */
const latency = new Map<string, { buckets: number[]; sum: number; count: number }>();
let inFlight = 0;
const startedAt = Date.now();

/** Group paths so ids don't explode the metric count: /api/experiments/12 → /api/experiments/:id */
function routeOf(req: Request): string {
  const p = req.originalUrl.split("?")[0] ?? "/";
  if (!p.startsWith("/api/")) return p.startsWith("/assets/") ? "/assets/*" : p === "/sdk/vireo.js" ? p : "page";
  return p.replace(/\/\d+(?=\/|$)/g, "/:id").replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, "/:id");
}

const QUIET = new Set(["/api/health", "/api/ready", "/api/metrics"]);

export function observability(req: Request, res: Response, next: NextFunction): void {
  const incoming = req.get("x-request-id");
  const id = incoming && /^[\w.-]{1,100}$/.test(incoming) ? incoming : randomUUID();
  res.set("X-Request-Id", id);
  const t0 = process.hrtime.bigint();
  inFlight++;

  res.on("finish", () => {
    inFlight--;
    const seconds = Number(process.hrtime.bigint() - t0) / 1e9;
    const route = routeOf(req);
    const key = `${req.method} ${route}`;
    const rk = `${key} ${Math.floor(res.statusCode / 100)}xx`;
    requests.set(rk, (requests.get(rk) ?? 0) + 1);
    const h = latency.get(key) ?? { buckets: BUCKETS.map(() => 0), sum: 0, count: 0 };
    const idx = BUCKETS.findIndex((b) => seconds <= b);
    if (idx >= 0) h.buckets[idx]!++;
    h.sum += seconds;
    h.count++;
    latency.set(key, h);

    if (config.isProduction && !QUIET.has(route)) {
      process.stdout.write(
        JSON.stringify({ time: new Date().toISOString(), level: res.statusCode >= 500 ? "error" : "info", requestId: id, method: req.method, route, status: res.statusCode, ms: Math.round(seconds * 1000), ip: req.ip }) + "\n",
      );
    }
  });
  next();
}

const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

export function metricsText(): string {
  const out: string[] = [];
  out.push("# HELP vireo_http_requests_total HTTP requests by method, route and status class.", "# TYPE vireo_http_requests_total counter");
  for (const [k, n] of requests) {
    const [method, route, status] = k.split(" ");
    out.push(`vireo_http_requests_total{method="${method}",route="${esc(route ?? "")}",status="${status}"} ${n}`);
  }
  out.push("# HELP vireo_http_request_duration_seconds Request latency.", "# TYPE vireo_http_request_duration_seconds histogram");
  for (const [k, h] of latency) {
    const [method, route] = k.split(" ");
    const labels = `method="${method}",route="${esc(route ?? "")}"`;
    let cum = 0;
    BUCKETS.forEach((b, i) => {
      cum += h.buckets[i] ?? 0;
      out.push(`vireo_http_request_duration_seconds_bucket{${labels},le="${b}"} ${cum}`);
    });
    out.push(`vireo_http_request_duration_seconds_bucket{${labels},le="+Inf"} ${h.count}`);
    out.push(`vireo_http_request_duration_seconds_sum{${labels}} ${h.sum.toFixed(6)}`);
    out.push(`vireo_http_request_duration_seconds_count{${labels}} ${h.count}`);
  }
  const mem = process.memoryUsage();
  out.push(
    "# TYPE vireo_http_requests_in_flight gauge",
    `vireo_http_requests_in_flight ${inFlight}`,
    "# TYPE vireo_process_uptime_seconds gauge",
    `vireo_process_uptime_seconds ${((Date.now() - startedAt) / 1000).toFixed(0)}`,
    "# TYPE vireo_process_resident_memory_bytes gauge",
    `vireo_process_resident_memory_bytes ${mem.rss}`,
    "# TYPE vireo_process_heap_used_bytes gauge",
    `vireo_process_heap_used_bytes ${mem.heapUsed}`,
  );
  return out.join("\n") + "\n";
}

/**
 * /api/metrics. With VIREO_METRICS_TOKEN set, callers must send "Authorization: Bearer <token>".
 * Without it, metrics are open in development and switched off in production.
 */
export function metricsHandler(req: Request, res: Response): void {
  const token = config.metricsToken;
  if (token) {
    const got = Buffer.from(req.get("authorization") ?? "");
    const want = Buffer.from(`Bearer ${token}`);
    if (got.length !== want.length || !timingSafeEqual(got, want)) {
      res.status(401).json({ error: "Metrics token required" });
      return;
    }
  } else if (config.isProduction) {
    res.status(404).json({ error: "Not found" });
    return;
  }
  res.type("text/plain; version=0.0.4").send(metricsText());
}
