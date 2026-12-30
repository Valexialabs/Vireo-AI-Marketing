// Custom content types, and finished pages: the public one and the one inside the page editor.
import { all, get, liveContent } from "@vireo/db";
import type { ContentFields, ContentModelRow, ContentRow, ModelField } from "@vireo/db";
import { config } from "../config.ts";
import { bad, safeLink, slugify } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { CSS, EDIT_CSS, drawBlocks, esc, plain } from "./blocks.ts";
import type { Block, DrawOptions } from "./blocks.ts";
import { designCss, getDesign } from "./design.ts";
import type { Design } from "./design.ts";
import { sdkKey } from "./sdkKey.ts";
import { setting } from "./settings.ts";

// ------------------------------------------------------------------ custom content types
const FIELD_TYPES: readonly ModelField["type"][] = ["text", "long_text", "number", "date", "image", "choice"];
export const listModels = (): ContentModelRow[] => all<ContentModelRow>("SELECT * FROM content_models ORDER BY name");

export function validateModel(b: Body): { name: string; fields: ModelField[] } {
  const name = String(b.name ?? "").trim().slice(0, 60);
  if (!name) throw bad("Give the content type a name");
  const fields = (Array.isArray(b.fields) ? b.fields : []).slice(0, 40).map((f: Body): ModelField => {
    const label = String(f?.label ?? "").trim().slice(0, 60);
    const key = slugify(f?.key || label);
    if (!key) throw bad("Every field needs a name");
    if (["blocks", "headline", "body", "cta_label", "cta_url"].includes(key)) throw bad(`"${label}" is already on every item`);
    if (!FIELD_TYPES.includes(f.type)) throw bad("Unknown field type");
    const options = (Array.isArray(f.options) ? f.options : []).map((o) => String(o).trim()).filter(Boolean).slice(0, 50);
    if (f.type === "choice" && options.length < 2) throw bad(`"${label}" needs at least two choices`);
    return { key, label: label || key, type: f.type, required: f.required === true, ...(f.type === "choice" ? { options } : {}) };
  });
  if (!fields.length) throw bad("Add at least one field");
  if (new Set(fields.map((f) => f.key)).size !== fields.length) throw bad("Two fields have the same name");
  return { name, fields };
}

/** Check an item against its content type. Missing required fields only matter when it goes live. */
export function checkModel(type: string, fields: ContentFields, publishing: boolean): void {
  const model = get<ContentModelRow>("SELECT * FROM content_models WHERE key = ?", type);
  for (const f of model?.fields ?? []) {
    const v = fields[f.key];
    if (v === undefined || v === null || v === "") {
      if (f.required && publishing) throw bad(`Fill in "${f.label}" before you publish`);
      continue;
    }
    if (f.type === "number" && !Number.isFinite(Number(v))) throw bad(`"${f.label}" must be a number`);
    if (f.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw bad(`"${f.label}" must be a date`);
    if (f.type === "image" && !safeLink(v)) throw bad(`"${f.label}" must be an image address`);
    if (f.type === "choice" && !f.options?.includes(String(v))) throw bad(`"${f.label}" must be one of: ${f.options?.join(", ")}`);
  }
}

// ------------------------------------------------------------------ public pages
const LIVE = "status = 'published'";
/** The published item at an address, in the language asked for when there is a translation. Always the published version, never the draft. */
export function publishedContent(slug: string, lang?: string): ContentRow | undefined {
  const c = get<ContentRow>(`SELECT * FROM content WHERE slug = ? AND ${LIVE}`, slug);
  const other = c && lang && c.language !== lang ? get<ContentRow>(`SELECT * FROM content WHERE language = ? AND ${LIVE} AND (translation_of = ? OR id = ? OR translation_of = ?)`, lang, c.id, c.translation_of ?? -1, c.translation_of ?? -1) : undefined;
  const found = other ?? c;
  return found && liveContent(found);
}

/** The blocks of an item. Items without blocks still get a page from their standard fields. */
export function blocksOf(c: Pick<ContentRow, "title" | "fields">): Block[] {
  const f = c.fields;
  if (Array.isArray(f.blocks) && f.blocks.length) return f.blocks as unknown as Block[];
  return [{ kind: "hero", headline: f.headline || c.title, body: f.body ?? "", cta_label: f.cta_label ?? "", cta_url: f.cta_url ?? "", image: f.image_url ?? "", alt: f.image_alt ?? "" }];
}

const base = (): string => config.site.publicUrl.replace(/\/$/, "");
const href = (v: ContentRow): string => `${base()}/p/${v.slug.split("/").map(encodeURIComponent).join("/")}`;
const versionsOf = (c: ContentRow): ContentRow[] => all<ContentRow>(`SELECT * FROM content WHERE (id = ? OR translation_of = ?) AND ${LIVE} ORDER BY language`, c.translation_of ?? c.id, c.translation_of ?? c.id);

export function renderBody(c: ContentRow, d: Design, o: DrawOptions): string {
  const versions = o.edit ? [] : versionsOf(c);
  const name = d.name || (d.logo ? "" : setting("workspaceName"));
  const header = d.menu.length || d.logo || d.name ? `<header class="site"><div class="in"><a class="logo" href="${esc(d.menu[0]?.url ?? "/")}">${d.logo ? `<img src="${esc(d.logo)}" alt="${esc(d.name || setting("workspaceName"))}">` : ""}${esc(name)}</a>${d.menu.length ? `<nav aria-label="Menu">${d.menu.map((m) => `<a href="${esc(m.url)}">${esc(m.label)}</a>`).join("")}</nav>` : ""}</div></header>` : "";
  const langs = versions.length > 1 ? `<nav class="langs in" aria-label="Language">${versions.map((v) => (v.id === c.id ? `<b>${esc(v.language.toUpperCase())}</b>` : `<a href="${esc(href(v))}" hreflang="${esc(v.language)}">${esc(v.language.toUpperCase())}</a>`)).join("")}</nav>` : "";
  const blocks = c.type === "block" && !(Array.isArray(c.fields.blocks) && c.fields.blocks.length) ? [] : Array.isArray(c.fields.blocks) && o.edit ? (c.fields.blocks as unknown as Block[]) : blocksOf(c);
  return `${c.type === "block" ? "" : header}${langs}<main${o.slots ? ` data-vireo-page="${c.id}"` : ""}>${drawBlocks(blocks, o)}</main>${d.footer && c.type !== "block" ? `<footer class="site"><div class="in">${esc(d.footer)}</div></footer>` : ""}`;
}
const shell = (c: ContentRow, d: Design, head: string, body: string): string =>
  `<!doctype html><html lang="${esc(c.language)}"${c.language === "ar" ? ' dir="rtl"' : ""}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(c.title)} | ${esc(setting("workspaceName"))}</title><style id="design">${designCss(d)}</style><style>${CSS}</style>${head}</head><body>${body}</body></html>`;

/** A page inside the editor or a comparison: no scripts, so looking at it never counts as a visit. */
export const renderCanvas = (c: ContentRow, o: DrawOptions): string => shell(c, getDesign(), o.edit ? `<style>${EDIT_CSS}</style>` : "", renderBody(c, getDesign(), o));

/** The complete public page. */
export function renderPage(c: ContentRow): string {
  const f = c.fields;
  const blocks = blocksOf(c).filter((b) => !b.audience_id); // what everyone sees
  const versions = versionsOf(c);
  const description = plain(f.body || blocks.find((b) => b.body)?.body || c.title).slice(0, 155);
  const faq = blocks.filter((b) => b.kind === "faq").flatMap((b) => b.items ?? []);
  const data = [
    { "@context": "https://schema.org", "@type": c.type === "article" ? "Article" : "WebPage", headline: c.title, name: c.title, description, inLanguage: c.language, dateModified: c.updated_at },
    ...(faq.length ? [{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: faq.map((i) => ({ "@type": "Question", name: i.question, acceptedAnswer: { "@type": "Answer", text: plain(i.answer) } })) }] : []),
  ];
  const head = `<meta name="description" content="${esc(description)}">${base() ? `<link rel="canonical" href="${esc(href(c))}">` : ""}${versions.length > 1 ? versions.map((v) => `<link rel="alternate" hreflang="${esc(v.language)}" href="${esc(href(v))}">`).join("") : ""}<script src="/sdk/vireo.js" data-key="${esc(sdkKey())}"></script><script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`;
  return shell(c, getDesign(), head, renderBody(c, getDesign(), { slots: true }));
}
