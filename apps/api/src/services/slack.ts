// The marketing agent in Slack: people mention it, it answers in the thread.
// Slack signs every message, so nobody else can ask questions through this address.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { deleteSetting, getSetting, logActivity, setSetting } from "@vireo/db";
import { runAgent } from "@vireo/ai";
import type { AgentRun } from "@vireo/ai";
import { HttpError, bad } from "../lib/http.ts";
import { decrypt, encrypt } from "./crypto.ts";
import { isModuleOn } from "./permissions.ts";

const API = process.env.VIREO_SLACK_API_URL || "https://slack.com/api";
const secret = (key: string): string => decrypt(getSetting(`slack.${key}`) ?? "", `slack-${key}`) ?? "";
export const slackStatus = () => ({ connected: !!getSetting("slack.token"), team: getSetting("slack.team") ?? "" });

interface SlackReply { ok: boolean; error?: string; team?: string }
async function slack(method: string, token: string, body: Record<string, unknown> = {}): Promise<SlackReply> {
  try {
    const r = await fetch(`${API}/${method}`, { method: "POST", headers: { "content-type": "application/json; charset=utf-8", authorization: `Bearer ${token}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(10_000) });
    return (await r.json()) as SlackReply;
  } catch {
    return { ok: false, error: "no answer from Slack" };
  }
}

export async function connectSlack(b: Record<string, unknown>): Promise<void> {
  const token = String(b.token ?? "").trim();
  const signing = String(b.signingSecret ?? "").trim();
  if (!/^xoxb-[\w-]{10,300}$/.test(token)) throw bad('The bot token starts with "xoxb-". You find it in Slack under OAuth & Permissions.');
  if (!/^[a-f0-9]{16,128}$/i.test(signing)) throw bad("The signing secret is a row of letters and digits. You find it in Slack under Basic Information.");
  const check = await slack("auth.test", token);
  if (!check.ok) throw new HttpError(400, `Slack did not accept this token (${check.error ?? "unknown error"}).`);
  setSetting("slack.token", encrypt(token, "slack-token"));
  setSetting("slack.secret", encrypt(signing, "slack-secret"));
  setSetting("slack.team", String(check.team ?? "Slack").slice(0, 100));
  logActivity("access", "Slack connected to the marketing agent");
}
export function disconnectSlack(): void {
  for (const k of ["token", "secret", "team"]) deleteSetting(`slack.${k}`);
  logActivity("access", "Slack disconnected");
}

/** Slack's signature: a hash of the time and the exact body, at most five minutes old. */
export function signedBySlack(body: Buffer, time: string, signature: string, key: string): boolean {
  if (!key || !/^\d+$/.test(time) || Math.abs(Date.now() / 1000 - Number(time)) > 300) return false;
  const want = Buffer.from(`v0=${createHmac("sha256", key).update(`v0:${time}:`).update(body).digest("hex")}`);
  const got = Buffer.from(signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Slack reads < > & as markup, so <!channel> in a report would call everyone. */
const safe = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const ICON = { critical: ":red_circle:", warning: ":large_yellow_circle:", good: ":large_green_circle:", info: ":small_blue_diamond:" } as const;
const answer = (r: AgentRun): string => [safe(r.report.summary), ...r.report.findings.slice(0, 5).map((f) => `${ICON[f.severity]} *${safe(f.title)}* ${safe(f.detail)}`), ...(r.report.next_steps.length ? [`*Next:* ${safe(r.report.next_steps.slice(0, 3).join(" · "))}`] : [])].join("\n").slice(0, 3500);

const seen = new Set<string>();
let busy = 0;
interface SlackEvent { type?: string; text?: string; channel?: string; channel_type?: string; ts?: string; thread_ts?: string; bot_id?: string; subtype?: string }

/** POST /api/slack/events, with the body as raw bytes. */
export function slackEvents(req: Request, res: Response): void {
  const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
  if (!signedBySlack(body, req.get("x-slack-request-timestamp") ?? "", req.get("x-slack-signature") ?? "", secret("secret"))) {
    res.status(401).json({ error: "This request was not signed by Slack" });
    return;
  }
  let m: { type?: string; challenge?: string; event_id?: string; event?: SlackEvent };
  try {
    m = JSON.parse(body.toString("utf8")) as typeof m;
  } catch {
    res.status(400).json({ error: "Not valid JSON" });
    return;
  }
  if (m.type === "url_verification") {
    res.json({ challenge: String(m.challenge ?? "") });
    return;
  }
  res.json({ ok: true }); // Slack waits three seconds at most; the answer follows as a message
  const e = m.event;
  if (!e?.channel || e.bot_id || e.subtype || !(e.type === "app_mention" || (e.type === "message" && e.channel_type === "im")) || !isModuleOn("apps") || !isModuleOn("agents")) return;
  // Slack sends a message again when it thinks we missed it.
  const id = String(m.event_id ?? `${e.channel}:${e.ts}`);
  if (seen.has(id)) return;
  seen.add(id);
  if (seen.size > 1000) seen.delete(seen.values().next().value!);
  void reply(e).catch((err) => console.error("Slack answer failed:", err));
}
async function reply(e: SlackEvent): Promise<void> {
  const say = async (text: string): Promise<void> => {
    const r = await slack("chat.postMessage", secret("token"), { channel: e.channel, thread_ts: e.thread_ts ?? e.ts, text });
    if (!r.ok) console.error("Slack did not take the answer:", r.error);
  };
  const task = String(e.text ?? "").replace(/<@[^>]+>/g, "").trim();
  if (!task) return say("Ask me something, for example: What needs our attention this week?");
  if (busy >= 3) return say("I'm still working on other questions. Try again in a minute.");
  busy++;
  try {
    await say(answer(await runAgent("copilot", task, { allowWrites: false })));
  } catch (err) {
    console.error("Slack question failed:", err);
    await say("Something went wrong while I was looking. Please try again.");
  } finally {
    busy--;
  }
}
