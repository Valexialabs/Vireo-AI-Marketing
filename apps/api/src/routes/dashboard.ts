// Health and the home dashboard.
import express from "express";
import { all, count, db, get } from "@vireo/db";
import type { ExperimentRow, FlagRow } from "@vireo/db";
import { wrap } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { ACTIVITY_MODULE, allows } from "../services/permissions.ts";
import type { ModuleId } from "../services/permissions.ts";
import { experimentSummaryRow } from "@vireo/engine";
import { adReturns } from "./adReturns.ts";
import { stars } from "./reviews.ts";

export const router = express.Router();

const DAY = 86400000;
interface Pair { now: number; before: number | null }

/** The last 30 days next to the 30 before, for the areas this person can open. */
function month(can: (id: ModuleId) => boolean): Partial<Record<"sales" | "orders" | "visitors" | "leads" | "adProfit", Pair>> {
  const ago = (days: number): string => new Date(Date.now() - days * DAY).toISOString();
  const [from, middle] = [ago(60), ago(30)];
  const out: ReturnType<typeof month> = {};
  // A business that started less than 60 days ago has nothing fair to compare with.
  const old = count("SELECT COUNT(*) n FROM (SELECT 1 FROM events WHERE ts < ? LIMIT 1)", new Date(Date.parse(from) + DAY).toISOString()) > 0;
  const pair = (now: number | null, before: number | null): Pair => ({ now: now ?? 0, before: old ? before ?? 0 : null });
  if (can("analytics")) {
    const s = get<{ v: number | null; w: number | null; n: number | null; m: number | null }>(
      `SELECT SUM(CASE WHEN ts >= ?1 THEN value END) v, SUM(CASE WHEN ts < ?1 THEN value END) w, SUM(ts >= ?1) n, SUM(ts < ?1) m
       FROM events WHERE type = 'event' AND name = 'purchase' AND ts >= ?2`, middle, from)!;
    out.sales = pair(s.v, s.w);
    out.orders = pair(s.n, s.m);
    out.visitors = pair(count("SELECT COUNT(DISTINCT user_id) n FROM events WHERE ts >= ?", middle), count("SELECT COUNT(DISTINCT user_id) n FROM events WHERE ts >= ? AND ts < ?", from, middle));
  }
  if (can("customers")) out.leads = pair(count("SELECT COUNT(*) n FROM form_entries WHERE created_at >= ?", middle), count("SELECT COUNT(*) n FROM form_entries WHERE created_at >= ? AND created_at < ?", from, middle));
  if (can("marketing")) {
    const day = (d: number): string => ago(d).slice(0, 10);
    const [a, b] = [adReturns(day(29), day(0)).total, adReturns(day(59), day(30)).total];
    if (a.spend) out.adProfit = { now: a.profit, before: b.spend ? b.profit : null };
  }
  return out;
}

/** What is planned for the next 7 days. Plans that are late stay on the list until they are approved. */
function upcoming(can: (id: ModuleId) => boolean): { kind: "Post" | "Content" | "Plan"; title: string; at: string; to: string }[] {
  const [now, end] = [new Date().toISOString(), new Date(Date.now() + 7 * DAY).toISOString()];
  return [
    ...(can("marketing") ? all<{ text: string; at: string }>("SELECT text, post_at at FROM social_posts WHERE status = 'planned' AND post_at BETWEEN ? AND ? ORDER BY post_at LIMIT 6", now, end).map((p) => ({ kind: "Post" as const, title: p.text.split("\n")[0]!.slice(0, 90), at: p.at, to: "/app/social" })) : []),
    ...(can("content") ? all<{ title: string; at: string }>("SELECT title, publish_at at FROM content WHERE status = 'scheduled' AND publish_at BETWEEN ? AND ? ORDER BY publish_at LIMIT 6", now, end).map((c) => ({ kind: "Content" as const, title: c.title, at: c.at, to: "/app/content" })) : []),
    ...(can("planner") ? all<{ title: string; at: string }>("SELECT title, due_date at FROM plan_items WHERE stage <> 'approved' AND content_id IS NULL AND due_date <= ? ORDER BY due_date DESC LIMIT 6", end.slice(0, 10)).map((c) => ({ kind: "Plan" as const, title: c.title, at: c.at, to: "/app/planner" })) : []),
  ].sort((a, b) => a.at.localeCompare(b.at)).slice(0, 6);
}

router.get("/health", (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

router.get(
  "/dashboard",
  wrap((req, res) => {
    // Everyone sees the dashboard, but only numbers from areas they can open.
    const me = principalOf(res);
    const can = (id: ModuleId): boolean => allows(me.permissions, id, "view");
    const countIf = (id: ModuleId, sql: string): number => (can(id) ? count(sql) : 0);
    const kinds = Object.keys(ACTIVITY_MODULE).filter((k) => can(ACTIVITY_MODULE[k]!));
    const experiments = !can("experiments") ? [] : all<ExperimentRow>("SELECT * FROM experiments ORDER BY CASE status WHEN 'running' THEN 0 WHEN 'paused' THEN 1 WHEN 'draft' THEN 2 ELSE 3 END, id DESC");
    const running = experiments.filter((e) => e.status === "running").map((e) => ({ id: e.id, key: e.key, name: e.name, ...experimentSummaryRow(e) }));
    const daily = !can("analytics") ? [] : db
      .prepare(
        `SELECT substr(ts,1,10) AS d, COUNT(DISTINCT user_id) AS visitors,
           SUM(CASE WHEN type='conversion' THEN 1 ELSE 0 END) AS conversions
         FROM events WHERE ts >= date('now','-13 day') GROUP BY d ORDER BY d`,
      )
      .all();
    res.json({
      counts: {
        experiments: experiments.length,
        running: running.length,
        flags: countIf("flags", "SELECT COUNT(*) n FROM flags"),
        flagsOn: !can("flags") ? 0 : all<Pick<FlagRow, "environments">>("SELECT environments FROM flags").filter((f) => f.environments?.production?.enabled).length,
        content: countIf("content", "SELECT COUNT(*) n FROM content"),
        published: countIf("content", "SELECT COUNT(*) n FROM content WHERE status='published'"),
        audiences: countIf("audiences", "SELECT COUNT(*) n FROM audiences"),
        campaigns: countIf("personalization", "SELECT COUNT(*) n FROM campaigns WHERE status='running'"),
        visitors14d: countIf("analytics", "SELECT COUNT(DISTINCT user_id) n FROM events WHERE ts >= date('now','-13 day')"),
        winners: experiments.filter((e) => e.winner).length,
      },
      month: month(can),
      rating: can("marketing") ? (({ average, count: n }) => ({ average, count: n }))(stars()) : null,
      upcoming: upcoming(can),
      running,
      daily,
      activity: me.isAdmin ? all("SELECT * FROM activity ORDER BY id DESC LIMIT 12") : all(`SELECT * FROM activity WHERE kind IN (${kinds.map(() => "?").join(",")}) ORDER BY id DESC LIMIT 12`, ...kinds),
    });
  }),
);
