// Asset library: images, videos and documents, uploaded once and used everywhere.
import express from "express";
import { all, get, logActivity, run } from "@vireo/db";
import type { AssetRow } from "@vireo/db";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { addAsset, assetUses, cleanTags, publicAsset } from "../services/assets.ts";

export const router = express.Router();

const find = (id: number): AssetRow => {
  const a = get<AssetRow>("SELECT * FROM assets WHERE id = ?", id);
  if (!a) throw notFound("Asset");
  return a;
};

/** Public file address. The random key never points at another file, so browsers may keep it. */
router.get(
  "/assets/file/:key",
  wrap((req, res) => {
    const f = get<{ mime: string; bytes: Uint8Array }>("SELECT a.mime, f.bytes FROM assets a JOIN asset_files f ON f.asset_id = a.id WHERE a.file_key = ?", String(req.params.key));
    if (!f) throw notFound("File");
    const bytes = Buffer.from(f.bytes);
    res.set({
      "Content-Type": f.mime,
      "Cache-Control": "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "Accept-Ranges": "bytes",
    });
    // Video players ask for parts of the file so people can skip ahead.
    const range = req.range(bytes.length);
    if (range === -1) return res.status(416).set("Content-Range", `bytes */${bytes.length}`).end();
    const part = Array.isArray(range) && range.type === "bytes" && range.length === 1 ? range[0] : null;
    if (!part) return res.end(bytes);
    res.status(206).set("Content-Range", `bytes ${part.start}-${part.end}/${bytes.length}`);
    res.end(bytes.subarray(part.start, part.end + 1));
  }),
);

router.get("/assets", (req, res) => res.json(all<AssetRow>("SELECT * FROM assets ORDER BY id DESC").map((a) => ({ ...publicAsset(a), uses: assetUses(a) }))));

router.post(
  "/assets",
  wrap((req, res) => {
    const b: Body = req.body ?? {};
    const name = String(b.name ?? "").trim().slice(0, 160);
    if (!name) throw bad("Give the file a name");
    if (typeof b.data !== "string") throw bad("The file is missing");
    const a = addAsset({ name, bytes: Buffer.from(b.data, "base64"), alt: String(b.alt ?? "").trim().slice(0, 300), tags: cleanTags(b.tags) });
    logActivity("asset", `Asset "${a.name}" uploaded`);
    res.status(201).json({ ...publicAsset(a), uses: [] });
  }),
);

router.put(
  "/assets/:id",
  wrap((req, res) => {
    const a = find(idParam(req));
    const b: Body = req.body ?? {};
    const name = String(b.name ?? a.name).trim().slice(0, 160);
    if (!name) throw bad("Give the file a name");
    const expires = b.expires_on === undefined ? a.expires_on : b.expires_on || null;
    if (expires && !/^\d{4}-\d{2}-\d{2}$/.test(expires)) throw bad("Enter the last day it may be used as a date");
    const approved = b.approved === undefined ? a.approved : b.approved === true ? 1 : 0;
    run("UPDATE assets SET name=?, alt=?, tags=?, approved=?, expires_on=? WHERE id=?", name, String(b.alt ?? a.alt).trim().slice(0, 300), JSON.stringify(b.tags === undefined ? a.tags : cleanTags(b.tags)), approved, expires, a.id);
    if (approved !== a.approved) logActivity("asset", `Asset "${name}" ${approved ? "approved for use" : "blocked from new use"}`);
    res.json(publicAsset(find(a.id)));
  }),
);

router.delete(
  "/assets/:id",
  wrap((req, res) => {
    const a = find(idParam(req));
    const uses = assetUses(a);
    if (uses.length) throw new HttpError(409, `Still used by: ${uses.slice(0, 5).map((u) => u.title).join(", ")}. Remove it there first.`);
    run("DELETE FROM assets WHERE id = ?", a.id);
    logActivity("asset", `Asset "${a.name}" deleted`);
    res.status(204).end();
  }),
);
