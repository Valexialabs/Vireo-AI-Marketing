// Sample customers with a history: people who ordered once, came back, became loyal
// or went quiet, the campaigns that brought them, two journeys and a collection.
// Everything is invented.
import { all, count, db, get, getSetting, run, setSetting, tx } from "@vireo/db";
import type { JourneyStep, ProductRow } from "@vireo/db";
import { randomAttributes } from "./results.ts";

const DONE = "sample.customers";
const DAY = 86400000;
const PEOPLE = ["Maya Lindqvist", "Tomás Herrera", "Priya Nair", "Jonas Keller", "Amara Okafor", "Lucía Romero", "Noah Fischer", "Hana Sato", "Oliver Grant", "Zanele Dube", "Freya Nilsen", "Mateo Costa", "Aisha Karim", "Leo Martin", "Ingrid Holm", "Ravi Menon", "Clara Dubois", "Samuel Osei", "Nora Walsh", "Emil Novak", "Yuki Tanaka", "Rosa Bianchi", "Ada Morgan", "Felix Braun"];
const CAMPAIGNS: [campaign: string, medium: string, source: string, weight: number][] = [["", "organic", "google", 5], ["", "", "direct", 4], ["autumn_sale", "cpc", "google", 3], ["linen_stories", "social", "instagram", 3], ["newsletter_november", "email", "newsletter", 2], ["home_guide", "referral", "partner_blog", 1]];

/** Load once, and only into the sample workspace: never next to real data. */
export function seedCustomers(): boolean {
  if (getSetting(DONE) || !count("SELECT COUNT(*) n FROM events WHERE user_id = 'site_0'")) return false;
  const products = all<ProductRow>("SELECT * FROM products WHERE active = 1 ORDER BY id");
  tx(() => {
    const insert = db.prepare("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?,?,'event',?,?,?)");
    const now = Date.now();
    const put = (t: number, user: string, name: string, attrs: object, value: number | null = null): void => { if (t < now) insert.run(new Date(t).toISOString(), user, name, value, JSON.stringify(attrs)); };
    const weighted = CAMPAIGNS.flatMap((c) => Array<typeof c>(c[3]).fill(c));
    const from = (): object => {
      const [campaign, medium, source] = weighted[Math.floor(Math.random() * weighted.length)]!;
      return { source, ...(campaign ? { utm_campaign: campaign } : {}), ...(medium ? { utm_medium: medium, utm_source: source } : {}) };
    };
    // Some products are seen a lot, others sell well to the few who find them.
    const seen = (): ProductRow | undefined => products[Math.floor(Math.random() ** 2.2 * products.length)];
    const bought = (): ProductRow | undefined => products[Math.floor(Math.random() * products.length)];
    const visit = (t: number, user: string, who: object, buys: boolean): void => {
      const a = { ...who, ...from() };
      const p = buys ? bought() : seen();
      put(t, user, "pageview", a);
      if (p && (buys || Math.random() < 0.6)) put(t + 40_000, user, "product_view", { ...a, sku: p.sku });
      if (!buys && Math.random() < 0.12) put(t + 90_000, user, "add_to_cart", { ...a, sku: p?.sku });
      if (!buys) return;
      put(t + 90_000, user, "add_to_cart", { ...a, sku: p?.sku });
      put(t + 240_000, user, "purchase", { ...a, sku: p?.sku }, Math.round((p?.price ?? 60) * (1 + Math.floor(Math.random() * 2))));
    };
    // Last month's passers-by, so there is something to compare this month with.
    for (let i = 0; i < 3600; i++) visit(now - (28 + Math.random() * 28) * DAY, `guest_${i}`, { ...randomAttributes(), returning: "false" }, Math.random() < 0.055);
    // Customers with a longer story.
    for (let i = 0; i < 900; i++) {
      const user = `shopper_${i}`;
      const who = { ...randomAttributes(), returning: "true" };
      const named = i < PEOPLE.length;
      let t = now - (named ? 90 + Math.random() * 140 : 20 + Math.random() * 220) * DAY;
      const orders = named ? 1 + (i % 8) : Math.random() < 0.35 ? 0 : 1 + Math.floor(-Math.log(1 - Math.random()) * 1.7);
      const gap = 12 + Math.random() * 38;
      put(t - 30_000, user, "signup", { ...who, ...from() });
      for (let n = 0; n < orders && t < now; n++) {
        if (Math.random() < 0.7) visit(t - (1 + Math.random() * 5) * DAY, user, who, false);
        visit(t, user, who, true);
        t += gap * (0.6 + Math.random() * 0.8) * DAY;
      }
      if (!orders || Math.random() < 0.4) visit(t, user, who, false);
      if (named) {
        const name = PEOPLE[i]!;
        const email = `${name.normalize("NFD").replace(/[^a-zA-Z ]/g, "").toLowerCase().replace(" ", ".")}@example.com`;
        if (get("SELECT id FROM profiles WHERE email = ?", email)) continue;
        const id = run("INSERT INTO profiles (name, email, traits) VALUES (?,?,?)", name, email, JSON.stringify({ plan: ["free", "pro"][i % 2], ...(i % 9 === 5 ? { unsubscribed: "true" } : {}) })).lastInsertRowid;
        run("INSERT OR IGNORE INTO profile_ids (user_id, profile_id) VALUES (?,?)", user, id);
        if (i % 3 === 0) { // the same person on a phone
          visit(now - (1 + Math.random() * 6) * DAY, `${user}_phone`, { ...who, device: "mobile" }, false);
          run("INSERT OR IGNORE INTO profile_ids (user_id, profile_id) VALUES (?,?)", `${user}_phone`, id);
        }
      }
    }

    const audience = (name: string, description: string, conditions: object[]): number =>
      get<{ id: number }>("SELECT id FROM audiences WHERE name = ?", name)?.id ?? Number(run("INSERT INTO audiences (name, description, match, conditions) VALUES (?,?,'all',?)", name, description, JSON.stringify(conditions)).lastInsertRowid);
    const cart = audience("Filled a cart, never bought", "One step away from a first order", [{ attribute: "lifecycle_stage", operator: "equals", value: "none" }, { attribute: "lifecycle_phase", operator: "equals", value: "intent" }]);
    const once = audience("Bought once", "Ready for a second order", [{ attribute: "lifecycle_stage", operator: "equals", value: "one" }]);
    const step = (id: string, name: string, channel: JourneyStep["channel"], wait_days: number, headline: string, body: string, button: string, url: string, style: JourneyStep["style"] = "side"): JourneyStep => ({ id, name, channel, wait_days, headline, body, button, url, style });
    const journey = (name: string, tags: string[], status: string, audienceId: number, steps: JourneyStep[]): number =>
      Number(run("INSERT INTO journeys (name, tags, status, audience_id, steps, created_at) VALUES (?,?,?,?,?,?)", name, JSON.stringify(tags), status, audienceId, JSON.stringify(steps), new Date(now - 20 * DAY).toISOString()).lastInsertRowid);
    const live = journey("Come back for your cart", ["cart", "first order"], "live", cart, [
      step("remind", "Gentle reminder", "message", 0, "Your cart is still here", "We kept everything for you.", "Go to cart", "/showcase", "side"),
      step("offer", "Free delivery", "message", 3, "Delivery is on us this week", "Finish your order and pay nothing for delivery.", "Finish my order", "/showcase", "middle"),
    ]);
    journey("Second order", ["loyalty"], "draft", once, [
      step("thanks", "Thank you", "email", 2, "How is your order, {name}?", "Hi {name},\n\nWe hope it found a good place in your home. Here is how to look after it.", "Read the care guide", "https://www.example.com/care"),
      step("pairs", "Goes well with", "email", 12, "This pairs well with your last order", "Hi {name},\n\nPeople who bought the same also like these.", "See the picks", "https://www.example.com/picks"),
      step("card", "On the website", "message", 5, "Welcome back", "Free delivery on your second order.", "Shop now", "/showcase", "side"),
    ]);
    for (const [i, m] of all<{ user_id: string }>("SELECT DISTINCT user_id FROM events WHERE user_id LIKE 'guest_%' AND name = 'add_to_cart' LIMIT 160").entries()) {
      const joined = new Date(now - (3 + Math.random() * 15) * DAY).toISOString();
      const left = i % 5 === 0;
      run("INSERT INTO journey_members (journey_id, member, step, due_at, status, joined_at) VALUES (?,?,?,?,?,?)", live, `v${m.user_id}`, left ? 1 : 2, joined, left ? "exited" : "done", joined);
      for (const [k, id] of (left ? ["remind"] : ["remind", "offer"]).entries()) run("INSERT INTO journey_touches (token, journey_id, step_id, member, sent_at, clicked_at) VALUES (?,?,?,?,?,?)", `sample_${i}_${k}`, live, id, `v${m.user_id}`, joined, Math.random() < 0.22 ? joined : null);
    }
    if (products.length >= 4) run("INSERT OR IGNORE INTO collections (name, skus) VALUES ('Calm evenings', ?)", JSON.stringify(products.slice(-4).map((p) => p.sku)));
    setSetting(DONE, "1");
  });
  return true;
}
