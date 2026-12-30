// k6 load test for the hot path: SDK decisions and event tracking, plus health.
//   docker run --rm -i -e BASE_URL=https://your-domain grafana/k6:latest run - < deploy/load/k6-smoke.js
// Settings (environment variables):
//   BASE_URL  target, default http://localhost:4600
//   VUS       peak virtual users, default 20
//   RAMP      ramp-up time, default 30s
//   HOLD      time at peak, default 1m
//   P95_MS    fail if p95 latency is above this, default 500
// Rate limits: one machine sends all traffic from one IP. Above ~10 users, set
// VIREO_RATE_LIMIT_SDK on the target (e.g. 10000) or requests will get 429.
// Note: each virtual user sends a decide and a track every second, which adds rows
// to the events table. Run it against staging, or reset the data afterwards.
import http from "k6/http";
import { check, sleep } from "k6";

const BASE = __ENV.BASE_URL || "http://localhost:4600";
const VUS = Number(__ENV.VUS || 20);

export const options = {
  stages: [
    { duration: __ENV.RAMP || "30s", target: VUS },
    { duration: __ENV.HOLD || "1m", target: VUS },
    { duration: "15s", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: [`p(95)<${Number(__ENV.P95_MS || 500)}`],
  },
};

export function setup() {
  const r = http.get(`${BASE}/api/sdk/key`);
  check(r, { "got SDK key": (res) => res.status === 200 });
  return { sdkKey: r.json("sdkKey") };
}

const DEVICES = ["desktop", "mobile", "tablet"];
const COUNTRIES = ["US", "GB", "DE", "IN"];
const PLANS = ["free", "pro", "enterprise"];

export default function (data) {
  const userId = `k6-${__VU}-${__ITER % 50}`;
  const attributes = { device: DEVICES[__VU % 3], country: COUNTRIES[__VU % 4], plan: PLANS[__ITER % 3] };
  const headers = { "content-type": "application/json" };

  const d = http.post(`${BASE}/api/sdk/decide`, JSON.stringify({ sdkKey: data.sdkKey, userId, attributes }), { headers, tags: { name: "decide" } });
  check(d, { "decide 200": (res) => res.status === 200 });

  const event = Math.random() < 0.1 ? "purchase" : "cta_click";
  const t = http.post(`${BASE}/api/sdk/track`, JSON.stringify({ sdkKey: data.sdkKey, userId, event, value: event === "purchase" ? 49 : undefined }), { headers, tags: { name: "track" } });
  check(t, { "track 200": (res) => res.status === 200 });

  if (__ITER % 20 === 0) check(http.get(`${BASE}/api/health`, { tags: { name: "health" } }), { "health 200": (res) => res.status === 200 });
  sleep(1);
}
