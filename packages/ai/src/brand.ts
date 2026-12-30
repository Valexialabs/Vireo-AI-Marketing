// The brand guidelines and company facts that every AI answer in the workspace follows,
// and a check that works without AI.
import { all, getSetting, setSetting } from "@vireo/db";
import type { KnowledgeRow } from "@vireo/db";

export interface Brand {
  /** How we sound, in plain words. */
  voice: string;
  /** Who we write for. */
  audience: string;
  /** Words and phrases we never use. */
  banned: string[];
  /** Say this instead of that. */
  preferred: { from: string; to: string }[];
}
const EMPTY: Brand = { voice: "", audience: "", banned: [], preferred: [] };

export function getBrand(): Brand {
  try {
    return { ...EMPTY, ...(JSON.parse(getSetting("brand") ?? "{}") as Partial<Brand>) };
  } catch {
    return EMPTY;
  }
}
export function saveBrand(input: Record<string, unknown>): Brand {
  const text = (v: unknown, max: number): string => String(v ?? "").trim().slice(0, max);
  const brand: Brand = {
    voice: text(input.voice, 1500),
    audience: text(input.audience, 500),
    banned: [...new Set((Array.isArray(input.banned) ? input.banned : []).map((w) => text(w, 60)).filter(Boolean))].slice(0, 100),
    preferred: (Array.isArray(input.preferred) ? (input.preferred as { from?: unknown; to?: unknown }[]) : []).map((p) => ({ from: text(p?.from, 60), to: text(p?.to, 60) })).filter((p) => p.from && p.to).slice(0, 100),
  };
  setSetting("brand", JSON.stringify(brand));
  return brand;
}

/** Added to the instructions of every agent and copywriting request. */
export function brandPrompt(): string {
  const b = getBrand();
  const lines = [
    b.voice && `Voice: ${b.voice}`,
    b.audience && `We write for: ${b.audience}`,
    b.banned.length && `Never use these words: ${b.banned.join(", ")}`,
    b.preferred.length && `Preferred wording: ${b.preferred.map((p) => `"${p.to}" instead of "${p.from}"`).join("; ")}`,
  ].filter(Boolean);
  return lines.length ? `\n\nBrand guidelines (follow them in everything you write):\n${lines.join("\n")}` : "";
}

const MAX_KNOWLEDGE = 12_000;
/** Company facts for the agents, newest first, up to a fixed size. */
export function knowledgePrompt(): string {
  let left = MAX_KNOWLEDGE;
  const notes: string[] = [];
  for (const k of all<KnowledgeRow>("SELECT * FROM knowledge ORDER BY updated_at DESC, id DESC")) {
    const note = `## ${k.title}\n${k.body}`;
    if (note.length > left) continue;
    left -= note.length;
    notes.push(note);
  }
  return notes.length ? `\n\nCompany knowledge (facts from the workspace; use them, and don't contradict them):\n${notes.join("\n\n")}` : "";
}

export interface BrandCheck {
  score: number;
  issues: { severity: "warning" | "info"; text: string }[];
  words: number;
  wordsPerSentence: number;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const has = (text: string, phrase: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(phrase)}(?![\\p{L}\\p{N}])`, "iu").test(text);

/** Check copy against the guidelines with plain rules: free, instant and the same every time. */
export function checkBrand(text: string): BrandCheck {
  const b = getBrand();
  const words = text.match(/[\p{L}\p{N}’'-]+/gu) ?? [];
  const sentences = text.split(/[.!?]+(?:\s|$)|\n+/).filter((s) => /\p{L}/u.test(s));
  const perSentence = sentences.length ? Math.round(words.length / sentences.length) : 0;
  const issues: BrandCheck["issues"] = [
    ...b.banned.filter((w) => has(text, w)).map((w) => ({ severity: "warning" as const, text: `"${w}" is on the list of words you don't use` })),
    ...b.preferred.filter((p) => has(text, p.from)).map((p) => ({ severity: "warning" as const, text: `Say "${p.to}" instead of "${p.from}"` })),
  ];
  const long = sentences.filter((s) => (s.match(/[\p{L}\p{N}’'-]+/gu) ?? []).length > 28).length;
  if (long) issues.push({ severity: "info", text: `${long} sentence${long === 1 ? " is" : "s are"} longer than 28 words` });
  if (/!{2,}/.test(text)) issues.push({ severity: "info", text: "More than one exclamation mark in a row" });
  const shouting = words.filter((w) => w.length > 4 && w === w.toUpperCase() && /\p{L}{5}/u.test(w));
  if (shouting.length) issues.push({ severity: "info", text: `Written in capitals: ${[...new Set(shouting)].slice(0, 3).join(", ")}` });
  const score = Math.max(0, 100 - issues.reduce((s, i) => s + (i.severity === "warning" ? 20 : 8), 0));
  return { score, issues, words: words.length, wordsPerSentence: perSentence };
}
