// Customer data: one profile per customer, built from every visitor id they use.
import express from "express";
import { all, get, logActivity, run, tx } from "@vireo/db";
import type { AudienceRow, EventRow, ProfileRow } from "@vireo/db";
import { behaviour, computedTraits, idsOf, profileOf, standing } from "@vireo/engine";
import { matchesAudience } from "@vireo/core";
import { bad, idParam, notFound, queryString, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { EMAIL_RE } from "../services/accounts.ts";

export const router = express.Router();

const marks = (n: number): string => Array(n).fill("?").join(",");
const find = (id: number): ProfileRow => {
  const p = get<ProfileRow>("SELECT * FROM profiles WHERE id = ?", id);
  if (!p) throw notFound("Customer");
  return p;
};

/** Everything known about a set of visitor ids. */
function view(ids: string[], profile: ProfileRow | null) {
  const inIds = `user_id IN (${marks(ids.length)})`;
  const events = ids.length ? all<EventRow>(`SELECT * FROM events WHERE ${inIds} ORDER BY ts DESC LIMIT 400`, ...ids) : [];
  const range = ids.length ? get<{ first: string | null; last: string | null; n: number }>(`SELECT MIN(ts) first, MAX(ts) last, COUNT(*) n FROM events WHERE ${inIds}`, ...ids) : undefined;
  const latest = events.find((e) => e.attributes && Object.keys(e.attributes).length > 1)?.attributes ?? events[0]?.attributes ?? {};
  // The same attributes the website uses, so the audiences listed here are the ones this customer really gets.
  const attributes = profile ? { ...latest, ...behaviour(ids), ...computedTraits(ids), ...profile.traits } : { ...latest, ...behaviour(ids) };
  return {
    profile,
    ids,
    attributes,
    computed: computedTraits(ids),
    audiences: all<AudienceRow>("SELECT * FROM audiences ORDER BY name").filter((a) => matchesAudience(a, attributes)).map((a) => ({ id: a.id, name: a.name })),
    standing: standing(ids),
    reachable: profile ? (profile.traits.unsubscribed === "true" ? "unsubscribed" : "email") : "unknown",
    emails: profile
      ? all(
          `SELECT e.name, r.clicked_at, COALESCE(e.ready_at, e.created_at) at FROM email_recipients r JOIN email_campaigns e ON e.id = r.email_id WHERE r.profile_id = ?
           UNION ALL SELECT j.name || ': ' || json_extract(s.value, '$.name'), t.clicked_at, t.sent_at FROM journey_touches t JOIN journeys j ON j.id = t.journey_id, json_each(j.steps) s
           WHERE t.member = ? AND json_extract(s.value, '$.id') = t.step_id AND json_extract(s.value, '$.channel') = 'email' ORDER BY at DESC LIMIT 50`, profile.id, `p${profile.id}`)
      : [],
    firstSeen: range?.first ?? null,
    lastSeen: range?.last ?? null,
    eventCount: range?.n ?? 0,
    events,
  };
}

router.get(
  "/profiles",
  wrap((req, res) => {
    const q = `%${(queryString(req.query.q) ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`;
    res.json({
      total: get<{ n: number }>("SELECT COUNT(*) n FROM profiles")!.n,
      profiles: all<ProfileRow>("SELECT * FROM profiles WHERE name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' ORDER BY name LIMIT 200", q, q).map((p) => {
        const ids = idsOf(p.id);
        const last = ids.length ? get<{ t: string | null }>(`SELECT MAX(ts) t FROM events WHERE user_id IN (${marks(ids.length)})`, ...ids)!.t : null;
        return { ...p, ids, lastSeen: last, computed: computedTraits(ids) };
      }),
    });
  }),
);

/** Visitors nobody has named yet, busiest first. */
router.get(
  "/profiles/visitors",
  wrap((req, res) => {
    const q = `%${(queryString(req.query.q) ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`;
    res.json(
      all(
        `SELECT user_id, COUNT(*) AS events, MAX(ts) AS last_seen,
                COALESCE(SUM(CASE WHEN type = 'event' AND name = 'purchase' THEN value END), 0) AS spent
         FROM events WHERE user_id LIKE ? ESCAPE '\\' AND user_id NOT IN (SELECT user_id FROM profile_ids)
         GROUP BY user_id ORDER BY spent DESC, events DESC LIMIT 50`,
        q,
      ),
    );
  }),
);
router.get(
  "/profiles/visitors/:userId",
  wrap((req, res) => {
    const userId = String(req.params.userId);
    const p = profileOf(userId);
    const v = p ? view(idsOf(p.id), p) : view([userId], null);
    if (!p && !v.eventCount) throw notFound("Visitor");
    res.json(v);
  }),
);
router.get("/profiles/:id", wrap((req, res) => { const p = find(idParam(req)); res.json(view(idsOf(p.id), p)); }));

function validate(b: Body, old?: ProfileRow) {
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 120);
  const email = String(b.email ?? old?.email ?? "").trim().toLowerCase();
  if (!name) throw bad("Enter the customer's name");
  if (!EMAIL_RE.test(email) || email.length > 254) throw bad("Enter a valid email address");
  if (get("SELECT id FROM profiles WHERE email = ? AND id != ?", email, old?.id ?? 0)) throw bad(`${email} already has a profile`);
  const input: unknown = b.traits ?? old?.traits ?? {};
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw bad("Traits must be name and value pairs");
  const traits: Record<string, string> = {};
  for (const [k, v] of Object.entries(input)) {
    const key = k.trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(key)) throw bad(`"${k}" is not a valid trait name. Use letters, numbers and _.`);
    if (String(v).trim()) traits[key] = String(v).trim().slice(0, 200);
  }
  return { name, email, traits: JSON.stringify(traits) };
}
/** Attach visitor ids. An id belongs to one person, so it moves if someone else had it. */
function link(profileId: number, ids: unknown): void {
  if (!Array.isArray(ids)) return;
  for (const raw of ids) {
    const id = String(raw).trim();
    if (!id || id.length > 128) throw bad("Enter a visitor id of up to 128 characters");
    run("INSERT INTO profile_ids (user_id, profile_id) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET profile_id = excluded.profile_id", id, profileId);
  }
}

router.post(
  "/profiles",
  wrap((req, res) => {
    const p = validate(req.body ?? {});
    const id = tx(() => {
      const id = Number(run("INSERT INTO profiles (name, email, traits) VALUES (?,?,?)", p.name, p.email, p.traits).lastInsertRowid);
      link(id, req.body?.ids);
      return id;
    });
    logActivity("customer", `Customer profile #${id} created`);
    res.status(201).json(view(idsOf(id), find(id)));
  }),
);
router.put(
  "/profiles/:id",
  wrap((req, res) => {
    const old = find(idParam(req));
    const p = validate(req.body ?? {}, old);
    run("UPDATE profiles SET name=?, email=?, traits=? WHERE id=?", p.name, p.email, p.traits, old.id);
    logActivity("customer", `Customer profile #${old.id} updated`);
    res.json(view(idsOf(old.id), find(old.id)));
  }),
);
router.post(
  "/profiles/:id/ids",
  wrap((req, res) => {
    const p = find(idParam(req));
    link(p.id, [req.body?.userId ?? ""]);
    res.json(view(idsOf(p.id), p));
  }),
);
router.delete(
  "/profiles/:id/ids/:userId",
  wrap((req, res) => {
    const p = find(idParam(req));
    run("DELETE FROM profile_ids WHERE profile_id = ? AND user_id = ?", p.id, String(req.params.userId));
    res.json(view(idsOf(p.id), p));
  }),
);
/** The marketing list: on or off. The person can also leave it from any email. */
router.post(
  "/profiles/:id/subscription",
  wrap((req, res) => {
    const p = find(idParam(req));
    const { unsubscribed: _, ...traits } = p.traits;
    run("UPDATE profiles SET traits = ? WHERE id = ?", JSON.stringify(req.body?.on ? traits : { ...traits, unsubscribed: "true" }), p.id);
    logActivity("customer", `Customer profile #${p.id} ${req.body?.on ? "added to" : "taken off"} the marketing list`);
    res.json(view(idsOf(p.id), find(p.id)));
  }),
);
router.delete(
  "/profiles/:id",
  wrap((req, res) => {
    const p = find(idParam(req));
    // Their orders stay in the delivery numbers, without saying whose they were.
    run("UPDATE return_requests SET note = '' WHERE order_id IN (SELECT id FROM shop_orders WHERE email = ?)", p.email);
    run("UPDATE shop_orders SET name = '', email = '', phone = '' WHERE email = ?", p.email);
    run("DELETE FROM message_entries WHERE email = ?", p.email);
    run("DELETE FROM visitor_contacts WHERE email = ?", p.email);
    run("DELETE FROM cart_followups WHERE who = ?", `p${p.id}`);
    run("DELETE FROM profiles WHERE id = ?", p.id);
    logActivity("customer", `Customer profile #${p.id} deleted`);
    res.status(204).end();
  }),
);
