// What the page editor works with: the kinds of blocks, ready-made blocks and page templates.
import type { Block } from "../../types.ts";

export type FieldKind = "line" | "text" | "link" | "video";
type FieldDef = [key: string, label: string, kind: FieldKind];
interface Kind {
  label: string;
  fields: FieldDef[];
  /** Repeating parts, such as the cards in a row of cards. */
  items?: { one: string; fields: FieldDef[]; image?: boolean; blank: Record<string, string> };
  image?: boolean;
}
export const KINDS: Record<Block["kind"], Kind> = {
  hero: { label: "Banner", image: true, fields: [["headline", "Headline", "line"], ["body", "Text", "text"], ["cta_label", "Button text", "line"], ["cta_url", "Button opens", "link"]] },
  text: { label: "Text", fields: [["headline", "Headline", "line"], ["body", "Text", "text"]] },
  image: { label: "Image", image: true, fields: [["caption", "Caption", "line"]] },
  cards: { label: "Columns", fields: [["headline", "Headline", "line"]], items: { one: "Column", image: true, blank: { headline: "Title" }, fields: [["headline", "Title", "line"], ["body", "Text", "text"], ["cta_label", "Button text", "line"], ["cta_url", "Button opens", "link"]] } },
  button: { label: "Button", fields: [["cta_label", "Button text", "line"], ["cta_url", "Button opens", "link"]] },
  quote: { label: "Quote", fields: [["body", "Quote", "text"], ["author", "Who said it", "line"]] },
  faq: { label: "Questions and answers", fields: [["headline", "Headline", "line"]], items: { one: "Question", blank: { question: "Your question?", answer: "" }, fields: [["question", "Question", "line"], ["answer", "Answer", "text"]] } },
  products: { label: "Products", fields: [["headline", "Headline", "line"]] },
  video: { label: "Video", fields: [["video", "Video address", "video"], ["caption", "Caption", "line"]] },
  divider: { label: "Line", fields: [] },
  shared: { label: "Shared block", fields: [] },
};

const cards = (...titles: string[]): Record<string, string>[] => titles.map((headline) => ({ headline }));
/** The blocks in the side panel, with a small drawing of each. */
export const PALETTE: { name: string; icon: string; block: Block }[] = [
  { name: "Banner", icon: "M3 5h18v14H3zM7 10h10M9 14h6", block: { kind: "hero", headline: "Your headline", style: { layout: "cover" } } },
  { name: "Image and text", icon: "M3 6h8v12H3zM14 8h7M14 12h7M14 16h4", block: { kind: "hero", headline: "Your headline", style: { layout: "side-left" } } },
  { name: "Text", icon: "M4 6h16M4 10h16M4 14h16M4 18h9", block: { kind: "text", headline: "" } },
  { name: "Image", icon: "M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4", block: { kind: "image" } },
  { name: "Columns", icon: "M3 5h5v14H3zM9.500 5h5v14h-5zM16 5h5v14h-5z", block: { kind: "cards", items: cards("First", "Second", "Third") } },
  { name: "Button", icon: "M4 8h16v8H4zM8 12h8", block: { kind: "button", cta_label: "Learn more" } },
  { name: "Quote", icon: "M6 7h4v5c0 3-1 4-4 5M14 7h4v5c0 3-1 4-4 5", block: { kind: "quote" } },
  { name: "Questions", icon: "M9 9a3 3 0 1 1 4 3c-1 .5-1 1-1 2M12 17.500v.5M12 22a10 10 0 100-20 10 10 0 000 20z", block: { kind: "faq", headline: "Questions", items: [{ question: "Your question?", answer: "" }] } },
  { name: "Products", icon: "M3 4h2l2.500 11h11L21 7H6M9 20h.01M17 20h.01", block: { kind: "products", headline: "People like these", algorithm: "popular" } },
  { name: "Video", icon: "M3 5h18v14H3zM10 9l5 3-5 3z", block: { kind: "video" } },
  { name: "Line", icon: "M3 12h18", block: { kind: "divider" } },
];

export const TEMPLATES: { name: string; about: string; blocks: Block[] }[] = [
  { name: "Landing page", about: "Banner, three benefits, a quote and a call to action", blocks: [
    { kind: "hero", headline: "Say what you offer in one line", body: "One sentence on who it is for and why it matters.", cta_label: "Get started", style: { layout: "cover", align: "center" } },
    { kind: "cards", headline: "Why people choose it", items: [{ headline: "First benefit", body: "Explain it in a sentence." }, { headline: "Second benefit", body: "Explain it in a sentence." }, { headline: "Third benefit", body: "Explain it in a sentence." }] },
    { kind: "quote", style: { bg: "soft", align: "center" } },
    { kind: "hero", headline: "Ready to start?", cta_label: "Get started", style: { bg: "brand", align: "center" } },
  ] },
  { name: "Product launch", about: "Big picture, story, recommended products and questions", blocks: [
    { kind: "hero", headline: "Meet the new collection", body: "What is new, and what it does better.", cta_label: "See it", style: { layout: "side" } },
    { kind: "hero", headline: "Made to last", body: "Tell how it is made.", style: { layout: "side-left", bg: "soft" } },
    { kind: "products", headline: "Goes well with", algorithm: "popular" },
    { kind: "faq", headline: "Good to know", items: [{ question: "How long is delivery?", answer: "" }, { question: "Can I return it?", answer: "" }] },
  ] },
  { name: "About us", about: "Your story, your team and a photo", blocks: [
    { kind: "text", headline: "About us", body: "Who you are and why you started." },
    { kind: "image" },
    { kind: "cards", headline: "The team", items: [{ headline: "Name" }, { headline: "Name" }, { headline: "Name" }] },
  ] },
  { name: "Help page", about: "Short intro with questions and answers", blocks: [
    { kind: "text", headline: "How can we help?", body: "Find quick answers here." },
    { kind: "faq", headline: "Common questions", items: [{ question: "First question?", answer: "" }, { question: "Second question?", answer: "" }, { question: "Third question?", answer: "" }] },
  ] },
  { name: "Empty page", about: "Start from nothing", blocks: [] },
];

export const swatches: [id: string, label: string][] = [["none", "None"], ["soft", "Soft"], ["brand", "Brand"], ["dark", "Dark"], ["custom", "Own"]];

/** Change one text, given its place such as "headline" or "items.2.body". */
export function setAt(b: Block, path: string, value: string): Block {
  const [, n, key] = /^items\.(\d+)\.(.+)$/.exec(path) ?? [];
  if (n === undefined || !key) return { ...b, [path]: value };
  return { ...b, items: (b.items ?? []).map((x, i) => (i === Number(n) ? { ...x, [key]: value } : x)) };
}
export const titleOf = (b: Block): string => [b.headline, b.body, b.cta_label, b.caption].find((v): v is string => typeof v === "string" && !!v.trim())?.replace(/[*\n]/g, " ").slice(0, 40) ?? "";
