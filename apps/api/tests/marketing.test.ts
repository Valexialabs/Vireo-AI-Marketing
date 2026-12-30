// The marketing tools, end to end: plan, links, forms, reviews, loyalty, feeds, ad returns, prices, social posts and moving in.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-marketing-")), "test.db");
process.env.VIREO_SIGN_IN = "false";
delete process.env.ANTHROPIC_API_KEY;

const { seed, resetDatabase } = await import("@vireo/engine/seed");
const { all, count, get, run, setSetting, getSetting } = await import("@vireo/db");
const { qrCode } = await import("@vireo/core");
const { createApp } = await import("../src/app.ts");
const { needFor } = await import("../src/services/permissions.ts");
const { sdkKey } = await import("../src/services/sdkKey.ts");
const { syncLoyalty } = await import("../src/routes/loyalty.ts");
const { readPrice, robotsAllow, checkPrices } = await import("../src/routes/priceWatch.ts");
const { remindPosts } = await import("../src/routes/social.ts");
seed();

let server: http.Server;
let site = "";
before(async () => {
  server = createApp().listen(0);
  await new Promise((r) => server.once("listening", r));
  site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
async function call(method: string, url: string, body?: unknown, expect = 200): Promise<Any> {
  const r = await fetch(`${site}/api${url}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  assert.equal(r.status, expect, `${method} ${url}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const BROWSER = { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Mobile Safari" };
const go = (p: string, headers: Record<string, string> = BROWSER) => fetch(`${site}${p}`, { redirect: "manual", headers });

test("campaign links tag the address, count people and skip robots", async () => {
  const l = await call("POST", "/links", { name: "Spring post", code: "Spring", url: "https://www.example.com/sale?utm_source=kept#top", utm_source: "Instagram", utm_medium: "Paid Social", utm_campaign: "Spring Sale" }, 201);
  assert.equal(l.code, "spring");
  assert.equal(l.full, "https://www.example.com/sale?utm_source=kept&utm_medium=paid_social&utm_campaign=spring_sale#top");
  const r = await go("/go/SPRING");
  assert.equal(r.status, 302);
  assert.equal(r.headers.get("location"), l.full);
  await go("/go/spring");
  await go("/go/spring?q=1", { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome" });
  await go("/go/spring", { "user-agent": "facebookexternalhit/1.1" });
  const d = await call("GET", `/links/${l.id}`);
  assert.deepEqual([d.clicks, d.people, d.scans], [3, 2, 1]);
  assert.equal(d.daily.length, 30);
  assert.equal(d.daily.at(-1).clicks, 3);
  assert.ok(!JSON.stringify(all("SELECT * FROM link_clicks WHERE link_id = ?", l.id)).includes("127.0.0.1"), "no address is stored");
  await call("PUT", `/links/${l.id}`, { active: false });
  assert.equal((await go("/go/spring")).status, 404);
  assert.equal((await go("/go/nothing")).status, 404);
  for (const url of ["javascript:alert(1)", "//evil.example", "/local", "https://user:pw@example.com", ""]) await call("POST", "/links", { name: "x", url }, 400);
  await call("POST", "/links", { name: "x", url: "https://example.com", code: "spring" }, 400);
  const qr = await call("GET", `/links/${l.id}/qr?color=%22%3E%3Cscript%3E`);
  assert.match(qr.svg, /^<svg [^>]+><path fill="#fff" d="[^"]+"\/><path fill="#000000" d="[^"<]+"\/><\/svg>$/);
  assert.throws(() => qrCode("x".repeat(300)), /too long/);
});

test("a form collects leads, respects consent and never changes a known customer", async () => {
  run("INSERT INTO promotions (code, name, kind, value) VALUES ('HELLO', 'Hello', 'percent', 10)");
  const f = await call("POST", "/forms", { kind: "lead", name: "Newsletter", title: "Join us", slug: "join", reward_code: "hello", active: true, fields: [{ label: "City", type: "text", required: true }, { label: "Size", type: "choice", options: ["S", "L"] }] }, 201);
  const page = await call("GET", "/public/forms/join");
  assert.equal(page.reward_code, undefined, "the code is not given away before the form is sent");
  await call("POST", "/public/forms/join", { email: "nope", answers: { city: "Oslo" } }, 400);
  await call("POST", "/public/forms/join", { email: "a@example.com", answers: {} }, 400);
  await call("POST", "/public/forms/join", { email: "a@example.com", answers: { city: "Oslo", size: "XXL" } }, 400);
  const before = count("SELECT COUNT(*) n FROM profiles");
  const sent = await call("POST", "/public/forms/join", { email: "New.Lead@Example.com", name: "New Lead", consent: false, answers: { city: "Oslo", other: "ignored" }, tags: { utm_source: "instagram", utm_campaign: "spring" } });
  assert.equal(sent.code, "HELLO");
  const lead = get<Any>("SELECT * FROM profiles WHERE email = 'new.lead@example.com'")!;
  assert.equal(lead.traits.unsubscribed, "true", "no consent means no marketing emails");
  // Somebody types the address of an existing customer.
  const known = get<Any>("SELECT * FROM profiles WHERE json_extract(traits, '$.unsubscribed') IS NULL ORDER BY id")!;
  await call("POST", "/public/forms/join", { email: known.email.toUpperCase(), name: "Hacker", consent: true, answers: { city: "X" } });
  assert.deepEqual(get("SELECT * FROM profiles WHERE id = ?", known.id), known);
  await call("POST", "/public/forms/join", { email: "robot@example.com", website: "spam", answers: { city: "X" } });
  assert.equal(count("SELECT COUNT(*) n FROM profiles"), before + 1);
  const { entries } = await call("GET", `/forms/${f.id}/entries`);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[1].answers, { city: "Oslo" });
  assert.equal(entries[1].source, "instagram / spring");
  run("UPDATE promotions SET active = 0 WHERE code = 'HELLO'");
  assert.equal((await call("POST", "/public/forms/join", { email: "b@example.com", answers: { city: "X" } })).code, null, "a switched-off code is not shown");
  await call("PUT", `/forms/${f.id}`, { active: false });
  await call("GET", "/public/forms/join", undefined, 404);
  await call("POST", "/forms", { kind: "lead", name: "x", title: "x", reward_code: "NOPE" }, 400);
  await call("POST", "/forms", { kind: "lead", name: "x", title: "x", fields: [{ label: "Email", type: "text" }] }, 400);
});

test("a survey works out the net promoter score", async () => {
  const f = await call("POST", "/forms", { kind: "survey", name: "Score", title: "Would you recommend us?", slug: "score", active: true, fields: [{ label: "为什么？", type: "long_text" }] }, 201);
  assert.match(f.fields[0].key, /^question_\d+$/);
  for (const score of [10, 9, 8, 2]) await call("POST", "/public/forms/score", { score });
  await call("POST", "/public/forms/score", {}, 400);
  await call("POST", "/public/forms/score", { score: 11 }, 400);
  const s = (await call("GET", "/forms")).find((x: Any) => x.id === f.id);
  assert.deepEqual(s.nps, { answers: 4, promoters: 2, passives: 1, detractors: 1, score: 25 });
});

test("reviews wait for a check, and the website never gets an email address", async () => {
  const sku = get<Any>("SELECT sku FROM products WHERE active = 1 ORDER BY id")!.sku;
  const before = (await call("GET", `/public/reviews?product=${sku}`)).summary.count;
  await call("POST", "/public/reviews", { rating: 5, name: "Kim", email: "kim@example.com", body: "<script>alert(1)</script> lovely", sku }, 201);
  await call("POST", "/public/reviews", { rating: 6, name: "Kim", body: "too many stars" }, 400);
  await call("POST", "/public/reviews", { rating: 1, name: "Bot", body: "spam spam", website: "x" }, 201);
  assert.equal((await call("GET", `/public/reviews?product=${sku}`)).summary.count, before);
  const r = (await call("GET", "/reviews?status=pending")).reviews[0];
  assert.deepEqual([r.name, r.email], ["Kim", "kim@example.com"]);
  const draft = await call("POST", `/ai/reviews/${r.id}/reply`, {});
  assert.equal(draft.source, "offline");
  assert.match(draft.reply, /Kim/);
  await call("PUT", `/reviews/${r.id}`, { status: "published", reply: draft.reply });
  const shown = await call("GET", `/public/reviews?product=${sku}`);
  assert.equal(shown.summary.count, before + 1);
  assert.ok(!JSON.stringify(shown).includes("@example.com"));
  const viaSdk = await fetch(`${site}/api/sdk/reviews?sku=${sku}`, { headers: { "x-vireo-key": sdkKey() } });
  assert.equal(viaSdk.headers.get("access-control-allow-origin"), "*");
  assert.equal(((await viaSdk.json()) as Any).summary.count, before + 1);
  assert.equal((await fetch(`${site}/api/sdk/reviews?sku=${sku}`)).status, 401);
  const t = await call("POST", "/ai/reviews/themes", {});
  assert.ok(t.themes.length >= 3 && t.themes.some((x: Any) => x.theme === "Delivery"));
});

test("reviews load from a file once", async () => {
  const text = `Reviewer name,Rating,Review title,Review body,SKU,Date\n"Ann, B.",4,Nice,"Good ""quality""",${get<Any>("SELECT sku FROM products")!.sku},2026-01-05\nBo,9,,out of range,,\nCy,5 stars,,Great,,2026-02-01\n`;
  assert.deepEqual(await call("POST", "/reviews/import", { text }), { added: 2, skipped: 1 });
  assert.deepEqual(await call("POST", "/reviews/import", { text }), { added: 0, skipped: 3 });
  const ann = get<Any>("SELECT * FROM reviews WHERE name = 'Ann, B.'")!;
  assert.deepEqual([ann.body, ann.status, ann.created_at.slice(0, 10), !!ann.product_id], ['Good "quality"', "pending", "2026-01-05", true]);
  await call("POST", "/reviews/import", { text: "a,b\n1,2" }, 400);
});

const person = (email: string): number => {
  const id = Number(run("INSERT INTO profiles (name, email) VALUES (?,?)", email.split("@")[0]!, email).lastInsertRowid);
  run("INSERT INTO profile_ids (user_id, profile_id) VALUES (?,?)", `u_${email}`, id);
  return id;
};
const buy = (email: string, value: number, name = "purchase"): void => void run("INSERT INTO events (user_id, type, name, value) VALUES (?, 'event', ?, ?)", `u_${email}`, name, value);

test("loyalty points count every order once, and rewards can't be overspent", async () => {
  const id = person("loyal@example.com");
  await call("PUT", "/loyalty", { on: true, perUnit: 2, levels: [{ name: "Start", from: 0 }, { name: "Top", from: 600 }] });
  buy("loyal@example.com", 300.9);
  syncLoyalty();
  syncLoyalty();
  const me = async () => (await call("GET", "/loyalty?q=loyal%40")).members[0];
  assert.deepEqual([(await me()).points, (await me()).level], [601, "Top"]);
  // A new rate only counts for new orders.
  await call("PUT", "/loyalty", { perUnit: 1 });
  buy("loyal@example.com", 10);
  assert.equal((await me()).points, 611);
  const reward = (await call("POST", "/loyalty/rewards", { name: "$20 off", cost: 400, kind: "amount", value: 20 }, 201)).find((r: Any) => r.name === "$20 off");
  const got = await call("POST", `/loyalty/members/${id}/redeem`, { reward_id: reward.id });
  assert.equal(got.points, 211);
  const promo = get<Any>("SELECT * FROM promotions WHERE code = ?", got.code)!;
  assert.deepEqual([promo.kind, promo.value, promo.max_uses, promo.active], ["amount", 20, 1, 1]);
  await call("POST", `/loyalty/members/${id}/redeem`, { reward_id: reward.id }, 409);
  assert.equal((await me()).level, "Top", "spending points doesn't lower the level");
  buy("loyal@example.com", 10, "order_cancelled");
  assert.equal((await me()).points, 201);
  await call("POST", `/loyalty/members/${id}/points`, { points: -500, reason: "Mistake" }, 400);
  await call("POST", `/loyalty/members/${id}/points`, { points: 50, reason: "Birthday" });
  assert.equal((await me()).points, 251);
  await call("PUT", "/loyalty", { levels: [{ name: "Late", from: 10 }] }, 400);
});

test("a friend's first order pays the customer who invited them, once", async () => {
  const id = person("host@example.com");
  run("INSERT INTO promotions (code, name, kind, value) VALUES ('FRIEND', 'Friend', 'percent', 15)");
  await call("PUT", "/loyalty", { referralPoints: 70, friendCode: "FRIEND", perUnit: 1 });
  const { code } = await call("POST", `/loyalty/members/${id}/invite`);
  assert.equal((await call("POST", `/loyalty/members/${id}/invite`)).code, code, "the link stays the same");
  const page = await call("GET", `/public/invite/${code}`);
  assert.deepEqual([page.from, page.offer], ["host", "15% off"]);
  const fresh = await call("POST", `/public/invite/${code}`, { name: "Friend", email: "friend@example.com", consent: true });
  const known = await call("POST", `/public/invite/${code}`, { name: "Me", email: "host@example.com" });
  assert.deepEqual(fresh, known, "the answer doesn't tell who is a customer already");
  assert.equal(count("SELECT COUNT(*) n FROM referrals WHERE referrer_id = ?", id), 1);
  const points = () => get<Any>("SELECT COALESCE(SUM(points), 0) n FROM loyalty_points WHERE profile_id = ?", id)!.n;
  syncLoyalty();
  assert.equal(points(), 0);
  const friend = get<Any>("SELECT i.user_id FROM profiles p JOIN profile_ids i ON i.profile_id = p.id WHERE p.email = 'friend@example.com'")!.user_id;
  for (let i = 0; i < 2; i++) run("INSERT INTO events (user_id, type, name, value) VALUES (?, 'event', 'purchase', 40)", friend);
  syncLoyalty();
  syncLoyalty();
  assert.equal(points(), 70);
  await call("GET", "/public/invite/nothing", undefined, 404);
});

test("product feeds leave out broken products and stay secret", async () => {
  const first = await call("GET", "/feeds");
  const address = new URL(first.google).pathname;
  assert.equal((await go(address)).status, 404, "off until it is switched on");
  await call("PUT", "/feeds", { on: true }, 400);
  await call("PUT", "/feeds", { address: "https://shop.example/products/" }, 400);
  await call("PUT", "/feeds", { address: "javascript:{sku}" }, 400);
  const asset = Number(run("INSERT INTO assets (name, file_key, kind, mime, size) VALUES ('a.png', 'abc.png', 'image', 'image/png', 1)").lastInsertRowid);
  run("INSERT INTO products (sku, name, description, price, stock, asset_id) VALUES ('FEED-1', 'Cup <big> & \"round\"', ?, 12.5, 3, ?)", `A cup for tea and coffee that keeps its heat.\u0001`, asset);
  run("INSERT INTO products (sku, name, price, stock) VALUES ('FEED-2', '=HYPERLINK(1)', 5, 0)");
  await call("PUT", "/feeds", { on: true, address: "https://shop.example/products/{sku_lower}", currency: "eur", brand: "Acme & Co" });
  const xml = await (await go(address)).text();
  assert.match(xml, /<g:id>FEED-1<\/g:id><g:title>Cup &#60;big&#62; &#38; &#34;round/);
  assert.match(xml, /<g:link>https:\/\/shop\.example\/products\/feed-1<\/g:link>.*<g:availability>in_stock<\/g:availability><g:price>12\.50 EUR<\/g:price>/);
  assert.ok(!xml.includes("FEED-2") && !xml.includes("\u0001"));
  const csv = await (await go(new URL(first.meta).pathname)).text();
  assert.match(csv, /^id,title,description,availability/);
  assert.match(csv, /"FEED-1","Cup <big> & ""round"""/);
  assert.equal((await go(address.replace(/feeds\/[^/]+/, "feeds/wrong"))).status, 404);
  const broken = (await call("GET", "/feeds")).products.find((p: Any) => p.sku === "FEED-2");
  assert.deepEqual([broken.ok, broken.problems.map((p: Any) => p.text)], [false, ["No picture", "No description", "No category", "Out of stock"]]);
  await call("PUT", "/feeds", { newAddress: true });
  assert.equal((await go(address)).status, 404, "a new address closes the old one");
});

test("ad returns match costs with the orders those ads brought", async () => {
  run("DELETE FROM ad_spend");
  const day = "2025-03-10";
  const order = (user: string, value: number, a: object, ts = `${day}T10:00:00.000Z`) => run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?, ?, 'event', 'purchase', ?, ?)", ts, user, value, JSON.stringify(a));
  order("ad1", 50, {}, "2025-01-01T10:00:00.000Z"); // bought before, so not new in March
  order("ad1", 100, { utm_source: "facebook", utm_medium: "cpc", utm_campaign: "Spring Sale" });
  order("ad2", 60, { utm_source: "ig", utm_medium: "paid_social", utm_campaign: "spring_sale" });
  order("ad3", 40, { utm_source: "google", utm_medium: "organic" });
  order("ad4", 30, { utm_source: "newsletter", utm_medium: "email", utm_campaign: "march" });
  const text = `Report from Ads Manager\nDay,Campaign name,Amount spent (USD),Link clicks,Impressions\n${day},Spring Sale,"$30.50",40,"1,000"\n${day},Spring Sale,$9.50,10,500\n03/04/2025,Spring Sale,5,1,1\nTotal,,45,,`;
  assert.deepEqual(await call("POST", "/ad-returns/import", { text, channel: "meta" }), { added: 1, skipped: 1 });
  await call("POST", "/ad-returns/import", { text, channel: "meta" });
  await call("PUT", "/ad-returns/settings", { margin: 50, budgets: { meta: 100 } });
  const r = await call("GET", `/ad-returns?from=2025-03-01&to=2025-03-31`);
  assert.equal(r.breakEven, 2);
  assert.equal(r.channels.length, 1);
  const { spend, orders, revenue, newCustomers, profit, perCustomer, clicks } = r.channels[0];
  assert.deepEqual({ spend, orders, revenue, newCustomers, profit, perCustomer, clicks }, { spend: 40, orders: 2, revenue: 160, newCustomers: 1, profit: 40, perCustomer: 40, clicks: 50 });
  assert.equal(r.campaigns.length, 1, "Spring Sale and spring_sale are the same campaign");
  assert.deepEqual(r.other.map((o: Any) => o.source).sort(), ["google", "newsletter"]);
  await call("POST", "/ad-returns/spend", { day, channel: "email", campaign: "March", amount: 10 }, 201);
  assert.equal((await call("GET", `/ad-returns?from=${day}&to=${day}`)).channels.find((c: Any) => c.id === "email").revenue, 30, "a campaign we paid for counts without an ad tag");
  await call("POST", "/ad-returns/import", { text: "a,b\n1,2" }, 400);
  await call("GET", "/ad-returns?from=2025-03-31&to=2025-03-01", undefined, 400);
});

test("the price reader uses what the shop states, and robots rules are kept", () => {
  const ld = (v: unknown) => `<script type="application/ld+json">${JSON.stringify(v)}</script>`;
  assert.deepEqual(readPrice(ld({ "@graph": [{ "@type": "WebPage" }, { "@type": "Product", isRelatedTo: { offers: { "@type": "Offer", price: 1 } }, offers: [{ "@type": "Offer", price: "1299.00", priceCurrency: "eur" }] }] })), { price: 1299, currency: "EUR" });
  assert.deepEqual(readPrice(ld({ "@type": "Product", offers: { "@type": "AggregateOffer", lowPrice: 9.5, priceCurrency: "USD" } })), { price: 9.5, currency: "USD" });
  assert.deepEqual(readPrice(`<script type="application/ld+json">{broken</script><meta property="product:price:amount" content="1.249,90"><meta property="product:price:currency" content="EUR">`), { price: 1249.9, currency: "EUR" });
  assert.deepEqual(readPrice(`<span itemprop="price" content="24.5">€24,50</span>`), { price: 24.5, currency: "" });
  assert.equal(readPrice("<p>Now only $5!</p>"), null);
  const robots = "User-agent: *\nDisallow: /private\nAllow: /private/open\nDisallow: /*.pdf$\n\nUser-agent: OtherBot\nDisallow: /";
  assert.deepEqual(["/shop", "/private/x", "/private/open/1", "/a.pdf", "/a.pdf?x"].map((p) => robotsAllow(robots, p)), [true, false, true, false, true]);
  assert.equal(robotsAllow("User-agent: Vireo\nDisallow: /\n\nUser-agent: *\nDisallow:", "/"), false);
  const slow = Date.now();
  robotsAllow(`User-agent: *\nDisallow: ${"/*a".repeat(5000)}$`, `/${"a".repeat(20000)}b`);
  assert.ok(Date.now() - slow < 1000);
});

test("price watch refuses private addresses and keeps a history", async () => {
  const w = await call("POST", "/price-watch", { name: "Inside", url: "http://127.0.0.1:1/x", product_id: get<Any>("SELECT id FROM products")!.id }, 201);
  assert.match(w.error, /private/i);
  assert.equal(w.price, null);
  await call("POST", "/price-watch", { name: "Again", url: "http://127.0.0.1:1/x" }, 400);
  await call("POST", "/price-watch", { name: "File", url: "file:///etc/passwd" }, 400);
  await checkPrices(); // checked just now, so nothing to do
  run("UPDATE price_watches SET price = 10, error = NULL WHERE id = ?", w.id);
  run("INSERT INTO price_points (watch_id, price) VALUES (?, 10)", w.id);
  const v = (await call("GET", "/price-watch")).watches.find((x: Any) => x.id === w.id);
  assert.equal(v.history.length, 1);
  assert.ok(v.mine.price > 0 && typeof v.gap === "number");
  await call("DELETE", `/price-watch/${w.id}`, undefined, 204);
  assert.equal(count("SELECT COUNT(*) n FROM price_points"), 0);
});

test("social posts keep to the length of each channel and remind once", async () => {
  await call("POST", "/social", { channel: "x", text: "a".repeat(281) }, 400);
  const [ok] = await call("POST", "/social", { channel: "x", text: "a".repeat(256), link: `https://example.com/${"b".repeat(100)}` }, 201);
  assert.equal(ok.length, 280, "X counts a link as 23 characters");
  await call("POST", "/social", { posts: [{ channel: "facebook", text: "good" }, { channel: "nope", text: "bad" }] }, 400);
  assert.equal(count("SELECT COUNT(*) n FROM social_posts WHERE text = 'good'"), 0, "all or nothing");
  const [p] = await call("POST", "/social", { channel: "facebook", text: "Due now", post_at: new Date(Date.now() - 1000).toISOString() }, 201);
  assert.equal(p.status, "planned");
  const said = () => count("SELECT COUNT(*) n FROM activity WHERE message LIKE '%Due now%'");
  remindPosts();
  remindPosts();
  assert.equal(said(), 1);
  await call("PUT", `/social/${p.id}`, { post_at: new Date(Date.now() - 500).toISOString() });
  remindPosts();
  assert.equal(said(), 2, "a new time is a new reminder");
  await call("PUT", `/social/${p.id}`, { status: "posted", posted_url: "javascript:1" }, 400);
  const w = await call("POST", "/ai/social/write", { topic: "Our new summer dresses", channels: ["x", "instagram"], link: "https://example.com" });
  assert.equal(w.source, "offline");
  assert.deepEqual(w.posts.map((x: Any) => [x.channel, x.length <= x.limit]), [["instagram", true], ["x", true]]);
});

test("moving in from Shopify: preview changes nothing, loading twice adds nothing", async () => {
  const products = `Handle,Title,Body (HTML),Vendor,Type,Option1 Value,Variant SKU,Variant Inventory Qty,Variant Price,Status\nlamp,Desk lamp,"<p>Warm &amp; bright</p><script>x</script>",A,Lighting,Black,LAMP-B,4,49.90,active\nlamp,,,,,White,LAMP-W,0,49.90,\nlamp,,,,,,,,,\nmug,Mug,,A,Kitchen,Default Title,,7,12,draft\n`;
  const before = count("SELECT COUNT(*) n FROM products");
  const look = await call("POST", "/store-import/products", { text: products });
  assert.deepEqual([look.added, look.applied, count("SELECT COUNT(*) n FROM products")], [3, false, before]);
  await call("POST", "/store-import/products", { text: products, apply: true });
  const again = await call("POST", "/store-import/products", { text: products, apply: true });
  assert.deepEqual([again.added, again.changed], [0, 3]);
  const [black, white, mug] = ["LAMP-B", "LAMP-W", "MUG"].map((s) => get<Any>("SELECT * FROM products WHERE sku = ?", s)!);
  assert.deepEqual([black.name, black.description, black.category, black.price, black.stock], ["Desk lamp – Black", "Warm & bright", "Lighting", 49.9, 4]);
  assert.deepEqual([white.name, white.active, mug.name, mug.active], ["Desk lamp – White", 1, "Mug", 0]);

  const customers = "First Name,Last Name,Email,Accepts Email Marketing\nEva,Berg,eva@shop.example,yes\nIan,Low,ian@shop.example,no\nNo,Mail,,yes\n";
  const c = await call("POST", "/store-import/customers", { text: customers, apply: true });
  assert.deepEqual([c.added, c.skipped], [2, 1]);
  const traits = (e: string) => get<Any>("SELECT traits FROM profiles WHERE email = ?", e)!.traits;
  assert.deepEqual([traits("eva@shop.example").unsubscribed, traits("ian@shop.example").unsubscribed], [undefined, "true"]);

  const orders = "Name,Email,Financial Status,Paid at,Total,Created at,Lineitem name,Accepts Marketing\n#1,eva@shop.example,paid,2026-01-02,80.00,2026-01-02 10:00:00 +0100,Lamp,yes\n#1,eva@shop.example,,,,2026-01-02 10:00:00 +0100,Mug,\n#2,ian@shop.example,refunded,2026-01-03,20.00,2026-01-03 10:00:00 +0100,Mug,no\n#3,new@shop.example,paid,2026-01-04,15.5,2026-01-04 10:00:00 +0100,Mug,no\n";
  const o = await call("POST", "/store-import/orders", { text: orders, apply: true });
  assert.deepEqual([o.added, o.skipped], [2, 2]);
  assert.equal((await call("POST", "/store-import/orders", { text: orders, apply: true })).added, 0);
  const eva = (await call("GET", "/profiles?q=eva%40shop")).profiles[0];
  assert.deepEqual(eva.computed, { orders: 1, lifetime_value: 80 });
  await call("POST", "/store-import/orders", { text: "a,b\n1,2" }, 400);
  await call("POST", "/store-import/passwords", { text: "a,b\n1,2" }, 400);
});

test("moving in from WooCommerce", async () => {
  const text = `ID,Type,SKU,Name,Published,"Short description",Description,Stock,"Sale price","Regular price",Categories\n9,simple,WOO-1,Chair,1,Short,Long text,3,80,100,"Furniture > Chairs, Sale"\n`;
  await call("POST", "/store-import/products", { text, apply: true });
  const p = get<Any>("SELECT * FROM products WHERE sku = 'WOO-1'")!;
  assert.deepEqual([p.name, p.price, p.category, p.stock], ["Chair", 80, "Furniture", 3]);
});

test("the growth plan scores the work and starts with drafts only", async () => {
  const p = await call("GET", "/growth-plan");
  assert.ok(p.score > 0 && p.score <= 100);
  assert.equal(p.next.length, 3);
  assert.ok(p.attention.length > 0);
  const forms = count("SELECT COUNT(*) n FROM forms WHERE active = 1");
  await call("POST", "/growth-plan/start", { business: "nope" }, 400);
  run("DELETE FROM promotions WHERE code = 'WELCOME10'"); // the sample shop has one already
  const { made } = await call("POST", "/growth-plan/start", { business: "shop" }, 201);
  assert.equal(made.length, 5);
  assert.equal(count("SELECT COUNT(*) n FROM forms WHERE active = 1"), forms, "forms start closed");
  assert.equal(get<Any>("SELECT active FROM promotions WHERE code = 'WELCOME10'")!.active, 0);
  assert.equal(count("SELECT COUNT(*) n FROM social_posts WHERE status = 'planned' AND text LIKE '%[product]%'"), 0, "unfinished posts are drafts");
  await call("POST", "/growth-plan/start", { business: "shop" }, 409);
  const { PLAYBOOKS } = await import("@vireo/core/playbooks");
  for (const b of PLAYBOOKS.filter((x) => x.id !== "shop")) await call("POST", "/growth-plan/start", { business: b.id }, 201);
  const software = await call("PUT", "/growth-plan", { business: "software" });
  assert.equal(software.business, "software");
  const ids = (await call("GET", "/growth-plan")).areas.flatMap((a: Any) => a.checks.map((c: Any) => c.id));
  assert.ok(!ids.includes("feeds") && !ids.includes("loyalty"), "a software company has no catalogue");
});

test("Home compares 30 days with the 30 before and lists the coming week", async () => {
  const day = (d: number): string => new Date(Date.now() + d * 86400000).toISOString();
  const start = (await call("GET", "/dashboard")).month;
  run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?, 'home-1', 'event', 'purchase', 100, '{}')", day(-2));
  run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?, 'home-2', 'event', 'purchase', 40, '{}')", day(-45));
  run("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?, 'home-3', 'event', 'purchase', 7, '{}')", day(-61));
  run("INSERT INTO ad_spend (day, channel, campaign, amount) VALUES (?, 'google', 'home', 25)", day(-3).slice(0, 10));
  const soon = await call("POST", "/social", { channel: "facebook", text: "Home test post\nsecond line", post_at: day(3), status: "planned" }, 201).then(() => "Home test post");
  await call("POST", "/social", { channel: "facebook", text: "Too far away", post_at: day(9), status: "planned" }, 201);
  const d = await call("GET", "/dashboard");
  assert.equal(Math.round(d.month.sales.now - start.sales.now), 100);
  assert.equal(d.month.orders.now - start.orders.now, 1);
  assert.equal(Math.round(d.month.sales.before - (start.sales.before ?? 0)), 40);
  assert.equal(d.month.adProfit.now, (await call("GET", "/ad-returns")).total.profit, "the same number as Ad Returns");
  assert.ok(d.rating.average >= 1 && d.rating.average <= 5);
  assert.ok(d.upcoming.length <= 6 && d.upcoming.every((u: Any) => u.at <= day(7)));
  assert.equal(count("SELECT COUNT(*) n FROM social_posts WHERE text LIKE 'Home test post%'"), 1);
  assert.ok(d.upcoming.some((u: Any) => u.title === soon) || d.upcoming.length === 6);
});

test("every new address belongs to an area", () => {
  const needs = (m: string, p: string) => JSON.stringify(needFor(m, p));
  assert.equal(needs("POST", "/links"), '{"all":[["marketing","edit"]]}');
  assert.equal(needs("GET", "/forms"), '{"all":[["customers","view"]]}');
  assert.equal(needs("POST", "/ai/reviews/1/reply"), '{"any":[["marketing","edit"]]}');
  assert.equal(needs("POST", "/store-import/customers"), '{"any":[["customers","edit"]]}');
  assert.equal(needs("POST", "/store-import/products"), '{"any":[["commerce","edit"]]}');
  assert.equal(needs("GET", "/feeds"), '{"all":[["commerce","view"]]}');
  assert.equal(needs("POST", "/store-import/other"), '"admin"');
});

test("a reset clears the marketing tools too", () => {
  setSetting("sample.marketing", "1");
  resetDatabase();
  for (const t of ["links", "link_clicks", "forms", "form_entries", "reviews", "loyalty_points", "loyalty_rewards", "referrals", "referral_codes", "ad_spend", "price_watches", "price_points", "social_posts", "imported_orders"]) assert.equal(count(`SELECT COUNT(*) n FROM ${t}`), 0, t);
  assert.equal(getSetting("sample.marketing"), null);
});
