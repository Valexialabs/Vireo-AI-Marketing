// Ad returns: what each channel cost, what it sold, and whether that is worth it.
import express from "express";
import { all, get, getSetting, logActivity, run, setSetting, tx } from "@vireo/db";
import type { SpendRow } from "@vireo/db";
import { KEY } from "@vireo/engine";
import { cell, column, readTable, toNumber } from "@vireo/ai";
import { bad, idParam, notFound, queryString, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";

export const router = express.Router();

export const CHANNELS = [
  { id: "google", label: "Google Ads", names: /^(google|adwords|gads|google_ads|youtube)$/ },
  { id: "meta", label: "Meta (Facebook and Instagram)", names: /^(meta|facebook|fb|instagram|ig|facebook_ads|meta_ads)$/ },
  { id: "tiktok", label: "TikTok", names: /^tik_?tok(_ads)?$/ },
  { id: "microsoft", label: "Microsoft Ads", names: /^(bing|microsoft|microsoft_ads)$/ },
  { id: "linkedin", label: "LinkedIn", names: /^linkedin(_ads)?$/ },
  { id: "pinterest", label: "Pinterest", names: /^pinterest(_ads)?$/ },
  { id: "x", label: "X (Twitter)", names: /^(x|twitter)$/ },
  { id: "amazon", label: "Amazon Ads", names: /^amazon(_ads)?$/ },
  { id: "influencers", label: "Influencers and affiliates", names: /^(influencers?|affiliates?|creator)$/ },
  { id: "email", label: "Email", names: /^(email|newsletter|klaviyo|mailchimp)$/ },
  { id: "other", label: "Something else", names: /^other$/ },
] as const;
const LABEL = new Map<string, string>(CHANNELS.map((c) => [c.id, c.label]));
const norm = (v: unknown): string => String(v ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
const channelOf = (v: unknown): string | null => CHANNELS.find((c) => c.id === norm(v) || c.names.test(norm(v)) || c.label.toLowerCase() === String(v ?? "").trim().toLowerCase())?.id ?? null;
const PAID = /^(cpc|ppc|cpm|paid.*|.*_paid|ads?|display|retargeting|sponsored|shopping)$/;

interface Money { margin: number; budgets: Record<string, number> }
export function moneySettings(): Money {
  try {
    return { margin: 40, budgets: {}, ...(JSON.parse(getSetting("ad_returns") ?? "{}") as Partial<Money>) };
  } catch {
    return { margin: 40, budgets: {} };
  }
}
const DAY = 86400000;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const cents = (n: number): number => Math.round(n * 100) / 100;

interface Line { spend: number; clicks: number; impressions: number; orders: number; revenue: number; newCustomers: number }
const zero = (): Line => ({ spend: 0, clicks: 0, impressions: 0, orders: 0, revenue: 0, newCustomers: 0 });
/** The numbers people decide on. return: sales for every $1 spent. */
const judge = (l: Line, margin: number) => {
  const profit = l.revenue * (margin / 100) - l.spend;
  const verdict = !l.spend ? "none" : l.orders < 5 && l.spend < 200 ? "early" : profit > 0 ? "good" : profit > -l.spend * 0.25 ? "close" : "bad";
  return { ...l, spend: cents(l.spend), revenue: cents(l.revenue), profit: cents(profit), return: l.spend ? Math.round((l.revenue / l.spend) * 100) / 100 : null, perOrder: l.spend && l.orders ? cents(l.spend / l.orders) : null, perCustomer: l.spend && l.newCustomers ? cents(l.spend / l.newCustomers) : null, verdict };
};

export function adReturns(from: string, to: string) {
  const { margin, budgets } = moneySettings();
  const end = new Date(Date.parse(to) + DAY).toISOString();
  const spend = all<SpendRow>("SELECT * FROM ad_spend WHERE day >= ? AND day <= ?", from, to);
  const orders = all<{ ts: string; value: number | null; source: string | null; medium: string | null; campaign: string | null; first: number }>(
    `SELECT * FROM (SELECT e.ts, e.value, COALESCE(json_extract(e.attributes, '$.utm_source'), json_extract(e.attributes, '$.source')) source, json_extract(e.attributes, '$.utm_medium') medium, json_extract(e.attributes, '$.utm_campaign') campaign,
       ROW_NUMBER() OVER (PARTITION BY ${KEY} ORDER BY e.ts, e.id) = 1 first FROM events e LEFT JOIN profile_ids i ON i.user_id = e.user_id WHERE e.type = 'event' AND e.name = 'purchase' AND e.ts < ?) WHERE ts >= ?`, end, from);
  const channels = new Map<string, Line>(), campaigns = new Map<string, Line>(), rest = new Map<string, Line>(), days = new Map<string, { spend: number; revenue: number }>();
  const at = <T>(m: Map<string, T>, k: string, make: () => T): T => m.get(k) ?? (m.set(k, make()), m.get(k)!);
  for (const s of spend) {
    for (const l of [at(channels, s.channel, zero), at(campaigns, `${s.channel}|${norm(s.campaign)}`, zero)]) {
      l.spend += s.amount;
      l.clicks += s.clicks;
      l.impressions += s.impressions;
    }
    at(days, s.day, () => ({ spend: 0, revenue: 0 })).spend += s.amount;
  }
  const names = new Map(spend.map((s) => [`${s.channel}|${norm(s.campaign)}`, s.campaign]));
  for (const o of orders) {
    const ch = channelOf(o.source);
    const key = `${ch}|${norm(o.campaign)}`;
    // An order belongs to an ad when its link was tagged as an ad, or names a campaign we paid for.
    const paid = ch && (PAID.test(norm(o.medium)) || (o.campaign && names.has(key)));
    const lines = paid ? [at(channels, ch, zero), at(campaigns, key, zero)] : [at(rest, String(o.source ?? "unknown"), zero)];
    if (paid && !names.has(key)) names.set(key, String(o.campaign ?? ""));
    for (const l of lines) {
      l.orders++;
      l.revenue += o.value ?? 0;
      l.newCustomers += o.first;
    }
    if (paid) at(days, o.ts.slice(0, 10), () => ({ spend: 0, revenue: 0 })).revenue += o.value ?? 0;
  }
  const total = zero();
  for (const l of channels.values()) for (const k of Object.keys(total) as (keyof Line)[]) total[k] += l[k];
  const month = new Date().toISOString().slice(0, 7);
  const spent = new Map(all<{ channel: string; n: number }>("SELECT channel, SUM(amount) n FROM ad_spend WHERE day LIKE ? GROUP BY channel", `${month}%`).map((r) => [r.channel, r.n]));
  const [today, inMonth] = [new Date().getUTCDate(), new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate()];
  const span = Math.min(366, Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1);
  return {
    from, to, margin, breakEven: Math.round((100 / margin) * 100) / 100, total: judge(total, margin),
    channels: [...channels].map(([id, l]) => ({ id, label: LABEL.get(id) ?? id, ...judge(l, margin) })).sort((a, b) => b.spend - a.spend || b.revenue - a.revenue),
    campaigns: [...campaigns].map(([k, l]) => ({ id: k, channel: LABEL.get(k.split("|")[0]!) ?? "", name: names.get(k) || "(no campaign name)", ...judge(l, margin) })).sort((a, b) => b.spend - a.spend || b.revenue - a.revenue).slice(0, 100),
    other: [...rest].map(([source, l]) => ({ source, orders: l.orders, revenue: cents(l.revenue), newCustomers: l.newCustomers })).sort((a, b) => b.revenue - a.revenue).slice(0, 12),
    days: Array.from({ length: span }, (_, i) => new Date(Date.parse(from) + i * DAY).toISOString().slice(0, 10)).map((x) => ({ x, spend: cents(days.get(x)?.spend ?? 0), revenue: cents(days.get(x)?.revenue ?? 0) })),
    budgets: CHANNELS.filter((c) => budgets[c.id] || spent.get(c.id)).map((c) => {
      const used = spent.get(c.id) ?? 0;
      return { id: c.id, label: c.label, budget: budgets[c.id] ?? null, spent: cents(used), expected: cents((used / today) * inMonth) };
    }),
  };
}

router.get("/ad-returns", wrap((req, res) => {
  const to = queryString(req.query.to) ?? new Date().toISOString().slice(0, 10);
  const from = queryString(req.query.from) ?? new Date(Date.now() - 29 * DAY).toISOString().slice(0, 10);
  if (!isDay(from) || !isDay(to) || from > to) throw bad("Pick a first and a last day");
  if (Date.parse(to) - Date.parse(from) > 366 * DAY) throw bad("Pick at most one year");
  res.json({ ...adReturns(from, to), choices: CHANNELS.map(({ id, label }) => ({ id, label })), settings: moneySettings(), entries: all("SELECT * FROM ad_spend ORDER BY day DESC, id DESC LIMIT 100") });
}));
router.put("/ad-returns/settings", wrap((req, res) => {
  const old = moneySettings();
  const margin = Number(req.body?.margin ?? old.margin);
  if (!(margin >= 1 && margin <= 100)) throw bad("The margin must be from 1 to 100%");
  const budgets: Record<string, number> = {};
  for (const [id, v] of Object.entries((req.body?.budgets ?? old.budgets) as Body)) {
    if (!LABEL.has(id) || v === "" || v == null) continue;
    if (!(Number(v) >= 0 && Number(v) <= 100_000_000)) throw bad("A budget must be a number from 0");
    if (Number(v)) budgets[id] = cents(Number(v));
  }
  setSetting("ad_returns", JSON.stringify({ margin, budgets }));
  res.json({ margin, budgets });
}));

const UPSERT = "INSERT INTO ad_spend (day, channel, campaign, amount, clicks, impressions) VALUES (?,?,?,?,?,?) ON CONFLICT (day, channel, campaign) DO UPDATE SET amount = excluded.amount, clicks = excluded.clicks, impressions = excluded.impressions";
router.post("/ad-returns/spend", wrap((req, res) => {
  const b: Body = req.body ?? {};
  const channel = channelOf(b.channel);
  const amount = Number(b.amount);
  if (!isDay(b.day)) throw bad("Pick a day");
  if (!channel) throw bad("Pick a channel");
  if (b.amount === "" || !(amount >= 0 && amount <= 100_000_000)) throw bad("Enter what you spent");
  run(UPSERT, b.day, channel, String(b.campaign ?? "").trim().slice(0, 120), cents(amount), Math.max(0, Math.round(Number(b.clicks) || 0)), Math.max(0, Math.round(Number(b.impressions) || 0)));
  res.status(201).json({ ok: true });
}));
/** A report downloaded from an ad platform. Loading the same report again replaces its days. */
router.post("/ad-returns/import", wrap((req, res) => {
  const rows = readTable(String(req.body?.text ?? ""), 20_000);
  const h = { day: column(rows, /^(day|date)$/i, /reporting starts/i, /\b(day|date)\b/i), amount: column(rows, /^(amount|cost|spend)$/i, /amount spent|^cost\b|spend/i), campaign: column(rows, /^campaign( name)?$/i, /campaign.*name|^campaign/i), channel: column(rows, /^(channel|platform|source)$/i), clicks: column(rows, /^clicks/i, /link clicks|clicks/i), impressions: column(rows, /impr/i) };
  if (!rows.length || !h.day || !h.amount) throw bad("The file needs a column with the day and a column with the cost");
  const fallback = channelOf(req.body?.channel);
  const lines = new Map<string, { day: string; channel: string; campaign: string; amount: number; clicks: number; impressions: number }>();
  let skipped = 0;
  for (const r of rows) {
    const raw = cell(r, h.day), channel = (h.channel && channelOf(cell(r, h.channel))) || fallback, amount = toNumber(r[h.amount]);
    // 03/04/2026 can be two different days, so only clear dates are read.
    const day = isDay(raw.slice(0, 10)) ? raw.slice(0, 10) : /[a-z]{3}/i.test(raw) && !Number.isNaN(Date.parse(`${raw} UTC`)) ? new Date(`${raw} UTC`).toISOString().slice(0, 10) : null;
    if (!day || !channel || amount === null || amount < 0) { skipped++; continue; }
    const campaign = cell(r, h.campaign).slice(0, 120), key = `${day}|${channel}|${campaign}`;
    const l = lines.get(key) ?? { day, channel, campaign, amount: 0, clicks: 0, impressions: 0 };
    l.amount += amount;
    l.clicks += Math.max(0, Math.round(toNumber(r[h.clicks ?? ""]) ?? 0));
    l.impressions += Math.max(0, Math.round(toNumber(r[h.impressions ?? ""]) ?? 0));
    lines.set(key, l);
  }
  if (!lines.size) throw bad("No line could be read. Dates must look like 2026-01-31, and a channel must be picked or in the file.");
  tx(() => { for (const l of lines.values()) run(UPSERT, l.day, l.channel, l.campaign, cents(l.amount), l.clicks, l.impressions); });
  logActivity("marketing", `Ad costs loaded: ${lines.size} lines`);
  res.json({ added: lines.size, skipped });
}));
router.delete("/ad-returns/spend/:id", wrap((req, res) => {
  if (!get("SELECT id FROM ad_spend WHERE id = ?", idParam(req))) throw notFound("Cost");
  run("DELETE FROM ad_spend WHERE id = ?", idParam(req));
  res.status(204).end();
}));
