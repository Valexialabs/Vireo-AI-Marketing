// Outgoing webhooks and Slack alerts.
import express from "express";
import { all, get, run, logActivity } from "@vireo/db";
import type { WebhookDeliveryRow, WebhookRow } from "@vireo/db";
import { wrap, bad, notFound, idParam } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { EVENT_TYPES, newSecret, validateWebhookUrl, sendTest } from "../services/webhooks.ts";

export const router = express.Router();
const publicHook = (h: WebhookRow | undefined) => h && { ...h, enabled: !!h.enabled, secret: `${h.secret.slice(0, 10)}…`, deliveries: all<WebhookDeliveryRow>("SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY id DESC LIMIT 5", h.id) };

async function validate(b: Body, existing: Partial<WebhookRow> = {}) {
  const v: Body = { ...existing, ...b };
  if (!String(v.name || "").trim()) throw bad("Give the webhook a name");
  const events = (Array.isArray(v.events) ? v.events : ["*"]).filter((e: unknown) => EVENT_TYPES.some((t) => t.id === e));
  if (!events.length) throw bad("Pick at least one event");
  try {
    return { name: String(v.name).trim().slice(0, 100), url: await validateWebhookUrl(String(v.url || "")), format: v.format === "slack" ? "slack" : "json", events, enabled: v.enabled === false || v.enabled === 0 ? 0 : 1 };
  } catch (e) {
    throw bad(e instanceof Error ? e.message : String(e));
  }
}

router.get("/webhooks", (req, res) => res.json({ events: EVENT_TYPES, webhooks: all<WebhookRow>("SELECT * FROM webhooks ORDER BY id DESC").map(publicHook) }));

router.post("/webhooks", wrap(async (req, res) => {
  const w = await validate(req.body);
  const secret = newSecret();
  const r = run("INSERT INTO webhooks (name, url, format, events, secret, enabled) VALUES (?,?,?,?,?,?)", w.name, w.url, w.format, JSON.stringify(w.events), secret, w.enabled);
  logActivity("webhook", `Webhook "${w.name}" added`);
  // The full signing secret is shown once, at creation.
  res.status(201).json({ ...publicHook(get<WebhookRow>("SELECT * FROM webhooks WHERE id = ?", r.lastInsertRowid)), signingSecret: secret });
}));

router.put("/webhooks/:id", wrap(async (req, res) => {
  const existing = get<WebhookRow>("SELECT * FROM webhooks WHERE id = ?", idParam(req));
  if (!existing) throw notFound("Webhook");
  const w = await validate(req.body, existing);
  run("UPDATE webhooks SET name=?, url=?, format=?, events=?, enabled=? WHERE id=?", w.name, w.url, w.format, JSON.stringify(w.events), w.enabled, existing.id);
  res.json(publicHook(get<WebhookRow>("SELECT * FROM webhooks WHERE id = ?", existing.id)));
}));

router.post("/webhooks/:id/test", wrap(async (req, res) => res.json(await sendTest(idParam(req)))));

router.delete("/webhooks/:id", (req, res) => {
  const h = get<WebhookRow>("SELECT * FROM webhooks WHERE id = ?", idParam(req));
  if (h) {
    run("DELETE FROM webhooks WHERE id = ?", h.id);
    logActivity("webhook", `Webhook "${h.name}" deleted`);
  }
  res.status(204).end();
});
