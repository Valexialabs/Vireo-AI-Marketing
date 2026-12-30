// A sample page for the page editor: banner, columns, a shared block and a block only phones see.
import { count, get, getSetting, run, setSetting, tx } from "@vireo/db";

const DONE = "sample.pages";

/** Load once, and only into the sample workspace. */
export function seedPages(): boolean {
  if (getSetting(DONE) || !count("SELECT COUNT(*) n FROM events WHERE user_id = 'site_0'")) return false;
  const add = (type: string, title: string, slug: string, blocks: object[], body = ""): number => {
    const old = get<{ id: number }>("SELECT id FROM content WHERE slug = ?", slug);
    if (old) return old.id;
    const fields = JSON.stringify({ body, blocks });
    const id = Number(run("INSERT INTO content (type, title, slug, fields, status) VALUES (?,?,?,?,'published')", type, title, slug, fields).lastInsertRowid);
    run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,1,?,?)", id, title, fields);
    return id;
  };
  tx(() => {
    const picture = get<{ file_key: string; alt: string }>("SELECT file_key, alt FROM assets WHERE kind = 'image' ORDER BY id LIMIT 1");
    const image = picture ? { image: `/api/assets/file/${picture.file_key}`, alt: picture.alt } : {};
    const phones = get<{ id: number }>("SELECT id FROM audiences WHERE name LIKE '%obile%' LIMIT 1");
    const promise = add("block", "Our promise", "our-promise", [{ kind: "cards", items: [{ headline: "Free returns", body: "Send it back within 60 days." }, { headline: "Made to last", body: "Every seam has a two-year guarantee." }, { headline: "Real help", body: "People who know the products answer you." }], style: { bg: "soft" } }]);
    add("page", "Spring collection", "spring-collection", [
      { kind: "hero", headline: "Spring starts at the table", body: "New linen, stoneware and glass for **longer evenings**.", cta_label: "See the store", cta_url: "/showcase", ...image, style: { layout: "cover", align: "center" } },
      { kind: "hero", headline: "Woven in small batches", body: "Our linen comes from one mill.\n\n- Grown without irrigation\n- Washed twice, so it is soft from day one", ...image, style: { layout: "side-left" } },
      { kind: "shared", ref: promise },
      ...(phones ? [{ kind: "text", headline: "Order from your phone", body: "Save your address once and pay with a tap.", audience_id: phones.id, style: { align: "center" } }] : []),
      { kind: "products", headline: "People like these", algorithm: "popular" },
      { kind: "hero", headline: "Ready for spring?", cta_label: "Shop now", cta_url: "/showcase", style: { bg: "brand", align: "center" } },
    ], "New linen, stoneware and glass for longer evenings.");
    setSetting(DONE, "1");
  });
  return true;
}
