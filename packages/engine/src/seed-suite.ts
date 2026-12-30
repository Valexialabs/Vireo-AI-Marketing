// Sample data for the content planner, assets, commerce, customer data and warehouse
// analytics. Everything is invented. It builds on the visitors loaded by seed.ts.
import { deflateSync, crc32 } from "node:zlib";
import { all, count, db, getSetting, run, setSetting, tx } from "@vireo/db";
import type { FlagRow } from "@vireo/db";
import { inRollout } from "@vireo/core";

const DONE = "sample.suite";
const DAY = 86400000;
const day = (offset: number): string => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

/** A small PNG with soft diagonal bands, so the library has real files in it. */
function png(w: number, h: number, from: number[], to: number[]): Buffer {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = Math.round(((x / w + y / h) / 2) * 7) / 7;
      for (let c = 0; c < 3; c++) raw[y * (w * 3 + 1) + 1 + x * 3 + c] = Math.round(from[c]! + (to[c]! - from[c]!) * t);
    }
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const PRODUCTS: [sku: string, name: string, price: number, category: string, description: string, stock: number][] = [
  ["LIN-THR", "Linen throw", 89, "Living", "A light, breathable throw that softens with every wash.", 140],
  ["MUG-S4", "Stoneware mug set", 42, "Kitchen", "Heavy, hand-glazed mugs that keep coffee warm for longer.", 320],
  ["OAK-BRD", "Oak serving board", 65, "Kitchen", "One long board for bread, cheese and everything in between.", 85],
  ["VAS-BUD", "Ceramic bud vase", 34, "Decor", "Small enough for a windowsill, made for a single stem.", 8],
  ["WOL-BLK", "Wool blanket", 120, "Bedroom", "A warm, woven blanket for the end of the bed.", 60],
  ["BRS-CND", "Brass candle holder", 38, "Decor", "A simple holder that gains a soft patina over time.", 0],
  ["LIN-CSH", "Linen cushion cover", 29, "Living", "Relaxed texture that pairs with the linen throw.", 210],
  ["LIN-TEA", "Linen tea towels", 24, "Kitchen", "Absorbent, quick-drying towels with a hanging loop.", 400],
  ["PER-DUV", "Percale duvet set", 149, "Bedroom", "Crisp and cool, for people who sleep warm.", 75],
  ["KNT-POF", "Knitted pouf", 98, "Living", "Extra seating or a footrest that moves where you need it.", 30],
  ["LIN-PIL", "Linen pillowcases", 39, "Bedroom", "Naturally temperature-regulating, softer with time.", 180],
  ["CND-SOY", "Hand-poured candle", 26, "Decor", "A calm, woody scent in a reusable glass jar.", 260],
];

/** Load once, and only into the sample workspace: never next to real data. */
export function seedSuite(): boolean {
  const isSample = count("SELECT COUNT(*) n FROM events WHERE user_id = 'site_0'") > 0;
  const used = count("SELECT (SELECT COUNT(*) FROM products) + (SELECT COUNT(*) FROM accounts) + (SELECT COUNT(*) FROM plan_items) + (SELECT COUNT(*) FROM assets) + (SELECT COUNT(*) FROM profiles) + (SELECT COUNT(*) FROM warehouse_metrics) n") > 0;
  if (!isSample || used || getSetting(DONE)) return false;
  tx(() => {
    // ---------------------------------------------------------------- assets
    const asset = (name: string, alt: string, tags: string[], from: number[], to: number[]): number => {
      const bytes = png(960, 540, from, to);
      const key = Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("hex");
      const id = Number(run("INSERT INTO assets (file_key, name, kind, mime, size, alt, tags) VALUES (?,?, 'image', 'image/png', ?,?,?)", key, name, bytes.length, alt, JSON.stringify(tags)).lastInsertRowid);
      run("INSERT INTO asset_files (asset_id, bytes) VALUES (?,?)", id, bytes);
      return id;
    };
    const spring = asset("Spring campaign background", "Soft green diagonal bands", ["spring", "banner"], [214, 238, 196], [20, 82, 56]);
    asset("Autumn sale background", "Warm orange diagonal bands", ["autumn", "banner"], [255, 236, 200], [196, 98, 40]);
    asset("Trade programme background", "Blue diagonal bands", ["b2b", "banner"], [221, 232, 250], [44, 76, 140]);

    // ---------------------------------------------------------------- commerce
    const ids = new Map(PRODUCTS.map(([sku, name, price, category, description, stock]) => [sku, Number(run("INSERT INTO products (sku, name, price, category, description, stock) VALUES (?,?,?,?,?,?)", sku, name, price, category, description, stock).lastInsertRowid)]));
    const id = (sku: string): number => ids.get(sku)!;
    const account = (code: string, name: string, discount: number, catalog: string[] | null, prices: Record<string, number>, limit: number | null): number =>
      Number(run("INSERT INTO accounts (code, name, email, discount, product_ids, prices, approval_limit) VALUES (?,?,?,?,?,?,?)", code, name, `orders@${code.toLowerCase()}.example`, discount, JSON.stringify(catalog && catalog.map(id)), JSON.stringify(Object.fromEntries(Object.entries(prices).map(([sku, p]) => [id(sku), p]))), limit).lastInsertRowid);
    const hotel = account("HARBOUR", "Harbour Hotels", 15, ["PER-DUV", "LIN-PIL", "WOL-BLK", "LIN-TEA", "MUG-S4"], { "PER-DUV": 112, "LIN-PIL": 29.5 }, 5000);
    const cafe = account("CORNER", "Corner Cafe Group", 10, ["MUG-S4", "OAK-BRD", "LIN-TEA", "CND-SOY"], { "MUG-S4": 33 }, 1500);
    account("STUDIO", "Studio Lind Interiors", 20, null, {}, null);
    const order = (accountId: number, code: string, name: string, po: string, status: string, daysAgo: number, lines: [sku: string, quantity: number, price: number][]): void => {
      const full = lines.map(([sku, quantity, price]) => ({ product_id: id(sku), sku, name: PRODUCTS.find((p) => p[0] === sku)![1], quantity, price }));
      const total = full.reduce((s, l) => s + l.quantity * l.price, 0);
      const at = new Date(Date.now() - daysAgo * DAY).toISOString();
      run("INSERT INTO orders (account_id, account_name, account_code, po_number, lines, total, status, created_at) VALUES (?,?,?,?,?,?,?,?)", accountId, name, code, po, JSON.stringify(full), total, status, at);
      if (status !== "awaiting_approval") run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?, ?, 'event', 'purchase', ?, ?)", at, `account_${code}`, total, JSON.stringify({ source: "commerce" }));
    };
    order(hotel, "HARBOUR", "Harbour Hotels", "HH-1042", "shipped", 9, [["PER-DUV", 20, 112], ["LIN-PIL", 40, 29.5]]);
    order(cafe, "CORNER", "Corner Cafe Group", "CC-318", "confirmed", 3, [["MUG-S4", 24, 33]]);
    order(hotel, "HARBOUR", "Harbour Hotels", "HH-1057", "awaiting_approval", 0, [["PER-DUV", 45, 112], ["WOL-BLK", 10, 102]]);

    // ---------------------------------------------------------------- content planner
    const plan = (title: string, campaign: string, type: string, channel: string, owner: string, due: number, stage: string, brief: string, headline = "", body = "", assetId: number | null = null): number =>
      Number(run("INSERT INTO plan_items (title, campaign, type, channel, owner, due_date, stage, brief, headline, body, asset_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)", title, campaign, type, channel, owner, day(due), stage, brief, headline, body, assetId).lastInsertRowid);
    plan("Trade programme landing page", "Trade launch", "page", "Website", "Maya", 16, "idea", "Explain contract prices and approval limits to hotels and cafes. One clear action: ask for an account.");
    plan("Care guide: washing linen", "Always on", "article", "Blog", "Tom", 12, "writing", "Answer the question support gets most. Short steps, no jargon.", "How to wash linen so it lasts", "Wash at 30 degrees with a mild detergent.");
    const review = plan("Spring collection banner", "Spring launch", "banner", "Website", "Maya", 5, "review", "Announce the spring linen range on the homepage.", "Fresh linen for longer days", "New throws, cushions and pillowcases in six soft colours.", spring);
    run("INSERT INTO plan_notes (item_id, kind, actor) VALUES (?, 'submitted', 'Maya')", review);
    const approved = plan("Spring launch email", "Spring launch", "email", "Email", "Tom", 6, "approved", "Tell existing customers first. Offer early access.", "Spring is here, and you're first in", "The new linen range opens to you a day before everyone else.");
    run("INSERT INTO plan_notes (item_id, kind, text, actor) VALUES (?, 'approved', 'Clear and short. Good to go.', 'Maya')", approved);

    // ---------------------------------------------------------------- customer data
    const buyers = all<{ user_id: string }>("SELECT user_id FROM events WHERE type = 'event' AND name = 'purchase' AND user_id LIKE 'site_%' GROUP BY user_id ORDER BY SUM(value) DESC LIMIT 6").map((r) => r.user_id);
    const people: [string, string, Record<string, string>, string[]][] = [
      ["Asha Rao", "asha.rao@example.com", { plan: "pro", city: "Bengaluru" }, buyers.slice(0, 2)],
      ["Daniel Weber", "daniel.weber@example.com", { plan: "free", city: "Berlin" }, buyers.slice(2, 4)],
      ["Elin Berg", "elin.berg@example.com", { plan: "pro", city: "Stockholm" }, buyers.slice(4, 6)],
      ["Harbour Hotels (buyer)", "orders@harbour.example", { plan: "enterprise", company: "Harbour Hotels" }, ["account_HARBOUR"]],
    ];
    for (const [name, email, traits, visitorIds] of people) {
      const p = run("INSERT INTO profiles (name, email, traits) VALUES (?,?,?)", name, email, JSON.stringify(traits)).lastInsertRowid;
      for (const v of visitorIds) run("INSERT INTO profile_ids (user_id, profile_id) VALUES (?,?)", v, p);
    }

    // ---------------------------------------------------------------- warehouse
    const margin = run("INSERT INTO warehouse_metrics (name, kind, source) VALUES ('Margin after returns', 'value', 'Sample finance export')").lastInsertRowid;
    const repeat = run("INSERT INTO warehouse_metrics (name, kind, source) VALUES ('Second order within 30 days', 'conversion', 'Sample orders export')").lastInsertRowid;
    const ins = db.prepare("INSERT INTO warehouse_rows (metric_id, user_id, value) VALUES (?,?,?)");
    const chance: Record<string, number> = { control: 0.08, bold_outcome: 0.1, social_proof: 0.08 };
    for (const v of all<{ user_id: string; v: string }>("SELECT user_id, variation_key v FROM events WHERE experiment_key = 'homepage_hero' AND type = 'impression'")) {
      const p = chance[v.v] ?? 0.08;
      if (Math.random() < p) ins.run(margin, v.user_id, Math.round(10 + Math.random() * 50));
      if (Math.random() < p / 2) ins.run(repeat, v.user_id, 1);
    }

    // ---------------------------------------------------------------- flag impact
    const flag = all<FlagRow>("SELECT * FROM flags WHERE key = 'new_checkout'")[0];
    const rollout = flag?.environments.production?.rollout ?? 0;
    if (flag && rollout > 0 && rollout < 100) {
      const met = db.prepare("INSERT OR IGNORE INTO flag_exposures (flag_key, user_id, enabled, first_seen) VALUES (?,?,?,?)");
      for (const v of all<{ user_id: string; t: string }>("SELECT user_id, MIN(ts) t FROM events WHERE type = 'event' AND user_id LIKE 'site_%' GROUP BY user_id")) met.run(flag.key, v.user_id, inRollout(v.user_id, flag.key, rollout) ? 1 : 0, v.t);
    }
    setSetting(DONE, "1");
  });
  return true;
}
