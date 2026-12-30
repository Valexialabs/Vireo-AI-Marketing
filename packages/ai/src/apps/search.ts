// Search: articles for keywords, comparing sites, and whether AI assistants name the brand.
import { all } from "@vireo/db";
import { auditUrl } from "../readiness.ts";
import type { AppDef, Article, Row } from "./types.ts";
import { arr, cell, clip, column, count, domainOf, fail, mapLimit, obj, percent, phrases, quotePage, readPage, readSite, round, str, sum, title, toNumber } from "./kit.ts";

interface Query {
  term: string;
  clicks: number;
  shown: number;
  position: number;
}
/** The Queries table of Google Search Console. */
function readQueries(rows: Row[]): Query[] {
  if (!rows.length) return [];
  const c = { term: column(rows, /quer(y|ies)|keyword|search term/i), clicks: column(rows, /clicks/i), shown: column(rows, /impressions/i), position: column(rows, /position/i) };
  if (!c.term) throw fail("The Search Console table needs a column with the search queries");
  const n = (r: Row, k: string | null) => (k ? (toNumber(r[k]) ?? 0) : 0);
  return rows.map((r) => ({ term: cell(r, c.term).toLowerCase(), clicks: n(r, c.clicks), shown: n(r, c.shown), position: n(r, c.position) })).filter((q) => q.term);
}
/** Clicks you could gain by moving into the top three (roughly 10% of people click there). */
const gain = (q: Query): number => (q.position > 3 && q.position <= 30 ? Math.max(0, Math.round(q.shown * 0.1 - q.clicks)) : 0);
const QUERIES = "Query,Clicks,Impressions,CTR,Position\nbest crm for startups,12,2400,0.5%,11.2\ncrm pricing guide,9,1300,0.7%,8.4\nhubspot alternatives,4,1900,0.2%,17.9\nsales pipeline template,31,900,3.4%,5.1\nacme crm,410,520,78%,1.0";

const seo: AppDef = {
  id: "seo", name: "SEO Writer", tagline: "Grow traffic with SEO content", icon: "doc", categories: ["SEO", "Content"], agent: "SEO Writer", button: "Research and write",
  bestWithClaude: "Without Claude you get the keyword list and an outline, not a finished article.",
  description: "Builds a list of keywords worth writing for and drafts the article for the best one. Send the draft to Content with one click, where you check and publish it.",
  inputs: [
    { key: "topic", label: "What is your business about?", kind: "text", required: true, sample: "CRM for startups" },
    { key: "queries", label: "Search Console data", kind: "csv", hint: "Google Search Console, Performance, Export. With it, the list uses your real numbers.", sample: QUERIES },
    { key: "keyword", label: "Write about this keyword", kind: "text", placeholder: "Leave empty to let the agent choose" },
    { key: "url", label: "Your website", kind: "url", placeholder: "https://www.example.com" },
  ],
  async run(c) {
    const topic = c.text("topic");
    const known = readQueries(c.csv("queries")).filter((q) => gain(q) > 0).sort((a, b) => gain(b) - gain(a)).slice(0, 25);
    let queue: Row[] = known.map((q) => ({ keyword: q.term, why: `Position ${round(q.position, 1)} with ${count(q.shown)} views`, gain: gain(q) }));
    if (!queue.length) {
      c.step("Looking for keywords");
      const t = topic.toLowerCase();
      const ideas = await c.write<{ ideas: { keyword: string; why: string }[] }>(`Suggest 12 search phrases that buyers would type for this business: ${topic}. Mix questions, comparisons and buying intent. Say in a few words who searches for it. Don't give search volumes.`, obj({ ideas: arr(obj({ keyword: str(), why: str() })) }),
        () => ({ ideas: [["best " + t, "Comparing options"], [`${t} pricing`, "Close to buying"], [`how to choose ${t}`, "Early research"], [`${t} checklist`, "Wants a tool to use"], [`${t} examples`, "Looking for ideas"], [`${t} mistakes`, "Wants to avoid risk"]].map(([keyword, why]) => ({ keyword: keyword!, why: why! })) }));
      queue = ideas.ideas.slice(0, 20).map((i) => ({ keyword: i.keyword, why: i.why, gain: null }));
      c.note("The keyword list has no search numbers. Add your Search Console data to rank it by real demand.");
    }
    const keyword = c.text("keyword") || String(queue[0]!.keyword);
    let source = "";
    if (c.text("url")) {
      c.step("Reading your website");
      const p = await readPage(c.text("url"));
      if (p.ok) source = quotePage(p);
      else c.note("Your website could not be opened.");
    }
    c.step(`Writing about "${keyword}"`);
    const { reply, ...article } = await c.write<Omit<Article, "keyword"> & { reply: string }>(
      `Write a helpful article for people who search for "${keyword}". Business: ${topic}.\n${source}\nAnswer the question in the first paragraph. 900 to 1300 words, short paragraphs, "## " before each section heading, end with a short FAQ. Be fair about alternatives. Use facts only from the page above or common knowledge; where a number or an example from the company would help, write [ADD: what is needed] instead of inventing it.`,
      obj({ title: str("At most 60 characters, includes the keyword."), description: str("Search description, 120 to 155 characters."), body: str("The article. Sections start with '## '."), reply: str("One or two sentences to the user: what this article aims for and what they should add.") }),
      () => ({ title: title(clip(keyword, 60)), description: clip(`${title(keyword)}: what it is, what to look for and how to decide.`, 155), reply: `An outline for "${keyword}" is ready to fill in.`, body: `[ADD: answer the question "${keyword}" in two sentences]\n\n## Who this is for\n[ADD: the reader and their situation]\n\n## What to look for\n[ADD: three to five points that matter, most important first]\n\n## How the options compare\n[ADD: a fair comparison]\n\n## What it costs\n[ADD: price range and what drives it]\n\n## Common questions\n[ADD: three questions customers really ask, with short answers]` }));
    return {
      summary: reply,
      blocks: [
        { id: "article", type: "article", title: "Draft", article: { ...article, keyword } },
        { id: "queue", type: "table", title: "Keyword queue", note: known.length ? "Possible extra clicks if the page reaches the top three." : undefined, columns: [{ key: "keyword", label: "Keyword" }, { key: "why", label: "Why" }, ...(known.length ? [{ key: "gain", label: "Extra clicks", kind: "number" as const }] : [])], rows: queue },
      ],
    };
  },
};

const seoTool: AppDef = {
  id: "ai-seo-tool", name: "SEO Research", tagline: "Research my SEO and competitors", icon: "search", categories: ["SEO", "Analytics"], agent: "SEO Analyst", button: "Compare our sites", repeat: true,
  description: "Checks your site, reads your competitors' pages and shows the topics they cover that you don't. Add Search Console data to see your real positions.",
  inputs: [
    { key: "url", label: "Your website", kind: "url", required: true, placeholder: "https://www.example.com", sample: "https://www.pipedrive.com" },
    { key: "competitors", label: "Competitors", kind: "list", required: true, placeholder: "https://competitor.com", hint: "One per line, up to 4.", sample: "https://www.hubspot.com/products/crm" },
    { key: "queries", label: "Search Console data", kind: "csv", hint: "For your positions in Google.", sample: QUERIES },
  ],
  async run(c) {
    const rivals = c.list("competitors", 4);
    c.step("Checking your website");
    const [audit, mine, ...theirs] = await Promise.all([auditUrl(c.text("url")).catch(() => null), readSite(c.text("url")), ...rivals.map((r) => readSite(r))]);
    if (!mine.length) throw fail("Your website could not be opened. Check the address.");
    const closed = rivals.filter((_, i) => !theirs[i]?.length);
    if (closed.length) c.note(`Could not open: ${closed.join(", ")}`);
    c.step("Comparing topics");
    const topics = (pages: typeof mine) => pages.flatMap((p) => [p.title, p.h1, ...p.headings]);
    const own = mine.map((p) => `${p.title} ${p.h1} ${p.headings.join(" ")} ${p.text}`).join(" ").toLowerCase();
    // Their own names are not topics to write about.
    const brands = rivals.map((r) => domainOf(r).split(".")[0]!).filter((b) => b.length > 2);
    const gaps = phrases(theirs.flatMap((t) => topics(t)), 2).filter((p) => !own.includes(p.phrase) && !brands.some((b) => p.phrase.replace(/[^\p{L}\p{N}]/gu, "").includes(b))).slice(0, 25)
      .map((p) => { const who = theirs.flatMap((t, i) => (topics(t).some((x) => x.toLowerCase().includes(p.phrase)) ? [domainOf(rivals[i]!)] : [])); const page = theirs.flat().find((x) => topics([x]).some((s) => s.toLowerCase().includes(p.phrase))); return { topic: p.phrase, uses: p.n, who: [...new Set(who)].join(", "), example: page?.url ?? "" }; });
    const queries = readQueries(c.csv("queries"));
    const fixes = (audit?.checks ?? []).filter((x) => !x.pass).sort((a, b) => b.weight - a.weight);
    const { summary, plan } = await c.write<{ summary: string; plan: { title: string; why: string }[] }>(
      `Our site and competitors.\nOurs:\n${mine.slice(0, 3).map((p) => quotePage(p, 800)).join("\n")}\nTopics competitors cover and we don't: ${JSON.stringify(gaps)}\nTechnical problems on our site: ${JSON.stringify(fixes.map((f) => [f.label, f.detail]))}\nOur search queries: ${JSON.stringify(queries.slice(0, 40))}\nGive up to 6 pages we should write or improve next, best first. Skip topics that don't fit our business.`,
      obj({ summary: str("Two or three plain sentences."), plan: arr(obj({ title: str(), why: str() })) }),
      () => ({ summary: `Your site scores ${audit ? `${audit.score} of 100` : "no technical score"}. Competitors cover ${gaps.length} topic${gaps.length === 1 ? "" : "s"} that your pages don't mention.${fixes[0] ? ` Fix first: ${fixes[0].label.toLowerCase()}.` : ""}`, plan: gaps.slice(0, 5).map((g) => ({ title: `A page about "${g.topic}"`, why: `Used ${g.uses} times by ${g.who}` })) }));
    return {
      summary, metric: audit ? { label: "Site score", value: audit.score } : undefined,
      blocks: [
        { id: "kpi", type: "stats", items: [{ label: "Site score", value: audit ? `${audit.score}/100` : "—" }, { label: "Pages compared", value: String(mine.length + sum(theirs.map((t) => t.length))) }, { label: "Topics you miss", value: String(gaps.length) }, { label: "Queries near the top", value: queries.length ? String(queries.filter((q) => q.position > 3 && q.position <= 10).length) : "—", sub: queries.length ? "position 4 to 10" : "add Search Console data" }] },
        { id: "plan", type: "actions", title: "Write or improve next", items: plan.slice(0, 8).map((p, i) => ({ id: `p${i + 1}`, title: p.title, detail: p.why, tag: `${i + 1}`, tone: "info", status: "open" })) },
        { id: "gaps", type: "table", title: "Topics they have and you don't", columns: [{ key: "topic", label: "Topic" }, { key: "uses", label: "Times used", kind: "number" }, { key: "who", label: "Who" }, { key: "example", label: "Example", kind: "link" }], rows: gaps },
        { id: "fixes", type: "notes", title: "Fix on your site", items: fixes.map((f) => ({ title: f.label, text: `${f.detail ? `${f.detail}. ` : ""}${f.fix}` })) },
        ...(queries.length ? [{ id: "positions", type: "table" as const, title: "Your positions in Google", columns: [{ key: "term", label: "Search" }, { key: "position", label: "Position", kind: "number" as const }, { key: "shown", label: "Views", kind: "number" as const }, { key: "clicks", label: "Clicks", kind: "number" as const }, { key: "gain", label: "Possible extra clicks", kind: "number" as const }], rows: queries.map((q) => ({ term: q.term, position: round(q.position, 1), shown: q.shown, clicks: q.clicks, gain: gain(q) })).sort((a, b) => b.gain - a.gain).slice(0, 100) }] : []),
      ],
    };
  },
};

const named = (text: string, name: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text);

const aiSearch: AppDef = {
  id: "ai-search", name: "AI Search", tagline: "See if AI recommends my brand", icon: "sparkle", categories: ["SEO", "Analytics"], agent: "AI Search Analyst", button: "Ask the AI", repeat: true,
  bestWithClaude: "Without Claude it can only show AI visits to your site, not the answers.",
  description: "Asks an AI assistant with live web search the questions your buyers ask, then counts how often it names you or a competitor and which pages it relies on. Also shows which AI bots visit your site.",
  inputs: [
    { key: "brand", label: "Your brand", kind: "text", required: true, sample: "Pipedrive" },
    { key: "site", label: "Your website", kind: "url", placeholder: "https://www.example.com", sample: "https://www.pipedrive.com" },
    { key: "competitors", label: "Competitors", kind: "list", hint: "One name per line.", sample: "HubSpot\nSalesforce\nZoho" },
    { key: "questions", label: "Questions buyers ask", kind: "list", required: true, hint: "One per line, up to 8. Leave your own name out.", sample: "What is the best CRM for a small sales team?\nWhich CRM is easiest to set up?" },
  ],
  async run(c) {
    const brand = c.text("brand");
    const names = [brand, ...c.list("competitors", 8)];
    const site = domainOf(c.text("site"));
    const questions = c.list("questions", 8);
    c.step(`Asking ${questions.length} question${questions.length === 1 ? "" : "s"}`);
    // The brand is never mentioned in the question, otherwise the answer would be biased.
    const answers = (await mapLimit(questions, 2, async (q) => ({ q, a: await c.research(`${q}\n\nAnswer as you would for someone who is choosing. Name the products or companies you recommend.`, 3) }))).filter((x) => x.a !== null).map((x) => ({ q: x.q, ...x.a! }));
    const seen = (n: string) => answers.filter((a) => named(a.text, n)).length;
    const pages = new Map<string, number>();
    for (const a of answers) for (const s of a.sources) pages.set(domainOf(s.url), (pages.get(domainOf(s.url)) ?? 0) + 1);
    const bots = all<{ bot: string; n: number }>("SELECT bot, COUNT(*) n FROM bot_visits WHERE ts >= date('now','-30 day') GROUP BY bot ORDER BY n DESC");
    const share = answers.length ? seen(brand) / answers.length : 0;
    if (!answers.length) c.note("The questions could not be asked without Claude. Only the visits of AI bots are shown.");
    const lost = answers.filter((a) => !named(a.text, brand));
    const top = [...pages].filter(([d]) => d && d !== site).sort((a, b) => b[1] - a[1]);
    return {
      summary: answers.length ? `${brand} was named in ${seen(brand)} of ${answers.length} answers.${lost.length ? ` It is missing for: "${lost[0]!.q}"${lost.length > 1 ? ` and ${lost.length - 1} more` : ""}.` : ""}${top[0] ? ` The answers rely most on ${top[0][0]}, so being mentioned there helps.` : ""}` : `AI bots visited your site ${count(sum(bots.map((b) => b.n)))} times in the last 30 days.`,
      metric: answers.length ? { label: "Answers that name you (%)", value: Math.round(share * 100) } : undefined,
      blocks: [
        { id: "kpi", type: "stats", items: [{ label: "Answers that name you", value: answers.length ? percent(share) : "—", sub: `${seen(brand)} of ${answers.length}` }, { label: "Answers that use your site", value: answers.length && site ? String(answers.filter((a) => a.sources.some((s) => domainOf(s.url) === site)).length) : "—" }, { label: "AI bot visits, 30 days", value: count(sum(bots.map((b) => b.n))) }] },
        ...(answers.length ? [
          { id: "share", type: "bars" as const, title: "Who gets named", items: names.map((n) => ({ label: n, value: seen(n), sub: `of ${answers.length} answers` })).sort((a, b) => b.value - a.value) },
          { id: "answers", type: "table" as const, title: "Question by question", columns: [{ key: "question", label: "Question" }, { key: "you", label: "Names you" }, { key: "others", label: "Names" }, { key: "answer", label: "Answer", kind: "long" as const }], rows: answers.map((a) => ({ question: a.q, you: named(a.text, brand) ? "Yes" : "No", others: names.slice(1).filter((n) => named(a.text, n)).join(", ") || "None of them", answer: clip(a.text, 900) })) },
          { id: "sources", type: "bars" as const, title: "Websites the answers rely on", items: top.slice(0, 10).map(([label, value]) => ({ label, value })) },
        ] : []),
        ...(bots.length ? [{ id: "bots", type: "bars" as const, title: "AI bots on your site, 30 days", items: bots.slice(0, 8).map((b) => ({ label: b.bot, value: b.n })) }] : []),
      ],
    };
  },
};

export const SEARCH = [seo, seoTool, aiSearch];
