// Social posts: write once per channel, plan on a calendar, get a reminder, and mark as posted.
// Vireo has no access to the accounts, so a person places the post.
import express from "express";
import { all, get, logActivity, run } from "@vireo/db";
import type { AssetRow, SocialPostRow } from "@vireo/db";
import { writeSocial } from "@vireo/ai";
import { bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { assetUrl, imageId } from "../services/assets.ts";
import { emit } from "../services/webhooks.ts";
import { webAddress } from "./links.ts";

export const router = express.Router();

export const SOCIAL = [
  { id: "instagram", label: "Instagram", limit: 2200, tip: "First line must stand alone; a few relevant hashtags at the end. Links in the text can't be clicked." },
  { id: "facebook", label: "Facebook", limit: 5000, tip: "Short and friendly, one clear action." },
  { id: "linkedin", label: "LinkedIn", limit: 3000, tip: "Useful insight for work, short paragraphs, no hype." },
  { id: "x", label: "X (Twitter)", limit: 280, tip: "One idea, very short. A link takes 23 characters." },
  { id: "tiktok", label: "TikTok", limit: 2200, tip: "A short caption for a video, with one or two hashtags." },
  { id: "pinterest", label: "Pinterest", limit: 500, tip: "Describe the picture and the idea with words people search for." },
  { id: "threads", label: "Threads", limit: 500, tip: "Casual, like talking to someone." },
  { id: "google_business", label: "Google Business Profile", limit: 1500, tip: "Local news or an offer, with when and where." },
] as const;
const channel = (id: unknown) => SOCIAL.find((c) => c.id === id);
/** Length the way the channel counts it: X counts every link as 23. */
export const postLength = (p: Pick<SocialPostRow, "channel" | "text" | "link">): number => {
  const whole = p.link ? `${p.text}\n${p.link}` : p.text;
  return [...(p.channel === "x" ? whole.replace(/https?:\/\/\S+/g, "x".repeat(23)) : whole)].length;
};
const find = (id: number): SocialPostRow => {
  const p = get<SocialPostRow>("SELECT * FROM social_posts WHERE id = ?", id);
  if (!p) throw notFound("Post");
  return p;
};
const view = (p: SocialPostRow) => {
  const a = p.asset_id ? get<AssetRow>("SELECT * FROM assets WHERE id = ?", p.asset_id) : undefined;
  return { ...p, length: postLength(p), image: a ? assetUrl(a.file_key) : null };
};
function validate(b: Body, old?: SocialPostRow) {
  const ch = channel(b.channel ?? old?.channel);
  if (!ch) throw bad("Pick a channel");
  const text = String(b.text ?? old?.text ?? "").trim();
  if (!text) throw bad("Write the text of the post");
  const link = String(b.link ?? old?.link ?? "").trim() ? webAddress(b.link ?? old?.link) : "";
  const n = postLength({ channel: ch.id, text, link });
  if (n > ch.limit) throw bad(`${ch.label} allows ${ch.limit} characters. This post has ${n}.`);
  const when = b.post_at === undefined ? old?.post_at : b.post_at;
  const at = when ? Date.parse(String(when)) : NaN;
  if (when && Number.isNaN(at)) throw bad("Pick a day and a time");
  const status = b.status ?? old?.status ?? (when ? "planned" : "draft");
  if (!["draft", "planned", "posted"].includes(status)) throw bad("Unknown status");
  if (status === "planned" && !when) throw bad("Pick a day and a time first");
  const posted = String(b.posted_url ?? old?.posted_url ?? "").trim();
  return [ch.id, text, link, b.asset_id === undefined ? (old?.asset_id ?? null) : imageId(b.asset_id, old?.asset_id), status, when ? new Date(at).toISOString() : null, posted ? webAddress(posted) : ""] as const;
}
export const createPost = (b: Body): SocialPostRow => find(Number(run("INSERT INTO social_posts (channel, text, link, asset_id, status, post_at, posted_url) VALUES (?,?,?,?,?,?,?)", ...validate(b)).lastInsertRowid));

router.get("/social", (req, res) => res.json({ channels: SOCIAL, posts: all<SocialPostRow>("SELECT * FROM social_posts ORDER BY COALESCE(post_at, '9999'), id LIMIT 1000").map(view) }));
router.post("/social", wrap((req, res) => {
  const list = Array.isArray(req.body?.posts) ? (req.body.posts as Body[]).slice(0, SOCIAL.length) : [req.body ?? {}];
  for (const b of list) validate(b); // all or nothing
  const made = list.map((b) => view(createPost(b)));
  logActivity("marketing", `${made.length === 1 ? "Social post" : `${made.length} social posts`} added`);
  res.status(201).json(made);
}));
router.put("/social/:id", wrap((req, res) => {
  const old = find(idParam(req));
  const v = validate(req.body ?? {}, old);
  run("UPDATE social_posts SET channel=?, text=?, link=?, asset_id=?, status=?, post_at=?, posted_url=?, reminded = CASE WHEN post_at IS ? THEN reminded ELSE 0 END WHERE id=?", ...v, v[5], old.id);
  if (v[4] === "posted" && old.status !== "posted") logActivity("marketing", `Posted on ${channel(v[0])!.label}`);
  res.json(view(find(old.id)));
}));
router.delete("/social/:id", wrap((req, res) => {
  run("DELETE FROM social_posts WHERE id = ?", find(idParam(req)).id);
  res.status(204).end();
}));
router.post("/ai/social/write", wrap(async (req, res) => {
  const b: Body = req.body ?? {};
  const topic = String(b.topic ?? "").trim().slice(0, 2000);
  if (topic.length < 3) throw bad("Say what the posts are about");
  const channels = SOCIAL.filter((c) => Array.isArray(b.channels) && b.channels.includes(c.id));
  if (!channels.length) throw bad("Pick at least one channel");
  const link = String(b.link ?? "").trim() ? webAddress(b.link) : "";
  const out = await writeSocial({ topic, link, tone: String(b.tone ?? "friendly").slice(0, 60), channels: [...channels] });
  res.json({ ...out, posts: channels.flatMap((c) => { const p = out.posts.find((x) => x.channel === c.id); return p ? [{ channel: c.id, text: p.text, link, length: postLength({ channel: c.id, text: p.text, link }), limit: c.limit }] : []; }) });
}));

/** Tell the team when a planned post is due. */
export function remindPosts(): void {
  for (const p of all<SocialPostRow>("SELECT * FROM social_posts WHERE status = 'planned' AND reminded = 0 AND post_at <= ?", new Date().toISOString())) {
    run("UPDATE social_posts SET reminded = 1 WHERE id = ?", p.id);
    const label = channel(p.channel)?.label ?? p.channel;
    logActivity("marketing", `Time to post on ${label}: ${p.text.split("\n")[0]!.slice(0, 60)}`);
    emit("social.due", `Time to post on ${label}`, { channel: label, text: p.text, link: p.link });
  }
}
