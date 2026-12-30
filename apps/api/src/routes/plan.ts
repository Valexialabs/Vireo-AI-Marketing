// Content planner: idea -> writing -> review -> approved -> sent to the CMS.
// "published" is not stored; it follows the CMS item.
import express from "express";
import type { Request } from "express";
import { actorContext, all, get, logActivity, run, tx } from "@vireo/db";
import type { AssetRow, ContentRow, PlanItemRow, PlanNoteRow, PlanStage } from "@vireo/db";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { assetUrl, imageId } from "../services/assets.ts";
import { principalOf } from "../middleware/auth.ts";
import { allows } from "../services/permissions.ts";

export const router = express.Router();

const TYPES = ["page", "banner", "article", "product", "email"];
const SELECT = `SELECT p.*, a.file_key AS asset_key, a.alt AS asset_alt, c.status AS content_status
  FROM plan_items p LEFT JOIN assets a ON a.id = p.asset_id LEFT JOIN content c ON c.id = p.content_id`;
type Joined = PlanItemRow & { asset_key: string | null; asset_alt: string | null; content_status: ContentRow["status"] | null };

const present = ({ asset_key, asset_alt, ...p }: Joined) => ({
  ...p,
  image: asset_key ? { url: assetUrl(asset_key), alt: asset_alt ?? "" } : null,
  stage: p.content_status === "published" ? ("published" as const) : p.stage,
});
const find = (req: Request): Joined => {
  const p = get<Joined>(`${SELECT} WHERE p.id = ?`, idParam(req));
  if (!p) throw notFound("Plan item");
  return p;
};
const detail = (id: number) => ({ ...present(get<Joined>(`${SELECT} WHERE p.id = ?`, id)!), notes: all<PlanNoteRow>("SELECT * FROM plan_notes WHERE item_id = ? ORDER BY id DESC", id) });
const note = (id: number, kind: PlanNoteRow["kind"], text = ""): void => {
  run("INSERT INTO plan_notes (item_id, kind, text, actor) VALUES (?,?,?,?)", id, kind, text, actorContext.getStore() ?? null);
};
const move = (id: number, stage: PlanStage): void => {
  run("UPDATE plan_items SET stage=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", stage, id);
};

function validate(b: Body, old?: PlanItemRow) {
  const text = (k: "title" | "campaign" | "channel" | "owner" | "brief" | "headline" | "body", max: number): string => String(b[k] ?? old?.[k] ?? "").trim().slice(0, max);
  const title = text("title", 160);
  if (!title) throw bad("Give it a title");
  const type = String(b.type ?? old?.type ?? "page");
  if (!TYPES.includes(type)) throw bad("Unknown content type");
  const due = b.due_date === undefined ? (old?.due_date ?? null) : b.due_date || null;
  if (due !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(String(due)) || Number.isNaN(Date.parse(String(due))))) throw bad("Pick a valid due date");
  return { title, type, due_date: due as string | null, campaign: text("campaign", 80), channel: text("channel", 40) || "Website", owner: text("owner", 80), brief: text("brief", 4000), headline: text("headline", 200), body: text("body", 20_000), asset_id: b.asset_id === undefined ? (old?.asset_id ?? null) : imageId(b.asset_id, old?.asset_id) };
}

router.get("/plan", (req, res) => res.json(all<Joined>(`${SELECT} ORDER BY p.due_date IS NULL, p.due_date, p.id`).map(present)));
router.get("/plan/:id", wrap((req, res) => res.json(detail(find(req).id))));

router.post(
  "/plan",
  wrap((req, res) => {
    const p = validate(req.body ?? {});
    const id = Number(run("INSERT INTO plan_items (title, campaign, type, channel, owner, due_date, brief, headline, body, asset_id) VALUES (?,?,?,?,?,?,?,?,?,?)", p.title, p.campaign, p.type, p.channel, p.owner, p.due_date, p.brief, p.headline, p.body, p.asset_id).lastInsertRowid);
    logActivity("plan", `"${p.title}" added to the content plan`);
    res.status(201).json(detail(id));
  }),
);

router.put(
  "/plan/:id",
  wrap((req, res) => {
    const old = find(req);
    const p = validate(req.body ?? {}, old);
    // Once it is in the CMS, the words are edited there. An approval only covers the words that were approved.
    const changed = p.headline !== old.headline || p.body !== old.body || p.asset_id !== old.asset_id || p.type !== old.type;
    if (changed && old.content_id) throw new HttpError(409, "This is already in the CMS. Edit it in Content.");
    const stage: PlanStage = changed ? "writing" : old.stage;
    run(
      "UPDATE plan_items SET title=?, campaign=?, type=?, channel=?, owner=?, due_date=?, brief=?, headline=?, body=?, asset_id=?, stage=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?",
      p.title, p.campaign, p.type, p.channel, p.owner, p.due_date, p.brief, p.headline, p.body, p.asset_id, stage, old.id,
    );
    res.json(detail(old.id));
  }),
);

router.post(
  "/plan/:id/start",
  wrap((req, res) => {
    const p = find(req);
    if (p.stage !== "idea") throw new HttpError(409, "Writing has already started");
    move(p.id, "writing");
    res.json(detail(p.id));
  }),
);

router.post(
  "/plan/:id/submit",
  wrap((req, res) => {
    const p = find(req);
    if (p.stage !== "idea" && p.stage !== "writing") throw new HttpError(409, "This was already sent for review");
    if (!p.headline || !p.body) throw bad("Write a headline and the text before asking for a review");
    move(p.id, "review");
    note(p.id, "submitted");
    logActivity("plan", `"${p.title}" is ready for review`);
    res.json(detail(p.id));
  }),
);

router.post(
  "/plan/:id/decision",
  wrap((req, res) => {
    const p = find(req);
    const { decision } = req.body ?? {};
    const text = String(req.body?.note ?? "").trim().slice(0, 2000);
    if (p.stage !== "review") throw new HttpError(409, "This is not waiting for review");
    if (decision !== "approve" && decision !== "changes") throw bad("Approve it or ask for changes");
    if (decision === "changes" && !text) throw bad("Say what should change");
    move(p.id, decision === "approve" ? "approved" : "writing");
    note(p.id, decision === "approve" ? "approved" : "changes", text);
    logActivity("plan", decision === "approve" ? `"${p.title}" approved` : `Changes requested on "${p.title}"`);
    res.json(detail(p.id));
  }),
);

router.post(
  "/plan/:id/notes",
  wrap((req, res) => {
    const p = find(req);
    const text = String(req.body?.text ?? "").trim().slice(0, 2000);
    if (!text) throw bad("Write a comment first");
    note(p.id, "comment", text);
    res.json(detail(p.id));
  }),
);

/** Make the CMS draft. Publishing stays a separate step in Content. */
router.post(
  "/plan/:id/send",
  wrap((req, res) => {
    if (!allows(principalOf(res).permissions, "content", "edit")) throw new HttpError(403, "You need edit access to Content. Ask an admin.");
    const p = find(req);
    if (p.stage !== "approved") throw new HttpError(409, "It needs to be approved first");
    if (p.content_id) throw new HttpError(409, "It is already in the CMS");
    const image = p.asset_id ? get<AssetRow>("SELECT * FROM assets WHERE id = ?", p.asset_id) : undefined;
    const fields = JSON.stringify({ headline: p.headline, body: p.body, cta_label: "", cta_url: "", ...(image ? { image_url: assetUrl(image.file_key), image_alt: image.alt } : {}) });
    const base = p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";
    let slug = base;
    for (let i = 2; get("SELECT id FROM content WHERE slug = ?", slug); i++) slug = `${base}-${i}`;
    tx(() => {
      const id = run("INSERT INTO content (type, title, slug, fields, author) VALUES (?,?,?,?,?)", p.type, p.title, slug, fields, p.owner || "You").lastInsertRowid;
      run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,1,?,?)", id, p.title, fields);
      run("UPDATE plan_items SET content_id = ? WHERE id = ?", id, p.id);
      note(p.id, "sent");
    });
    logActivity("plan", `"${p.title}" sent to the CMS as a draft`);
    res.json(detail(p.id));
  }),
);

router.delete(
  "/plan/:id",
  wrap((req, res) => {
    const p = find(req);
    run("DELETE FROM plan_items WHERE id = ?", p.id);
    logActivity("plan", `"${p.title}" removed from the content plan`);
    res.status(204).end();
  }),
);
