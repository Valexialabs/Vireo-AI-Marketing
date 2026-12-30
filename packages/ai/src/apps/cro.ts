// Page audit: what keeps visitors from buying on one page, next to up to three competitor pages.
// Everything scored here is read from the page itself, so the same page always gets the same score.
import { fetchText } from "../readiness.ts";
import type { ActionItem, AppDef } from "./types.ts";
import { arr, clip, domainOf, fail, fullUrl, obj, oneOf, parsePage, quotePage, str, words } from "./kit.ts";

export interface PageCheck {
  area: string;
  label: string;
  pass: boolean;
  /** 1 to 3: how much it usually matters. */
  weight: number;
  found: string;
  /** What to change, and why it should help. */
  fix: string;
  why: string;
}
export interface PageAudit {
  score: number;
  areas: { area: string; score: number }[];
  checks: PageCheck[];
  /** Hardly any text without running scripts, so the checks see little. */
  thin: boolean;
}

const ACTION = /\b(buy|add to (cart|bag|basket)|shop|order|get|start|try|book|sign up|join|subscribe|request|download|see|contact|call|choose|claim|reserve|compare|checkout|schedule|talk)\b/i;
const PRICE = /(?:[$€£₹]|\b(?:usd|eur|gbp|inr|rs\.?)\s?)\s?\d[\d.,]*|\b\d[\d.,]*\s?(?:€|kr\b|usd\b|eur\b)/i;

/** Score a page on seven things that decide whether a visitor goes on. */
export function auditPage(url: string, html: string): PageAudit {
  const p = parsePage(url, html);
  const all = `${p.title} ${p.text}`;
  const quote = (re: RegExp): string => { const m = re.exec(all); return m ? `"${clip(all.slice(Math.max(0, m.index - 15), m.index + 60).trim(), 80)}"` : ""; };
  const says = (re: RegExp) => ({ pass: re.test(all), found: quote(re) });
  const actions = p.buttons.filter((b) => ACTION.test(b));
  const headline = words(p.h1).length;
  const stars = /"(aggregateRating|reviewCount|ratingValue)"/i.test(html);
  const scripts = (html.match(/<script\b[^>]*\bsrc=/gi) ?? []).length;
  const images = html.match(/<img\b[^>]*>/gi) ?? [];
  const lazy = images.filter((i) => /loading=["']?lazy|data-src/i.test(i)).length;
  const review = says(/\b(reviews?|rated|ratings?|testimonials?|what (our )?customers say)\b/i);
  const checks: PageCheck[] = [
    { area: "First impression", label: "One clear headline", pass: headline >= 2 && headline <= 14, weight: 3, found: p.h1 ? `"${clip(p.h1, 80)}"` : "No main headline (h1)", fix: headline > 14 ? "Shorten the headline to 14 words or fewer" : "Add a headline that says what the visitor gets", why: "people decide within seconds whether they are in the right place" },
    { area: "First impression", label: "A description for search and sharing", pass: p.description.length >= 50, weight: 1, found: p.description ? `${p.description.length} characters` : "None", fix: "Write a description of 50 to 155 characters", why: "it is the text people read before they click" },
    { area: "Call to action", label: "A button that says what happens", pass: actions.length > 0, weight: 3, found: actions.slice(0, 3).map((b) => `"${b}"`).join(", ") || (p.buttons.length ? `Only ${p.buttons.slice(0, 3).map((b) => `"${b}"`).join(", ")}` : "No button found"), fix: "Add one main button that starts with an action, like \"Add to cart\" or \"Start free\"", why: "a clear next step is easier to take" },
    { area: "Call to action", label: "Not too many choices", pass: new Set(actions.map((b) => b.toLowerCase())).size <= 5, weight: 1, found: `${new Set(actions.map((b) => b.toLowerCase())).size} different action buttons`, fix: "Keep one main button and make the others look quieter", why: "fewer equal choices make the main one easier to pick" },
    { area: "Trust", label: "Returns or a guarantee", ...says(/\b(money[- ]back|free returns?|easy returns?|returns? (policy|within)|refunds?|guarantee[ds]?|warranty|cancel any ?time|no credit card)\b/i), weight: 3, fix: "Say next to the button how someone can return it or cancel", why: "it takes away the fear of a wrong choice" },
    { area: "Trust", label: "A way to reach a person", pass: p.emails.length > 0 || /href=["']tel:/i.test(html) || /\b(contact us|live chat|help cent(er|re)|customer (service|support)|get in touch)\b/i.test(all), weight: 1, found: p.emails[0] ?? quote(/\b(contact us|live chat|help cent(er|re)|customer (service|support)|get in touch)\b/i), fix: "Show an email address, phone number or chat", why: "a shop you can reach feels safer" },
    { area: "Social proof", label: "Reviews or ratings", pass: stars || review.pass, weight: 3, found: stars ? "Rating data in the page" : review.found, fix: "Show real customer reviews close to the button", why: "people trust other customers more than the shop" },
    { area: "Social proof", label: "Numbers or known names", ...says(/\b\d[\d.,]*\s?(k|m|\+|million|thousand)?\+?\s(happy |verified |active |monthly )?(customers|reviews|users|companies|brands|teams|orders|people|stores|shoppers|ratings)\b|\b(trusted by|as seen (in|on)|loved by|used by)\b/i), weight: 1, fix: "Say how many customers you have, or name well-known ones. Only use true numbers", why: "it shows that choosing you is normal" },
    { area: "Offer", label: "The price is visible", ...says(PRICE), weight: 2, fix: "Show the price, or where it starts", why: "people who have to search for the price often leave" },
    { area: "Offer", label: "A reason to act now", ...says(/\b(free (shipping|delivery|trial)|save \$?\d|\d+\s?% off|discount|sale|bundle|limited|ends (on|today|sunday|tomorrow)|gift)\b/i), weight: 1, fix: "Add an honest offer, such as free delivery over an amount or a free trial", why: "a small extra helps people who are nearly convinced" },
    { area: "Questions", label: "Delivery or getting started explained", ...says(/\b(ships? (in|within|today|tonight)|(delivery|shipping) (time|in|within|takes|is|costs)|(free|fast|express|next[- ]day|same[- ]day) (shipping|delivery)|business days|set ?up (takes|in)|how it works|get started)\b/i), weight: 2, fix: "Say when it arrives or how long it takes to start", why: "an open question is a reason to wait" },
    { area: "Questions", label: "Common questions answered", ...says(/\b(faqs?|frequently asked|common questions|questions and answers)\b/i), weight: 1, fix: "Answer the three questions customers ask most", why: "people who find the answer don't need to leave the page" },
    { area: "Phone and speed", label: "Fits a phone screen", pass: /<meta[^>]+name=["']viewport["']/i.test(html), weight: 3, found: "", fix: "Add the viewport tag and check the page on a phone", why: "most shop visits come from phones" },
    { area: "Phone and speed", label: "A light page", pass: html.length < 700_000 && scripts <= 35, weight: 2, found: `${Math.round(html.length / 1024)} KB of page code, ${scripts} script files`, fix: "Remove scripts and apps you no longer use", why: "every second of waiting costs visitors" },
    { area: "Phone and speed", label: "Pictures load when needed", pass: images.length < 8 || lazy >= images.length / 3, weight: 1, found: `${lazy} of ${images.length} pictures wait until they are needed`, fix: "Load pictures further down the page only when people scroll there", why: "the first screen appears sooner" },
  ];
  const score = (list: PageCheck[]): number => Math.round((list.filter((c) => c.pass).reduce((s, c) => s + c.weight, 0) / list.reduce((s, c) => s + c.weight, 0)) * 100);
  const areas = [...new Set(checks.map((c) => c.area))].map((area) => ({ area, score: score(checks.filter((c) => c.area === area)) }));
  return { score: score(checks), areas, checks, thin: words(p.text).length < 120 };
}

interface Fix {
  title: string;
  detail: string;
  importance: "High" | "Medium" | "Low";
}
const LEVEL = ["Low", "Low", "Medium", "High"] as const;

const pageAudit: AppDef = {
  id: "page-audit", name: "Page Audit", tagline: "Find what stops people from buying", icon: "target", categories: ["Analytics", "Product"], agent: "Conversion Analyst", button: "Check the page", repeat: true,
  description: "Checks one page on seven things that decide whether a visitor buys, next to your competitors' pages. Every fix can become a test with one click.",
  bestWithClaude: "Without Claude you get the scores and standard fixes, not advice written for your page.",
  inputs: [
    { key: "url", label: "Your page", kind: "url", required: true, placeholder: "https://www.example.com/products/mug", hint: "A product page, landing page or home page.", sample: "https://www.allbirds.com" },
    { key: "competitors", label: "Competitor pages", kind: "list", placeholder: "https://competitor.com/products/mug", hint: "The same kind of page, one per line, up to 3.", sample: "https://www.rothys.com" },
    { key: "goal", label: "What should visitors do?", kind: "text", placeholder: "Add the mug to the cart", sample: "Buy a pair of shoes" },
  ],
  async run(c) {
    const rivals = c.list("competitors", 3);
    c.step(rivals.length ? "Reading your page and your competitors' pages" : "Reading your page");
    const [own, ...others] = await Promise.all([c.text("url"), ...rivals].map(async (address) => {
      const r = await fetchText(fullUrl(address));
      if (!r.ok) return null;
      const url = r.finalUrl ?? fullUrl(address);
      return { url, page: parsePage(url, r.text), audit: auditPage(url, r.text) };
    }));
    if (!own) throw fail("Your page could not be opened. Check the address, or whether the website blocks automatic visits.");
    const closed = rivals.filter((_, i) => !others[i]);
    if (closed.length) c.note(`Could not open: ${closed.join(", ")}`);
    const them = others.filter((o) => o !== null);
    const thin = [own, ...them].filter((x) => x.audit.thin).map((x) => domainOf(x.url));
    if (thin.length) c.note(`${thin.join(" and ")} ${thin.length > 1 ? "show" : "shows"} most text only after scripts run, which this check can't see. Take the score as a rough guide.`);
    const missing = own.audit.checks.filter((x) => !x.pass);
    const ahead = (x: { label: string }): string[] => them.filter((t) => t.audit.checks.find((y) => y.label === x.label)?.pass).map((t) => domainOf(t.url));
    // What matters most first, and what competitors already do before what nobody does.
    const ranked = [...missing].sort((a, b) => b.weight - a.weight || ahead(b).length - ahead(a).length);
    c.step("Choosing what to fix first");
    const { summary, fixes } = await c.write<{ summary: string; fixes: Fix[] }>(
      `Audit this page for conversion.${c.text("goal") ? ` Visitors should: ${c.text("goal")}.` : ""}\nOur page:\n${quotePage(own.page, 6000)}\nIts buttons: ${JSON.stringify(own.page.buttons)}\n${them.map((t) => `Competitor:\n${quotePage(t.page, 3000)}`).join("\n")}\nChecks that failed on our page (read from the code, so trust them): ${JSON.stringify(ranked.map((x) => ({ check: x.label, found: x.found, competitors_that_pass: ahead(x) })))}\nGive up to 8 changes, most important first. Each title is one concrete change on this page, using its own words where that helps. Each detail starts with "If we" and says what should happen and why, so it can be used as the hypothesis of an A/B test. Never invent reviews, numbers or facts, and don't promise a percentage of improvement.`,
      obj({ summary: str("Two or three plain sentences: what works, what is in the way."), fixes: arr(obj({ title: str(), detail: str(), importance: oneOf("High", "Medium", "Low") })) }),
      () => {
        const best = them.length ? Math.max(...them.map((t) => t.audit.score)) : null;
        return {
          summary: `Your page scores ${own.audit.score} of 100${best === null ? "" : `, the best competitor ${best}`}.${ranked[0] ? ` Start here: ${ranked[0].fix.charAt(0).toLowerCase()}${ranked[0].fix.slice(1)}.` : " It passes every check, so test new ideas next."}`,
          fixes: ranked.map((x) => ({ title: x.fix, detail: `If we fix this, more people will go on, because ${x.why}.${ahead(x).length ? ` ${ahead(x).join(" and ")} already ${ahead(x).length > 1 ? "do" : "does"} it.` : ""}`, importance: LEVEL[x.weight]! })),
        };
      });
    const path = new URL(own.url).pathname;
    return {
      summary, metric: { label: "Page score", value: own.audit.score },
      blocks: [
        { id: "kpi", type: "stats", items: [{ label: "Your page", value: `${own.audit.score}/100` }, ...them.map((t) => ({ label: domainOf(t.url), value: `${t.audit.score}/100` })), { label: "Checks passed", value: `${own.audit.checks.length - missing.length} of ${own.audit.checks.length}` }] },
        { id: "fixes", type: "actions", title: "Fix first", testPage: path, note: "Ideas, not promises: test a change to learn what it really brings.", items: fixes.slice(0, 8).map((f, i): ActionItem => ({ id: `f${i + 1}`, title: f.title, detail: f.detail, tag: f.importance, tone: f.importance === "High" ? "bad" : "info", status: "open" })) },
        { id: "areas", type: "table", title: them.length ? "You and your competitors, by area" : "Score by area", columns: [{ key: "area", label: "Area" }, { key: "you", label: "You", kind: "number" }, ...them.map((t, i) => ({ key: `them${i}`, label: domainOf(t.url), kind: "number" as const }))], rows: own.audit.areas.map((a) => ({ area: a.area, you: a.score, ...Object.fromEntries(them.map((t, i) => [`them${i}`, t.audit.areas.find((x) => x.area === a.area)!.score])) })) },
        { id: "checks", type: "table", title: "Everything we checked on your page", columns: [{ key: "area", label: "Area" }, { key: "check", label: "Check" }, { key: "result", label: "Result" }, { key: "found", label: "Found" }], rows: own.audit.checks.map((x) => ({ area: x.area, check: x.label, result: x.pass ? "Good" : "Missing", found: x.found })) },
      ],
    };
  },
};

export const CRO = [pageAudit];
