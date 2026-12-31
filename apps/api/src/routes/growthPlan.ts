// The growth plan: how complete the marketing is, what needs attention today, and a ready start for each kind of business.
import express from "express";
import type { Response } from "express";
import { count, get, getSetting, logActivity, run, setSetting, tx } from "@vireo/db";
import { HttpError, bad, wrap } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { publicUrl } from "../services/journeys.ts";
import { allows } from "../services/permissions.ts";
import type { ModuleId } from "../services/permissions.ts";
import { PLAYBOOKS } from "@vireo/core/playbooks";
import type { Playbook } from "@vireo/core/playbooks";
import { adReturns } from "./adReturns.ts";
import { feedCheck } from "./feeds.ts";
import { leftCarts } from "../services/carts.ts";
import { deliveryReport } from "../services/delivery.ts";
import { createForm, nps } from "./forms.ts";
import { program } from "./loyalty.ts";
import { stars } from "./reviews.ts";
import { createPost } from "./social.ts";

export const router = express.Router();

const DAY = 86400000;
const iso = (offset: number): string => new Date(Date.now() + offset * DAY).toISOString();
const n = (sql: string, ...p: (string | number)[]): number => count(`SELECT COUNT(*) n FROM ${sql}`, ...p);
const can = (res: Response, id: ModuleId, level: "view" | "edit" = "view"): boolean => allows(principalOf(res).permissions, id, level);

interface Check { id: string; area: string; title: string; why: string; to: string; module: ModuleId; weight: number; have: number; need: number; only?: (b: Playbook) => boolean }
const AREAS = ["Set up", "Reach people", "Turn visitors into customers", "Bring customers back", "Know what works"];

function checks(): Check[] {
  const [a, b, c, d, e] = AREAS as [string, string, string, string, string];
  return [
    { id: "visits", area: a, title: "Measure visits on your website", why: "Every other number starts here.", to: "/app/developers", module: "developers", weight: 3, need: 1, have: Math.min(1, n("(SELECT 1 FROM events WHERE type = 'event' AND name = 'pageview' AND ts >= ? LIMIT 1)", iso(-7))) },
    { id: "products", area: a, title: "Load at least 5 products", why: "Recommendations, feeds and reviews all use the catalogue.", to: "/app/store-import", module: "commerce", weight: 3, need: 5, have: n("products WHERE active = 1"), only: (x) => x.sells },
    { id: "people", area: a, title: "Have 10 customers in Customer Data", why: "You can only bring back people you know.", to: "/app/store-import", module: "customers", weight: 2, need: 10, have: n("profiles") },
    { id: "links", area: b, title: "Use campaign links for your posts and ads", why: "Without tags you can't see which post brought the sale.", to: "/app/links", module: "marketing", weight: 2, need: 3, have: n("links WHERE active = 1") },
    { id: "social", area: b, title: "Plan 4 social posts for the next two weeks", why: "A steady rhythm beats one big burst.", to: "/app/social", module: "marketing", weight: 2, need: 4, have: n("social_posts WHERE status = 'planned' AND post_at BETWEEN ? AND ?", iso(0), iso(14)) },
    { id: "content", area: b, title: "Publish 3 pages or articles", why: "Search engines and AI assistants send people to pages that answer a question.", to: "/app/content", module: "content", weight: 2, need: 3, have: n("content WHERE status = 'published' AND type NOT IN ('block', 'email')") },
    { id: "feeds", area: b, title: "Send your products to Google and Meta", why: "Shopping results are free places to be seen.", to: "/app/feeds", module: "commerce", weight: 2, need: 1, have: feedCheck().settings.on ? 1 : 0, only: (x) => x.sells },
    { id: "form", area: c, title: "Open a form that collects leads", why: "Most visitors leave without buying. An email address gives you a second chance.", to: "/app/forms", module: "customers", weight: 3, need: 1, have: n("forms WHERE active = 1 AND kind = 'lead'") },
    { id: "messages", area: c, title: "Show one message on the website", why: "A reminder at the right moment saves carts.", to: "/app/messages", module: "personalization", weight: 2, need: 1, have: n("site_messages WHERE status = 'running'") },
    { id: "reviews", area: c, title: "Collect 10 reviews", why: "People trust other customers more than you.", to: "/app/reviews", module: "marketing", weight: 3, need: 10, have: stars().count },
    { id: "test", area: c, title: "Run a test", why: "Small wins add up, and you stop guessing.", to: "/app/experiments", module: "experiments", weight: 1, need: 1, have: n("experiments WHERE status = 'running'") },
    { id: "journey", area: d, title: "Switch on a journey", why: "A series of messages works while you sleep.", to: "/app/journeys", module: "customers", weight: 3, need: 1, have: n("journeys WHERE status = 'live'") },
    { id: "email", area: d, title: "Send an email this month", why: "People who know you are the easiest to sell to.", to: "/app/email", module: "customers", weight: 2, need: 1, have: n("email_campaigns WHERE status = 'ready' AND ready_at >= ?", iso(-30)) },
    { id: "loyalty", area: d, title: "Start a loyalty program", why: "A reason to come back to you and not to someone else.", to: "/app/loyalty", module: "customers", weight: 2, need: 1, have: program().on ? 1 : 0, only: (x) => x.repeats },
    { id: "survey", area: d, title: "Ask 20 customers for a score", why: "You hear what is wrong before they leave.", to: "/app/forms", module: "customers", weight: 1, need: 20, have: nps().answers },
    { id: "spend", area: e, title: "Load what your ads cost", why: "Sales alone don't tell you if an ad earns money.", to: "/app/ad-returns", module: "marketing", weight: 2, need: 1, have: Math.min(1, n("ad_spend WHERE day >= ?", iso(-30).slice(0, 10))) },
    { id: "alerts", area: e, title: "Set an alert on your main number", why: "You hear it the day something breaks.", to: "/app/explore", module: "analytics", weight: 1, need: 1, have: n("metric_alerts WHERE enabled = 1") },
    { id: "prices", area: e, title: "Watch 3 competitor prices", why: "Know it when a competitor gets cheaper.", to: "/app/price-watch", module: "marketing", weight: 1, need: 3, have: n("price_watches"), only: (x) => x.sells },
  ];
}

interface Todo { level: "now" | "soon"; title: string; text: string; to: string }
/** Things that cost money or trust while nobody looks at them. */
function attention(res: Response): Todo[] {
  const out: Todo[] = [];
  const say = (on: boolean, module: ModuleId, level: Todo["level"], title: string, text: string, to: string): void => { if (on && can(res, module)) out.push({ level, title, text, to }); };
  const plural = (k: number, one: string, more: string): string => `${k} ${k === 1 ? one : more}`;
  const r = adReturns(iso(-29).slice(0, 10), iso(0).slice(0, 10));
  for (const c of r.channels.filter((x) => x.verdict === "bad")) say(true, "marketing", "now", `${c.label} loses money`, `Spent $${Math.round(c.spend).toLocaleString("en-US")} in 30 days and sold $${Math.round(c.revenue).toLocaleString("en-US")}. After product costs that is a loss of $${Math.round(-c.profit).toLocaleString("en-US")}.`, "/app/ad-returns");
  for (const b of r.budgets.filter((x) => x.budget && x.expected > x.budget * 1.1 && new Date().getUTCDate() > 5)) say(true, "marketing", "soon", `${b.label} will go over budget`, `At this speed the month ends at $${Math.round(b.expected).toLocaleString("en-US")} of $${Math.round(b.budget!).toLocaleString("en-US")}.`, "/app/ad-returns");
  const low = n("reviews WHERE status = 'published' AND rating <= 3 AND reply = ''"), waiting = n("reviews WHERE status = 'pending'"), due = n("social_posts WHERE status = 'planned' AND post_at <= ?", iso(0));
  say(low > 0, "marketing", "now", `${plural(low, "unhappy review has", "unhappy reviews have")} no answer`, "Other customers read how you react.", "/app/reviews");
  say(waiting > 0, "marketing", "soon", `${plural(waiting, "review is", "reviews are")} waiting for a check`, "Publish or hide them.", "/app/reviews");
  say(due > 0, "marketing", "now", `${plural(due, "social post is", "social posts are")} due`, "Place the post, then mark it as posted.", "/app/social");
  // Orders and returns carry names, so they need both areas.
  if (can(res, "customers") && can(res, "commerce")) {
    const asked = n("return_requests WHERE status = 'requested'");
    say(asked > 0, "commerce", "now", `${plural(asked, "customer wants", "customers want")} to return an order`, "Approve or decline, so they know what to do.", "/app/returns");
    const stuck = n("shop_orders WHERE status = 'shipped'") ? deliveryReport(30).parcelCount : 0;
    say(stuck > 0, "commerce", "now", `${plural(stuck, "parcel needs", "parcels need")} your help`, "The courier could not hand them over, or they are late. A quick message saves most of them.", "/app/delivery");
    const carts = leftCarts().list.filter((c) => !c.contacted).length;
    say(carts > 0, "commerce", "soon", `${plural(carts, "customer", "customers")} left a full cart`, "Send a friendly reminder on WhatsApp or by email.", "/app/carts");
    const risky = n("shop_orders WHERE status = 'open' AND payment = 'cod' AND confirmed = 0") ? deliveryReport(30).risky : 0;
    say(risky > 0, "commerce", "now", `${plural(risky, "cash-on-delivery order", "cash-on-delivery orders")} to check before sending`, "Ask the customer first. A parcel that comes back costs you twice.", "/app/delivery");
  }
  const out0 = n("products WHERE active = 1 AND stock = 0");
  say(out0 > 0, "commerce", "soon", `${plural(out0, "product is", "products are")} out of stock but still for sale`, "Order more, or take them off the shop.", "/app/commerce");
  const feed = feedCheck(), stopped = feed.rows.filter((x) => !x.ok).length;
  say(feed.settings.on && stopped > 0, "commerce", "soon", `${plural(stopped, "product is", "products are")} left out of your product feeds`, "Fix the picture, price or description.", "/app/feeds");
  const cheaper = n("price_watches w JOIN products p ON p.id = w.product_id WHERE w.error IS NULL AND w.price < p.price * 0.95");
  say(cheaper > 0, "marketing", "soon", `Competitors are cheaper on ${plural(cheaper, "product", "products")}`, "More than 5% below your price.", "/app/price-watch");
  const unhappy = n("form_entries WHERE score <= 6 AND created_at >= ?", iso(-7));
  say(unhappy > 0, "customers", "now", `${plural(unhappy, "customer", "customers")} gave a low score this week`, "Contact them while you can still fix it.", "/app/forms");
  return out.sort((a, b) => Number(a.level === "soon") - Number(b.level === "soon")).slice(0, 8);
}

const business = (): Playbook | undefined => PLAYBOOKS.find((p) => p.id === getSetting("growth.business"));
const started = (id: string): string | null => getSetting(`growth.playbook.${id}`);
const PARTS: [module: ModuleId, label: string][] = [["customers", "a form, a survey and an email"], ["marketing", "4 social posts"], ["commerce", "a promotion code"], ["planner", "3 content plans"]];

router.get("/growth-plan", (req, res) => {
  const b = business();
  const list = checks().filter((c) => (!b || !c.only || c.only(b)) && can(res, c.module)).map(({ only: _only, ...c }) => ({ ...c, have: Math.min(c.have, c.need), done: c.have >= c.need }));
  const part = (items: typeof list): number => (items.length ? Math.round((items.reduce((s, c) => s + (c.weight * c.have) / c.need, 0) / items.reduce((s, c) => s + c.weight, 0)) * 100) : 0);
  res.json({
    business: b?.id ?? null, score: part(list),
    areas: AREAS.map((name) => ({ name, score: part(list.filter((c) => c.area === name)), checks: list.filter((c) => c.area === name) })).filter((a) => a.checks.length),
    next: list.filter((c) => !c.done).sort((x, y) => y.weight * (1 - y.have / y.need) - x.weight * (1 - x.have / x.need) || AREAS.indexOf(x.area) - AREAS.indexOf(y.area)).slice(0, 3),
    attention: attention(res),
    playbooks: PLAYBOOKS.map((p) => ({ id: p.id, label: p.label, text: p.text, startedAt: started(p.id) })),
    missing: PARTS.filter(([m]) => !can(res, m, "edit")).map(([, label]) => label),
  });
});
router.put("/growth-plan", wrap((req, res) => {
  const p = PLAYBOOKS.find((x) => x.id === req.body?.business);
  if (!p) throw bad("Pick your kind of business");
  setSetting("growth.business", p.id);
  res.json({ business: p.id });
}));
/** Make the drafts of a playbook. A person can only make what they could make by hand. */
router.post("/growth-plan/start", wrap((req, res) => {
  const p = PLAYBOOKS.find((x) => x.id === req.body?.business);
  if (!p) throw bad("Pick your kind of business");
  if (started(p.id) && req.body?.again !== true) throw new HttpError(409, "These drafts were already made. You can make them again if you deleted them.");
  const made: { what: string; to: string }[] = [];
  tx(() => {
    const promo = p.offer && can(res, "commerce", "edit") ? p.offer : null;
    if (promo && run("INSERT OR IGNORE INTO promotions (code, name, kind, value, active) VALUES (?,?,?,?,0)", promo.code, promo.name, promo.kind, promo.value).changes) made.push({ what: `Promotion code ${promo.code}, switched off`, to: "/app/commerce" });
    if (can(res, "customers", "edit")) {
      const reward = p.offer && get("SELECT id FROM promotions WHERE code = ?", p.offer.code) && p.id === "shop" ? p.offer.code : "";
      const form = createForm({ ...p.form, kind: "lead", reward_code: reward });
      createForm({ kind: "survey", name: "Customer score", title: p.survey, fields: [{ label: "What is the main reason for your score?", type: "long_text" }], thanks: "Thank you! Your answer helps us improve." });
      run("INSERT INTO email_campaigns (name, subject_a, subject_b, body, link) VALUES (?,?,?,?,?)", p.email.name, p.email.subject_a, p.email.subject_b, p.email.body, `${publicUrl()}/f/${form.slug}`);
      made.push({ what: `Form "${p.form.name}" and a customer survey, closed`, to: "/app/forms" }, { what: `Email "${p.email.name}" as a draft`, to: "/app/email" });
    }
    if (can(res, "marketing", "edit")) {
      const at = (day: number): string => { const d = new Date(Date.now() + day * DAY); d.setUTCHours(10, 0, 0, 0); return d.toISOString(); };
      for (const s of p.posts) createPost({ channel: s.channel, text: s.text, post_at: at(s.day), status: "draft" });
      made.push({ what: `${p.posts.length} social posts as drafts`, to: "/app/social" });
    }
    if (can(res, "planner", "edit")) {
      for (const i of p.plan) run("INSERT INTO plan_items (title, campaign, type, channel, due_date, brief) VALUES (?,?,?,?,?,?)", i.title, "First 30 days", i.type, i.type === "email" ? "Email" : "Website", iso(i.day).slice(0, 10), i.brief);
      made.push({ what: `${p.plan.length} plans in the Content Planner`, to: "/app/planner" });
    }
    if (!made.length) throw new HttpError(403, "You don't have access to any of the areas these drafts go to. Ask an admin.");
    setSetting("growth.business", p.id);
    setSetting(`growth.playbook.${p.id}`, new Date().toISOString());
  });
  logActivity("marketing", `Ready start for "${p.label}" made`);
  res.status(201).json({ made });
}));
