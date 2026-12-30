// Getting results out of the browser: downloads, tables as CSV, and saving to Assets.
import { api } from "../../api.ts";
import type { Asset } from "../../types.ts";
import type { Column, Row } from "@vireo/ai/apps/types";

export function download(name: string, data: Blob | string, type = "text/plain"): void {
  const url = URL.createObjectURL(typeof data === "string" ? new Blob([data], { type: `${type};charset=utf-8` }) : data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const fileName = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "vireo";

/** A spreadsheet runs a cell that starts with = + - or @, so such text gets a quote in front. Numbers stay numbers. */
const csvCell = (v: unknown): string => {
  const s = String(v ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};
export const toCsv = (columns: Pick<Column, "key" | "label">[], rows: Row[]): string => `\uFEFF${[columns.map((c) => csvCell(c.label)), ...rows.map((r) => columns.map((c) => csvCell(r[c.key])))].map((l) => l.join(",")).join("\r\n")}`;

export async function saveToAssets(name: string, blob: Blob): Promise<Asset> {
  if (blob.size > 15 * 1024 * 1024) throw new Error("This file is larger than 15 MB, the limit for Assets. Download it instead.");
  const data = await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error("The file could not be read"));
    r.readAsDataURL(blob);
  });
  return api.post<Asset>("/assets", { name, data, tags: ["growth apps"] });
}
export const loadImage = (src: string): Promise<HTMLImageElement | null> =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null); // a deleted picture leaves an empty place
    img.src = src;
  });
