// Demo workspace: realistic audiences, content, flags, experiments and traffic.
import { db, run, all, tx, logActivity } from "@vireo/db";
import type { AudienceRow, ExperimentRow, FlagEnvironment, FlagVariable, Metric, Variation } from "@vireo/db";
import type { Condition } from "@vireo/core";
import { simulate, randomAttributes } from "./results.ts";
import { seedSuite } from "./seed-suite.ts";
import { seedTools } from "./seed-tools.ts";
import { seedPages } from "./seed-pages.ts";
import { seedCustomers } from "./seed-customers.ts";

import { seedMarketing } from "./seed-marketing.ts";
export { seedSuite, seedTools, seedPages, seedCustomers, seedMarketing };

type Id = number;
interface ExpExtra {
  traffic?: number;
  winner?: string;
}

export function seed(): void {
  const audience = (name: string, description: string, match: "all" | "any", conditions: Condition[]): Id =>
    Number(run("INSERT INTO audiences (name, description, match, conditions) VALUES (?,?,?,?)", name, description, match, JSON.stringify(conditions)).lastInsertRowid);

  const mobile = audience("Mobile visitors", "Anyone browsing on a phone", "all", [{ attribute: "device", operator: "equals", value: "mobile" }]);
  const returning = audience("Returning visitors", "Visited before", "all", [{ attribute: "returning", operator: "equals", value: "true" }]);
  const enterprise = audience("Enterprise accounts", "Logged-in enterprise plan customers", "all", [{ attribute: "plan", operator: "equals", value: "enterprise" }]);
  const nordics = audience("UK & Germany", "Visitors from the UK or Germany", "all", [{ attribute: "country", operator: "in", value: "GB, DE" }]);
  const highIntent = audience("High-intent shoppers", "Cart value over $150 or arrived from ads", "any", [
    { attribute: "cart_value", operator: "gt", value: "150" },
    { attribute: "source", operator: "equals", value: "ads" },
  ]);

  const content = (type: string, title: string, slug: string, fields: Record<string, string>, status = "published"): Id => {
    const id = Number(run("INSERT INTO content (type, title, slug, fields, status) VALUES (?,?,?,?,?)", type, title, slug, JSON.stringify(fields), status).lastInsertRowid);
    run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,1,?,?)", id, title, JSON.stringify(fields));
    return id;
  };
  const heroDefault = content("banner", "Homepage hero — default", "hero-default", {
    headline: "Everything you need to grow, in one platform",
    body: "Build, test and personalize every digital experience.",
    cta_label: "Start free trial",
    cta_url: "/signup",
  });
  const heroEnterprise = content("banner", "Homepage hero — enterprise", "hero-enterprise", {
    headline: "Enterprise-grade experimentation, governed and secure",
    body: "SSO, audit logs and a dedicated success team for your org.",
    cta_label: "Talk to your account team",
    cta_url: "/contact",
  });
  const heroMobile = content("banner", "Homepage hero — mobile", "hero-mobile", {
    headline: "Grow faster, right from your phone",
    body: "Launch tests and flip flags on the go.",
    cta_label: "Get the app",
    cta_url: "/app",
  });
  content("banner", "Free shipping strip", "free-shipping-strip", { headline: "Free shipping on orders over $50", body: "", cta_label: "Shop now", cta_url: "/shop" });
  content("article", "5 experiments every ecommerce team should run", "five-ecommerce-experiments", {
    headline: "5 experiments every ecommerce team should run",
    body: "From checkout friction to social proof, these tests reliably move revenue. 1) Simplify checkout. 2) Show delivery dates. 3) Add reviews near the CTA. 4) Personalize by traffic source. 5) Test free-shipping thresholds.",
    cta_label: "Read more",
    cta_url: "/blog/five-ecommerce-experiments",
  });
  content("page", "Spring launch landing page", "spring-launch", { headline: "Spring launch: meet the new Vireo", body: "Draft copy — waiting on legal review.", cta_label: "Join the waitlist", cta_url: "/waitlist" }, "draft");

  run("INSERT INTO campaigns (key, name, status, experiences, fallback_content_id) VALUES (?,?,?,?,?)", "homepage_personalization", "Homepage hero personalization", "running",
    JSON.stringify([{ audience_id: enterprise, content_id: heroEnterprise }, { audience_id: mobile, content_id: heroMobile }]), heroDefault);

  const flag = (key: string, name: string, description: string, variables: FlagVariable[], environments: Record<string, FlagEnvironment>) =>
    run("INSERT INTO flags (key, name, description, variables, environments) VALUES (?,?,?,?,?)", key, name, description, JSON.stringify(variables), JSON.stringify(environments));
  flag("free_shipping_banner", "Free shipping banner", "Site-wide banner promoting free shipping", [
    { key: "threshold", type: "number", default: 50 },
    { key: "message", type: "string", default: "Free shipping on orders over $50" },
  ], {
    development: { enabled: true, rollout: 100, rules: [] },
    production: { enabled: true, rollout: 100, rules: [{ id: "r_uk", audience_id: nordics, rollout: 100, enabled: true, variables: { threshold: 40, message: "Free UK & DE shipping over £40" } }] },
  });
  flag("new_checkout", "New one-page checkout", "Progressive rollout of the redesigned checkout", [], {
    development: { enabled: true, rollout: 100, rules: [] },
    production: { enabled: true, rollout: 25, rules: [] },
  });
  flag("ai_recommendations", "AI product recommendations", "Claude-powered recommendations widget", [{ key: "max_items", type: "number", default: 4 }], {
    development: { enabled: true, rollout: 100, rules: [] },
    production: { enabled: true, rollout: 0, rules: [{ id: "r_ent", audience_id: enterprise, rollout: 100, enabled: true, variables: { max_items: 8 } }] },
  });
  flag("dark_mode", "Dark mode", "New dark theme for the storefront", [], {
    development: { enabled: true, rollout: 100, rules: [] },
    production: { enabled: false, rollout: 100, rules: [] },
  });

  const exp = (key: string, name: string, hypothesis: string, page_url: string, status: string, audience_id: Id | null, variations: Variation[], metrics: Metric[], extra: ExpExtra = {}): ExperimentRow => {
    run(
      `INSERT INTO experiments (key, name, hypothesis, page_url, status, traffic_allocation, audience_id, variations, metrics, winner, started_at, ended_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      key, name, hypothesis, page_url, status, extra.traffic ?? 100, audience_id, JSON.stringify(variations), JSON.stringify(metrics),
      extra.winner ?? null, status === "draft" ? null : new Date(Date.now() - 9 * 86400000).toISOString(), status === "concluded" ? new Date(Date.now() - 2 * 86400000).toISOString() : null,
    );
    return all<ExperimentRow>("SELECT * FROM experiments WHERE key = ?", key)[0]!;
  };

  const hero = exp("homepage_hero", "Homepage hero headline", "If we lead with a concrete customer outcome instead of a feature list, then more visitors will click the primary CTA, because outcomes are faster to understand.", "/", "running", null,
    [
      { key: "control", name: "Control", weight: 34, payload: { headline: "Everything you need to grow, in one platform", cta: "Start free trial" } },
      { key: "bold_outcome", name: "Bold outcome", weight: 33, payload: { headline: "Double your conversion rate in 90 days", cta: "Show me how" } },
      { key: "social_proof", name: "Social proof", weight: 33, payload: { headline: "Trusted by 10,000+ growth teams", cta: "Join them free" } },
    ],
    [{ event: "cta_click", name: "CTA clicks", primary: true }, { event: "signup", name: "Signups" }, { event: "purchase", name: "Purchases" }]);
  const checkout = exp("checkout_button", "Checkout button copy", "If the checkout button states the next step and reassures on security, then more carts will complete.", "/cart", "concluded", null,
    [
      { key: "control", name: "Control — 'Checkout'", weight: 50, payload: { label: "Checkout" } },
      { key: "secure", name: "'Secure checkout →'", weight: 50, payload: { label: "Secure checkout →" } },
    ],
    [{ event: "purchase", name: "Purchases", primary: true }, { event: "add_to_cart", name: "Add to cart" }], { winner: "secure" });
  const pricing = exp("pricing_layout", "Pricing page layout", "If we highlight the annual plan as recommended, then more visitors will start a paid plan.", "/pricing", "running", returning,
    [
      { key: "control", name: "Three columns", weight: 50, payload: {} },
      { key: "recommended", name: "Annual plan highlighted", weight: 50, payload: {} },
    ],
    [{ event: "signup", name: "Plan starts", primary: true }], { traffic: 80 });
  exp("mobile_nav", "Sticky mobile navigation", "If the mobile menu stays visible while scrolling, then mobile visitors will reach product pages more often.", "/", "draft", mobile,
    [
      { key: "control", name: "Standard nav", weight: 50, payload: {} },
      { key: "sticky", name: "Sticky nav", weight: 50, payload: {} },
    ],
    [{ event: "cta_click", name: "Product page clicks", primary: true }]);

  const audMap = new Map(all<AudienceRow>("SELECT * FROM audiences").map((a) => [a.id, a]));
  simulate(hero, audMap, { visitors: 9000, days: 9, baseRate: 0.11, lifts: { control: 0, bold_outcome: 0.21, social_proof: 0.04 } });
  simulate(checkout, audMap, { visitors: 7000, days: 9, baseRate: 0.06, lifts: { control: 0, secure: 0.24 } });
  simulate(pricing, audMap, { visitors: 2500, days: 9, baseRate: 0.05, lifts: { control: 0, recommended: 0.06 } });

  // Background site traffic for analytics.
  const ins = db.prepare("INSERT INTO events (ts, user_id, type, name, value, attributes) VALUES (?, ?, 'event', ?, ?, ?)");
  const now = Date.now();
  tx(() => {
    for (let i = 0; i < 5000; i++) {
      const uid = `site_${i}`;
      const attrs = JSON.stringify(randomAttributes());
      const t = now - Math.random() * 14 * 86400000;
      const at = (offset: number) => new Date(t + offset).toISOString();
      ins.run(at(0), uid, "pageview", null, attrs);
      if (Math.random() < 0.38) ins.run(at(20000), uid, "cta_click", null, attrs);
      else continue;
      if (Math.random() < 0.45) ins.run(at(60000), uid, "add_to_cart", null, attrs);
      else continue;
      if (Math.random() < 0.5) ins.run(at(120000), uid, "signup", null, attrs);
      if (Math.random() < 0.42) ins.run(at(300000), uid, "purchase", Math.round(25 + Math.random() * 200), attrs);
    }
  });

  seedSuite();
  seedTools();
  seedPages();
  seedCustomers();
  seedMarketing();

  logActivity("experiment", 'Experiment "Checkout button copy" concluded — winner: \'Secure checkout →\'');
  logActivity("flag", 'Flag "New one-page checkout" rolled out to 25% in production');
  logActivity("personalization", 'Campaign "Homepage hero personalization" running');
  logActivity("experiment", 'Experiment "Homepage hero headline" started');
}

export function resetDatabase(): void {
  db.exec(`DELETE FROM events; DELETE FROM activity; DELETE FROM campaigns; DELETE FROM plan_items; DELETE FROM orders; DELETE FROM accounts; DELETE FROM products;
           DELETE FROM assets; DELETE FROM profiles; DELETE FROM warehouse_metrics; DELETE FROM flag_exposures; DELETE FROM settings WHERE key LIKE 'sample.%';
           DELETE FROM site_messages; DELETE FROM saved_reports; DELETE FROM metric_alerts; DELETE FROM custom_agents; DELETE FROM workflows; DELETE FROM knowledge; DELETE FROM bot_visits;
           DELETE FROM site_actions; DELETE FROM promotions; DELETE FROM quotes; DELETE FROM email_campaigns; DELETE FROM journeys; DELETE FROM collections;
           DELETE FROM app_projects; DELETE FROM app_runs;
           DELETE FROM links; DELETE FROM forms; DELETE FROM reviews; DELETE FROM loyalty_points; DELETE FROM loyalty_rewards; DELETE FROM referral_codes; DELETE FROM referrals;
           DELETE FROM ad_spend; DELETE FROM price_watches; DELETE FROM social_posts; DELETE FROM imported_orders;
           DELETE FROM content_versions; DELETE FROM content;
           DELETE FROM flags; DELETE FROM experiments; DELETE FROM audiences; DELETE FROM sqlite_sequence;`);
}

