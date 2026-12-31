// Personalization: campaigns (audience -> content), site messages and product recommendations.
import express from "express";
import { all, get, run, logActivity } from "@vireo/db";
import { ALGORITHMS, experienceResults, flagImpact, isAlgorithm, recommend, socialProof } from "@vireo/engine";
import { bad, notFound, wrap, KEY_RE, slugify, percent, queryString, safeLink } from "../lib/http.ts";
import { listProducts } from "../services/commerce.ts";
import type { Body } from "../lib/http.ts";
import type { CampaignRow, Experience, SiteMessageRow } from "@vireo/db";
import { idParam as id } from "../lib/http.ts";

export const router = express.Router();

function validateCampaign(b: Body, existing?: CampaignRow) {
  const name = b.name?.trim() || existing?.name;
  if (!name) throw bad("Campaign name is required");
  const key: string = existing ? existing.key : (b.key?.trim() || slugify(name));
  if (!KEY_RE.test(key)) throw bad("Key must be 2-64 lowercase letters, numbers, - or _");
  const experiences: Experience[] = ((b.experiences ?? existing?.experiences ?? []) as Body[]).map((x) => {
    if (!x.audience_id || !x.content_id) throw bad("Each experience needs an audience and a content item");
    const variations = ((x.variations ?? []) as Body[]).slice(0, 8).map((v, i) => {
      if (!v.content_id) throw bad("Each version needs a content item");
      const key = /^[a-z0-9]{1,12}$/.test(v.key) && v.key !== "holdback" ? String(v.key) : `v${i}`;
      return { key, name: String(v.name ?? "").trim().slice(0, 80) || `Version ${i + 1}`, content_id: Number(v.content_id), weight: percent(v.weight, 50) };
    });
    if (new Set(variations.map((v) => v.key)).size !== variations.length) throw bad("Two versions have the same key");
    if (variations.length > 1 && !variations.some((v) => v.weight)) throw bad("Give at least one version some visitors");
    const name = String(x.name ?? "").trim().slice(0, 80);
    return { audience_id: Number(x.audience_id), content_id: variations[0]?.content_id ?? Number(x.content_id), ...(name ? { name } : {}), ...(x.paused ? { paused: true } : {}), ...(variations.length > 1 || (variations[0] && variations[0].key !== "a") ? { variations } : {}) };
  });
  const fallback: number | null = b.fallback_content_id !== undefined ? (b.fallback_content_id ? Number(b.fallback_content_id) : null) : existing?.fallback_content_id ?? null;
  return { key, name, experiences, fallback, holdback: percent(b.holdback, existing?.holdback ?? 0, 0, 90) };
}
router.get("/campaigns", (req, res) => res.json(all("SELECT * FROM campaigns ORDER BY id DESC")));
router.post(
  "/campaigns",
  wrap((req, res) => {
    const c = validateCampaign(req.body);
    if (get("SELECT id FROM campaigns WHERE key = ?", c.key)) throw bad(`A campaign with key "${c.key}" already exists`);
    const r = run("INSERT INTO campaigns (key, name, experiences, fallback_content_id, holdback) VALUES (?,?,?,?,?)", c.key, c.name, JSON.stringify(c.experiences), c.fallback, c.holdback);
    logActivity("personalization", `Campaign "${c.name}" created`);
    res.status(201).json(get("SELECT * FROM campaigns WHERE id = ?", r.lastInsertRowid));
  }),
);
router.put(
  "/campaigns/:id",
  wrap((req, res) => {
    const existing = get<CampaignRow>("SELECT * FROM campaigns WHERE id = ?", id(req));
    if (!existing) throw notFound("Campaign");
    const c = validateCampaign(req.body, existing);
    run("UPDATE campaigns SET name=?, experiences=?, fallback_content_id=?, holdback=? WHERE id=?", c.name, JSON.stringify(c.experiences), c.fallback, c.holdback, existing.id);
    res.json(get("SELECT * FROM campaigns WHERE id = ?", existing.id));
  }),
);
router.post(
  "/campaigns/:id/status",
  wrap((req, res) => {
    const c = get<CampaignRow>("SELECT * FROM campaigns WHERE id = ?", id(req));
    if (!c) throw notFound("Campaign");
    const status = ["running", "paused", "draft"].includes(req.body.status) ? req.body.status : "paused";
    run("UPDATE campaigns SET status=? WHERE id=?", status, c.id);
    logActivity("personalization", `Campaign "${c.name}" ${status}`);
    res.json(get("SELECT * FROM campaigns WHERE id = ?", c.id));
  }),
);
/** People who saw the campaign against people held back. */
router.get(
  "/campaigns/:id/impact",
  wrap((req, res) => {
    const c = get<CampaignRow>("SELECT * FROM campaigns WHERE id = ?", id(req));
    if (!c) throw notFound("Campaign");
    res.json(flagImpact(`campaign:${c.key}`));
  }),
);
/** Every version of every experience, judged by one event. */
router.get(
  "/campaigns/:id/results",
  wrap((req, res) => {
    const c = get<CampaignRow>("SELECT * FROM campaigns WHERE id = ?", id(req));
    if (!c) throw notFound("Campaign");
    const goal = slugify(queryString(req.query.goal) ?? "") || "purchase";
    res.json({
      goal,
      goals: all<{ name: string }>("SELECT DISTINCT name FROM events WHERE type = 'event' AND name != 'pageview' AND name NOT LIKE 'message_%' ORDER BY name LIMIT 100").map((r) => r.name),
      experiences: c.experiences.map((x) => ({ audience_id: x.audience_id, versions: experienceResults(c.key, x.audience_id, x.variations?.map((v) => v.key) ?? ["a"], goal) })),
    });
  }),
);
router.delete(
  "/campaigns/:id",
  wrap((req, res) => {
    const c = get<CampaignRow>("SELECT * FROM campaigns WHERE id = ?", id(req));
    if (c) {
      run("DELETE FROM campaigns WHERE id = ?", c.id);
      run("DELETE FROM flag_exposures WHERE flag_key = ?", `campaign:${c.key}`);
      logActivity("personalization", `Campaign "${c.name}" deleted`);
    }
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ site messages
const KINDS = ["popup", "bar", "social_proof"];
const TRIGGERS = ["load", "delay", "scroll", "exit"];
const findMessage = (n: number): SiteMessageRow => {
  const m = get<SiteMessageRow>("SELECT * FROM site_messages WHERE id = ?", n);
  if (!m) throw notFound("Message");
  return m;
};
function validateMessage(b: Body, old?: SiteMessageRow) {
  const name = String(b.name ?? old?.name ?? "").trim().slice(0, 120);
  if (!name) throw bad("Give the message a name");
  const key = old?.key ?? slugify(name);
  if (!KEY_RE.test(key)) throw bad("Use at least two letters in the name");
  const kind = b.kind ?? old?.kind ?? "popup";
  const trigger = b.trigger ?? old?.trigger ?? "load";
  if (!KINDS.includes(kind) || !TRIGGERS.includes(trigger)) throw bad("Unknown message type");
  const s: Body = { ...old?.settings, ...b.settings };
  const url = String(s.url ?? "").trim();
  if (url && !safeLink(url)) throw bad("The button link must start with https:// or /");
  const widget = kind === "bar" && ["countdown", "shipping", "rewards"].includes(s.widget) ? (s.widget as "countdown" | "shipping" | "rewards") : null;
  const ends = Date.parse(String(s.ends_at ?? ""));
  if (widget === "countdown" && !Number.isFinite(ends)) throw bad("Choose when the countdown ends");
  const pop = kind === "popup" && ["signup", "spin", "products"].includes(s.widget) ? (s.widget as "signup" | "spin" | "products") : null;
  const text = (v: unknown, max: number): string => String(v ?? "").trim().slice(0, max);
  const prizes = (pop === "spin" && Array.isArray(s.prizes) ? (s.prizes as Body[]) : []).slice(0, 8).map((p) => ({ text: text(p?.text, 40), code: text(p?.code, 40), chance: Number(p?.chance) || 0 }));
  if (pop === "spin") {
    if (prizes.length < 2) throw bad("The wheel needs at least two prizes");
    if (prizes.some((p) => !p.text || p.chance < 0 || p.chance > 1000)) throw bad("Give every prize a name, and a chance of 0 or more");
    if (new Set(prizes.map((p) => p.text.toLowerCase())).size !== prizes.length) throw bad("Two prizes have the same name");
    if (!prizes.some((p) => p.chance > 0)) throw bad("At least one prize needs a chance above 0");
  }
  const goal = Number(s.goal);
  if (widget === "shipping" && !(goal > 0 && goal < 1e9)) throw bad("Fill in the order amount for free delivery");
  const steps = (widget === "rewards" && Array.isArray(s.steps) ? (s.steps as Body[]) : []).slice(0, 4).map((x) => ({ at: Number(x?.at), text: String(x?.text ?? "").trim().slice(0, 60) })).sort((x, y) => x.at - y.at);
  if (widget === "rewards" && (!steps.length || steps.some((x) => !(x.at > 0 && x.at < 1e9) || !x.text))) throw bad("Give every reward an amount and a name");
  if (new Set(steps.map((x) => x.at)).size !== steps.length) throw bad("Two rewards start at the same amount");
  const settings = {
    ...(widget || pop ? { widget: widget ?? pop! } : {}),
    ...(pop === "signup" || pop === "spin" ? { ask: s.ask === "phone" || s.ask === "both" ? s.ask : "email", agree: text(s.agree, 200) || "Send me news and offers. I can stop at any time.", thanks: text(s.thanks, 200) || "Thank you!" } : {}),
    ...(pop === "signup" ? { code: text(s.code, 40) } : {}),
    ...(pop === "spin" ? { prizes } : {}),
    ...(pop === "products" ? { pick: ["similar", "for_you", "popular"].includes(s.pick) ? s.pick : "together", count: percent(s.count, 2, 1, 3), after_cart: s.after_cart === true, currency: text(s.currency, 4) || "$" } : {}),
    ...(widget === "countdown" ? { ends_at: new Date(ends).toISOString() } : {}),
    ...(widget === "shipping" ? { goal } : {}),
    ...(widget === "rewards" ? { steps } : {}),
    ...(widget === "shipping" || widget === "rewards" ? { currency: String(s.currency ?? "$").trim().slice(0, 4) || "$" } : {}),
    headline: String(s.headline ?? "").trim().slice(0, 160),
    body: String(s.body ?? "").trim().slice(0, 600),
    button: String(s.button ?? "").trim().slice(0, 60),
    url,
    delay: percent(s.delay, trigger === "scroll" ? 50 : 5, 1, trigger === "scroll" ? 100 : 600),
    every_days: percent(s.every_days, 7, 0, 365),
    ...(kind === "popup" ? { position: s.position === "side" ? "side" : "middle" } : {}),
  };
  if (kind !== "social_proof" && !settings.headline) throw bad("Write a headline");
  return { name, key, kind, trigger, settings: JSON.stringify(settings), audience: (b.audience_id === undefined ? old?.audience_id : Number(b.audience_id)) || null, holdback: percent(b.holdback, old?.holdback ?? 0, 0, 90) };
}
router.get("/messages", (req, res) =>
  res.json(
    all<SiteMessageRow>("SELECT * FROM site_messages ORDER BY id DESC").map((m) => {
      const n = (event: string): number => get<{ n: number }>("SELECT COUNT(DISTINCT user_id) n FROM events WHERE type = 'event' AND name = ? AND json_extract(attributes, '$.message') = ?", event, m.key)!.n;
      return { ...m, seen: n("message_shown"), clicked: n("message_click") };
    }),
  ),
);
router.get("/messages/:id/impact", wrap((req, res) => res.json(flagImpact(`message:${findMessage(id(req)).key}`))));
router.post(
  "/messages",
  wrap((req, res) => {
    const m = validateMessage(req.body ?? {});
    if (get("SELECT id FROM site_messages WHERE key = ?", m.key)) throw bad("A message with this name already exists");
    const r = run("INSERT INTO site_messages (key, name, kind, trigger, audience_id, settings, holdback) VALUES (?,?,?,?,?,?,?)", m.key, m.name, m.kind, m.trigger, m.audience, m.settings, m.holdback);
    logActivity("personalization", `Message "${m.name}" created`);
    res.status(201).json(findMessage(Number(r.lastInsertRowid)));
  }),
);
router.put(
  "/messages/:id",
  wrap((req, res) => {
    const old = findMessage(id(req));
    const m = validateMessage(req.body ?? {}, old);
    run("UPDATE site_messages SET name=?, kind=?, trigger=?, audience_id=?, settings=?, holdback=? WHERE id=?", m.name, m.kind, m.trigger, m.audience, m.settings, m.holdback, old.id);
    res.json(findMessage(old.id));
  }),
);
router.post(
  "/messages/:id/status",
  wrap((req, res) => {
    const m = findMessage(id(req));
    const status = req.body?.status === "running" ? "running" : "paused";
    run("UPDATE site_messages SET status=? WHERE id=?", status, m.id);
    logActivity("personalization", `Message "${m.name}" ${status}`);
    res.json(findMessage(m.id));
  }),
);
router.delete(
  "/messages/:id",
  wrap((req, res) => {
    const m = findMessage(id(req));
    run("DELETE FROM site_messages WHERE id = ?", m.id);
    run("DELETE FROM flag_exposures WHERE flag_key = ?", `message:${m.key}`);
    logActivity("personalization", `Message "${m.name}" deleted`);
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ recommendations
router.get(
  "/recommendations",
  wrap((req, res) => {
    const algorithm = isAlgorithm(req.query.algorithm) ? req.query.algorithm : "popular";
    const sku = queryString(req.query.sku) || undefined;
    const products = listProducts();
    res.json({
      algorithms: [...Object.entries(ALGORITHMS).map(([key, label]) => ({ key, label })), ...all<{ id: number; name: string }>("SELECT id, name FROM collections ORDER BY name").map((x) => ({ key: `collection:${x.id}`, label: `Collection: ${x.name}` }))],
      products: products.filter((p) => p.active).map((p) => ({ sku: p.sku, name: p.name })),
      visitors: all<{ user_id: string }>("SELECT user_id FROM events WHERE type = 'event' AND name = 'product_view' GROUP BY user_id ORDER BY MAX(id) DESC LIMIT 20").map((r) => r.user_id),
      picks: recommend(algorithm, { sku, userId: queryString(req.query.userId) || undefined, limit: 8 }).map((r) => ({ ...r, product: products.find((p) => p.sku === r.sku) })),
      proof: socialProof(sku),
    });
  }),
);
