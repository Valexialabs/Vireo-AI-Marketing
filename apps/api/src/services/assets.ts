// Asset library: checks uploads by their content, stores them, and knows where each one is used.
import { randomBytes } from "node:crypto";
import { all, get, run, tx } from "@vireo/db";
import type { AssetKind, AssetRow } from "@vireo/db";
import { bad } from "../lib/http.ts";

export const MAX_ASSET_BYTES = 15 * 1024 * 1024;

const ascii = (b: Buffer, from: number, to: number): string => b.toString("latin1", from, to);
/** Decide the type from the first bytes, never from the file name. SVG is left out because it can carry scripts. */
const TYPES: { kind: AssetKind; mime: string; is: (b: Buffer) => boolean }[] = [
  { kind: "image", mime: "image/png", is: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { kind: "image", mime: "image/jpeg", is: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { kind: "image", mime: "image/gif", is: (b) => /^GIF8[79]a$/.test(ascii(b, 0, 6)) },
  { kind: "image", mime: "image/webp", is: (b) => ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP" },
  { kind: "image", mime: "image/avif", is: (b) => ascii(b, 4, 12) === "ftypavif" },
  { kind: "video", mime: "video/mp4", is: (b) => ascii(b, 4, 8) === "ftyp" && /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)/.test(ascii(b, 8, 12)) },
  { kind: "video", mime: "video/webm", is: (b) => b.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) },
  { kind: "document", mime: "application/pdf", is: (b) => ascii(b, 0, 5) === "%PDF-" },
];

export const assetUrl = (key: string): string => `/api/assets/file/${key}`;
/** May people still put this in new work? */
export const usable = (a: AssetRow): boolean => !!a.approved && (!a.expires_on || a.expires_on >= new Date().toISOString().slice(0, 10));
export const publicAsset = (a: AssetRow) => ({ ...a, approved: !!a.approved, usable: usable(a), url: assetUrl(a.file_key) });

export const cleanTags = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.map((t) => String(t).trim().toLowerCase().slice(0, 40)).filter(Boolean))].slice(0, 20) : []);

export function addAsset(input: { name: string; bytes: Buffer; alt?: string; tags?: string[] }): AssetRow {
  const { bytes } = input;
  if (!bytes.length) throw bad("The file is empty");
  if (bytes.length > MAX_ASSET_BYTES) throw bad("Files can be up to 15 MB");
  const type = TYPES.find((t) => t.is(bytes));
  if (!type) throw bad("Use a PNG, JPG, GIF, WebP, AVIF, MP4, WebM or PDF file");
  return tx(() => {
    const id = run(
      "INSERT INTO assets (file_key, name, kind, mime, size, alt, tags) VALUES (?,?,?,?,?,?,?)",
      randomBytes(12).toString("hex"), input.name, type.kind, type.mime, bytes.length, input.alt ?? "", JSON.stringify(input.tags ?? []),
    ).lastInsertRowid;
    run("INSERT INTO asset_files (asset_id, bytes) VALUES (?,?)", id, bytes);
    return get<AssetRow>("SELECT * FROM assets WHERE id = ?", id)!;
  });
}

/** Everything that would break if this asset went away. */
export function assetUses(a: AssetRow): { type: "content" | "plan" | "product" | "design" | "app"; id: number; title: string }[] {
  return all(
    `SELECT 'content' AS type, id, title FROM content WHERE instr(fields, ?1) > 0 OR EXISTS (SELECT 1 FROM content_versions v WHERE v.content_id = content.id AND v.version = content.live_version AND instr(v.fields, ?1) > 0)
     UNION ALL SELECT 'plan', id, title FROM plan_items WHERE asset_id = ?2
     UNION ALL SELECT 'product', id, name FROM products WHERE asset_id = ?2
     UNION ALL SELECT 'design', 0, 'Site design' FROM settings WHERE key = 'site_design' AND instr(value, ?1) > 0
     UNION ALL SELECT 'app', id, name FROM app_projects WHERE instr(result, ?1) > 0 OR instr(input, ?1) > 0`,
    a.file_key, a.id,
  );
}

/** An asset id from a form: null when empty, an error when it can't be used. `current` may stay even after it expired. */
export function imageId(v: unknown, current: number | null = null): number | null {
  if (v == null || v === "") return null;
  const a = get<AssetRow>("SELECT * FROM assets WHERE id = ?", Number(v) || -1);
  if (!a) throw bad("That asset no longer exists");
  if (a.kind !== "image") throw bad("Pick an image");
  if (a.id !== current && !usable(a)) throw bad(`"${a.name}" is not approved for use, or its licence has ended`);
  return a.id;
}
