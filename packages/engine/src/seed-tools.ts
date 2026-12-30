// Sample data for combination and auto-optimizing tests, messages, recommendations,
// reports, page building, promotions, quotes, email, agent studio and AI visitors.
// Everything is invented. It builds on the visitors loaded by seed.ts.
import { all, count, db, get, getSetting, run, setSetting, tx } from "@vireo/db";
import type { AccountRow, AudienceRow, ExperimentRow, ProductRow, Variation } from "@vireo/db";
import { simulate } from "./results.ts";

const DONE = "sample.tools";
const DAY = 86400000;
const ago = (days: number): string => new Date(Date.now() - days * DAY).toISOString();
const day = (offset: number): string => ago(-offset).slice(0, 10);

/** Load once, and only into the sample workspace: never next to real data. */
export function seedTools(): boolean {
  const isSample = count("SELECT COUNT(*) n FROM events WHERE user_id = 'site_0'") > 0;
  if (!isSample || getSetting(DONE)) return false;
  const tests: ExperimentRow[] = [];
  tx(() => {
    // ---------------------------------------------------------------- products people look at
    const products = all<ProductRow>("SELECT * FROM products WHERE active = 1 ORDER BY id");
    if (products.length) {
      const pick = (): ProductRow => products[Math.floor(Math.random() ** 1.8 * products.length)]!;
      const favourite = new Map<string, ProductRow>();
      const setSku = db.prepare("UPDATE events SET attributes = json_set(attributes, '$.sku', ?) WHERE id = ?");
      const view = db.prepare("INSERT INTO events (ts, user_id, type, name, attributes) VALUES (?,?,'event','product_view',?)");
      const rows = all<{ id: number; ts: string; user_id: string; name: string; attributes: Record<string, unknown> }>("SELECT id, ts, user_id, name, attributes FROM events WHERE type = 'event' AND user_id LIKE 'site_%' ORDER BY user_id, ts");
      for (const e of rows) {
        const p = favourite.get(e.user_id) ?? pick();
        favourite.set(e.user_id, p);
        if (e.name === "add_to_cart" || e.name === "purchase") setSku.run(p.sku, e.id);
        if (e.name === "pageview" && Math.random() < 0.6) {
          const shown = Math.random() < 0.6 ? p : (products.filter((x) => x.category === p.category)[Math.floor(Math.random() * 3)] ?? p);
          view.run(new Date(Date.parse(e.ts) + 20_000).toISOString(), e.user_id, JSON.stringify({ ...e.attributes, sku: shown.sku }));
        }
      }
    }

    // ---------------------------------------------------------------- tests
    const experiment = (key: string, name: string, hypothesis: string, page: string, mode: string, variations: Variation[], event: string, label: string): void => {
      if (get("SELECT id FROM experiments WHERE key = ?", key)) return;
      const id = run("INSERT INTO experiments (key, name, hypothesis, page_url, status, variations, metrics, mode, stats, started_at) VALUES (?,?,?,?,'running',?,?,?,'sequential',?)", key, name, hypothesis, page, JSON.stringify(variations), JSON.stringify([{ event, name: label, primary: true }]), mode, ago(10)).lastInsertRowid;
      tests.push(get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id)!);
    };
    experiment("product_page_parts", "Product page: photo and button", "If the photo shows the product in a room and the button names the benefit, more people will add it to the cart.", "/product*", "multivariate",
      ["On white|Add to cart", "On white|Get it by Friday", "In a room|Add to cart", "In a room|Get it by Friday"].map((c, i) => {
        const [Photo, Button] = c.split("|") as [string, string];
        return { key: i ? `combo_${i}` : "control", name: `${Photo} + ${Button}`, weight: 1, payload: { Photo, Button }, combo: { Photo, Button } };
      }), "add_to_cart", "Added to cart");
    experiment("cart_reminder_text", "Cart reminder text", "Let Vireo find the best reminder while it runs.", "/cart", "bandit",
      [["control", "Your cart is waiting", 14], ["scarcity", "Selling fast", 9], ["delivery", "Free delivery today", 77]].map(([key, name, weight]) => ({ key: String(key), name: String(name), weight: Number(weight), payload: { text: String(name) } })), "purchase", "Purchases");

    // ---------------------------------------------------------------- on-site messages
    const audience = (name: string): number | null => get<AudienceRow>("SELECT * FROM audiences WHERE name = ?", name)?.id ?? null;
    const message = (key: string, name: string, kind: string, trigger: string, settings: object, status: string, audienceId: number | null = null): void =>
      void run("INSERT INTO site_messages (key, name, kind, trigger, audience_id, settings, holdback, status) VALUES (?,?,?,?,?,?,20,?)", key, name, kind, trigger, audienceId, JSON.stringify({ headline: "", body: "", button: "", url: "", delay: 5, every_days: 7, ...settings }), status);
    message("free_delivery_bar", "Free delivery bar", "bar", "load", { headline: "Free delivery on orders over $75", button: "Shop now", url: "/" }, "running");
    message("leaving_with_a_full_cart", "Leaving with a full cart", "popup", "exit", { headline: "Your cart is still here", body: "Finish your order today and delivery is on us.", button: "Go to cart", url: "/cart" }, "draft", audience("Mobile visitors"));
    const met = db.prepare("INSERT OR IGNORE INTO flag_exposures (flag_key, user_id, enabled, first_seen) VALUES (?,?,?,?)");
    const event = db.prepare("INSERT INTO events (ts, user_id, type, name, attributes) VALUES (?,?,'event',?,?)");
    for (const v of all<{ user_id: string; t: string }>("SELECT user_id, MIN(ts) t FROM events WHERE type = 'event' AND user_id LIKE 'site_%' GROUP BY user_id")) {
      const on = Math.random() < 0.8;
      met.run("message:free_delivery_bar", v.user_id, on ? 1 : 0, v.t);
      if (!on) continue;
      event.run(v.t, v.user_id, "message_shown", JSON.stringify({ message: "free_delivery_bar" }));
      if (Math.random() < 0.07) event.run(new Date(Date.parse(v.t) + 9000).toISOString(), v.user_id, "message_click", JSON.stringify({ message: "free_delivery_bar" }));
    }

    // ---------------------------------------------------------------- reports and alerts
    const report = (name: string, kind: string, config: object): void => void run("INSERT INTO saved_reports (name, kind, config) VALUES (?,?,?)", name, kind, JSON.stringify(config));
    report("Visit to order, by device", "funnel", { steps: ["pageview", "product_view", "add_to_cart", "purchase"], by: "device", days: 30, hours: 168 });
    report("What people do after adding to cart", "paths", { start: "add_to_cart", days: 30 });
    run("INSERT INTO metric_alerts (name, event, direction, percent) VALUES ('purchase drops 40%', 'purchase', 'drop', 40)");

    // ---------------------------------------------------------------- content
    if (!get("SELECT id FROM content_models WHERE key = 'event'"))
      run("INSERT INTO content_models (key, name, fields) VALUES ('event','Event',?)", JSON.stringify([
        { key: "starts_on", label: "Date", type: "date", required: true },
        { key: "place", label: "Place", type: "text", required: true },
        { key: "format", label: "Format", type: "choice", required: false, options: ["In store", "Online"] },
      ]));
    const content = (type: string, title: string, slug: string, status: string, fields: object, language = "en", of: number | null = null): number => {
      const old = get<{ id: number }>("SELECT id FROM content WHERE slug = ?", slug);
      if (old) return old.id;
      const id = Number(run("INSERT INTO content (type, title, slug, fields, status, language, translation_of) VALUES (?,?,?,?,?,?,?)", type, title, slug, JSON.stringify(fields), status, language, of).lastInsertRowid);
      run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,1,?,?)", id, title, JSON.stringify(fields));
      return id;
    };
    const linen = content("page", "Linen guide", "linen-guide", "published", {
      headline: "Linen that lasts", body: "How to choose it, wash it and keep it soft for years.",
      blocks: [
        { kind: "hero", headline: "Linen that lasts", body: "How to choose it, wash it and keep it soft for years.", cta_label: "See the store", cta_url: "/showcase", image: "" },
        { kind: "text", headline: "Why linen", body: "Linen is made from flax. It is stronger than cotton, dries fast and gets softer with every wash." },
        { kind: "quote", body: "I bought one set to try. Now every bed in the house has it.", author: "A sample customer" },
        { kind: "products", headline: "People like these", algorithm: "popular" },
        { kind: "faq", headline: "Good to know", items: [{ question: "How warm should I wash it?", answer: "At 30 to 40 degrees, with a mild detergent." }, { question: "Do I need to iron it?", answer: "No. Hang it up damp and the creases relax by themselves." }] },
      ],
    });
    content("page", "Leinen-Ratgeber", "linen-guide-de", "published", {
      headline: "Leinen, das bleibt", body: "Auswählen, waschen und jahrelang weich halten.",
      blocks: [{ kind: "hero", headline: "Leinen, das bleibt", body: "Auswählen, waschen und jahrelang weich halten.", cta_label: "Zum Shop", cta_url: "/showcase", image: "" }, { kind: "text", headline: "Warum Leinen", body: "Leinen wird aus Flachs gemacht. Es ist stärker als Baumwolle, trocknet schnell und wird mit jeder Wäsche weicher." }],
    }, "de", linen);
    content("event", "Table setting workshop", "table-setting-workshop", "draft", { headline: "Set a table people remember", body: "Two hours, eight places, everything to take home.", starts_on: day(24), place: "Main store", format: "In store" });

    // ---------------------------------------------------------------- selling
    run("INSERT OR IGNORE INTO promotions (code, name, kind, value, min_total, category, ends_on, max_uses) VALUES ('WELCOME10','Welcome discount','percent',10,100,'',NULL,500)");
    run("INSERT OR IGNORE INTO promotions (code, name, kind, value, min_total, category, starts_on, ends_on) VALUES ('KITCHEN25','Kitchen week','amount',25,200,'Kitchen',?,?)", day(3), day(10));
    const buyer = get<AccountRow>("SELECT * FROM accounts WHERE code = 'HARBOUR'");
    const duvet = products.find((p) => p.sku === "PER-DUV");
    if (buyer && duvet) {
      const price = buyer.prices[duvet.id] ?? duvet.price;
      run("INSERT INTO quotes (account_id, lines, total, message) VALUES (?,?,?,?)", buyer.id, JSON.stringify([{ product_id: duvet.id, sku: duvet.sku, name: duvet.name, quantity: 120, price }]), 120 * price, "We are fitting out a new wing with 60 rooms. Can you do better at this quantity?");
    }
    run("INSERT INTO email_campaigns (name, subject_a, subject_b, body, link) VALUES ('Spring early access','Spring is here, and you''re first in','Six new linen colours, one day early',?,?)", "Hi {name},\n\nThe new linen range opens to you a day before everyone else. Have a look while every colour is in stock.\n\nThe Vireo store team", "https://www.example.com/spring");

    // ---------------------------------------------------------------- agent studio
    if (!getSetting("brand")) setSetting("brand", JSON.stringify({ voice: "Warm and direct. Short sentences. We speak to the reader as you, and we explain instead of praising ourselves.", audience: "People furnishing a home they want to keep, and the hotels and cafes that buy from us.", banned: ["cheap", "world-class", "revolutionary"], preferred: [{ from: "utilize", to: "use" }, { from: "purchase", to: "buy" }] }));
    run("INSERT INTO knowledge (title, body) VALUES ('Delivery and returns','Orders over $75 ship free. Delivery takes 2 to 4 working days. Customers can return anything unused within 60 days.')");
    run("INSERT INTO knowledge (title, body) VALUES ('Goals this quarter','1. Raise the share of visitors who add something to the cart.\n2. Win ten new hotel customers.')");
    const analyst = run("INSERT INTO custom_agents (name, role, description, base_agent, instructions, starter) VALUES ('Marketing Analyst','Reporting','Explains the week in numbers, in words anyone understands.','analytics_insights',?,'Write this week''s marketing report.')", "Write a short weekly report for people who don't work with data. Say what changed, how sure we can be, the likely reason and one thing to do about it. Don't call a normal daily swing a trend.").lastInsertRowid;
    run("INSERT INTO workflows (name, trigger, steps, use_ai, allow_writes, enabled) VALUES ('Weekly report and next test','manual',?,1,0,1)", JSON.stringify([{ agent_id: `custom_${analyst}`, task: "Write this week's marketing report." }, { agent_id: "roadmap_planner", task: "Use the report above. Which test should we run next, and why?" }]));

    // ---------------------------------------------------------------- AI visitors
    const visit = db.prepare("INSERT OR IGNORE INTO bot_visits (ts, bot, path, status) VALUES (?,?,?,?)");
    const bots: [string, number][] = [["ChatGPT-User", 9], ["GPTBot", 6], ["ClaudeBot", 5], ["PerplexityBot", 4], ["OAI-SearchBot", 3], ["Claude-User", 3]];
    const paths = ["/p/linen-guide", "/", "/llms.txt", "/showcase", "/p/linen-guide-de", "/old-catalogue"];
    for (let d = 29; d >= 0; d--)
      for (const [bot, perDay] of bots)
        for (let i = 0; i < Math.round(perDay * (0.4 + Math.random()) * (1 + (29 - d) / 40)); i++) {
          const page = paths[Math.floor(Math.random() ** 1.6 * paths.length)]!;
          visit.run(new Date(Date.now() - d * DAY - Math.random() * DAY * 0.9).toISOString(), bot, page, page === "/old-catalogue" ? 404 : 200);
        }
    run("INSERT OR IGNORE INTO site_actions (key, description, kind) VALUES ('search_products','Finds products in the store by name, material or room.','search_products')");
    run("INSERT OR IGNORE INTO site_actions (key, description, kind, target) VALUES ('read_linen_guide','Opens the guide on choosing and washing linen.','open','/p/linen-guide')");
    setSetting(DONE, "1");
  });
  // Outside the transaction above: the simulator opens its own.
  const audiences = new Map(all<AudienceRow>("SELECT * FROM audiences").map((a) => [a.id, a]));
  for (const e of tests) simulate(e, audiences, e.mode === "bandit" ? { visitors: 3000, days: 10, baseRate: 0.06, lifts: { control: 0, scarcity: -0.15, delivery: 0.45 } } : { visitors: 8000, days: 10, baseRate: 0.1, lifts: { control: 0, combo_1: 0.04, combo_2: 0.3, combo_3: 0.36 } });
  return true;
}
