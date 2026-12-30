// Loyalty: points for orders, levels, rewards paid out as single-use promotion codes, and customers who bring friends.
import express from "express";
import { all, count, get, getSetting, logActivity, run, setSetting, tx } from "@vireo/db";
import type { ProfileRow, PromotionRow, RewardRow } from "@vireo/db";
import { HttpError, bad, idParam, notFound, queryString, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { usablePromo } from "../services/commerce.ts";
import { randomToken } from "../services/crypto.ts";
import { publicUrl } from "../services/journeys.ts";
import { cleanEmail, personByEmail } from "../services/people.ts";
import { isModuleOn } from "../services/permissions.ts";
import { pageLook, publicSends } from "./forms.ts";

export const router = express.Router();

interface Program { on: boolean; perUnit: number; startsOn: string; levels: { name: string; from: number }[]; referralPoints: number; friendCode: string }
const day = (): string => new Date().toISOString().slice(0, 10);
export function program(): Program {
  const base: Program = { on: false, perUnit: 1, startsOn: day(), levels: [{ name: "Member", from: 0 }, { name: "Silver", from: 500 }, { name: "Gold", from: 1500 }], referralPoints: 200, friendCode: "" };
  try {
    return { ...base, ...(JSON.parse(getSetting("loyalty") ?? "{}") as Partial<Program>) };
  } catch {
    return base;
  }
}
const whole = (v: unknown, label: string, min: number, max: number): number => {
  const n = v === "" || v == null ? NaN : Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} must be a whole number from ${min} to ${max.toLocaleString("en-US")}`);
  return n;
};
function cleanProgram(b: Body): Program {
  const old = program();
  const perUnit = Number(b.perUnit ?? old.perUnit);
  if (!Number.isFinite(perUnit) || perUnit <= 0 || perUnit > 1000) throw bad("Points per $1 must be more than 0");
  const startsOn = String(b.startsOn ?? old.startsOn);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn)) throw bad("Pick the first day that counts");
  const levels = (Array.isArray(b.levels) ? (b.levels as Body[]) : old.levels).slice(0, 8).map((l) => ({ name: String(l.name ?? "").trim().slice(0, 40), from: whole(l.from, "A level", 0, 10_000_000) })).filter((l) => l.name).sort((x, y) => x.from - y.from);
  if (!levels.length || levels[0]!.from !== 0) throw bad("The first level must start at 0 points");
  const friendCode = String(b.friendCode ?? old.friendCode).trim().toUpperCase();
  if (friendCode && !get("SELECT id FROM promotions WHERE code = ?", friendCode)) throw bad(`There is no promotion code ${friendCode}. Make it in Commerce first.`);
  return { on: b.on === undefined ? old.on : b.on === true, perUnit, startsOn, levels, referralPoints: whole(b.referralPoints ?? old.referralPoints, "Points for bringing a friend", 0, 1_000_000), friendCode };
}

/** Give points for new orders and for friends who bought. Safe to run as often as you like. */
export function syncLoyalty(): void {
  const p = program();
  if (!p.on) return;
  tx(() => {
    const sql = (name: string, sign: string, reason: string, ref: string): number => Number(run(
      `INSERT OR IGNORE INTO loyalty_points (profile_id, points, reason, ref, created_at)
       SELECT i.profile_id, ${sign}CAST(e.value * ? AS INTEGER), '${reason}', '${ref}:' || e.id, e.ts FROM events e JOIN profile_ids i ON i.user_id = e.user_id
       WHERE e.type = 'event' AND e.name = '${name}' AND e.ts >= ? AND CAST(e.value * ? AS INTEGER) > 0`, p.perUnit, p.startsOn, p.perUnit).changes);
    sql("purchase", "", "Order", "order");
    sql("order_cancelled", "-", "Order cancelled", "cancelled");
    for (const r of all<{ id: number; referrer_id: number; friend: string }>(
      `SELECT r.id, r.referrer_id, f.name friend FROM referrals r JOIN profiles f ON f.id = r.friend_id WHERE r.status = 'joined'
       AND EXISTS (SELECT 1 FROM events e JOIN profile_ids i ON i.user_id = e.user_id WHERE i.profile_id = r.friend_id AND e.type = 'event' AND e.name = 'purchase' AND e.ts >= r.created_at)`)) {
      run("UPDATE referrals SET status = 'bought' WHERE id = ?", r.id);
      if (p.referralPoints) run("INSERT OR IGNORE INTO loyalty_points (profile_id, points, reason, ref) VALUES (?,?,?,?)", r.referrer_id, p.referralPoints, `${r.friend} joined and bought`, `referral:${r.id}`);
    }
  });
}

const balanceOf = (id: number): number => get<{ n: number | null }>("SELECT SUM(points) n FROM loyalty_points WHERE profile_id = ?", id)!.n ?? 0;
const person = (id: number): ProfileRow => {
  const p = get<ProfileRow>("SELECT * FROM profiles WHERE id = ?", id);
  if (!p) throw notFound("Customer");
  return p;
};
/** Spending a reward does not lower someone's level, so levels count what was earned. */
const EARNED = "SUM(CASE WHEN ref LIKE 'reward:%' THEN 0 ELSE points END)";
const levelOf = (earned: number, p: Program): string => p.levels.filter((l) => l.from <= earned).at(-1)?.name ?? p.levels[0]!.name;
const rewards = () => all<RewardRow>("SELECT * FROM loyalty_rewards ORDER BY cost").map((r) => ({ ...r, active: !!r.active }));

router.get("/loyalty", wrap((req, res) => {
  syncLoyalty();
  const p = program();
  const q = `%${(queryString(req.query.q) ?? "").trim().replace(/[\\%_]/g, "\\$&")}%`;
  const members = all<{ id: number; name: string; email: string; points: number; earned: number; code: string | null; friends: number }>(
    `SELECT p.id, p.name, p.email, COALESCE(l.points, 0) points, COALESCE(l.earned, 0) earned, c.code, (SELECT COUNT(*) FROM referrals r WHERE r.referrer_id = p.id) friends FROM profiles p
     LEFT JOIN (SELECT profile_id, SUM(points) points, ${EARNED} earned FROM loyalty_points GROUP BY profile_id) l ON l.profile_id = p.id LEFT JOIN referral_codes c ON c.profile_id = p.id
     WHERE p.name LIKE ? ESCAPE '\\' OR p.email LIKE ? ESCAPE '\\' ORDER BY points DESC, p.name LIMIT 200`, q, q).map((m) => ({ ...m, level: levelOf(m.earned, p) }));
  const everyone = all<{ earned: number }>(`SELECT ${EARNED} earned FROM loyalty_points GROUP BY profile_id`);
  res.json({
    program: p, rewards: rewards(), members,
    totals: { members: everyone.length, open: get<{ n: number | null }>("SELECT SUM(points) n FROM loyalty_points")!.n ?? 0, redeemed: count("SELECT COUNT(*) n FROM loyalty_points WHERE ref LIKE 'reward:%'"), invited: count("SELECT COUNT(*) n FROM referrals"), bought: count("SELECT COUNT(*) n FROM referrals WHERE status = 'bought'") },
    levels: p.levels.map((l) => ({ ...l, people: everyone.filter((e) => levelOf(e.earned, p) === l.name).length })),
    promotions: all<PromotionRow>("SELECT * FROM promotions WHERE active = 1 AND max_uses IS NOT 1 ORDER BY code").map((x) => ({ code: x.code, name: x.name })),
  });
}));
router.put("/loyalty", wrap((req, res) => {
  const next = cleanProgram(req.body ?? {});
  syncLoyalty(); // orders up to now keep the old number of points
  setSetting("loyalty", JSON.stringify(next));
  syncLoyalty();
  logActivity("customer", `Loyalty program ${next.on ? "saved" : "saved and switched off"}`);
  res.json(next);
}));

function validateReward(b: Body) {
  const name = String(b.name ?? "").trim().slice(0, 80);
  if (!name) throw bad("Give the reward a name");
  if (b.kind !== "percent" && b.kind !== "amount") throw bad("Pick a percentage or an amount");
  const value = Number(b.value);
  if (!(value > 0) || (b.kind === "percent" && value > 100)) throw bad(b.kind === "percent" ? "The discount must be from 1 to 100%" : "The amount must be more than 0");
  return [name, whole(b.cost, "The price in points", 1, 10_000_000), b.kind, value] as const;
}
export const createReward = (b: Body): number => Number(run("INSERT INTO loyalty_rewards (name, cost, kind, value) VALUES (?,?,?,?)", ...validateReward(b)).lastInsertRowid);
router.post("/loyalty/rewards", wrap((req, res) => { createReward(req.body ?? {}); res.status(201).json(rewards()); }));
router.delete("/loyalty/rewards/:id", wrap((req, res) => {
  if (!run("DELETE FROM loyalty_rewards WHERE id = ?", idParam(req)).changes) throw notFound("Reward");
  res.status(204).end();
}));

router.get("/loyalty/members/:id", wrap((req, res) => {
  const p = person(idParam(req));
  res.json({ id: p.id, name: p.name, points: balanceOf(p.id), history: all("SELECT id, points, reason, created_at FROM loyalty_points WHERE profile_id = ? ORDER BY id DESC LIMIT 100", p.id) });
}));
router.post("/loyalty/members/:id/points", wrap((req, res) => {
  const p = person(idParam(req));
  const points = whole(req.body?.points, "Points", -1_000_000, 1_000_000);
  const reason = String(req.body?.reason ?? "").trim().slice(0, 120);
  if (!points || !reason) throw bad("Fill in the points and the reason");
  if (balanceOf(p.id) + points < 0) throw bad(`${p.name} only has ${balanceOf(p.id)} points`);
  run("INSERT INTO loyalty_points (profile_id, points, reason) VALUES (?,?,?)", p.id, points, reason);
  logActivity("customer", `${points > 0 ? "+" : ""}${points} points for ${p.name}: ${reason}`);
  res.json({ points: balanceOf(p.id) });
}));
/** Swap points for a promotion code that works once, for 90 days. */
router.post("/loyalty/members/:id/redeem", wrap((req, res) => {
  const p = person(idParam(req));
  if (!program().on) throw new HttpError(409, "Switch the loyalty program on first");
  const r = get<RewardRow>("SELECT * FROM loyalty_rewards WHERE id = ? AND active = 1", Number(req.body?.reward_id) || 0);
  if (!r) throw notFound("Reward");
  const code = `LOY-${randomToken(12).replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 8)}`;
  const ends = new Date(Date.now() + 90 * 86400000).toISOString().slice(0, 10);
  tx(() => {
    if (balanceOf(p.id) < r.cost) throw new HttpError(409, `${p.name} has ${balanceOf(p.id)} points. This reward costs ${r.cost}.`);
    run("INSERT INTO promotions (code, name, kind, value, ends_on, max_uses) VALUES (?,?,?,?,?,1)", code, `${r.name} for ${p.name}`.slice(0, 120), r.kind, r.value, ends);
    run("INSERT INTO loyalty_points (profile_id, points, reason, ref) VALUES (?,?,?,?)", p.id, -r.cost, `${r.name} (${code})`, `reward:${code}`);
  });
  logActivity("customer", `${p.name} got "${r.name}" for ${r.cost} points`);
  res.json({ code, ends, points: balanceOf(p.id) });
}));
/** The personal link a customer can share with friends. */
router.post("/loyalty/members/:id/invite", wrap((req, res) => {
  const p = person(idParam(req));
  let code = get<{ code: string }>("SELECT code FROM referral_codes WHERE profile_id = ?", p.id)?.code;
  if (!code) {
    code = randomToken(12).replace(/[^A-Za-z0-9]/g, "").toLowerCase().slice(0, 8);
    run("INSERT INTO referral_codes (profile_id, code) VALUES (?,?)", p.id, code);
  }
  res.json({ code, address: `${publicUrl()}/r/${code}` });
}));

// ------------------------------------------------------------------ the page a friend opens
function inviter(code: unknown): ProfileRow {
  const p = program().on && isModuleOn("customers") ? get<ProfileRow>("SELECT p.* FROM profiles p JOIN referral_codes c ON c.profile_id = p.id WHERE c.code = ?", String(code)) : undefined;
  if (!p) throw notFound("This invitation");
  return p;
}
router.get("/public/invite/:code", wrap((req, res) => {
  const p = inviter(req.params.code);
  const offer = usablePromo(program().friendCode);
  res.json({ look: pageLook(), from: p.name.split(/\s+/)[0], offer: offer ? (offer.kind === "percent" ? `${offer.value}% off` : `$${offer.value} off`) : null });
}));
router.post("/public/invite/:code", publicSends, wrap((req, res) => {
  const from = inviter(req.params.code);
  const b: Body = req.body ?? {};
  const code = usablePromo(program().friendCode)?.code ?? null;
  if (b.website) return res.json({ code: null });
  const email = cleanEmail(b.email);
  const name = String(b.name ?? "").trim();
  if (!email || !name) throw bad("Fill in your name and a valid email address");
  tx(() => {
    const { profile, isNew } = personByEmail(email, name, b.consent === true, { lead_source: "Invited by a friend" });
    // Only people who are new count. The answer is the same either way, so nobody can find out who is a customer.
    if (isNew && profile.id !== from.id) run("INSERT OR IGNORE INTO referrals (referrer_id, friend_id) VALUES (?,?)", from.id, profile.id);
  });
  res.json({ code });
}));
