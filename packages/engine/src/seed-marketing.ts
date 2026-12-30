// Sample data for the marketing tools: links with clicks, a form and a survey, reviews,
// a loyalty program, ad costs that belong to the sample campaigns, and social posts.
// Everything is invented.
import { all, count, db, getSetting, run, setSetting, tx } from "@vireo/db";
import type { ProductRow, ProfileRow } from "@vireo/db";

const DONE = "sample.marketing";
const DAY = 86400000;
const at = (offset: number): string => new Date(Date.now() + offset * DAY).toISOString();

const REVIEWS: [stars: number, title: string, body: string, reply?: string][] = [
  [5, "Even nicer in real life", "The colour is exactly like the picture and the quality is great. Delivery took two days."],
  [5, "Would buy again", "Solid, beautiful and easy to use. My sister ordered one too."],
  [4, "Good, slow delivery", "I love it, but the delivery took a week longer than promised.", "Thank you for telling us. We changed our delivery partner this month, so your next order should arrive on time."],
  [2, "Arrived with a scratch", "The box was damaged and there is a scratch on the side. Support has not answered yet."],
  [5, "Lovely gift", "Beautiful packaging. It looked expensive, and it was a great gift."],
  [3, "Smaller than I thought", "The quality is fine, but the size is smaller than it looks in the photos."],
  [5, "Helpful people", "The service was friendly and answered my question within an hour."],
  [4, "Worth the price", "Not cheap, but you see where the money goes. The material feels good."],
  [5, "Easy to put together", "Simple instructions, done in ten minutes."],
  [4, "Nice design", "It fits our living room perfectly. One star less because the colour is a bit darker."],
  [5, "Third order", "Always good quality and quick delivery."],
  [1, "Never arrived", "I waited three weeks for the parcel and had to ask twice for an answer."],
];

/** Load once, and only into the sample workspace: never next to real data. */
export function seedMarketing(): boolean {
  if (getSetting(DONE) || !count("SELECT COUNT(*) n FROM events WHERE user_id = 'site_0'")) return false;
  const products = all<ProductRow>("SELECT * FROM products WHERE active = 1 ORDER BY id");
  const people = all<ProfileRow>("SELECT * FROM profiles ORDER BY id LIMIT 24");
  tx(() => {
    // ---------------------------------------------------------------- links
    const click = db.prepare("INSERT INTO link_clicks (link_id, ts, visitor, scan, device) VALUES (?,?,?,?,?)");
    for (const [code, name, source, medium, campaign, clicks, scans] of [["linen", "Linen stories, bio link", "instagram", "social", "linen_stories", 214, 0], ["autumn", "Autumn sale ad", "google", "cpc", "autumn_sale", 168, 0], ["window", "Shop window poster", "store_window", "qr", "autumn_sale", 57, 1]] as const) {
      const id = Number(run("INSERT OR IGNORE INTO links (code, name, url, utm_source, utm_medium, utm_campaign, created_at) VALUES (?,?,'https://www.example.com/',?,?,?,?)", code, name, source, medium, campaign, at(-30)).lastInsertRowid);
      for (let i = 0; i < clicks; i++) click.run(id, at(-Math.random() * 28), `sample_${Math.floor(Math.random() * clicks * 0.8)}`, scans, scans || Math.random() < 0.65 ? "Phone" : "Computer");
    }
    // ---------------------------------------------------------------- forms
    const form = (slug: string, name: string, kind: string, title: string, intro: string, fields: object[], button: string, thanks: string): number =>
      Number(run("INSERT OR IGNORE INTO forms (slug, name, kind, title, intro, fields, button, thanks, active) VALUES (?,?,?,?,?,?,?,?,1)", slug, name, kind, title, intro, JSON.stringify(fields), button, thanks).lastInsertRowid);
    const style = form("style-advice", "Style advice", "lead", "Free style advice for your home", "Tell us about your room and we'll send you three ideas.", [{ key: "room", label: "Which room is it for?", type: "choice", required: true, options: ["Living room", "Bedroom", "Kitchen", "Somewhere else"] }, { key: "wish", label: "What would you like to change?", type: "long_text", required: false }], "Send me ideas", "Thank you! Our stylist will write to you soon.");
    const score = form("how-was-it", "Customer score", "survey", "How likely are you to recommend us to a friend?", "", [{ key: "reason", label: "What is the main reason for your score?", type: "long_text", required: false }], "Send", "Thank you! Your answer helps us improve.");
    const entry = (id: number, person: ProfileRow | undefined, answers: object, value: number | null, days: number, source: string): void => void run("INSERT INTO form_entries (form_id, profile_id, answers, score, consent, source, created_at) VALUES (?,?,?,?,1,?,?)", id, person?.id ?? null, JSON.stringify(answers), value, source, at(-days));
    people.slice(0, 6).forEach((p, i) => entry(style, p, { room: ["Living room", "Bedroom", "Kitchen"][i % 3], ...(i % 2 ? { wish: "More light and warmer colours." } : {}) }, null, i * 2 + 1, i % 2 ? "instagram / linen_stories" : ""));
    [10, 9, 10, 8, 9, 7, 10, 9, 6, 10, 8, 9, 3, 10, 9, 8, 10, 7, 9, 5, 10, 9, 8, 9].forEach((v, i) => entry(score, people[i], v < 7 ? { reason: "The delivery took too long." } : i % 3 === 0 ? { reason: "Great quality and friendly people." } : {}, v, 8 + i * 1.2, ""));
    // ---------------------------------------------------------------- reviews
    REVIEWS.forEach(([rating, title, body, reply], i) => {
      const p = people[i % Math.max(1, people.length)];
      run("INSERT INTO reviews (product_id, name, email, rating, title, body, reply, status, created_at) VALUES (?,?,?,?,?,?,?,?,?)", products[i % Math.max(1, products.length)]?.id ?? null, p?.name.split(" ")[0] ?? "Customer", p?.email ?? "", rating, title, body, reply ?? "", i < 10 ? "published" : "pending", at(-i * 3 - 1));
    });
    // ---------------------------------------------------------------- loyalty
    if (!getSetting("loyalty")) setSetting("loyalty", JSON.stringify({ on: true, perUnit: 1, startsOn: at(-365).slice(0, 10), levels: [{ name: "Member", from: 0 }, { name: "Silver", from: 500 }, { name: "Gold", from: 1500 }], referralPoints: 200, friendCode: "" }));
    for (const [name, cost, kind, value] of [["$5 off", 250, "amount", 5], ["15% off one order", 600, "percent", 15], ["$40 off", 1500, "amount", 40]] as const) run("INSERT INTO loyalty_rewards (name, cost, kind, value) VALUES (?,?,?,?)", name, cost, kind, value);
    // ---------------------------------------------------------------- ad costs
    const spend = db.prepare("INSERT OR IGNORE INTO ad_spend (day, channel, campaign, amount, clicks, impressions) VALUES (?,?,?,?,?,?)");
    for (let d = 59; d >= 0; d--) for (const [channel, campaign, perDay, cpc] of [["google", "autumn_sale", 46, 0.62], ["meta", "linen_stories", 34, 0.41], ["tiktok", "room_makeover", 14, 0.3]] as const) {
      const amount = perDay * (0.8 + Math.random() * 0.4);
      const clicks = Math.round(amount / cpc);
      spend.run(at(-d).slice(0, 10), channel, campaign, Math.round(amount * 100) / 100, clicks, clicks * 48);
    }
    if (!getSetting("ad_returns")) setSetting("ad_returns", JSON.stringify({ margin: 45, budgets: { google: 1500, meta: 1100, tiktok: 400 } }));
    // ---------------------------------------------------------------- social posts
    for (const [days, channel, text, status] of [
      [-6, "instagram", "Slow mornings, soft linen. Which colour would you pick?\n\n#linen #homestyling", "posted"], [-2, "facebook", "Our autumn sale ends this week. These three are almost gone.", "posted"],
      [1.2, "instagram", "Behind the scenes: how our linen is washed until it feels like you've had it for years.\n\n#linen", "planned"], [3.1, "linkedin", "We cut our packaging by a third this year. Here is what worked, and what didn't.", "planned"],
      [5.3, "pinterest", "A calm bedroom in three steps: linen, one warm lamp, and nothing on the floor.", "planned"], [8.2, "tiktok", "Making a bed look like a magazine in 15 seconds 🛏️", "draft"],
    ] as const) run("INSERT INTO social_posts (channel, text, status, post_at) VALUES (?,?,?,?)", channel, text, status, at(days));
    setSetting(DONE, "1");
  });
  return true;
}
