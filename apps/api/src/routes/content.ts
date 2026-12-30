// Content (headless CMS): versions, scheduling and the public delivery API.
import express from "express";
import { all, get, liveContent, run, tx, logActivity } from "@vireo/db";
import type { ContentModelRow, ContentRow, ContentVersionRow } from "@vireo/db";
import { LANGUAGES, checkBrand, translateContent } from "@vireo/ai";
import { cleanBlocks } from "../services/blocks.ts";
import { cleanDesign, designCss, getDesign, saveDesign } from "../services/design.ts";
import { checkModel, listModels, publishedContent, renderBody, renderCanvas, validateModel } from "../services/pages.ts";
import { HttpError, bad, notFound, wrap, slugify, queryString } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { idParam as id } from "../lib/http.ts";

export const router = express.Router();

const CONTENT_TYPES = ["page", "banner", "article", "product", "email", "block"];
function validateContent(b: Body, existing?: ContentRow) {
  const title = b.title?.trim() || existing?.title;
  if (!title) throw bad("Title is required");
  const slug = (b.slug?.trim() || existing?.slug || slugify(title)).toLowerCase().replace(/[^a-z0-9-_/]/g, "-");
  const type = contentTypes().includes(b.type) ? b.type : existing?.type || "page";
  const fields = b.fields && typeof b.fields === "object" ? { ...b.fields } : existing?.fields || {};
  if (fields.blocks !== undefined) fields.blocks = cleanBlocks(fields.blocks, type);
  checkModel(type, fields, !!existing?.publish_at); // it will go live by itself
  const language = Object.hasOwn(LANGUAGES, b.language ?? "") ? b.language : (existing?.language ?? "en");
  return { title, slug, type, fields, language };
}
const contentTypes = (): string[] => [...CONTENT_TYPES, ...listModels().map((m) => m.key)];
/** Add an item with its first version. */
function insertContent(c: { type: string; title: string; slug: string; fields: ContentRow["fields"]; language: string; translation_of?: number | null }): ContentRow {
  let slug = c.slug;
  for (let i = 2; get("SELECT id FROM content WHERE slug = ?", slug); i++) slug = `${c.slug}-${i}`;
  const newId = tx(() => {
    const r = run("INSERT INTO content (type, title, slug, fields, language, translation_of) VALUES (?,?,?,?,?,?)", c.type, c.title, slug, JSON.stringify(c.fields), c.language, c.translation_of ?? null);
    run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,1,?,?)", r.lastInsertRowid, c.title, JSON.stringify(c.fields));
    return Number(r.lastInsertRowid);
  });
  return get<ContentRow>("SELECT * FROM content WHERE id = ?", newId)!;
}

/** Before the draft moves on, remember which version visitors see. */
function keepLive(c: ContentRow): void {
  if (c.live_version !== null) return;
  if (!get("SELECT id FROM content_versions WHERE content_id = ? AND version = ?", c.id, c.version)) run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,?,?,?)", c.id, c.version, c.title, JSON.stringify(c.fields));
  run("UPDATE content SET live_version = ? WHERE id = ?", c.version, c.id);
}
/** Make a copy of an older version the newest draft. */
function bringBack(c: ContentRow, v: ContentVersionRow): void {
  tx(() => {
    if (c.status === "published") keepLive(c);
    run("UPDATE content SET title=?, fields=?, version=?, rev=rev+1, autosaved=0, updated_at=datetime('now') WHERE id=?", v.title, JSON.stringify(v.fields), c.version + 1, c.id);
    run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,?,?,?)", c.id, c.version + 1, v.title, JSON.stringify(v.fields));
  });
}
const goLive = (contentId: number): void => void run("UPDATE content SET status='published', publish_at=NULL, live_version=version, autosaved=0, rev=rev+1, updated_at=datetime('now') WHERE id=?", contentId);

router.get("/content/types", (req, res) => res.json(contentTypes()));

// ------------------------------------------------------------------ page editor
/** Only the app itself may show these pages in a frame, and they never run scripts. */
const framed = (res: express.Response): express.Response =>
  res.set({ "X-Frame-Options": "SAMEORIGIN", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data: https:; media-src 'self'; frame-src https://www.youtube-nocookie.com https://player.vimeo.com; frame-ancestors 'self'" }).type("html");
const viewAs = (v: unknown): number | undefined => (v === undefined || v === null || v === "" ? undefined : Number(v) || 0);

router.get("/content/design", (req, res) => res.json(getDesign()));
router.put(
  "/content/design",
  wrap((req, res) => {
    const d = cleanDesign(req.body ?? {});
    saveDesign(d);
    logActivity("content", "Site design changed");
    res.json(d);
  }),
);
/** The page as it is saved: ?edit=1 for the editor, ?live=1 for what visitors see, ?as=audience. */
router.get(
  "/content/:id/canvas",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    const shown = req.query.live ? liveContent(c) : c;
    if (!shown) return framed(res).send("<p style='font:16px system-ui;padding:24px'>Visitors can't see this page yet. It has not been published.</p>");
    framed(res).send(renderCanvas(shown, { edit: req.query.edit === "1", as: viewAs(req.query.as) }));
  }),
);
/** Draw a page that is being edited, before anything is saved. */
router.post(
  "/content/:id/canvas",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    const d = req.body?.design ? cleanDesign(req.body.design) : getDesign();
    const blocks = cleanBlocks(req.body?.blocks, c.type);
    res.json({ design: designCss(d), body: renderBody({ ...c, fields: { ...c.fields, blocks } as unknown as ContentRow["fields"] }, d, { edit: req.body?.edit !== false, as: viewAs(req.body?.as) }) });
  }),
);

router.get("/content/languages", (req, res) => res.json(LANGUAGES));
router.post("/content/check", wrap((req, res) => res.json(checkBrand(String(req.body?.text ?? "").slice(0, 50_000)))));

// Custom content types: the fields an item of that type has.
router.get("/content/models", (req, res) => res.json(listModels().map((m) => ({ ...m, items: get<{ n: number }>("SELECT COUNT(*) n FROM content WHERE type = ?", m.key)!.n }))));
router.post(
  "/content/models",
  wrap((req, res) => {
    const m = validateModel(req.body ?? {});
    const key = slugify(m.name);
    if (key.length < 2 || contentTypes().includes(key)) throw bad(`There is already a content type called "${m.name}"`);
    run("INSERT INTO content_models (key, name, fields) VALUES (?,?,?)", key, m.name, JSON.stringify(m.fields));
    logActivity("content", `Content type "${m.name}" created`);
    res.status(201).json(get<ContentModelRow>("SELECT * FROM content_models WHERE key = ?", key));
  }),
);
router.put(
  "/content/models/:id",
  wrap((req, res) => {
    const m = validateModel(req.body ?? {});
    if (!run("UPDATE content_models SET name=?, fields=? WHERE id=?", m.name, JSON.stringify(m.fields), id(req)).changes) throw notFound("Content type");
    res.json(get<ContentModelRow>("SELECT * FROM content_models WHERE id = ?", id(req)));
  }),
);
router.delete(
  "/content/models/:id",
  wrap((req, res) => {
    const m = get<ContentModelRow>("SELECT * FROM content_models WHERE id = ?", id(req));
    const used = m && get<{ n: number }>("SELECT COUNT(*) n FROM content WHERE type = ?", m.key)!.n;
    if (used) throw bad(`${used} item${used === 1 ? " uses" : "s use"} this type. Delete or change them first.`);
    run("DELETE FROM content_models WHERE id = ?", id(req));
    res.status(204).end();
  }),
);
router.get(
  "/content",
  wrap((req, res) => {
    const where: string[] = [];
    const params: string[] = [];
    const status = queryString(req.query.status);
    const type = queryString(req.query.type);
    if (status) {
      where.push("status = ?");
      params.push(status);
    }
    if (type) {
      where.push("type = ?");
      params.push(type);
    }
    const q = queryString(req.query.q)?.trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
      where.push("(title LIKE ? ESCAPE '\\' OR slug LIKE ? ESCAPE '\\' OR fields LIKE ? ESCAPE '\\')");
      params.push(like, like, like);
    }
    res.json(all(`SELECT * FROM content ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY updated_at DESC`, ...params));
  }),
);
// Public content delivery API (only published items).
router.get(
  "/content/delivery/:slug",
  wrap((req, res) => {
    const c = publishedContent(String(req.params.slug), queryString(req.query.lang));
    if (!c) throw notFound("Published content");
    const { id, type, title, slug, fields, version, language, updated_at } = c;
    res.set("Access-Control-Allow-Origin", "*").json({ id, type, title, slug, fields, version, language, updated_at });
  }),
);
router.get(
  "/content/:id",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    const root = c.translation_of ?? c.id;
    res.json({ ...c, translations: all("SELECT id, language, title, status, slug FROM content WHERE (id = ? OR translation_of = ?) AND id != ? ORDER BY language", root, root, c.id), versions: all("SELECT id, version, title, created_at FROM content_versions WHERE content_id = ? ORDER BY version DESC", c.id) });
  }),
);
router.post(
  "/content",
  wrap((req, res) => {
    const c = validateContent(req.body);
    if (get("SELECT id FROM content WHERE slug = ?", c.slug)) throw bad(`Slug "${c.slug}" is already used`);
    const made = insertContent(c);
    logActivity("content", `Content "${c.title}" created`);
    res.status(201).json(made);
  }),
);
router.post(
  "/content/:id/duplicate",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    const made = insertContent({ ...c, title: `${c.title} (copy)`, slug: `${c.slug}-copy`, translation_of: null });
    logActivity("content", `"${c.title}" copied`);
    res.status(201).json(made);
  }),
);
/** Make a draft in another language. Claude translates it; without Claude the text is copied to translate by hand. */
router.post(
  "/content/:id/translate",
  wrap(async (req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    const to = String(req.body?.language ?? "");
    if (!Object.hasOwn(LANGUAGES, to)) throw bad("Pick a language");
    const root = c.translation_of ?? c.id;
    const there = () => get("SELECT id FROM content WHERE language = ? AND (id = ? OR translation_of = ?)", to, root, root);
    if (there()) throw bad(`There is already a version in ${LANGUAGES[to]}`);
    const t = await translateContent(c.title, c.fields, c.language, to);
    if (there()) throw bad(`There is already a version in ${LANGUAGES[to]}`);
    const made = insertContent({ type: c.type, title: t.title, slug: `${c.slug}-${to}`, fields: t.fields, language: to, translation_of: root });
    logActivity("content", `"${c.title}" translated to ${LANGUAGES[to]} (draft)`);
    res.status(201).json({ ...made, source: t.source, note: t.note });
  }),
);
router.put(
  "/content/:id",
  wrap((req, res) => {
    const existing = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!existing) throw notFound("Content");
    const c = validateContent(req.body, existing);
    const clash = get("SELECT id FROM content WHERE slug = ? AND id != ?", c.slug, existing.id);
    if (clash) throw bad(`Slug "${c.slug}" is already used`);
    if (req.body.rev !== undefined && Number(req.body.rev) !== existing.rev) throw new HttpError(409, "Someone else changed this page. Load their version to continue.");
    // Autosave keeps writing to the same draft. A version that was published, or saved on purpose, is never overwritten.
    const reuse = req.body.autosave === true && existing.autosaved === 1 && existing.version !== existing.live_version;
    const version = reuse ? existing.version : existing.version + 1;
    tx(() => {
      if (existing.status === "published") keepLive(existing);
      run("UPDATE content SET type=?, title=?, slug=?, fields=?, language=?, version=?, rev=rev+1, autosaved=?, updated_at=datetime('now') WHERE id=?", c.type, c.title, c.slug, JSON.stringify(c.fields), c.language, version, req.body.autosave === true ? 1 : 0, existing.id);
      if (reuse) run("UPDATE content_versions SET title=?, fields=?, created_at=datetime('now') WHERE content_id=? AND version=?", c.title, JSON.stringify(c.fields), existing.id, version);
      else run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,?,?,?)", existing.id, version, c.title, JSON.stringify(c.fields));
    });
    res.json(get<ContentRow>("SELECT * FROM content WHERE id = ?", existing.id));
  }),
);
router.post(
  "/content/:id/publish",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    checkModel(c.type, c.fields, true);
    const at = req.body.publish_at ? new Date(req.body.publish_at) : null;
    if (at && isNaN(at.getTime())) throw bad("Invalid publish date");
    if (at && at > new Date()) {
      // A page that is live stays live until its changes go out.
      run("UPDATE content SET status=CASE status WHEN 'published' THEN 'published' ELSE 'scheduled' END, publish_at=?, rev=rev+1, updated_at=datetime('now') WHERE id=?", at.toISOString(), c.id);
      if (c.status === "published") keepLive(c);
      logActivity("content", `"${c.title}" scheduled for ${at.toUTCString()}`);
    } else {
      goLive(c.id);
      logActivity("content", `"${c.title}" published`);
    }
    res.json(get<ContentRow>("SELECT * FROM content WHERE id = ?", c.id));
  }),
);
router.post(
  "/content/:id/unpublish",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    run("UPDATE content SET status='draft', publish_at=NULL, live_version=NULL, rev=rev+1, updated_at=datetime('now') WHERE id=?", c.id);
    logActivity("content", `"${c.title}" unpublished`);
    res.json(get<ContentRow>("SELECT * FROM content WHERE id = ?", c.id));
  }),
);
router.post(
  "/content/:id/restore/:version",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    const v = get<ContentVersionRow>("SELECT * FROM content_versions WHERE content_id = ? AND version = ?", id(req), Number(req.params.version));
    if (!c || !v) throw notFound("Version");
    bringBack(c, v);
    logActivity("content", `"${c.title}" restored to v${v.version}`);
    res.json(get<ContentRow>("SELECT * FROM content WHERE id = ?", c.id));
  }),
);
/** Throw away the draft and go back to what visitors see. The draft stays in the version list. */
router.post(
  "/content/:id/discard",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (!c) throw notFound("Content");
    const v = c.status === "published" && c.live_version !== null && c.live_version !== c.version ? get<ContentVersionRow>("SELECT * FROM content_versions WHERE content_id = ? AND version = ?", c.id, c.live_version) : undefined;
    if (!v) throw bad("There are no unpublished changes");
    bringBack(c, v);
    run("UPDATE content SET live_version = version, publish_at = NULL WHERE id = ?", c.id); // the same words, so nothing changes for visitors
    res.json(get<ContentRow>("SELECT * FROM content WHERE id = ?", c.id));
  }),
);
router.delete(
  "/content/:id",
  wrap((req, res) => {
    const c = get<ContentRow>("SELECT * FROM content WHERE id = ?", id(req));
    if (c) {
      const used = c.type === "block" ? all<ContentRow>("SELECT * FROM content WHERE type != 'block'").filter((p) => [p, liveContent(p)].some((x) => ((x?.fields.blocks ?? []) as { ref?: number }[]).some((b) => b.ref === c.id))) : [];
      if (used.length) throw bad(`This block is used on ${used.map((p) => `"${p.title}"`).join(", ")}. Remove it there first.`);
      run("DELETE FROM content WHERE id = ?", c.id);
      logActivity("content", `Content "${c.title}" deleted`);
    }
    res.status(204).end();
  }),
);

/** Publish scheduled content whose time has come. Called on an interval. */
export function publishScheduled(): void {
  const due = all<ContentRow>("SELECT * FROM content WHERE publish_at IS NOT NULL AND status IN ('scheduled','published') AND publish_at <= ?", new Date().toISOString());
  for (const c of due) {
    goLive(c.id);
    logActivity("content", `"${c.title}" published on schedule`);
  }
}
