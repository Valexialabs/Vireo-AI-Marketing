import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { Copyright, Icon, Logo } from "../ui.tsx";
import "./marketing.css";

const MAP = [
  ["Marketing plan", "Growth Plan", "/app/growth", "A score from 0 to 100, what needs attention today, the next three steps, and ready drafts for six kinds of business."],
  ["Marketing jobs done by an agent", "Growth Apps", "/app/apps", "23 jobs for page checks, ads, leads, search, video and results. Fill in a short form, then check, edit and use the result."],
  ["Social media planning", "Social Posts", "/app/social", "Write for every channel, plan on a month calendar, get a reminder when a post is due. You place the post yourself."],
  ["Campaign links & QR codes", "Links & QR Codes", "/app/links", "Short links with campaign tags, a QR code to print, and clicks, orders and sales for each link."],
  ["Forms & customer surveys", "Forms & Surveys", "/app/forms", "Forms on a page of your own, customer scores (NPS), answers saved to customer profiles, CSV download."],
  ["Shopping feeds", "Product Feeds", "/app/feeds", "Your catalogue as a file for Google, Meta, TikTok and Pinterest, with a list of products that need fixing."],
  ["Ad profit", "Ad Returns", "/app/ad-returns", "Cost, sales and profit after product costs for each channel and campaign, and a warning when a budget runs out early."],
  ["Reviews", "Reviews", "/app/reviews", "Your own review page, a check before publishing, answers, star ratings for your website, and what customers talk about."],
  ["Loyalty & referrals", "Loyalty & Referrals", "/app/loyalty", "Points for orders, levels, rewards, and personal invitation links with a gift for both friends."],
  ["Competitor prices", "Price Watch", "/app/price-watch", "Reads the price on competitor pages once a day and compares it with yours."],
  ["Cash on delivery (COD) and RTO", "Delivery Risk", "/app/delivery", "What comes back by postcode, courier and product, what it costs, a chance for each open order, WhatsApp confirmation, and rules your checkout can ask: a price for cash, a discount for paying online, or a part now."],
  ["Parcels & order tracking", "Delivery Risk", "/app/delivery", "Failed and late parcels with a message ready, the best courier per area, an expected delivery date for your shop, and a page where customers follow their order."],
  ["Left carts", "Left Carts", "/app/carts", "Who left what in the cart, with a WhatsApp or email reminder, and how many bought afterwards. Only people who gave permission."],
  ["Shop calculators", "Free calculators", "/calculators", "Returned parcels, shipping, GST, discount, customer value and a WhatsApp link. Open to everyone."],
  ["Returns & exchanges", "Returns", "/app/returns", "A page where customers ask for an exchange, store credit with a bonus, or a refund. Time limit, automatic approval, reasons, a fee only for refunds, and products that can't go back."],
  ["Moving from another shop", "Move In", "/app/store-import", "Products, customers and orders from Shopify, WooCommerce or a spreadsheet, with a preview before saving."],
  ["Web & feature experimentation", "Experiments", "/app/experiments", "A/B, combination (multivariate) and auto-optimizing (bandit) tests, split-URL tests, visual page editor, autopilot that stops losing versions and ends the test, winners shown to everyone, revenue per visitor, results per device or country, results you can check at any time, exclusive groups, traffic allocation, audiences, 95% confidence intervals, sample-size guidance, CSV export, traffic simulator."],
  ["Feature flags & rollouts", "Feature Flags", "/app/flags", "Development and production environments, on/off kill switch, planned rollouts, automatic rollback, owners, list of flags to remove, percentage rollouts, ordered targeting rules, typed variables with per-rule overrides, test-a-user evaluator."],
  ["Personalization", "Personalization", "/app/personalization", "Campaigns that map audiences to content, first match wins, fallback for everyone else, live visitor preview, held-back group to measure the effect."],
  ["On-site messages", "On-site Messages", "/app/messages", "Pop-ups, sign-up forms, a prize wheel, product offers in the cart, bars, sale countdowns, a free delivery meter, cart rewards and social proof. Shown on load, after a delay, on scroll or when leaving, per audience, with a measured effect."],
  ["Product recommendations", "Recommendations", "/app/recommendations", "Six methods: best sellers, rising now, bought together, similar, recently viewed, and picked for the visitor."],
  ["Audiences & segments", "Audiences", "/app/audiences", "Reusable segments built from any visitor attribute with 8 operators and all/any matching."],
  ["Content management (CMS)", "Content", "/app/content", "Page builder with blocks, own content types, translations, brand check, search, drafts, versions and restore, scheduled publishing, public pages at /p/ and a delivery API."],
  ["Content marketing", "Content Planner", "/app/planner", "Board and calendar, briefs, review and approval, one click to a CMS draft."],
  ["Digital asset management", "Assets", "/app/assets", "Images, videos and PDFs up to 15 MB, tags, alt text, approval, licence end dates, public file address, shows where each file is used."],
  ["B2B commerce", "Commerce", "/app/commerce", "Products and stock, a catalogue and contract prices per customer, self-service portal, quotes, promotion codes, approval limits, orders. Feeds the showcase store."],
  ["Email campaigns", "Email Campaigns", "/app/email", "Audience, two subject lines, personal links, click results, unsubscribe page. Your own email service sends the list."],
  ["Journeys (automated campaigns)", "Journeys", "/app/journeys", "A series of on-site messages and emails with waiting days. Customers leave when they reach the goal. Your own email service sends the emails."],
  ["Customer lifecycles", "Lifecycles", "/app/lifecycles", "No purchase, one, repeat, loyal; at-risk and win-back groups. Save any group as an audience. Worked out with fixed rules."],
  ["Company overview", "Company Overview", "/app/company", "Key numbers against the period before, with the campaigns behind each change."],
  ["Product insights", "Product Opportunities", "/app/opportunities", "Compares how often products are seen with how often they sell. Save collections and show them on pages."],
  ["Customer data platform", "Customer Data", "/app/customers", "Joins several visitor ids into one profile; its traits and spend feed audiences and personalization."],
  ["Warehouse-native analytics", "Warehouse Analytics", "/app/warehouse", "Measures tests against imported company data (CSV), with a visitor export to join in your own warehouse."],
  ["Analytics", "Analytics", "/app/analytics", "Visitors, conversions, revenue, a 5-step funnel, device/country/source breakdowns, live event stream."],
  ["Product analytics", "Explore", "/app/explore", "Funnels with any steps, weekly retention, visitor paths, segment comparison, saved reports and alerts."],
  ["AI agent platform", "Agent Studio", "/app/studio", "Your own agents, multi-step workflows, brand guidelines, company knowledge, usage and quality scores."],
  ["AI assistant", "Vireo Agent", "/app/agent", "Chat that reads your live workspace, test-idea generator (one click to a draft experiment), copy variations, AI readout on every experiment."],
  ["AI & LLM visibility", "Agent Readiness", "/app/agent-readiness", "Scores any public URL on 12 checks: llms.txt, AI crawler access, structured data, sitemap, headings and more, with fixes."],
  ["Agent experience", "AI Visitors", "/app/ai-visitors", "Visits by AI bots from pages and server logs, llms.txt editor, and actions AI browsers may use (WebMCP)."],
  ["SDKs & APIs", "Developers", "/app/developers", "One-line browser SDK, REST API, MCP server for AI apps, SDK key rotation, deterministic MurmurHash3 bucketing, sample-size calculator."],
];

const STEPS = [
  ["Install", "Open a terminal in the Vireo_DXP folder and run", "npm install"],
  ["Run (development)", "Starts the API on port 4600 and the UI on port 5173", "npm run dev"],
  ["Open", "Marketing site, then click Get started for the workspace", "http://localhost:5173"],
  ["Run (production)", "Build the UI once, then one server serves everything on port 4600", "npm run build && npm start"],
  ["Enable full AI", "Sign in to Claude, or set an API key with credits", "ant auth login   (or set ANTHROPIC_API_KEY)"],
  ["Reset sample data", "Wipes the database and reloads the sample workspace", "npm run seed"],
  ["Run tests", "Bucketing, statistics, audience and robots.txt engine tests", "npm test"],
];

const FLOW = [
  ["1", "Visitor lands", "Your site loads vireo.js and calls Vireo.init with the SDK key and visitor attributes."],
  ["2", "Decide", "The server checks audiences, hashes the visitor ID into a bucket, and returns variations, flag values and personalized content."],
  ["3", "Render", "Your page shows the variation, toggles features and inserts content. Impressions are logged once per visitor."],
  ["4", "Track", "vireo.track(\"purchase\") records the event and credits it to every running experiment that measures it."],
  ["5", "Analyze", "The stats engine computes rates, uplift, confidence and intervals; Vireo Agent explains the result."],
  ["6", "Ship", "Conclude with a winner, then roll it out safely with a feature flag."],
];

const STACK = [
  ["Language", "TypeScript everywhere (strict mode); the server runs it directly on Node.js 24"],
  ["Frontend", "React 18 + Vite, React Router, hand-built SVG charts, no UI library"],
  ["Backend", "Node.js 24 and Express, in a Turborepo monorepo"],
  ["Database", "SQLite through Node's built-in node:sqlite (file: data/vireo.db)"],
  ["AI", "Claude Opus 5.5 via @anthropic-ai/sdk with server-side refusal fallbacks; built-in rules engine when offline"],
  ["Stats", "Two-proportion z-test, normal-approximation probability to beat baseline, 95% CIs, power-based sample size"],
];

const STATS: [string, string][] = [
  ["Conversion rate", "Conversions divided by visitors who saw the variation. Each visitor counts once."],
  ["Uplift", "How much better (or worse) a variation converts than the control, as a percentage of the control's rate."],
  ["Confidence", "How sure the engine is that the difference is real, from a two-proportion z-test. Vireo calls a result at 95%."],
  ["Confidence interval", "The range the true uplift very likely falls in. If it crosses zero, the result is not settled yet."],
  ["Sample size", "Visitors needed per variation to detect a given lift with 80% power at 95% confidence. Shown before you start."],
  ["Probability to beat baseline", "A plain-language reading of the same z-score: the chance this variation is better than control."],
];

const OPERATORS: [string, string, string][] = [
  ["equals", "Exact match", "country equals US"],
  ["not_equals", "Anything except", "plan not_equals free"],
  ["contains", "Text includes", "source contains google"],
  ["not_contains", "Text does not include", "page not_contains /checkout"],
  ["gt", "Number greater than", "visits gt 3"],
  ["lt", "Number less than", "cart_value lt 50"],
  ["in", "One of a list", "country in US, GB, CA"],
  ["exists", "Attribute is present", "email exists"],
];

const FLAG_ORDER: [string, string][] = [
  ["1. Environment switch", "If the flag is off in this environment (Development or Production), everyone gets off."],
  ["2. Targeting rules, in order", "Each rule names an audience and its own rollout. The first rule whose audience matches and whose rollout includes the visitor switches the flag on, with that rule's variable overrides."],
  ["3. Default rollout", "Visitors who match no rule fall into the percentage rollout, e.g. 10% on."],
  ["4. Stable buckets", "The visitor ID is hashed, so raising 10% to 20% keeps the first 10% switched on."],
];

const AGENT_TABLE: [string, string, string][] = [
  ["Vireo Copilot", "Any question about the workspace", "An answer, plus hand-offs to specialists"],
  ["Experiment Designer", "A goal, e.g. more trial signups", "A draft experiment with hypothesis, variations and metrics"],
  ["Results Analyst", "Running and finished experiments", "Ship, stop or keep-running calls with reasons"],
  ["Experiment QA Monitor", "Live experiments", "Warnings about sample-ratio mismatch, stalls, missing metrics"],
  ["Release Guardian", "Feature flags and rollouts", "Risk findings and safer rollout steps"],
  ["Personalization Strategist", "Audiences and traffic", "A draft campaign mapping audiences to content"],
  ["Content Studio Writer", "A brief", "Draft content entries in your voice"],
  ["Content QA Editor", "Content entries", "Clarity, length and call-to-action fixes"],
  ["Insights Analyst", "Analytics data", "Trends, drop-offs and likely causes"],
  ["AI Search Optimizer", "Your published content", "AI-readability fixes and an llms.txt draft"],
  ["Campaign Planner", "Your content plans and deadlines", "Late and stuck work, and briefs from a campaign idea"],
  ["Commerce Analyst", "Products, stock and business orders", "Stock warnings, orders waiting for approval, best customers"],
  ["Roadmap Planner", "Everything above", "A ranked list of next tests and launches"],
];

const API_GROUPS: [string, string, string][] = [
  ["SDK (public, key required)", "/api/sdk/…", "Decide variations, flags and content for a visitor; track events"],
  ["Content delivery (public)", "/api/content/delivery/…", "Read published content from any channel"],
  ["Health", "/api/health, /api/ready", "Liveness and readiness checks for your host"],
  ["Experiments, flags, audiences", "/api/experiments, /api/flags, /api/audiences", "Create, update and read workspace objects (signed in)"],
  ["Content and campaigns", "/api/content, /api/campaigns", "Manage content, versions and personalization"],
  ["Agents and review", "/api/agents, /api/review", "Run agents, list runs, approve or reject drafts"],
  ["Automations and webhooks", "/api/automations, /api/webhooks", "Schedules and outgoing notifications"],
  ["Users and access", "/api/admin", "People, permissions, OAuth providers and workspace settings (admins only)"],
  ["Settings and audit", "/api/settings, /api/audit", "Security status, SDK key, audit log and CSV export"],
];

const SECURITY_ROWS: [string, string][] = [
  ["Sign-in", "OAuth 2.0 authorization code flow with PKCE (Google, Microsoft, GitHub, any OpenID Connect provider); optional backup admin password stored as an scrypt hash"],
  ["Roles", "Admins control everything. Users get none, view or edit access for each area, set by an admin and checked on every API call"],
  ["Sessions", "Random token in an HttpOnly cookie; only its hash is stored. Expires after 12 hours by default, and an admin can end it at any time"],
  ["Rate limits", "600 requests a minute per IP; 1,200 for the SDK; 30 for AI calls"],
  ["Browser headers", "Content-Security-Policy, X-Frame-Options DENY, nosniff, strict referrer policy, HSTS over HTTPS"],
  ["Cross-site writes", "Changes are only accepted from the site's own origin"],
  ["AI safety", "Agents create drafts only; the Review queue needs a person to approve"],
  ["Audit", "Every change is logged with who and when; exportable as CSV"],
];

const GLOSSARY: [string, string][] = [
  ["Audience", "A reusable group of visitors defined by rules, e.g. mobile visitors in India."],
  ["Bucketing", "Assigning a visitor to a variation by hashing their ID, so it never changes."],
  ["Campaign", "A personalization setup that shows each audience its own content."],
  ["Control", "The current version in an experiment, used as the baseline."],
  ["Feature flag", "A switch in your code that turns a feature on or off without a deploy."],
  ["Kill switch", "Turning a flag off instantly when something goes wrong."],
  ["Metric", "The event an experiment is judged on, such as purchase."],
  ["Rollout", "The share of visitors who get a feature, from 0% to 100%."],
  ["SDK key", "The public key your website uses to ask Vireo for decisions."],
  ["Variation", "One version in an experiment, including the control."],
];

function Table<R extends readonly string[]>({ head, rows, render }: { head: string[]; rows: readonly R[]; render: (row: R) => ReactNode }) {
  return (
    <div className="card" style={{ padding: 0, overflow: "auto" }}>
      <table className="table">
        <thead><tr>{head.map((h, i) => <th key={h} style={i === 0 ? { paddingLeft: 20 } : undefined}>{h}</th>)}</tr></thead>
        <tbody>{rows.map(render)}</tbody>
      </table>
    </div>
  );
}

export default function Guide() {
  return (
    <div className="mk">
      <header className="mk-nav">
        <div className="mk-nav-inner">
          <Link to="/" style={{ textDecoration: "none" }}><Logo /></Link>
          <div className="actions"><Link className="btn btn-lime" to="/app">Open workspace</Link></div>
        </div>
      </header>
      <section className="mk-hero" style={{ paddingBottom: 70 }}>
        <div className="mk-hero-inner">
          <span className="mk-eyebrow"><Icon name="book" size={14} /> Platform guide</span>
          <h1 style={{ fontSize: "clamp(40px,6vw,80px)" }}>How Vireo works</h1>
          <p className="lead">Reach people, turn them into customers, bring them back, and see what earns. This page shows every tool and how they work together.</p>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 60, paddingBottom: 40 }}>
        <div className="mk-kicker">Capability map</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 24 }}>What each module does</h2>
        <Table
          head={["Capability", "Vireo module", "What you can do"]}
          rows={MAP}
          render={([o, v, to, d]: string[]) => (
            <tr key={v}>
              <td style={{ paddingLeft: 20, fontWeight: 600 }}>{o}</td>
              <td><Link to={to} className="badge running plain" style={{ textDecoration: "none", whiteSpace: "nowrap" }}>{v} →</Link></td>
              <td>{d}</td>
            </tr>
          )}
        />
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="mk-kicker">The loop</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 24 }}>From visitor to decision</h2>
        <div className="grid g3">
          {FLOW.map(([n, t, d]) => (
            <div key={n} className="card" style={{ display: "flex", gap: 14 }}>
              <span style={{ width: 38, height: 38, borderRadius: 12, background: "var(--forest)", color: "var(--lime)", display: "grid", placeItems: "center", fontFamily: "var(--display)", fontWeight: 700, flexShrink: 0 }}>{n}</span>
              <div><h3>{t}</h3><p className="muted" style={{ margin: "4px 0 0" }}>{d}</p></div>
            </div>
          ))}
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="mk-kicker">Statistics</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 12 }}>How results are calculated</h2>
        <p className="mk-sub" style={{ marginBottom: 24 }}>Every experiment shows the same six numbers. This is what each one means.</p>
        <Table head={["Number", "What it means"]} rows={STATS} render={([t, d]: string[]) => <tr key={t}><td style={{ paddingLeft: 20, fontWeight: 600, whiteSpace: "nowrap" }}>{t}</td><td>{d}</td></tr>} />
        <div className="card mt16"><b>Rule of thumb:</b> decide the metric and sample size before you start, don't stop a test the moment it looks good, and run it for at least one full week so weekday and weekend visitors are both counted.</div>
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="grid g2">
          <div>
            <div className="mk-kicker">Audiences</div>
            <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 12 }}>Rule operators</h2>
            <p className="muted" style={{ marginBottom: 18 }}>Combine any number of rules with all (every rule must match) or any (one is enough).</p>
            <Table head={["Operator", "Meaning", "Example"]} rows={OPERATORS} render={([o, m, e]: string[]) => <tr key={o}><td style={{ paddingLeft: 20 }}><code>{o}</code></td><td>{m}</td><td className="muted">{e}</td></tr>} />
          </div>
          <div>
            <div className="mk-kicker">Feature flags</div>
            <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 12 }}>How a flag is decided</h2>
            <p className="muted" style={{ marginBottom: 18 }}>Vireo checks these in order and stops at the first answer.</p>
            <Table head={["Step", "What happens"]} rows={FLAG_ORDER} render={([s, d]: string[]) => <tr key={s}><td style={{ paddingLeft: 20, fontWeight: 600, whiteSpace: "nowrap" }}>{s}</td><td>{d}</td></tr>} />
          </div>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="mk-kicker">AI agents</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 12 }}>The agent team</h2>
        <p className="mk-sub" style={{ marginBottom: 24 }}>With Claude connected, agents give tailored answers. Without it, each runs a free built-in playbook. Either way, drafts wait in the Review queue.</p>
        <Table head={["Agent", "Reads", "Produces"]} rows={AGENT_TABLE} render={([a, r, p]: string[]) => <tr key={a}><td style={{ paddingLeft: 20, fontWeight: 600 }}>{a}</td><td>{r}</td><td>{p}</td></tr>} />
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="mk-kicker">API</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 12 }}>REST endpoints</h2>
        <p className="mk-sub" style={{ marginBottom: 24 }}>Everything the workspace does is available over JSON. Public endpoints use the SDK key; the rest need a signed-in session.</p>
        <Table head={["Area", "Path", "What it's for"]} rows={API_GROUPS} render={([a, p, d]: string[]) => <tr key={a}><td style={{ paddingLeft: 20, fontWeight: 600 }}>{a}</td><td><code>{p}</code></td><td>{d}</td></tr>} />
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="mk-kicker">Security</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 24 }}>Protections built in</h2>
        <Table head={["Area", "How it's protected"]} rows={SECURITY_ROWS} render={([a, d]: string[]) => <tr key={a}><td style={{ paddingLeft: 20, fontWeight: 600, whiteSpace: "nowrap" }}>{a}</td><td>{d}</td></tr>} />
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="mk-kicker">Run it</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 24 }}>Commands</h2>
        <Table
          head={["Step", "What it does", "Command"]}
          rows={STEPS}
          render={([s, d, c]: string[]) => (
            <tr key={s}>
              <td style={{ paddingLeft: 20, fontWeight: 600, whiteSpace: "nowrap" }}>{s}</td>
              <td>{d}</td>
              <td><code style={{ background: "var(--forest)", color: "#d7f5c0", padding: "4px 8px", borderRadius: 6, whiteSpace: "nowrap" }}>{c}</code></td>
            </tr>
          )}
        />
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="grid g2">
          <div>
            <div className="mk-kicker">Under the hood</div>
            <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 24 }}>Tech stack</h2>
            <Table head={["Layer", "Choice"]} rows={STACK} render={([l, c]: string[]) => <tr key={l}><td style={{ paddingLeft: 20, fontWeight: 600 }}>{l}</td><td>{c}</td></tr>} />
          </div>
          <div>
            <div className="mk-kicker">Try it fast</div>
            <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 24 }}>5-minute tour</h2>
            <div className="card">
              <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.9 }}>
                <li>Open <Link to="/app/experiments">Experiments</Link> → <b>Homepage hero headline</b> and read the results and CI bars.</li>
                <li>Click <b>Summarize with AI</b> for Vireo Agent's verdict.</li>
                <li>Open the <a href="/showcase">showcase store</a>; it runs the real SDK. Click <b>Buy</b> and watch it in <Link to="/app/analytics">Analytics → Live events</Link>.</li>
                <li>In <Link to="/app/flags">Feature Flags</Link>, switch <b>Dark mode</b> on in production and reload the storefront.</li>
                <li>In <Link to="/app/personalization">Personalization</Link>, preview the campaign as an enterprise visitor.</li>
                <li>Scan any site in <Link to="/app/agent-readiness">Agent Readiness</Link>.</li>
              </ol>
            </div>
          </div>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 40, paddingBottom: 40 }}>
        <div className="mk-kicker">Words to know</div>
        <h2 className="mk-h2" style={{ fontSize: 40, marginBottom: 24 }}>Glossary</h2>
        <Table head={["Term", "Meaning"]} rows={GLOSSARY} render={([t, d]: string[]) => <tr key={t}><td style={{ paddingLeft: 20, fontWeight: 600, whiteSpace: "nowrap" }}>{t}</td><td>{d}</td></tr>} />
      </section>

      <footer className="mk-footer" style={{ marginTop: 60 }}>
        <div className="legal">
          <Copyright />
          <span><Link to="/help">Help centre</Link> · <Link to="/legal/privacy">Privacy</Link> · <Link to="/legal/terms">Terms</Link></span>
        </div>
      </footer>
    </div>
  );
}
