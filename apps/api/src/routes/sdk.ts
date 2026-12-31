// SDK endpoints (public, authenticated with the SDK key) and SDK key settings.
import express from "express";
import type { Request } from "express";
import { all, get, getSetting, liveContent, run, db, logActivity, setSetting } from "@vireo/db";
import type { ContentRow, Env, ExperimentRow, SiteActionRow, SiteMessageRow } from "@vireo/db";
import { HttpError, bad, notFound, wrap, isEnv, slugify, audienceMap, queryString } from "../lib/http.ts";
import { matchesAudience } from "@vireo/core";
import type { Attributes } from "@vireo/core";
import { decideAll, decideExperiment, editsPage, enrich, isAlgorithm, recommend, recordExposure, recordFlagExposures, socialProof } from "@vireo/engine";
import { storefront } from "../services/commerce.ts";
import { productLink } from "./feeds.ts";
import { drawOne } from "../services/blocks.ts";
import { blocksOf } from "../services/pages.ts";
import { sdkKey } from "../services/sdkKey.ts";
import { isModuleOn } from "../services/permissions.ts";
import { journeyEvent, journeyGoal, journeyMessages } from "../services/journeys.ts";
import { publishedReviews } from "./reviews.ts";
import { recordBotVisit } from "../services/bots.ts";
import { randomBytes } from "node:crypto";

export const router = express.Router();

function requireSdkKey(req: Request): void {
  const key = req.get("x-vireo-key") || req.body?.sdkKey || req.query.sdkKey;
  if (key !== sdkKey()) throw new HttpError(401, "Invalid or missing SDK key");
}
router.use("/sdk", (req, res, next) => {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Headers", "content-type, x-vireo-key");
  res.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
router.get("/settings/sdk-key", (req, res) => res.json({ sdkKey: sdkKey() }));
// Public: the SDK key is a browser key (it ships in every page that installs Vireo).
// The showcase store reads it here so it keeps working after a rotation and with sign-in on.
router.get("/sdk/key", (req, res) => res.json({ sdkKey: sdkKey() }));
router.post(
  "/settings/sdk-key/rotate",
  wrap((req, res) => {
    setSetting("sdk_key", `vk_${randomBytes(12).toString("hex")}`);
    logActivity("settings", "SDK key rotated");
    res.json({ sdkKey: sdkKey() });
  }),
);

/** What the page sent, plus the device and country when a browser asks and the page didn't say. */
function visitorAttrs(req: Request, sent: Attributes): Attributes {
  const ua = req.get("user-agent") ?? "";
  if (!ua.startsWith("Mozilla/")) return sent;
  // Cloudflare, Vercel and CloudFront tell us the country; without one of them it stays unknown.
  const country = (req.get("cf-ipcountry") ?? req.get("x-vercel-ip-country") ?? req.get("cloudfront-viewer-country") ?? "").toUpperCase();
  return { ...(/^[A-Z]{2}$/.test(country) && country !== "XX" ? { country } : {}), device: /iPad|Tablet|Android(?!.*Mobile)/i.test(ua) ? "tablet" : /Mobi|iPhone|Android/i.test(ua) ? "mobile" : "desktop", ...sent };
}

/** The blocks of a published page that are only for this visitor's audiences. */
router.post(
  "/sdk/page-blocks",
  wrap((req, res) => {
    requireSdkKey(req);
    const userId = String(req.body.userId || "").slice(0, 128);
    const row = get<ContentRow>("SELECT * FROM content WHERE id = ? AND type NOT IN ('block','email')", Number(req.body.page) || 0);
    const c = row && liveContent(row);
    if (!userId || !c) throw notFound("Page");
    const who = enrich(userId, visitorAttrs(req, req.body.attributes ?? {}));
    const audiences = audienceMap();
    res.json(blocksOf(c).flatMap((b, slot) => {
      const a = b.audience_id ? audiences.get(b.audience_id) : undefined;
      return a && matchesAudience(a, who) ? [{ slot, html: drawOne(b, slot === 0) }] : [];
    }));
  }),
);

router.post(
  "/sdk/decide",
  wrap((req, res) => {
    requireSdkKey(req);
    const userId = String(req.body.userId || "").slice(0, 128);
    if (!userId) throw bad("userId is required");
    const attrs = visitorAttrs(req, req.body.attributes || {});
    const env: Env = isEnv(req.body.env) ? req.body.env : "production";
    const known = enrich(userId, attrs);
    const decision = decideAll(userId, known, env, typeof req.body.url === "string" ? req.body.url.slice(0, 2000) : undefined);
    if (req.body.preview) return res.json(decision); // previews never count as experiment traffic
    // Record one impression per user per experiment.
    const seen = db.prepare("SELECT 1 FROM events WHERE user_id = ? AND experiment_key = ? AND type = 'impression' LIMIT 1");
    const ins = db.prepare("INSERT INTO events (user_id, type, name, experiment_key, variation_key, attributes) VALUES (?, 'impression', 'impression', ?, ?, ?)");
    for (const [key, d] of Object.entries(decision.experiments)) {
      if (d.rolled) continue; // the test is over
      if (!seen.get(userId, key)) ins.run(userId, key, d.variation, JSON.stringify(attrs));
    }
    if (env === "production") {
      recordFlagExposures(userId, decision.flags);
      for (const [key, c] of Object.entries(decision.personalization)) {
        if (c.split) recordExposure(`campaign:${key}`, userId, c.content !== null);
        if (c.count) recordExposure(c.count, userId, true);
      }
      if (isModuleOn("customers")) Object.assign(decision.messages, journeyMessages(userId, known));
      // Without Customer Data there is nowhere to keep a contact, so nobody is asked for one.
      else for (const [key, m] of Object.entries(decision.messages)) if (m.settings.widget === "signup" || m.settings.widget === "spin") delete decision.messages[key];
    }
    res.json(decision);
  }),
);

// Products on sale, at list price, for the website.
router.get(
  "/sdk/catalog",
  wrap((req, res) => {
    requireSdkKey(req);
    res.json(storefront());
  }),
);

/** Product picks for this visitor or product, with everything needed to draw them. */
router.get(
  "/sdk/recommend",
  wrap((req, res) => {
    requireSdkKey(req);
    const algorithm = queryString(req.query.algorithm) ?? "for_you";
    if (!isAlgorithm(algorithm)) throw bad("Unknown recommendation type");
    const products = new Map(storefront().map((p) => [p.sku, p]));
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 4));
    res.json(recommend(algorithm, { userId: queryString(req.query.userId)?.slice(0, 128), sku: queryString(req.query.sku), limit }).map((r) => ({ ...products.get(r.sku), url: productLink(r.sku), why: r.why })));
  }),
);
router.get(
  "/sdk/proof",
  wrap((req, res) => {
    requireSdkKey(req);
    res.json(socialProof(queryString(req.query.sku)));
  }),
);
/** What AI agents in the visitor's browser may do on this site. */
router.get(
  "/sdk/actions",
  wrap((req, res) => {
    requireSdkKey(req);
    res.json(all<SiteActionRow>("SELECT key, description, kind, target FROM site_actions WHERE enabled = 1 ORDER BY id"));
  }),
);
/** AI crawlers don't run scripts, so the website's server (or CDN) reports their visits here. */
router.post(
  "/sdk/bot-visit",
  wrap((req, res) => {
    requireSdkKey(req);
    const { userAgent, path, status } = req.body ?? {};
    if (typeof userAgent !== "string" || typeof path !== "string") throw bad("userAgent and path are required");
    res.json({ recorded: recordBotVisit({ userAgent, path, status: Number(status) || null }) });
  }),
);
/** Public by design: the guide for AI assistants that a website points its /llms.txt at. */
router.get(
  "/sdk/llms.txt",
  wrap((req, res) => {
    const text = getSetting("llms_txt");
    if (!text) throw notFound("llms.txt");
    res.type("text/plain").set("Cache-Control", "public, max-age=300").send(text);
  }),
);

router.post(
  "/sdk/track",
  wrap((req, res) => {
    requireSdkKey(req);
    const userId = String(req.body.userId || "").slice(0, 128);
    const event = slugify(req.body.event);
    if (!userId || !event) throw bad("userId and event are required");
    const attrs = { ...visitorAttrs(req, req.body.attributes ?? {}), ...req.body.properties };
    const value = req.body.value == null || req.body.value === "" ? null : Number(req.body.value);
    const a = JSON.stringify(attrs);
    const known = enrich(userId, attrs); // before saving the event: a purchase must not change who they were
    run("INSERT INTO events (user_id, type, name, value, attributes) VALUES (?, 'event', ?, ?, ?)", userId, event, value, a);
    if (event === "message_shown" || event === "message_held") {
      const m = get<SiteMessageRow>("SELECT * FROM site_messages WHERE key = ?", String(attrs.message ?? ""));
      if (m?.holdback) recordExposure(`message:${m.key}`, userId, event === "message_shown");
    }
    if (event.startsWith("message_")) journeyEvent(userId, event, String(attrs.message ?? ""));
    else journeyGoal(userId, event);
    const seen = db.prepare("SELECT 1 FROM events WHERE user_id = ? AND experiment_key = ? AND type = 'impression' LIMIT 1");
    // Attribute conversions to every running experiment that tracks this event.
    const audiences = audienceMap();
    const attributed: { experiment: string; variation: string }[] = [];
    for (const exp of all<ExperimentRow>("SELECT * FROM experiments WHERE status = 'running'")) {
      if (!exp.metrics.some((m) => m.event === event)) continue;
      const d = decideExperiment(exp, userId, known, audiences);
      if (!d) continue;
      if (editsPage(exp) && !seen.get(userId, exp.key)) continue; // never opened the page being tested
      run("INSERT INTO events (user_id, type, name, experiment_key, variation_key, value, attributes) VALUES (?, 'conversion', ?, ?, ?, ?, ?)", userId, event, exp.key, d.variation, value, a);
      attributed.push({ experiment: exp.key, variation: d.variation });
    }
    res.json({ ok: true, attributed });
  }),
);

/** Published reviews for a product page: GET /api/sdk/reviews?sku=... with the SDK key. */
router.get(
  "/sdk/reviews",
  wrap((req, res) => {
    requireSdkKey(req);
    if (!isModuleOn("marketing")) throw notFound("Reviews");
    res.json(publishedReviews(queryString(req.query.sku)));
  }),
);
