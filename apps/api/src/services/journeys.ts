// Journeys: people join when they match an audience, get one step after another,
// and leave as soon as they do what the journey was for.
import { all, get, run, tx } from "@vireo/db";
import type { AudienceRow, JourneyRow, JourneyStep, ProfileRow } from "@vireo/db";
import { matchesAudience } from "@vireo/core";
import type { Attributes } from "@vireo/core";
import { enrich, idsOf, profileOf } from "@vireo/engine";
import type { MessageDecision } from "@vireo/engine";
import { emit } from "./webhooks.ts";
import { randomToken } from "./crypto.ts";
import { config } from "../config.ts";

const DAY = 86400000;
/** A message waits this long for someone to visit the website, then the journey goes on without it. */
const PATIENCE = 14;
interface Member { journey_id: number; member: string; step: number; due_at: string; status: string; joined_at: string }
const now = (): string => new Date().toISOString();
const inDays = (d: number): string => new Date(Date.now() + d * DAY).toISOString();

export const memberOf = (userId: string): string => { const p = profileOf(userId); return p ? `p${p.id}` : `v${userId}`; };
const idsFor = (member: string): string[] => (member[0] === "p" ? idsOf(Number(member.slice(1))) : [member.slice(1)]);
const live = (): JourneyRow[] => all<JourneyRow>("SELECT * FROM journeys WHERE status = 'live' AND (starts_at IS NULL OR starts_at <= ?) AND (ends_at IS NULL OR ends_at > ?) ORDER BY id", now(), now());
const audienceOf = (j: JourneyRow): AudienceRow | undefined => (j.audience_id ? get<AudienceRow>("SELECT * FROM audiences WHERE id = ?", j.audience_id) : undefined);

/** Join once. Someone who finished or left does not start again. */
function join(j: JourneyRow, member: string): void {
  const first = j.steps[0];
  if (first) run("INSERT OR IGNORE INTO journey_members (journey_id, member, step, due_at) VALUES (?,?,0,?)", j.id, member, inDays(first.wait_days));
}
function next(j: JourneyRow, m: Member): void {
  const step = j.steps[m.step + 1];
  run("UPDATE journey_members SET step = ?, due_at = ?, status = ? WHERE journey_id = ? AND member = ?", m.step + 1, step ? inDays(step.wait_days) : now(), step ? "active" : "done", j.id, m.member);
}
const touch = (j: JourneyRow, step: JourneyStep, member: string): string => {
  const token = randomToken(12);
  run("INSERT INTO journey_touches (token, journey_id, step_id, member) VALUES (?,?,?,?)", token, j.id, step.id, member);
  return token;
};
/** Did they already do it, after joining? */
function reached(j: JourneyRow, m: Member): boolean {
  if (!j.exit_event) return false;
  const ids = idsFor(m.member);
  return ids.length > 0 && !!get(`SELECT 1 FROM events WHERE type = 'event' AND name = ? AND ts >= ? AND user_id IN (${ids.map(() => "?").join(",")}) LIMIT 1`, j.exit_event, m.joined_at, ...ids);
}
const leave = (j: JourneyRow, m: Member): void => void run("UPDATE journey_members SET status = 'exited' WHERE journey_id = ? AND member = ?", j.id, m.member);

export const publicUrl = (): string => config.site.publicUrl.replace(/\/$/, "") || `http://localhost:${config.port}`;
/** A known customer who did not opt out. */
const reachable = (member: string): ProfileRow | undefined => {
  const p = member[0] === "p" ? get<ProfileRow>("SELECT * FROM profiles WHERE id = ?", Number(member.slice(1))) : undefined;
  return p && p.traits.unsubscribed !== "true" ? p : undefined;
};

/** Runs every minute: new members, emails and webhooks that are due, and messages nobody came to see. */
export function runJourneys(): void {
  run("UPDATE journeys SET status = 'completed' WHERE status = 'live' AND ends_at IS NOT NULL AND ends_at <= ?", now());
  const out: { type: string; message: string; data: Record<string, unknown> }[] = [];
  for (const j of live()) {
    const audience = audienceOf(j);
    if (j.audience_id && !audience) continue;
    tx(() => {
      // Unknown visitors join when they open the website.
      for (const p of all<ProfileRow>("SELECT * FROM profiles WHERE NOT EXISTS (SELECT 1 FROM journey_members m WHERE m.journey_id = ? AND m.member = 'p' || profiles.id)", j.id)) {
        if (matchesAudience(audience, enrich(idsOf(p.id)[0] ?? "", p.traits))) join(j, `p${p.id}`);
      }
      for (const m of all<Member>("SELECT * FROM journey_members WHERE journey_id = ? AND status = 'active' AND due_at <= ? LIMIT 2000", j.id, now())) {
        const step = j.steps[m.step];
        if (reached(j, m)) { leave(j, m); continue; }
        if (!step) { next(j, m); continue; }
        if (step.channel === "message") {
          if (Date.parse(m.due_at) < Date.now() - PATIENCE * DAY) next(j, m);
          continue;
        }
        const p = reachable(m.member);
        // Someone who can't be emailed skips this step but stays in the journey.
        if (step.channel === "email" && p) {
          const token = touch(j, step, m.member);
          const fill = (s: string): string => s.replaceAll("{name}", p.name);
          out.push({ type: "journey.email", message: `Email "${step.name}" is due for ${p.name}`, data: { journey: j.name, step: step.name, email: p.email, name: p.name, subject: fill(step.headline), body: fill(step.body), button: step.button, link: `${publicUrl()}/api/e/${token}`, unsubscribe_link: `${publicUrl()}/unsubscribe#${token}` } });
        } else if (step.channel === "webhook") {
          touch(j, step, m.member);
          out.push({ type: "journey.step", message: `Step "${step.name}" is due`, data: { journey: j.name, step: step.name, headline: step.headline, body: step.body, customer: p ? { name: p.name, email: p.email } : { visitor: m.member.slice(1) } } });
        }
        next(j, m);
      }
    });
  }
  for (const o of out) emit(o.type, o.message, o.data);
}

/** Journey messages for this visitor right now. Unknown visitors join here. */
export function journeyMessages(userId: string, attrs: Attributes): Record<string, MessageDecision> {
  const out: Record<string, MessageDecision> = {};
  const list = live();
  if (!list.length) return out;
  const member = memberOf(userId);
  for (const j of list) {
    let m = get<Member>("SELECT * FROM journey_members WHERE journey_id = ? AND member = ?", j.id, member);
    if (!m) {
      const audience = audienceOf(j);
      if ((j.audience_id && !audience) || !matchesAudience(audience, attrs)) continue;
      join(j, member);
      m = get<Member>("SELECT * FROM journey_members WHERE journey_id = ? AND member = ?", j.id, member);
    }
    const step = m && j.steps[m.step];
    if (!m || !step || m.status !== "active" || step.channel !== "message" || m.due_at > now() || reached(j, m)) continue;
    out[`journey_${j.id}_${step.id}`] = {
      kind: step.style === "bar" ? "bar" : "popup", trigger: "delay", held: false,
      settings: { headline: step.headline, body: step.body, button: step.button, url: step.url, delay: 2, every_days: 0, position: step.style === "middle" ? "middle" : "side" },
    };
  }
  return out;
}

/** The browser showed a journey message, or someone clicked it. */
export function journeyEvent(userId: string, event: string, key: string): void {
  const [, id, stepId] = /^journey_(\d+)_([a-z0-9]+)$/.exec(key) ?? [];
  const j = id ? get<JourneyRow>("SELECT * FROM journeys WHERE id = ?", Number(id)) : undefined;
  if (!j) return;
  const member = memberOf(userId);
  if (event === "message_click") return void run("UPDATE journey_touches SET clicked_at = ? WHERE journey_id = ? AND step_id = ? AND member = ? AND clicked_at IS NULL", now(), j.id, stepId!, member);
  const m = get<Member>("SELECT * FROM journey_members WHERE journey_id = ? AND member = ?", j.id, member);
  const step = m && j.steps[m.step];
  // Only the step they are on moves them forward, so a repeated call changes nothing.
  if (event !== "message_shown" || m?.status !== "active" || step?.id !== stepId || step.channel !== "message") return;
  touch(j, step, member);
  next(j, m);
}
/** Called for everything a visitor does: the journey ends for them when they reach its goal. */
export function journeyGoal(userId: string, event: string): void {
  run(`UPDATE journey_members SET status = 'exited' WHERE status = 'active' AND member = ? AND journey_id IN (SELECT id FROM journeys WHERE exit_event = ?)`, memberOf(userId), event);
}
