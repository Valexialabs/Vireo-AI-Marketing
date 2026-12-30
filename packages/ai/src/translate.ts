// Translate a content item without touching its links, images or structure.
import type { ContentFields } from "@vireo/db";
import type { Json } from "@vireo/core";
import { callClaude, describeError } from "./assistant.ts";
import { brandPrompt } from "./brand.ts";

export const LANGUAGES: Record<string, string> = { en: "English", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", nl: "Dutch", sv: "Swedish", no: "Norwegian", da: "Danish", fi: "Finnish", pl: "Polish", hi: "Hindi", te: "Telugu", ta: "Tamil", bn: "Bengali", mr: "Marathi", ar: "Arabic", ja: "Japanese", ko: "Korean", zh: "Chinese (Simplified)", tr: "Turkish", id: "Indonesian", vi: "Vietnamese" };

const SKIP = /(^|_)(url|link|image|sku|kind|id|date|color|algorithm|video)$/;
/** Every piece of text a visitor reads, with a way to put the translation back. */
function texts(value: Json, key = ""): { text: string; set: (v: string) => void }[] {
  if (value === null || typeof value !== "object") return [];
  const node = value as Record<string, Json>;
  return Object.keys(node).flatMap((k) => {
    const v = node[k]!;
    if (k === "style") return []; // how it looks, not what it says
    const name = Array.isArray(value) ? key : k;
    if (typeof v !== "string") return texts(v, name);
    return !v.trim() || SKIP.test(name) || /^(https?:\/\/|\/)\S*$/.test(v) ? [] : [{ text: v, set: (t: string) => void (node[k] = t) }];
  });
}

export async function translateContent(title: string, fields: ContentFields, from: string, to: string): Promise<{ title: string; fields: ContentFields; source: "claude" | "offline"; note?: string }> {
  const copy = structuredClone(fields);
  const parts = texts(copy);
  const input = [title, ...parts.map((p) => p.text)];
  try {
    const { translations } = await callClaude<{ translations: string[] }>({
      prompt: `Translate each text in this JSON list from ${LANGUAGES[from] ?? from} to ${LANGUAGES[to] ?? to}. It is website copy: make it read as if it was written in that language, and keep names, numbers and any markup as they are. Return the same number of texts in the same order.\n\n${JSON.stringify(input)}`,
      schema: { type: "object", properties: { translations: { type: "array", items: { type: "string" } } }, required: ["translations"], additionalProperties: false },
      system: `You are a professional website translator.${brandPrompt()}`,
    });
    if (translations.length !== input.length) throw new Error("The translation came back incomplete");
    parts.forEach((p, i) => p.set(translations[i + 1]!));
    return { title: translations[0]!, fields: copy, source: "claude" };
  } catch (e) {
    return { title, fields: copy, source: "offline", note: `${describeError(e).replace(/;? ?showing built-in suggestions\.?/, ".")} The text was copied, so translate it by hand.` };
  }
}
