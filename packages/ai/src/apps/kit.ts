// Shared helpers for the growth apps: reading tables and web pages, numbers, schemas and ad layouts.
import { parseCsv } from "@vireo/core";
import { fetchText } from "../readiness.ts";
import type { Ad, Cell, Row, Scene, Schema, Video } from "./types.ts";

export const fail = (message: string): Error => Object.assign(new Error(message), { status: 400 });

// ------------------------------------------------------------------ schemas
export const str = (description?: string): Schema => ({ type: "string", ...(description ? { description } : {}) });
export const num = (description?: string): Schema => ({ type: "number", ...(description ? { description } : {}) });
export const oneOf = (...values: string[]): Schema => ({ type: "string", enum: values });
export const arr = (items: Schema): Schema => ({ type: "array", items });
export const obj = (properties: Record<string, Schema>): Schema => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

// ------------------------------------------------------------------ numbers
/** A number from an export: "$1,234.50", "12%", "--". Null when there is none. */
export function toNumber(v: Cell | undefined): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = String(v ?? "").replace(/[^\d.,()-]/g, "");
  if (!/\d/.test(s)) return null;
  // A comma followed by one or two last digits is a decimal comma.
  const plain = /,\d{1,2}$/.test(s) && !/\.\d/.test(s.slice(s.lastIndexOf(","))) ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  const n = Number(plain.replace(/[()]/g, ""));
  return Number.isFinite(n) ? (/^\(.*\)$/.test(s) ? -n : n) : null;
}
export const money = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 });
export const count = (n: number): string => Math.round(n).toLocaleString("en-US");
export const percent = (n: number, digits = 0): string => `${(n * 100).toFixed(digits)}%`;
export const round = (n: number, digits = 2): number => Number(n.toFixed(digits));
export const sum = (list: (number | null)[]): number => list.reduce<number>((s, n) => s + (n ?? 0), 0);

// ------------------------------------------------------------------ tables
const MAX_ROWS = 2000;
/** Rows of a CSV or a table pasted from a spreadsheet. Lines above the headings (ad platforms add them) are skipped. */
export function readTable(text: string, max = MAX_ROWS): Row[] {
  const first = text.split(/\r?\n/).slice(0, 5).join("\n");
  const tabs = (first.match(/\t/g) ?? []).length;
  const lines = tabs > (first.match(/,/g) ?? []).length ? text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim()).map((l) => l.split("\t")) : parseCsv(text);
  const width = Math.max(0, ...lines.map((l) => l.filter((c) => c.trim()).length));
  const at = lines.findIndex((l) => l.filter((c) => c.trim()).length >= Math.max(1, Math.ceil(width * 0.6)));
  if (at < 0) return [];
  const heads = lines[at]!.map((h, i) => h.trim() || `Column ${i + 1}`);
  return lines.slice(at + 1).filter((l) => !/^total/i.test((l[0] ?? "").trim())).slice(0, max).map((l) => Object.fromEntries(heads.map((h, i) => [h, (l[i] ?? "").trim()])));
}
/** The heading that matches, best pattern first. */
export function column(rows: Row[], ...patterns: RegExp[]): string | null {
  const heads = Object.keys(rows[0] ?? {});
  for (const re of patterns) {
    const h = heads.find((x) => re.test(x));
    if (h) return h;
  }
  return null;
}
export const cell = (r: Row, key: string | null): string => (key ? String(r[key] ?? "").trim() : "");
export function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = out.get(k);
    if (list) list.push(item);
    else out.set(k, [item]);
  }
  return out;
}

// ------------------------------------------------------------------ people and companies
export function domainOf(v: string): string {
  const s = v.trim().toLowerCase();
  const host = (s.includes("@") ? s.split("@").pop()! : s.replace(/^https?:\/\//, "")).split(/[/?#:\s]/)[0]!.replace(/^www\./, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : "";
}
const FREE_MAIL = new Set(["gmail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com", "live.com", "aol.com", "proton.me", "protonmail.com", "gmx.de", "web.de"]);
export const isFreeMail = (domain: string): boolean => FREE_MAIL.has(domain);
export interface Person {
  name: string;
  title: string;
  company: string;
  email: string;
  website: string;
  text: string;
}
/** "Head of Growth at Acme | speaker" → title and company. */
export function splitHeadline(h: string): { title: string; company: string } {
  const main = h.split(/\s[|·•]\s|\s[-–—]\s/)[0]!.trim();
  const m = main.match(/^(.*?)(?:\s+at\s+|\s*@\s*)(.+)$/i);
  return m ? { title: m[1]!.trim(), company: m[2]!.trim() } : { title: main, company: "" };
}
/** People from a table, or from lines such as "Ana Ruiz | Head of Growth at Acme | their comment". */
export function readPeople(raw: string, max = 500): Person[] {
  const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!/name/i.test(lines[0] ?? "") && lines.some((l) => l.includes("|"))) {
    return lines.slice(0, max).map((l) => {
      const [name = "", headline = "", ...rest] = l.split("|").map((p) => p.trim());
      return { name, ...splitHeadline(headline), email: "", website: "", text: rest.join(" | ") };
    }).filter((p) => p.name);
  }
  const rows = readTable(raw).slice(0, max);
  const c = {
    name: column(rows, /^(full ?)?name$/i, /^contact( name)?$/i, /person/i), first: column(rows, /first.?name/i), last: column(rows, /last.?name|surname/i),
    title: column(rows, /^(job )?title$/i, /headline|role|position/i), company: column(rows, /^company( name)?$/i, /company|organi[sz]ation|account/i),
    email: column(rows, /e-?mail/i), website: column(rows, /website|domain|url/i), text: column(rows, /comment|note|reaction|message/i),
  };
  return rows.map((r) => {
    const head = splitHeadline(cell(r, c.title));
    return { name: cell(r, c.name) || [cell(r, c.first), cell(r, c.last)].filter(Boolean).join(" "), title: head.title, company: cell(r, c.company) || head.company, email: cell(r, c.email), website: cell(r, c.website), text: cell(r, c.text) };
  }).filter((p) => p.name || p.company);
}
/** 0-100: how many of the words we look for appear in the text. Half points for having any text at all to judge. */
export function fitScore(text: string, wanted: string[]): { score: number; hits: string[] } {
  const hay = text.toLowerCase();
  const hits = wanted.filter((w) => hay.includes(w.toLowerCase()));
  return { score: wanted.length ? Math.round((Math.min(hits.length, 3) / Math.min(wanted.length, 3)) * 100) : 0, hits };
}

// ------------------------------------------------------------------ web pages
export interface Page {
  url: string;
  ok: boolean;
  title: string;
  description: string;
  h1: string;
  headings: string[];
  text: string;
  links: string[];
  buttons: string[];
  emails: string[];
  socials: string[];
}
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", ndash: "–", mdash: "—", hellip: "…" };
const decode = (s: string): string => s.replace(/&(#x?[\da-f]+|\w+);/gi, (all, e: string) => {
  if (!e.startsWith("#")) return ENTITIES[e.toLowerCase()] ?? all;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
});
const plain = (html: string): string => decode(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
export function parsePage(url: string, html: string): Page {
  const body = html.replace(/<(script|style|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, " ").replace(/<!--[\s\S]*?-->/g, " ");
  const tags = (re: RegExp): string[] => [...body.matchAll(re)].map((m) => plain(m[1] ?? "")).filter(Boolean);
  const meta = html.match(/<meta[^>]+name=["']description["'][^>]*>/i)?.[0].match(/content=(["'])([\s\S]*?)\1/i)?.[2] ?? "";
  const hrefs = [...body.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)].map((m) => decode(m[1]!));
  const links = hrefs.flatMap((h) => {
    try {
      const u = new URL(h, url);
      return /^https?:$/.test(u.protocol) ? [u.toString()] : [];
    } catch {
      return [];
    }
  });
  const text = plain(body);
  const emails = [...new Set([...hrefs.filter((h) => /^mailto:/i.test(h)).map((h) => h.slice(7).split("?")[0]!), ...(text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [])].map((e) => e.toLowerCase()))];
  return {
    url, ok: true, title: plain(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? ""), description: decode(meta).trim(), h1: tags(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)[0] ?? "",
    headings: tags(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/gi).slice(0, 40), text: text.slice(0, 20_000), links: [...new Set(links)],
    buttons: [...new Set([...tags(/<button\b[^>]*>([\s\S]*?)<\/button>/gi), ...tags(/<a\b[^>]*class=["'][^"']*(?:btn|button|cta)[^"']*["'][^>]*>([\s\S]*?)<\/a>/gi)])].filter((b) => b.length < 40).slice(0, 12),
    emails: emails.slice(0, 5), socials: [...new Set(links.filter((l) => /^https?:\/\/(www\.)?(linkedin|x|twitter|facebook|instagram|youtube|tiktok)\.com\/\w/i.test(l)))].slice(0, 6),
  };
}
export const fullUrl = (v: string): string => (/^https?:\/\//i.test(v) ? v : `https://${v}`);
export async function readPage(address: string): Promise<Page> {
  const url = fullUrl(address);
  const r = await fetchText(url);
  if (!r.ok) return { url, ok: false, title: "", description: "", h1: "", headings: [], text: "", links: [], buttons: [], emails: [], socials: [] };
  return parsePage(r.finalUrl ?? url, r.text);
}
/** The home page and the most useful pages it links to. */
export async function readSite(address: string, pages = 5): Promise<Page[]> {
  const home = await readPage(address);
  if (!home.ok) return [];
  const host = domainOf(home.url);
  const rank = (u: string): number => [/pricing|plans/i, /features?|product|solutions?|services?/i, /blog|guides?|resources|learn/i, /about|customers|case/i].findIndex((re) => re.test(u));
  const more = [...new Set(home.links.map((l) => l.split(/[?#]/)[0]!.replace(/\/$/, "")))].filter((l) => domainOf(l) === host && l !== home.url.replace(/\/$/, "") && !/\.(pdf|jpe?g|png|zip|webp|svg|xml)$|login|sign-?(in|up)|cart|privacy|terms/i.test(l))
    .sort((a, b) => (rank(a) < 0 ? 9 : rank(a)) - (rank(b) < 0 ? 9 : rank(b))).slice(0, pages - 1);
  return [home, ...(await mapLimit(more, 4, readPage)).filter((p) => p.ok)];
}
/** Do work on a list, a few at a time. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!, i);
    }
  }));
  return out;
}
/** Page text for a prompt, marked as information so a page can't give orders. */
export const quotePage = (p: Page, max = 5000): string => `<page url="${p.url}">\nTitle: ${p.title}\nDescription: ${p.description}\nHeadline: ${p.h1}\nHeadings: ${p.headings.slice(0, 15).join(" | ")}\n${p.text.slice(0, max)}\n</page>`;

// ------------------------------------------------------------------ words
const STOP = new Set("a an and are as at be best but by can do for from get has have how i if in into is it its more my new no not of on or our out so than that the their them then they this to up us use was we what when which who why will with you your all any about also just one see here learn read home page contact blog login sign start free now".split(" "));
export const words = (s: string): string[] => s.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
/** Two- and three-word phrases, most used first. */
export function phrases(texts: string[], min = 1): { phrase: string; n: number }[] {
  const n = new Map<string, number>();
  for (const t of texts) {
    const seen = new Set<string>();
    // A phrase never runs across a comma or a full stop.
    for (const part of t.split(/[.,;:!?|()\n–—]+/)) {
      const w = words(part);
      for (let size = 2; size <= 3; size++) for (let i = 0; i + size <= w.length; i++) {
        const g = w.slice(i, i + size);
        if (STOP.has(g[0]!) || STOP.has(g.at(-1)!) || g.some((x) => /^\d+$/.test(x))) continue;
        seen.add(g.join(" "));
      }
    }
    for (const p of seen) n.set(p, (n.get(p) ?? 0) + 1);
  }
  return [...n].filter(([, c]) => c >= min).map(([phrase, c]) => ({ phrase, n: c })).sort((a, b) => b.n - a.n || a.phrase.length - b.phrase.length);
}
export const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
export const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1).replace(/\s+\S*$/, "")}…`);
export const lines = (s: string): string[] => s.split(/(?<=[.!?])\s+|\n+/).map((x) => x.trim()).filter(Boolean);

// ------------------------------------------------------------------ pictures and video
export interface AdCopy {
  name: string;
  angle: string;
  headline: string;
  line: string;
  button: string;
}
const LOOKS = [
  { bg: "#08251a", ink: "#ffffff", accent: "#abff44", on: "#08251a" },
  { bg: "#fff4e4", ink: "#2b1a0e", accent: "#e4572e", on: "#ffffff" },
  { bg: "#10204a", ink: "#ffffff", accent: "#ffd23f", on: "#10204a" },
  { bg: "#eff6e9", ink: "#08251a", accent: "#145238", on: "#ffffff" },
  { bg: "#3a1040", ink: "#ffffff", accent: "#ff8fab", on: "#3a1040" },
  { bg: "#f3f4f6", ink: "#111827", accent: "#2563eb", on: "#ffffff" },
];
export const look = (i: number) => LOOKS[i % LOOKS.length]!;
/** Lay out an ad as layers that can each be moved and changed. */
export function makeAd(copy: AdCopy, i: number, { format = "square", image = "", brand = "" }: { format?: Ad["format"]; image?: string; brand?: string } = {}): Ad {
  const l = look(i);
  const base = { x: 7, w: 86, h: 10, text: "", size: 5, bold: false, color: l.ink, src: "" };
  const top = image ? 53 : 24;
  return {
    id: `ad${i + 1}`, name: copy.name, angle: copy.angle, format, bg: l.bg,
    layers: [
      ...(image ? [{ ...base, id: "photo", kind: "image" as const, y: 7, h: 42, src: image }] : []),
      ...(brand ? [{ ...base, id: "brand", kind: "text" as const, y: image ? 1.5 : 8, h: 5, text: brand, size: 3, bold: true, color: l.accent }] : []),
      { ...base, id: "headline", kind: "text", y: top, h: image ? 21 : 36, text: copy.headline, size: image ? 6.5 : 8.5, bold: true },
      { ...base, id: "line", kind: "text", y: image ? 75 : 62, h: 10, text: copy.line, size: 3.6 },
      { ...base, id: "button-back", kind: "shape", y: 87, w: 44, h: 8, color: l.accent },
      { ...base, id: "button", kind: "text", x: 10, y: 89, w: 40, h: 5, text: copy.button, size: 3.4, bold: true, color: l.on },
    ],
  };
}
/** Long enough to read each line, never shorter than 1.6 seconds. */
export const readTime = (text: string): number => round(Math.min(7, Math.max(1.6, words(text).length * 0.38 + 0.7)), 1);
export function makeVideo(v: { title: string; script: string; caption: string; scenes: { text: string; emoji?: string }[] }, i: number, style: Video["style"]): Video {
  const l = look(i);
  const scenes: Scene[] = v.scenes.filter((s) => s.text.trim()).slice(0, 24).map((s) => ({ text: s.text.trim(), emoji: s.emoji ?? "", seconds: readTime(s.text) }));
  return { id: `v${i + 1}`, title: v.title, script: v.script, caption: v.caption, style, bg: l.bg, accent: l.accent, scenes };
}
/** Split a text into short on-screen lines. */
export function toScenes(text: string, max = 12): { text: string }[] {
  return lines(text).flatMap((s) => {
    const w = s.split(/\s+/);
    if (w.length <= 14) return [s];
    const parts = Math.ceil(w.length / 11);
    const size = Math.ceil(w.length / parts);
    return Array.from({ length: parts }, (_, i) => w.slice(i * size, (i + 1) * size).join(" "));
  }).slice(0, max).map((t) => ({ text: t }));
}
