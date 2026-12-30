// AI assistants and crawlers that visit the website, recognised by their user agent.
import { all, getSetting, liveContent, run, tx } from "@vireo/db";
import type { ContentRow } from "@vireo/db";
import { config } from "../config.ts";
import { storefront } from "./commerce.ts";
import { setting } from "./settings.ts";

type Purpose = "answers" | "search" | "training";
export const BOTS: { name: string; company: string; purpose: Purpose }[] = [
  { name: "ChatGPT-User", company: "OpenAI", purpose: "answers" },
  { name: "OAI-SearchBot", company: "OpenAI", purpose: "search" },
  { name: "GPTBot", company: "OpenAI", purpose: "training" },
  { name: "Claude-User", company: "Anthropic", purpose: "answers" },
  { name: "Claude-SearchBot", company: "Anthropic", purpose: "search" },
  { name: "ClaudeBot", company: "Anthropic", purpose: "training" },
  { name: "Perplexity-User", company: "Perplexity", purpose: "answers" },
  { name: "PerplexityBot", company: "Perplexity", purpose: "search" },
  { name: "MistralAI-User", company: "Mistral", purpose: "answers" },
  { name: "DuckAssistBot", company: "DuckDuckGo", purpose: "answers" },
  { name: "Googlebot", company: "Google", purpose: "search" },
  { name: "bingbot", company: "Microsoft", purpose: "search" },
  { name: "Applebot", company: "Apple", purpose: "search" },
  { name: "Amazonbot", company: "Amazon", purpose: "search" },
  { name: "meta-externalagent", company: "Meta", purpose: "training" },
  { name: "Bytespider", company: "ByteDance", purpose: "training" },
  { name: "CCBot", company: "Common Crawl", purpose: "training" },
];
export const botOf = (userAgent: string): string | null => BOTS.find((b) => userAgent.toLowerCase().includes(b.name.toLowerCase()))?.name ?? null;

/** Save one visit. The same visit twice (a log loaded again) counts once. */
export function recordBotVisit(v: { userAgent: string; path: string; status?: number | null; ts?: Date }): boolean {
  const bot = botOf(v.userAgent);
  if (!bot) return false;
  const path = `/${v.path.replace(/^https?:\/\/[^/]+/, "").replace(/[?#].*$/, "").replace(/^\/+/, "")}`.slice(0, 500);
  return run("INSERT OR IGNORE INTO bot_visits (ts, bot, path, status) VALUES (?,?,?,?)", (v.ts ?? new Date()).toISOString(), bot, path, v.status ?? null).changes > 0;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Read a web server log in the common "combined" format (Nginx, Apache, most CDNs). */
export function importLog(text: string): { lines: number; visits: number } {
  const LINE = /\[(\d{2})\/(\w{3})\/(\d{4}):(\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})\] "(?:GET|HEAD|POST) (\S+)[^"]*" (\d{3}) .*"([^"]*)"\s*$/;
  const lines = text.split(/\r?\n/).filter(Boolean);
  let visits = 0;
  tx(() => {
    for (const line of lines) {
      const m = LINE.exec(line);
      if (!m) continue;
      const ts = new Date(`${m[3]}-${String(MONTHS.indexOf(m[2]!) + 1).padStart(2, "0")}-${m[1]}T${m[4]}${m[5]}:${m[6]}`);
      if (!Number.isNaN(ts.getTime()) && recordBotVisit({ userAgent: m[9]!, path: m[7]!, status: Number(m[8]), ts })) visits++;
    }
  });
  return { lines: lines.length, visits };
}

export function botReport(days = 30) {
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const byBot = all<{ bot: string; visits: number; errors: number; last: string }>("SELECT bot, COUNT(*) visits, SUM(COALESCE(status, 200) >= 400) errors, MAX(ts) last FROM bot_visits WHERE ts >= ? GROUP BY bot ORDER BY visits DESC", since);
  return {
    bots: byBot.map((b) => ({ ...b, ...BOTS.find((x) => x.name === b.bot) })),
    pages: all("SELECT path, COUNT(*) visits, COUNT(DISTINCT bot) bots, SUM(COALESCE(status, 200) >= 400) errors FROM bot_visits WHERE ts >= ? GROUP BY path ORDER BY visits DESC LIMIT 15", since),
    daily: all("SELECT substr(ts,1,10) date, COUNT(*) visits FROM bot_visits WHERE ts >= ? GROUP BY date ORDER BY date", since),
    llms: getSetting("llms_txt") ?? "",
  };
}

/** A first llms.txt from what is published. People edit it before it goes live. */
export function draftLlms(): string {
  const base = config.site.publicUrl.replace(/\/$/, "");
  const pages = all<ContentRow>("SELECT * FROM content WHERE status = 'published' AND translation_of IS NULL AND type NOT IN ('banner','email','block') ORDER BY type, title LIMIT 60").flatMap((c) => liveContent(c) ?? []);
  const one = (v: unknown): string => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 160);
  const list = (title: string, items: ContentRow[]): string => (items.length ? `\n## ${title}\n\n${items.map((c) => `- [${one(c.title)}](${base}/p/${c.slug})${c.fields.body ? `: ${one(c.fields.body)}` : ""}`).join("\n")}\n` : "");
  const products = storefront().slice(0, 40);
  return `# ${setting("companyName") || setting("workspaceName")}

> Describe in one or two sentences what the company does and for whom.
${list("Pages", pages.filter((p) => p.type !== "article"))}${list("Articles", pages.filter((p) => p.type === "article"))}${products.length ? `\n## Products\n\n${products.map((p) => `- ${one(p.name)}, $${p.price}: ${one(p.description)}`).join("\n")}\n` : ""}${setting("contactEmail") ? `\n## Contact\n\n- Email: ${setting("contactEmail")}\n` : ""}`;
}
