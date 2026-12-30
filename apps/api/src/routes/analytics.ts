// Analytics: traffic, funnel, breakdowns and recent events.
import express from "express";
import { all, count, db } from "@vireo/db";
import { wrap } from "../lib/http.ts";

export const router = express.Router();

router.get(
  "/analytics",
  wrap((req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 14));
    const since = `-${days - 1} day`;
    const daily = db
      .prepare(
        `SELECT substr(ts,1,10) AS d, COUNT(DISTINCT user_id) AS visitors,
           SUM(CASE WHEN type='conversion' THEN 1 ELSE 0 END) AS conversions,
           COALESCE(SUM(CASE WHEN type='conversion' THEN value END),0) AS revenue
         FROM events WHERE ts >= date('now', ?) GROUP BY d ORDER BY d`,
      )
      .all(since);
    const topEvents = db
      .prepare(`SELECT name, COUNT(*) AS n, COUNT(DISTINCT user_id) AS users FROM events WHERE type != 'impression' AND ts >= date('now', ?) GROUP BY name ORDER BY n DESC LIMIT 10`)
      .all(since);
    const funnelSteps = ["pageview", "cta_click", "add_to_cart", "signup", "purchase"];
    const funnel = funnelSteps.map((s) => ({
      step: s,
      users: count(`SELECT COUNT(DISTINCT user_id) AS n FROM events WHERE name = ? AND ts >= date('now', ?)`, s, since),
    }));
    const breakdown = (attr: string) =>
      db
        .prepare(
          `SELECT json_extract(attributes, '$.' || ?) AS k, COUNT(DISTINCT user_id) AS users,
             SUM(CASE WHEN type='conversion' THEN 1 ELSE 0 END) AS conversions
           FROM events WHERE ts >= date('now', ?) GROUP BY k ORDER BY users DESC LIMIT 8`,
        )
        .all(attr, since)
        .filter((r) => r.k != null);
    res.json({ days, daily, topEvents, funnel, byDevice: breakdown("device"), byCountry: breakdown("country"), bySource: breakdown("source") });
  }),
);
router.get("/events/recent", (req, res) => res.json(all("SELECT * FROM events ORDER BY id DESC LIMIT ?", Math.min(200, Number(req.query.limit) || 40))));
