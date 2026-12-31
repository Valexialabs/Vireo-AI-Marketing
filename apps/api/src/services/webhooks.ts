// Outgoing webhooks: notify Slack or any HTTPS endpoint when things happen in
// the workspace. JSON deliveries are signed with HMAC-SHA256 so receivers can
// verify they came from Vireo. Failed deliveries are retried with backoff.
import { createHmac, randomBytes } from "node:crypto";
import { all, get, run, bus } from "@vireo/db";
import type { ActivityEvent, WebhookRow } from "@vireo/db";
import { assertPublic } from "@vireo/ai";
import type { AgentRun, Finding } from "@vireo/ai";
import { config } from "../config.ts";
import { HttpError } from "../lib/http.ts";

export interface EventType {
  id: string;
  label: string;
}

/** Event types a webhook can subscribe to. Activity kinds map to "<kind>.activity". */
export const EVENT_TYPES: readonly EventType[] = [
  { id: "*", label: "Everything" },
  { id: "agent.critical", label: "Agent found a critical problem" },
  { id: "agent.run", label: "Agent run finished" },
  { id: "review.activity", label: "Agent draft approved or rejected" },
  { id: "alert.activity", label: "Metric alerts" },
  { id: "journey.email", label: "A journey email is due (your email service can send it)" },
  { id: "journey.step", label: "A journey reached a webhook step" },
  { id: "form.entry", label: "Someone filled in a form or survey" },
  { id: "order.problem", label: "The courier could not deliver an order (with the phone number)" },
  { id: "message.entry", label: "Someone signed up in a pop-up or spun the wheel" },
  { id: "return.requested", label: "A customer asked for a return" },
  { id: "return.done", label: "A return is finished (with the store credit code)" },
  { id: "social.due", label: "A social post is due" },
  { id: "price.changed", label: "A competitor changed a price" },
  { id: "marketing.activity", label: "Links, reviews and other marketing tools" },
  { id: "commerce.activity", label: "Orders, quotes and products" },
  { id: "automation.activity", label: "Workflows and automations" },
  { id: "experiment.activity", label: "Experiment changes" },
  { id: "flag.activity", label: "Feature flag changes" },
  { id: "content.activity", label: "Content changes" },
  { id: "personalization.activity", label: "Campaign changes" },
  { id: "settings.activity", label: "Settings changes" },
  { id: "access.activity", label: "User and permission changes" },
  { id: "security.activity", label: "Sign-ins and refused sign-ins" },
];

export interface WebhookPayload {
  id: string;
  type: string;
  message: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: Record<string, any>;
  created_at: string;
}

export interface DeliveryResult {
  ok: boolean;
  status: number | null;
  error: string | null;
  retrying?: boolean;
}

export const newSecret = (): string => `whsec_${randomBytes(18).toString("hex")}`;

export async function validateWebhookUrl(url: string): Promise<string> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error("Enter a valid URL");
  }
  if (config.isProduction) {
    if (u.protocol !== "https:") throw new Error("Webhook URLs must use https in production");
    await assertPublic(u.toString()); // no internal network targets (SSRF)
  } else if (!["http:", "https:"].includes(u.protocol)) throw new Error("Webhook URLs must be http(s)");
  return u.toString();
}

const subscribed = (hook: WebhookRow, type: string): boolean => hook.events.includes("*") || hook.events.includes(type);

function slackText(type: string, payload: WebhookPayload): string {
  const d = payload.data || {};
  if (type === "agent.critical")
    return `:rotating_light: *${d.agentName}* found ${d.findings.length} critical issue(s):\n${(d.findings as Finding[]).map((f) => `• *${f.title}* - ${f.recommendation}`).join("\n")}`;
  if (type === "agent.run") return `:robot_face: *${d.agentName}* finished: ${d.summary}`;
  return `*Vireo* · ${payload.message || type}`;
}

async function deliver(hook: WebhookRow, type: string, payload: WebhookPayload, attempt = 1): Promise<DeliveryResult> {
  const body = hook.format === "slack" ? JSON.stringify({ text: slackText(type, payload) }) : JSON.stringify(payload);
  const ts = Math.floor(Date.now() / 1000);
  const headers: Record<string, string> = { "content-type": "application/json", "user-agent": "Vireo-Webhooks/1.0", "x-vireo-event": type, "x-vireo-delivery": payload.id };
  if (hook.format !== "slack") {
    headers["x-vireo-timestamp"] = String(ts);
    headers["x-vireo-signature"] = `sha256=${createHmac("sha256", hook.secret).update(`${ts}.${body}`).digest("hex")}`;
  }
  const started = Date.now();
  let status: number | null = null;
  let error: string | null = null;
  try {
    if (config.isProduction) await assertPublic(hook.url);
    const res = await fetch(hook.url, { method: "POST", headers, body, redirect: "error", signal: AbortSignal.timeout(8000) });
    status = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const ok = !error;
  if (!ok && attempt < 3) {
    setTimeout(() => void deliver(hook, type, payload, attempt + 1), 2 ** attempt * 1000).unref();
    return { ok, status, error, retrying: true };
  }
  run("INSERT INTO webhook_deliveries (webhook_id, event, status, ok, attempts, error, duration_ms) VALUES (?,?,?,?,?,?,?)", hook.id, type, status, ok ? 1 : 0, attempt, error, Date.now() - started);
  return { ok, status, error };
}

/** Send an event to every enabled webhook subscribed to it. Returns how many hooks it went to. */
export function emit(type: string, message: string, data: WebhookPayload["data"] = {}): number {
  const hooks = all<WebhookRow>("SELECT * FROM webhooks WHERE enabled = 1").filter((h) => subscribed(h, type));
  const payload: WebhookPayload = { id: `evt_${randomBytes(8).toString("hex")}`, type, message, data, created_at: new Date().toISOString() };
  for (const h of hooks) deliver(h, type, payload).catch((e: Error) => console.error("Webhook delivery failed:", e.message));
  return hooks.length;
}

export async function sendTest(id: number): Promise<DeliveryResult> {
  const hook = get<WebhookRow>("SELECT * FROM webhooks WHERE id = ?", Number(id));
  if (!hook) throw new HttpError(404, "Webhook not found");
  return deliver(hook, "test", { id: `evt_test_${Date.now()}`, type: "test", message: "Test event from Vireo. Your webhook is working.", data: {}, created_at: new Date().toISOString() });
}

const lastCritical = new Map<string, { sig: string; at: number }>();

/** Subscribe to the internal event bus. */
export function startWebhooks(): void {
  bus.on("activity", (a: ActivityEvent) => {
    if (a.kind === "webhook") return; // don't notify about webhook config changes in a loop
    emit(`${a.kind}.activity`, a.message, { kind: a.kind, ...((a.data as object | null) || {}) });
  });
  bus.on("agent.run", (r: AgentRun) => {
    const findings = (r.report.findings || []).filter((f) => f.severity === "critical");
    const data = { runId: r.id, agentId: r.agent_id, agentName: r.agentName, trigger: r.trigger, source: r.source, summary: r.report.summary, findings: r.report.findings, actions: r.actions };
    emit("agent.run", `${r.agentName} finished: ${r.report.summary}`, data);
    // Alert on critical findings, but don't repeat the same alert within 24 hours.
    const sig = findings.map((f) => f.title).sort().join("|");
    const last = lastCritical.get(r.agent_id);
    if (findings.length && !(last && last.sig === sig && Date.now() - last.at < 86400_000)) {
      lastCritical.set(r.agent_id, { sig, at: Date.now() });
      emit("agent.critical", `${r.agentName} found ${findings.length} critical issue(s)`, { ...data, findings });
    }
  });
}
