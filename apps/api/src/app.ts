// Builds the Express app. Kept separate from index.js so tests can create an
// app without starting background jobs or binding a port.
import express from "express";
import type { Request, Response } from "express";
import path from "node:path";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { db, getSetting } from "@vireo/db";
import { config } from "./config.ts";
import { securityHeaders, sameOriginWrites } from "./middleware/security.ts";
import { rateLimit } from "./middleware/rateLimit.ts";
import { authorize } from "./middleware/auth.ts";
import { notFoundHandler, errorHandler } from "./middleware/errors.ts";
import { observability, metricsHandler } from "./middleware/observability.ts";
import { setting } from "./services/settings.ts";
import { router as auth } from "./routes/auth.ts";
import { router as admin } from "./routes/admin.ts";
import { router as dashboard } from "./routes/dashboard.ts";
import { router as audiences } from "./routes/audiences.ts";
import { router as experiments } from "./routes/experiments.ts";
import { router as flags } from "./routes/flags.ts";
import { router as content } from "./routes/content.ts";
import { router as campaigns } from "./routes/campaigns.ts";
import { router as analytics } from "./routes/analytics.ts";
import { router as sdk } from "./routes/sdk.ts";
import { router as assistant } from "./routes/assistant.ts";
import { router as tools } from "./routes/tools.ts";
import { router as agents } from "./routes/agents.ts";
import { router as review } from "./routes/review.ts";
import { router as automations } from "./routes/automations.ts";
import { router as webhooks } from "./routes/webhooks.ts";
import { router as settings } from "./routes/settings.ts";
import { router as support } from "./routes/support.ts";
import { router as assets } from "./routes/assets.ts";
import { router as plan } from "./routes/plan.ts";
import { router as commerce } from "./routes/commerce.ts";
import { router as profiles } from "./routes/profiles.ts";
import { router as warehouse } from "./routes/warehouse.ts";
import { router as explore } from "./routes/explore.ts";
import { router as email } from "./routes/email.ts";
import { router as journeys } from "./routes/journeys.ts";
import { router as agentx } from "./routes/agentx.ts";
import { router as studio } from "./routes/studio.ts";
import { router as growthApps } from "./routes/growthApps.ts";
import { router as growthPlan } from "./routes/growthPlan.ts";
import { followLink, router as links } from "./routes/links.ts";
import { router as forms } from "./routes/forms.ts";
import { router as reviews } from "./routes/reviews.ts";
import { router as loyalty } from "./routes/loyalty.ts";
import { router as feeds, sendFeed } from "./routes/feeds.ts";
import { router as adReturns } from "./routes/adReturns.ts";
import { router as priceWatch } from "./routes/priceWatch.ts";
import { router as social } from "./routes/social.ts";
import { router as storeImport } from "./routes/storeImport.ts";
import { router as delivery } from "./routes/delivery.ts";
import { router as returns } from "./routes/returns.ts";
import { router as carts } from "./routes/carts.ts";
import { slackEvents } from "./services/slack.ts";
import { router as mcp } from "./routes/mcp.ts";
import { publishedContent, renderPage } from "./services/pages.ts";
import { recordBotVisit } from "./services/bots.ts";

const require = createRequire(import.meta.url);
const sdkFile = require.resolve("@vireo/sdk/vireo.js");

// Endpoints that must work without a session. /auth checks its own.
const PUBLIC = [/^\/health$/, /^\/ready$/, /^\/metrics$/, /^\/site$/, /^\/support\//, /^\/auth\//, /^\/sdk\//, /^\/content\/delivery\//, /^\/assets\/file\//, /^\/e\//, /^\/portal(\/|$)/, /^\/mcp$/, /^\/public\//];
// Uploads are larger than other requests, so their bodies are read only after the permission check.
const UPLOADS = /^\/(assets|warehouse\/metrics|agentx\/import)\/?$/;
// Tables and large results from the growth apps.
const BIG_FORMS = /^\/apps\/(projects\/\d+|[a-z0-9-]+\/projects)\/?$|^\/(store-import\/[a-z]+|reviews\/import|ad-returns\/import|delivery\/import)\/?$/;

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(observability);
  app.use(securityHeaders);

  const api = express.Router();
  // Before everything else, because Slack signs the exact bytes it sends. The signature is the sign-in.
  api.post("/slack/events", rateLimit({ windowMs: 60_000, max: 300, name: "Slack messages" }), express.raw({ type: () => true, limit: "1mb" }), slackEvents);
  const json = express.json({ limit: "256kb" });
  api.use((req, res, next) => (UPLOADS.test(req.path) || BIG_FORMS.test(req.path) ? next() : json(req, res, next)));
  api.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  // Public site details for the legal and help pages (no secrets here).
  api.get("/site", (req, res) => res.json({ name: "Vireo", workspace: setting("workspaceName"), publicUrl: config.site.publicUrl, companyName: setting("companyName"), contactEmail: setting("contactEmail") }));
  api.get("/metrics", metricsHandler);
  api.get("/ready", (req, res) => {
    db.prepare("SELECT 1").get();
    res.json({ ok: true });
  });
  // Public SDK traffic gets a generous limit; everything else a sensible one.
  // Files shown on websites count with SDK traffic.
  api.use(["/sdk", "/assets/file"], rateLimit({ windowMs: 60_000, max: () => setting("rateSdk"), name: "SDK requests" }));
  const general = rateLimit({ windowMs: 60_000, max: () => setting("rateGeneral"), name: "requests" });
  api.use((req, res, next) => (/^\/(sdk|assets\/file)\//.test(req.path) ? next() : general(req, res, next)));
  api.use("/ai", rateLimit({ windowMs: 60_000, max: () => setting("rateAI"), name: "AI requests" }));
  api.use("/support/chat", rateLimit({ windowMs: 60_000, max: () => setting("rateSupport"), name: "chat messages" }));
  api.use((req, res, next) => (req.path.startsWith("/sdk/") ? next() : sameOriginWrites(req, res, next)));
  api.use("/auth", auth);
  api.use((req, res, next) => (PUBLIC.some((re) => re.test(req.path)) ? next() : authorize(req, res, next)));
  api.use(UPLOADS, express.json({ limit: "21mb" })); // a 15 MB file is 20 MB as base64
  api.use(BIG_FORMS, express.json({ limit: "6mb" }));
  api.use("/support", support);
  api.use("/agents", agents);
  for (const r of [dashboard, audiences, experiments, flags, content, campaigns, analytics, sdk, assistant, tools, review, automations, webhooks, settings, admin, assets, plan, commerce, profiles, warehouse, explore, email, journeys, agentx, studio, growthApps, growthPlan, links, forms, reviews, loyalty, feeds, adReturns, priceWatch, social, storeImport, delivery, returns, carts, mcp]) api.use(r);
  api.use(notFoundHandler);
  api.use(errorHandler);
  app.use("/api", api);

  app.get("/sdk/vireo.js", (req, res) => {
    res.set({ "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" });
    res.type("application/javascript").send(readFileSync(sdkFile, "utf8"));
  });

  // Published content as finished web pages, plus the guide for AI assistants.
  app.get("/p/*", rateLimit({ windowMs: 60_000, max: () => setting("rateSdk"), name: "pages" }), (req, res) => {
    const slug = String((req.params as Record<string, string>)[0]);
    const c = publishedContent(slug, typeof req.query.lang === "string" ? req.query.lang : undefined);
    const code = c && c.type !== "email" && c.type !== "block" ? 200 : 404;
    recordBotVisit({ userAgent: req.get("user-agent") ?? "", path: req.path, status: code });
    if (code === 404) return res.status(404).type("text").send("This page does not exist, or it is not published.");
    const csp = `${String(res.get("Content-Security-Policy"))}; frame-src https://www.youtube-nocookie.com https://player.vimeo.com`; // video blocks
    res.set({ "Cache-Control": "no-cache", "Content-Security-Policy": csp }).type("html").send(renderPage(c!));
  });
  // Campaign links and product feeds: addresses other people and programs open.
  const outside = rateLimit({ windowMs: 60_000, max: () => setting("rateSdk"), name: "requests" });
  app.get("/go/:code", outside, followLink);
  app.get("/feeds/:token/:file", outside, sendFeed);
  app.get("/llms.txt", (req, res, next) => {
    const text = getSetting("llms_txt");
    recordBotVisit({ userAgent: req.get("user-agent") ?? "", path: req.path, status: text ? 200 : 404 });
    if (text) res.type("text/plain").send(text);
    else next();
  });

  // The built web app (production). In development Vite serves it on :5173.
  if (existsSync(config.webDist)) {
    app.use(express.static(config.webDist, { index: false, maxAge: "1h", setHeaders: (res, p) => p.includes(`${path.sep}assets${path.sep}`) && res.set("Cache-Control", "public, max-age=31536000, immutable") }));
    // Sent as content, not as a file: a file's ETag is its size and date, and some hosts give
    // every build the same date, so browsers would keep showing the previous version.
    const page = (name: string) => (_req: Request, res: Response) => void res.set("Cache-Control", "no-cache").type("html").send(readFileSync(path.join(config.webDist, name), "utf8"));
    // The showcase store is its own page; /demo.html was its old address.
    app.get(["/showcase", "/showcase/"], page("showcase.html"));
    app.get("/demo.html", (req, res) => res.redirect(301, "/showcase"));
    app.get("*", page("index.html"));
  } else {
    app.get("/", (req, res) => res.type("text").send("Vireo API is running. Start the web app with `npm run dev` and open http://localhost:5173"));
  }
  return app;
}
