// The building blocks of a page: what each may hold, and how it is drawn.
// Everything typed by people is escaped here; the only markup is **bold**, *italic*, [links](url) and "- " lists.
import { get, liveContent } from "@vireo/db";
import type { ContentRow } from "@vireo/db";
import type { Json } from "@vireo/core";
import { isAlgorithm, recommend } from "@vireo/engine";
import { bad, safeLink } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { storefront } from "./commerce.ts";
import { isColor, readableOn } from "./design.ts";

const BLOCKS = {
  hero: ["headline", "body", "cta_label", "cta_url", "image", "alt"],
  text: ["headline", "body"],
  image: ["image", "alt", "caption"],
  cards: ["headline"],
  button: ["cta_label", "cta_url"],
  quote: ["body", "author"],
  faq: ["headline"],
  products: ["headline", "algorithm"],
  video: ["video", "caption"],
  divider: [],
  shared: [],
} as const satisfies Record<string, readonly string[]>;
type BlockKind = keyof typeof BLOCKS;
const ITEMS: Partial<Record<BlockKind, readonly string[]>> = { faq: ["question", "answer"], cards: ["headline", "body", "image", "alt", "cta_label", "cta_url"] };
const LINKS = new Set(["image", "cta_url", "video"]);
/** The looks people can choose. The first is the normal one and is not stored. */
const STYLES = {
  bg: ["none", "soft", "brand", "dark", "custom"],
  align: ["left", "center", "right"],
  space: ["normal", "small", "large"],
  width: ["normal", "narrow", "full"],
  layout: ["side", "side-left", "stacked", "cover"],
  cols: ["3", "2", "4", "1"],
  hide: ["", "phone", "computer"],
} as const;
type Style = Partial<Record<keyof typeof STYLES | "color", string>>;
export interface Block {
  kind: BlockKind;
  items?: Record<string, string>[];
  style?: Style;
  /** Only visitors in this audience see the block. */
  audience_id?: number;
  /** For a shared block: the content item it shows. */
  ref?: number;
  [field: string]: Json | undefined | Style | Record<string, string>[];
}

const clean = (b: Body, fields: readonly string[]): Record<string, string> =>
  Object.fromEntries(fields.map((f) => {
    const v = String(b[f] ?? "").trim().slice(0, 10_000);
    if (v && LINKS.has(f) && !safeLink(v)) throw bad("Links and images must start with https:// or /");
    return [f, v];
  }));

export function cleanBlocks(input: unknown, type: string): Block[] {
  if (!Array.isArray(input)) return [];
  if (input.length > 60) throw bad("A page can have up to 60 blocks");
  return input.map((b: Body) => {
    if (typeof b?.kind !== "string" || !Object.hasOwn(BLOCKS, b.kind)) throw bad("Unknown block");
    const kind = b.kind as BlockKind;
    const out: Block = { kind, ...clean(b, BLOCKS[kind]) };
    if (kind === "shared") {
      if (type === "block") throw bad("A shared block can't hold another shared block");
      if (!get("SELECT id FROM content WHERE id = ? AND type = 'block'", Number(b.ref) || 0)) throw bad("That shared block no longer exists");
      out.ref = Number(b.ref);
    }
    const item = ITEMS[kind];
    if (item) out.items = (Array.isArray(b.items) ? b.items : []).slice(0, 40).map((i: Body) => clean(i ?? {}, item)).filter((i) => Object.values(i).some(Boolean));
    const style: Style = {};
    for (const [k, options] of Object.entries(STYLES) as [keyof typeof STYLES, readonly string[]][]) if (options.indexOf(b.style?.[k]) > 0) style[k] = b.style[k];
    if (style.bg === "custom") style.color = isColor(b.style.color) ? b.style.color : "#ffffff";
    if (Object.keys(style).length) out.style = style;
    if (Number(b.audience_id) > 0) out.audience_id = Number(b.audience_id);
    return out;
  });
}

// ------------------------------------------------------------------ text
const esc = (v: unknown): string => String(v ?? "").replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
export { esc };
/** One line of text with links, bold and italic. Links are taken out first so their addresses stay whole. */
function inline(text: string): string {
  const parts = text.split(/(\[[^\]\n]+\]\([^\s)]+\))/);
  return parts.map((p, i) => {
    const link = i % 2 ? /^\[([^\]]+)\]\(([^\s)]+)\)$/.exec(p) : null;
    const url = link && safeLink(link[2]);
    if (link && url) return `<a href="${esc(url)}">${emphasis(link[1]!)}</a>`;
    return emphasis(p);
  }).join("");
}
const emphasis = (t: string): string => esc(t).replace(/\*\*(?=\S)([^\n]+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*\w])\*(?=[^\s*])([^*\n]+?)\*(?!\*)/g, "$1<i>$2</i>");
export function rich(v: unknown): string {
  return String(v ?? "").split(/\n{2,}/).filter((p) => p.trim()).map((p) => {
    const lines = p.trim().split("\n");
    return lines.every((l) => /^- /.test(l)) ? `<ul>${lines.map((l) => `<li>${inline(l.slice(2))}</li>`).join("")}</ul>` : `<p>${lines.map(inline).join("<br>")}</p>`;
  }).join("");
}
/** The same text without markup, for descriptions and search engines. */
export const plain = (v: unknown): string => String(v ?? "").replace(/\[([^\]\n]+)\]\([^\s)]+\)/g, "$1").replace(/\*\*([^\n]+?)\*\*/g, "$1").replace(/^- /gm, "").replace(/\s+/g, " ").trim();

// ------------------------------------------------------------------ drawing
export interface DrawOptions {
  /** Drawing for the page editor: mark what can be edited and show empty places. */
  edit?: boolean;
  /** Show the page as someone in this audience (0: in none of them). Without it, everything is drawn. */
  as?: number;
  /** On the public page, blocks for an audience are left out and filled in for the right visitors. */
  slots?: boolean;
}
const img = (src: unknown, alt: unknown): string => { const s = src && safeLink(src); return s ? `<img src="${esc(s)}" alt="${esc(alt)}">` : ""; };

function draw(b: Block, first: boolean, edit: boolean): string {
  /** A text people can click and type in. */
  const t = (tag: string, field: string, v: unknown, hint: string, long = false): string =>
    v || edit ? `<${tag}${edit ? ` data-f="${field}"${long ? " data-rich" : ""} data-hint="${hint}"` : ""}${long ? ' class="copy"' : ""}>${long ? rich(v) : esc(v)}</${tag}>` : "";
  const button = (label: unknown, url: unknown, at = ""): string => {
    const s = url && safeLink(url);
    if (edit) return `<p><span class="btn" data-f="${at}cta_label" data-hint="Button text"${s ? "" : ' data-nolink'}>${esc(label)}</span></p>`;
    return label && s ? `<p><a class="btn" href="${esc(s)}">${esc(label)}</a></p>` : "";
  };
  const picture = (src: unknown, alt: unknown, at = ""): string => (edit ? `<div class="pic" data-img="${at}">${img(src, alt) || `<span class="noimg">Click to pick an image, or drop one here</span>`}</div>` : img(src, alt));
  const head = (v: unknown): string => t(first ? "h1" : "h2", "headline", v, "Headline");
  const items = b.items ?? [];
  switch (b.kind) {
    case "hero": {
      const empty = !b.image && !(edit && b.style?.layout);
      return `<section class="hero ${empty ? "nopic" : (b.style?.layout ?? "side")}"><div>${head(b.headline)}${t("div", "body", b.body, "Text", true)}${b.cta_label || edit ? button(b.cta_label, b.cta_url) : ""}</div>${empty ? "" : picture(b.image, b.alt)}</section>`;
    }
    case "text": return `<section class="text">${head(b.headline)}${t("div", "body", b.body, "Write something", true)}</section>`;
    case "image": return `<figure>${picture(b.image, b.alt)}${t("figcaption", "caption", b.caption, "Caption")}</figure>`;
    case "cards": return `<section>${head(b.headline)}<div class="cards c${b.style?.cols ?? "3"}">${items.map((i, n) => `<div class="card">${i.image || edit ? picture(i.image, i.alt, `items.${n}.`) : ""}${t("h3", `items.${n}.headline`, i.headline, "Title")}${t("div", `items.${n}.body`, i.body, "Text", true)}${i.cta_label || edit ? button(i.cta_label, i.cta_url, `items.${n}.`) : ""}</div>`).join("")}</div></section>`;
    case "button": return button(b.cta_label, b.cta_url);
    case "quote": return `<blockquote>${t("div", "body", b.body, "What they said", true)}${t("cite", "author", b.author, "Who said it")}</blockquote>`;
    case "faq": return `<section class="text">${head(b.headline)}${items.map((i, n) => (i.question || edit ? `<details${edit ? " open" : ""}><summary>${t("span", `items.${n}.question`, i.question, "Question")}</summary>${t("div", `items.${n}.answer`, i.answer, "Answer", true)}</details>` : "")).join("")}</section>`;
    case "products": {
      const shop = new Map(storefront().map((p) => [p.sku, p]));
      const picks = recommend(isAlgorithm(b.algorithm) ? b.algorithm : "popular", { limit: 4 }).flatMap((r) => shop.get(r.sku) ?? []);
      return picks.length || edit ? `<section>${head(b.headline)}<div class="cards c4">${picks.map((p) => `<div class="card">${img(p.image, p.name)}<b>${esc(p.name)}</b><span>$${p.price.toFixed(2)}</span></div>`).join("") || "<p>Products appear here once visitors look at them.</p>"}</div></section>` : "";
    }
    case "video": return `<figure>${video(b.video, edit)}${t("figcaption", "caption", b.caption, "Caption")}</figure>`;
    case "divider": return "<hr>";
    case "shared": {
      const c = get<ContentRow>("SELECT * FROM content WHERE id = ? AND type = 'block'", b.ref ?? 0);
      const shown = c && (liveContent(c) ?? (edit ? c : undefined));
      const inner = (shown?.fields.blocks as unknown as Block[] | undefined)?.map((x, i) => wrap(x, draw(x, first && i === 0, false))).join("");
      return inner || (edit ? `<p class="noimg">This shared block ${c ? "is empty" : "was deleted"}</p>` : "");
    }
  }
}
function video(v: unknown, edit: boolean): string {
  const url = v ? safeLink(v) : null;
  if (!url) return edit ? `<div class="noimg">Paste a YouTube or Vimeo address on the right</div>` : "";
  const yt = /(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,20})/.exec(url)?.[1];
  const vimeo = /vimeo\.com\/(?:video\/)?(\d{5,12})/.exec(url)?.[1];
  if (edit) return `<div class="noimg">Video: ${esc(yt || vimeo || url.startsWith("/") ? url : "use a YouTube or Vimeo address, or a video from your assets")}</div>`;
  const embed = yt ? `https://www.youtube-nocookie.com/embed/${yt}` : vimeo ? `https://player.vimeo.com/video/${vimeo}` : "";
  return embed ? `<iframe class="video" src="${embed}" title="Video" loading="lazy" allow="fullscreen" allowfullscreen></iframe>` : url.startsWith("/") ? `<video class="video" controls preload="metadata" src="${esc(url)}"></video>` : "";
}
function wrap(b: Block, inner: string, attrs = ""): string {
  const s = b.style ?? {};
  const cls = ["blk", s.bg && `bg bg-${s.bg}`, s.align && `al-${s.align}`, s.space && `sp-${s.space}`, s.width && `w-${s.width}`, s.hide && `hide-${s.hide}`].filter(Boolean).join(" ");
  const colors = s.bg === "custom" && s.color ? ` style="--bg:${s.color};--fg:${readableOn(s.color)}"` : "";
  return `<div class="${cls}"${colors}${attrs}><div class="in">${inner}</div></div>`;
}

export const drawOne = (b: Block, first: boolean): string => wrap(b, draw(b, first, false));
export function drawBlocks(blocks: Block[], o: DrawOptions = {}): string {
  return blocks.map((b, i) => {
    if (o.slots && b.audience_id) return `<div data-vireo-slot="${i}" hidden></div>`;
    if (o.as !== undefined && b.audience_id && b.audience_id !== o.as) return "";
    return wrap(b, draw(b, i === 0, !!o.edit), o.edit ? ` data-i="${i}"` : "");
  }).join("");
}

export const CSS = `*{box-sizing:border-box}body{margin:0;font:17px/1.65 var(--font);color:var(--ink);background:var(--paper)}main{padding:0 0 60px}
.in{max-width:1080px;margin:0 auto;padding:0 20px}.blk{padding:32px 0}.sp-small{padding:12px 0}.sp-large{padding:80px 0}.w-narrow>.in{max-width:720px}.w-full>.in{max-width:none}
.bg{background:var(--bg);color:var(--fg);--ink:var(--fg);padding:56px 0}.bg.sp-small{padding:24px 0}.bg.sp-large{padding:104px 0}.bg-soft{--bg:color-mix(in srgb,var(--brand) 9%,var(--paper));--fg:inherit;color:inherit}.bg-brand{--bg:var(--brand);--fg:var(--on-brand)}.bg-dark{--bg:#10151b;--fg:#fff}
.al-center{text-align:center}.al-center .text,.al-center blockquote,.al-center .copy{margin-inline:auto}.al-right{text-align:right}.al-right .text,.al-right .copy{margin-inline-start:auto}
h1{font-size:clamp(32px,5vw,54px);line-height:1.08;letter-spacing:-.02em;margin:0 0 16px;text-wrap:balance}h2{font-size:28px;line-height:1.2;margin:0 0 12px;text-wrap:balance}h3{font-size:20px;line-height:1.3;margin:0}section,figure,blockquote{margin:0}p,ul{margin:0 0 14px}ul{padding-inline-start:22px;text-align:start}.copy{max-width:68ch}.copy a{color:inherit}
.hero{display:grid;gap:40px;align-items:center}.hero.side,.hero.side-left{grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr))}.hero.side-left>:last-child{order:-1}.hero .btn{margin-top:8px}.hero.cover{position:relative;min-height:min(70vh,560px);padding:48px;color:#fff;border-radius:var(--r);overflow:hidden}.hero.cover>div:first-child{position:relative;z-index:1;text-shadow:0 1px 12px rgb(0 0 0/.5)}.hero.cover::after{content:"";position:absolute;inset:0;background:rgb(0 0 0/.42);pointer-events:none}.hero.cover>img,.hero.cover>.pic{position:absolute;inset:0;width:100%;height:100%;border-radius:0}.hero.cover>.pic img{width:100%;height:100%;object-fit:cover;border-radius:0}.hero.cover>img{object-fit:cover}
.w-full .hero.cover{border-radius:0}.text,blockquote{max-width:68ch}img{max-width:100%;display:block;border-radius:var(--r)}figure img{width:100%}figcaption{font-size:15px;opacity:.75;margin-top:8px}blockquote{font-size:22px;border-inline-start:3px solid var(--brand);padding-inline-start:20px}.bg blockquote{border-color:currentColor}cite{font-size:15px;font-style:normal;opacity:.75}
.btn{display:inline-block;background:var(--brand);color:var(--on-brand);padding:12px 22px;border-radius:min(var(--r),28px);text-decoration:none;font-weight:600}.bg-brand .btn{background:var(--on-brand);color:var(--brand)}.btn:focus-visible,summary:focus-visible,a:focus-visible{outline:3px solid currentColor;outline-offset:2px}
details{border-top:1px solid color-mix(in srgb,currentColor 18%,transparent);padding:14px 0;text-align:start}summary{cursor:pointer;font-weight:600}hr{border:0;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent)}.video{width:100%;aspect-ratio:16/9;border:0;border-radius:var(--r);background:#000}
.cards{display:grid;gap:28px;grid-template-columns:repeat(var(--n),minmax(0,1fr))}.c1{--n:1}.c2{--n:2}.c3{--n:3}.c4{--n:4}@media(max-width:800px){.c3,.c4{--n:2}}@media(max-width:560px){.c2,.c3,.c4{--n:1}.hero.cover{padding:28px 20px}}.card{display:flex;flex-direction:column;gap:8px;min-width:0}.card img{aspect-ratio:4/3;object-fit:cover;width:100%}
.site{border-bottom:1px solid color-mix(in srgb,var(--ink) 12%,transparent)}.site .in{display:flex;flex-wrap:wrap;gap:8px 24px;align-items:center;padding-block:14px}.site a{color:inherit;text-decoration:none}.site nav{display:flex;flex-wrap:wrap;gap:4px 20px;margin-inline-start:auto}.site nav a:hover{text-decoration:underline}.logo{display:flex;gap:10px;align-items:center;font-weight:700}.logo img{height:34px;width:auto;border-radius:0}footer.site{border:0;border-top:1px solid color-mix(in srgb,var(--ink) 12%,transparent);font-size:15px;white-space:pre-line}
.langs{display:flex;gap:14px;justify-content:flex-end;font-size:14px;padding-block:12px}.langs a{color:inherit}
@media(max-width:700px){.hide-phone{display:none}}@media(min-width:701px){.hide-computer{display:none}}`;

/** Extra look for the page editor. */
export const EDIT_CSS = `.blk{position:relative;cursor:default}.blk:hover{box-shadow:inset 0 0 0 1px #3b82f6}.blk.sel{box-shadow:inset 0 0 0 2px #2563eb}[data-f]{outline:0;border-radius:4px;cursor:text;min-width:40px}[data-f]:hover{box-shadow:0 0 0 2px rgb(59 130 246/.35)}[data-f]:focus{box-shadow:0 0 0 2px #2563eb}[data-f]:empty::before{content:attr(data-hint);opacity:.45}.btn[data-nolink]{outline:2px dashed #f59e0b;outline-offset:3px}.pic{cursor:pointer;position:relative}.pic:hover{outline:3px solid #3b82f6;outline-offset:-3px}.noimg{display:grid;place-items:center;text-align:center;padding:24px;min-height:160px;border:2px dashed color-mix(in srgb,currentColor 35%,transparent);border-radius:var(--r);opacity:.75;font-size:15px;margin:0}.hero.cover .noimg{height:100%;background:#334155}.hero.cover>.pic{z-index:0}.hide-phone,.hide-computer{display:block!important}
.ed-bar{position:absolute;z-index:50;top:0;right:8px;display:flex;gap:2px;background:#0f172a;color:#fff;border-radius:0 0 8px 8px;padding:3px;font:600 12px/1 system-ui,sans-serif}.ed-bar button,.ed-bar .grip{all:unset;box-sizing:border-box;padding:7px 8px;border-radius:5px;cursor:pointer}.ed-bar .grip{cursor:grab;-webkit-user-drag:element;user-select:none}.ed-bar button:hover{background:#334155}.ed-bar button:focus-visible{outline:2px solid #93c5fd}
.ed-tag{position:absolute;z-index:40;left:8px;top:0;background:#7c3aed;color:#fff;font:600 11px/1 system-ui,sans-serif;padding:5px 8px;border-radius:0 0 6px 6px}.ed-line{height:0;border-top:4px solid #2563eb;margin:-2px 0}.ed-end{margin:24px auto 0;max-width:1040px;border:2px dashed #94a3b8;border-radius:10px;padding:22px;text-align:center;color:#475569;font:500 15px/1.4 system-ui,sans-serif;background:repeating-linear-gradient(45deg,#f1f5f9 0 8px,#fff 8px 16px)}.ed-end button{all:unset;color:#1d4ed8;text-decoration:underline;cursor:pointer}.ed-end button:focus-visible{outline:2px solid #2563eb}
.ed-rich{position:absolute;z-index:60;display:flex;gap:2px;background:#0f172a;border-radius:8px;padding:3px}.ed-rich button{all:unset;color:#fff;font:600 13px/1 system-ui,sans-serif;padding:8px 10px;border-radius:5px;cursor:pointer}.ed-rich button:hover{background:#334155}`;
