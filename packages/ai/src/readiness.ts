// Agent Readiness: audit how well a public web page can be found, read and
// acted on by AI agents and LLM crawlers.
import { lookup } from "node:dns/promises";
import net from "node:net";

const AI_BOTS = ["GPTBot", "ClaudeBot", "Claude-Web", "PerplexityBot", "Google-Extended", "CCBot"];
const UA = "VireoAgentReadiness/1.0 (+https://localhost)";

export interface ReadinessCheck {
  id: string;
  label: string;
  pass: boolean;
  weight: number;
  detail?: string;
  fix: string;
}

export interface ReadinessReport {
  url: string;
  title: string;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  checks: ReadinessCheck[];
  scannedAt: string;
}

interface FetchedText {
  ok: boolean;
  status: number;
  text: string;
  finalUrl?: string;
  headers?: Headers;
  error?: string;
}

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function isPrivateIp(ip: string): boolean {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  }
  const [a = -1, b = -1] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export async function assertPublic(url: string): Promise<void> {
  const u = new URL(url);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only http(s) URLs can be scanned");
  const { address } = await lookup(u.hostname);
  if (isPrivateIp(address)) throw new Error("Private and local network addresses cannot be scanned");
}

async function safeFetch(url: string, hops = 0): Promise<{ res: Response; finalUrl: string }> {
  await assertPublic(url);
  const res = await fetch(url, { redirect: "manual", headers: { "user-agent": UA }, signal: AbortSignal.timeout(8000) });
  const location = res.headers.get("location");
  if (res.status >= 300 && res.status < 400 && location && hops < 4) {
    return safeFetch(new URL(location, url).toString(), hops + 1);
  }
  return { res, finalUrl: url };
}

/** Read a public web page. Private addresses are refused, also after a redirect. */
export async function fetchText(url: string): Promise<FetchedText> {
  try {
    const { res, finalUrl } = await safeFetch(url);
    const text = res.ok ? (await res.text()).slice(0, 1_500_000) : "";
    return { ok: res.ok, status: res.status, text, finalUrl, headers: res.headers };
  } catch (e) {
    return { ok: false, status: 0, text: "", error: errorMessage(e) };
  }
}

/** Is `bot` disallowed from "/" by robots.txt? (simple group parser) */
export function botBlocked(robots: string, bot: string): boolean {
  const lines = robots.split(/\r?\n/).map((l) => l.replace(/#.*/, "").trim()).filter(Boolean);
  type Group = { agents: string[]; rules: { k: string; v: string }[] };
  const groups: Group[] = [];
  let cur: Group | null = null;
  for (const line of lines) {
    const [rawK, ...rest] = line.split(":");
    const k = (rawK ?? "").trim().toLowerCase();
    const v = rest.join(":").trim();
    if (k === "user-agent") {
      if (!cur || cur.rules.length) groups.push((cur = { agents: [], rules: [] }));
      cur.agents.push(v.toLowerCase());
    } else if (cur && (k === "disallow" || k === "allow")) cur.rules.push({ k, v });
  }
  const find = (name: string) => groups.find((g) => g.agents.includes(name.toLowerCase()));
  const g = find(bot) || find("*");
  if (!g) return false;
  const allowRoot = g.rules.some((r) => r.k === "allow" && r.v === "/");
  return !allowRoot && g.rules.some((r) => r.k === "disallow" && r.v === "/");
}

export async function auditUrl(input: string): Promise<ReadinessReport> {
  let url = String(input || "").trim();
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  const origin = new URL(url).origin;

  const [page, robots, llms, sitemap] = await Promise.all([
    fetchText(url),
    fetchText(`${origin}/robots.txt`),
    fetchText(`${origin}/llms.txt`),
    fetchText(`${origin}/sitemap.xml`),
  ]);
  if (!page.ok) throw new Error(page.error || `Page returned HTTP ${page.status}`);

  const html = page.text;
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || "";
  const metaDesc = html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)["']/i)?.[1] || html.match(/<meta[^>]+content=["']([^"']*)["'][^>]*name=["']description["']/i)?.[1] || "";
  const jsonLd = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1] ?? "");
  const ldTypes = jsonLd.flatMap((s) => [...s.matchAll(/"@type"\s*:\s*"([^"]+)"/g)].map((m) => m[1] ?? ""));
  const h1 = (html.match(/<h1[\s>]/gi) || []).length;
  const headings = (html.match(/<h[2-3][\s>]/gi) || []).length;
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  const imgsWithAlt = imgs.filter((t) => /\balt=["'][^"']+["']/i.test(t)).length;
  const textContent = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const words = textContent ? textContent.split(" ").length : 0;
  const canonical = /<link[^>]+rel=["']canonical["']/i.test(html);
  const og = /<meta[^>]+property=["']og:/i.test(html);
  const lang = /<html[^>]+lang=/i.test(html);
  const blockedBots = robots.ok ? AI_BOTS.filter((b) => botBlocked(robots.text, b)) : [];

  const finalUrl = page.finalUrl ?? url;
  const checks: ReadinessCheck[] = [
    { id: "https", label: "Served over HTTPS", pass: finalUrl.startsWith("https://"), weight: 8, fix: "Serve the site over HTTPS; agents and browsers distrust plain HTTP." },
    { id: "llms", label: "llms.txt present", pass: llms.ok && llms.text.length > 20, weight: 14, fix: "Publish /llms.txt: a short plain-text map of your key pages written for language models." },
    { id: "robots", label: "AI crawlers allowed in robots.txt", pass: blockedBots.length === 0, weight: 14, detail: blockedBots.length ? `Blocked: ${blockedBots.join(", ")}` : robots.ok ? "No AI crawlers blocked" : "No robots.txt found", fix: "Allow the AI crawlers you want to be discovered by (GPTBot, ClaudeBot, PerplexityBot) in robots.txt." },
    { id: "sitemap", label: "XML sitemap", pass: sitemap.ok && /<urlset|<sitemapindex/i.test(sitemap.text), weight: 8, fix: "Publish /sitemap.xml and reference it from robots.txt." },
    { id: "jsonld", label: "Structured data (JSON-LD)", pass: jsonLd.length > 0, weight: 14, detail: ldTypes.length ? `Types: ${[...new Set(ldTypes)].slice(0, 6).join(", ")}` : "None found", fix: "Add schema.org JSON-LD (Organization, Product, FAQPage, Article) so agents can extract facts reliably." },
    { id: "title", label: "Descriptive title tag", pass: title.length >= 10 && title.length <= 70, detail: title || "Missing", weight: 6, fix: "Use a 10-70 character title that states what the page offers." },
    { id: "meta", label: "Meta description", pass: metaDesc.length >= 50, detail: metaDesc ? `${metaDesc.length} chars` : "Missing", weight: 6, fix: "Write a 50-160 character meta description summarising the page." },
    { id: "h1", label: "Exactly one H1", pass: h1 === 1, detail: `${h1} found`, weight: 6, fix: "Give each page a single H1 that names its main topic." },
    { id: "structure", label: "Section headings (H2/H3)", pass: headings >= 3, detail: `${headings} found`, weight: 6, fix: "Break content into headed sections so agents can navigate and quote it." },
    { id: "alt", label: "Images have alt text", pass: imgs.length === 0 || imgsWithAlt / imgs.length >= 0.8, detail: `${imgsWithAlt}/${imgs.length} images`, weight: 6, fix: "Describe images with alt text; agents can't see pixels." },
    { id: "text", label: "Server-rendered text content", pass: words >= 150, detail: `${words.toLocaleString()} words in HTML`, weight: 8, fix: "Render core content on the server; many agents don't run JavaScript." },
    { id: "meta_misc", label: "Canonical, Open Graph and lang", pass: canonical && og && lang, detail: `canonical ${canonical ? "✓" : "✗"} · og ${og ? "✓" : "✗"} · lang ${lang ? "✓" : "✗"}`, weight: 4, fix: "Add a canonical link, Open Graph tags and an html lang attribute." },
  ];
  const total = checks.reduce((s, c) => s + c.weight, 0);
  const score = Math.round((checks.filter((c) => c.pass).reduce((s, c) => s + c.weight, 0) / total) * 100);
  const grade: ReadinessReport["grade"] = score >= 85 ? "A" : score >= 70 ? "B" : score >= 55 ? "C" : score >= 40 ? "D" : "F";
  return { url: finalUrl, title, score, grade, checks, scannedAt: new Date().toISOString() };
}
