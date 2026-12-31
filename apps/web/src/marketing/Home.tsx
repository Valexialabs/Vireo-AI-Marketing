// The public home page.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PLAYBOOKS } from "@vireo/core/playbooks";
import { SECTIONS } from "../app/tools.ts";
import { Copyright, Icon, Logo } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import { ProductPreview } from "./Previews.tsx";
import "./marketing.css";

const KIND_ICON: Record<string, IconName> = { shop: "store", restaurant: "clock", services: "calendar", software: "code", agency: "building", courses: "users" };
const CHANNEL: Record<string, string> = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", pinterest: "Pinterest", linkedin: "LinkedIn", x: "X", google_business: "Google Business", youtube: "YouTube" };

// The jobs in Growth Apps, under the result people want.
const JOBS: { icon: IconName; title: string; apps: [id: string, text: string][] }[] = [
  { icon: "megaphone", title: "Ads", apps: [["google-ads", "Improve my Google Ads"], ["ai-ad-manager", "Run Meta and Google Ads in one place"], ["ad-spy", "Look at competitor ads"], ["static-ads", "Create image ads"], ["ai-ad-studio", "Make ads I can edit"]] },
  { icon: "users", title: "New leads", apps: [["outbound", "Write cold emails"], ["enrich-linkedin-engagers", "Enrich people who liked a post"], ["post-engagers", "Turn comments into leads"], ["enrichment-tables", "Fill in missing data"], ["tam-map", "Map every company I could sell to"], ["tam-database", "Build a lead database"], ["ai-crm", "A CRM that fills itself in"]] },
  { icon: "search", title: "Search", apps: [["seo", "Write SEO content"], ["ai-seo-tool", "Research keywords and competitors"], ["ai-search", "See if AI recommends my brand"]] },
  { icon: "play", title: "Video", apps: [["post-to-video", "Turn posts into videos"], ["ugc-video", "Make UGC video ads"], ["ugc-studio", "Test many video ads"], ["ai-story-shorts", "Make story shorts"], ["ai-video-editor", "Cut my videos"]] },
  { icon: "chart", title: "Results", apps: [["analytics-dashboard", "Build my marketing dashboard"], ["ai-marketing-agent", "Get a marketing agent for my team"]] },
];
const JOB_COUNT = JOBS.reduce((n, j) => n + j.apps.length, 0);

const AGENTS = ["Vireo Copilot", "Experiment Designer", "Results Analyst", "Experiment QA Monitor", "Release Guardian", "Personalization Strategist", "Content Studio Writer", "Content QA Editor", "Insights Analyst", "AI Search Optimizer", "Campaign Planner", "Commerce Analyst", "Roadmap Planner"];

const STEPS: [string, string][] = [
  ["Move in", "Load products, customers and orders from Shopify, WooCommerce or a spreadsheet."],
  ["Say what you run", "Vireo makes a form, a survey, an email, social posts and content plans that fit."],
  ["Switch it on", "Everything starts as a draft. Fill in your own words, then put it live."],
  ["See what earns", "Every link, post and ad is measured by the sales it brings."],
];

const SECURITY: [string, string][] = [
  ["Your data stays on your server", "Vireo runs where you choose. Nothing is shared with ad networks."],
  ["A person approves AI work", "Agents make drafts. Nothing goes live until someone approves it."],
  ["Roles for your team", "Sign in with Google, Microsoft, GitHub or company SSO, and decide who can see and change what."],
  ["A record of every change", "See who changed what and when, and download the list."],
];

const FAQ: [string, string][] = [
  ["Do I need a developer?", "Not for social posts, links, forms, reviews, loyalty, ads or planning. To test and personalize your own website, someone adds a small script to it once."],
  ["Does Vireo post and send for me?", "It writes, plans and reminds. You place social posts yourself, and emails go out through your own email service: download the list, or connect it with a webhook."],
  ["Can I bring my shop with me?", "Yes. Load the files you download from Shopify or WooCommerce, or any spreadsheet. Loading a file twice changes nothing."],
  ["What does the AI see?", "Only your workspace, and only when you connect Claude. Without it, agents use built-in rules."],
  ["How do I know a test result is real?", "Vireo uses 95% confidence intervals and tells you how many visitors you need before you start."],
  ["Can I look around first?", "Yes. The workspace opens with sample data, and the showcase store shows a page that Vireo tests and personalizes."],
];

/** Show the [words you fill in] as gaps. */
const Gaps = ({ text }: { text: string }) => <>{text.split(/(\[[^\]]+\])/).map((p, i) => (p.startsWith("[") ? <mark key={i}>{p.slice(1, -1)}</mark> : p))}</>;

function Header() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);
  return (
    <header className="mk-nav">
      <div className="mk-nav-inner">
        <Link to="/" style={{ textDecoration: "none" }}><Logo /></Link>
        <nav id="site-menu" className={open ? "open" : ""} aria-label="Main" onClick={() => setOpen(false)}>
          <a href="#business">Your business</a>
          <a href="#tools">Tools</a>
          <a href="#apps">Growth Apps</a>
          <a href="#agents">AI agents</a>
          <Link to="/guide">Guide</Link>
          <Link to="/help">Help</Link>
        </nav>
        <div className="actions">
          <Link className="btn btn-lime" to="/app">Open workspace</Link>
          <button type="button" className="mk-menu" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen(!open)}>{open ? "×" : <Icon name="menu" size={24} />}</button>
        </div>
      </div>
    </header>
  );
}

function YourBusiness() {
  const [id, setId] = useState(PLAYBOOKS[0]!.id);
  const p = PLAYBOOKS.find((x) => x.id === id)!;
  const extra = p.form.fields.slice(0, 2);
  return (
    <section className="mk-section" id="business">
      <div className="mk-head">
        <h2 className="mk-h2">What do you run?</h2>
        <p className="mk-sub">Pick one. This is what Vireo gets ready for you on the first day.</p>
      </div>
      <div className="mk-kinds" role="group" aria-label="Kind of business">
        {PLAYBOOKS.map((x) => <button key={x.id} type="button" aria-pressed={x.id === id} className={x.id === id ? "on" : ""} onClick={() => setId(x.id)}><Icon name={KIND_ICON[x.id] ?? "store"} size={17} /> {x.label}</button>)}
      </div>
      <div className="mk-kit" key={id}>
        <div className="mk-kit-form">
          <span className="mk-kit-name">A form for new leads</span>
          <div className="mk-form">
            <h3>{p.form.title}</h3>
            <p>{p.form.intro}</p>
            {["Email address", ...extra.map((f) => f.label)].map((l) => <div key={l}><span>{l}</span><i /></div>)}
            <b>{p.form.button}</b>
          </div>
        </div>
        <div>
          <span className="mk-kit-name">{p.posts.length} social posts, planned for you</span>
          {p.posts.slice(0, 3).map((s) => <div key={s.day} className="mk-post"><b>{CHANNEL[s.channel] ?? s.channel}</b><span>Day {s.day}</span><p><Gaps text={s.text.split("\n")[0]!} /></p></div>)}
        </div>
        <div>
          <span className="mk-kit-name">An email with two subject lines to test</span>
          <div className="mk-post mk-ab"><b>A</b><p>{p.email.subject_a}</p><b>B</b><p>{p.email.subject_b}</p></div>
          <span className="mk-kit-name mk-kit-next">{p.plan.length} pages and articles to write</span>
          <ul className="mk-post mk-plan">{p.plan.map((x) => <li key={x.title}><Gaps text={x.title} /></li>)}</ul>
        </div>
      </div>
      <div className="mk-after">
      <p className="mk-fine">You also get a customer survey{p.offer ? <> and the promotion code <b>{p.offer.code}</b></> : null}. The <mark>marked words</mark> are yours to fill in, and nothing goes live until you say so.</p>
      <Link className="btn btn-dark btn-lg" to="/app/growth">Start with these drafts <Icon name="arrow" /></Link>
      </div>
    </section>
  );
}

function Tools() {
  const groups = SECTIONS.filter((s) => !["Overview", "Set up"].includes(s.sec));
  const [sec, setSec] = useState(groups[0]!.sec);
  const g = groups.find((s) => s.sec === sec)!;
  return (
    <section className="mk-dark" id="tools">
      <div className="mk-section">
        <div className="mk-head">
        <h2 className="mk-h2" style={{ color: "#fff" }}>{groups.reduce((n, s) => n + s.tools.length, 0)} tools that know about each other</h2>
        <p className="mk-sub">A post brings a visitor, a form makes them a customer, and a journey brings them back. You see the whole line.</p>
        </div>
        <div className="mk-goals">
          <div className="mk-goal-list" role="group" aria-label="Goals">{groups.map((s) => <button key={s.sec} type="button" aria-pressed={s.sec === sec} className={s.sec === sec ? "on" : ""} onClick={() => setSec(s.sec)}>{s.goal}</button>)}</div>
          <div className="mk-goal-tools" key={sec}>{g.tools.map((t) => <Link key={t.to} to={t.to}><Icon name={t.icon} size={20} /><span><b>{t.label}</b>{t.text}</span></Link>)}</div>
        </div>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <div className="mk">
      <Header />

      <section className="mk-hero mk-hero-home">
        <div className="mk-hero-inner">
          <div className="mk-hero-top">
            <h1>Run all your marketing <span className="nb">from <span className="hl">one place</span></span></h1>
            <p className="lead">Posts, ads, email, reviews, loyalty and your website, with AI agents that do the first draft. For online shops and every other business.</p>
            <div className="ctas">
              <Link className="btn btn-lime btn-lg" to="/app">Open the workspace <Icon name="arrow" /></Link>
              <a className="btn btn-ghost-light btn-lg" href="/showcase">See a sample store</a>
            </div>
          </div>
          <ProductPreview />
        </div>
      </section>

      <YourBusiness />
      <Tools />

      <section className="mk-section" id="orders">
        <div className="mk-split mk-orders">
          <div>
            <h2 className="mk-h2 mk-h2-s">Fewer parcels come back</h2>
            <p className="mk-sub">Cash-on-delivery orders that nobody accepts cost you twice. Vireo learns from your own orders which ones to check before you send them.</p>
            <ul className="mk-ticks">
              <li><Icon name="truck" size={20} /><span><b>Ask before you send</b>A ready WhatsApp message for each risky order.</span></li>
              <li><Icon name="lock" size={20} /><span><b>Decide who pays online</b>By postcode, order size or past refusals, with a discount or a part now.</span></li>
              <li><Icon name="clock" size={20} /><span><b>Save the parcel on its way</b>Failed and late deliveries in one list, and a page where customers follow their order.</span></li>
              <li><Icon name="back" size={20} /><span><b>Keep the sale on a return</b>Customers see an exchange or store credit before a refund.</span></li>
            </ul>
            <Link className="btn btn-dark btn-lg mt24" to="/app/delivery">See Delivery Risk <Icon name="arrow" /></Link>
          </div>
          <div className="mk-parcels" role="img" aria-label="Example: three open orders with the chance that they come back, and a return where the customer picks store credit">
            {([["46%", "₹2,100", "Postcode: 14 of 40 came back", "Ask first", "paused"], ["62%", "₹3,400", "This customer: 2 of 3 came back", "Ask for payment", "lost"], ["8%", "₹1,600", "Nothing unusual", "Send it", "running"]] as const).map(([p, sum, why, advice, tone]) => <div key={p} className="mk-parcel"><b>{p}</b><span><b>{sum}</b>{why}</span><em className={`badge ${tone}`}>{advice}</em></div>)}
            <div className="mk-return"><span>Exchange it</span><span className="on">Store credit: ₹440 <small>10% extra</small></span><span>Money back: ₹400</span></div>
            <span className="mk-example">Example orders</span>
          </div>
        </div>
      </section>

      <section className="mk-section mk-tight" id="apps">
        <div className="mk-head">
        <h2 className="mk-h2">Hand over a job</h2>
        <p className="mk-sub">{JOB_COUNT} Growth Apps. Fill in a short form, an agent does the work, and you check and use the result.</p>
        </div>
        <div className="mk-jobs">{JOBS.map((j) => (
          <div key={j.title}>
            <h3><Icon name={j.icon} size={20} /> {j.title}</h3>
            <ul>{j.apps.map(([id, t]) => <li key={id}><Link to={`/app/apps/${id}`}>{t}</Link></li>)}</ul>
          </div>
        ))}</div>
      </section>

      <section className="mk-section mk-tight" id="agents">
        <div className="mk-agent">
          <div>
            <h2 className="mk-h2">{AGENTS.length} specialists, one review queue</h2>
            <p className="mk-sub">Each agent does one job well with your own numbers. They draft, you decide.</p>
            <ul className="mk-names">{AGENTS.map((a) => <li key={a}>{a}</li>)}</ul>
            <Link className="btn btn-dark btn-lg mt24" to="/app/agents">Meet the agents <Icon name="arrow" /></Link>
          </div>
          <div className="mk-agent-card">
            <div className="bubble u">Which of my tests should I act on this week?</div>
            <div className="bubble a">"Homepage headline" has a winner. The new text gets 18.7% more clicks, at 98.6% confidence. I would show it to everyone.</div>
            <div className="bubble u">Draft a test for the pricing page.</div>
            <div className="bubble a">Done. "Annual plan first" is in your Review queue, with two versions and the number of visitors you need.</div>
            <span className="mk-example">Example conversation</span>
          </div>
        </div>
      </section>

      <section className="mk-section mk-tight" id="how">
        <div className="mk-head"><h2 className="mk-h2">How you start</h2></div>
        <ol className="mk-line">{STEPS.map(([t, d]) => <li key={t}><h3>{t}</h3><p>{d}</p></li>)}</ol>
      </section>

      <section className="mk-section mk-tight" id="developers">
        <div className="mk-split">
          <div>
            <h2 className="mk-h2 mk-h2-s">For developers</h2>
            <p className="mk-sub">One small script for tests, feature flags, personal content and measuring. Plus a REST API, webhooks and an MCP server.</p>
            <Link className="btn btn-dark btn-lg mt24" to="/app/developers">Get your key <Icon name="arrow" /></Link>
          </div>
          <pre className="mk-code">{`<script src="https://your-domain/sdk/vireo.js"></script>
<script>
  Vireo.init({ sdkKey: "vk_..." }).then(function (vireo) {
    var v = vireo.variation("homepage_hero");
    if (vireo.isEnabled("free_shipping_banner")) showBanner();
    buy.onclick = function () { vireo.track("purchase", { value: 49 }); };
  });
</script>`}</pre>
        </div>
      </section>

      <section className="mk-section mk-tight" id="faq">
        <div className="mk-qa">
          <div>
            <h2 className="mk-h2 mk-h2-s">Questions</h2>
            <div className="mk-faq">{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
            <p className="muted mt24">More answers in the <Link to="/help">Help centre</Link>.</p>
          </div>
          <div id="security">
            <h2 className="mk-h2 mk-h2-s">Safe by default</h2>
            <dl className="mk-safe">{SECURITY.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
          </div>
        </div>
      </section>

      <div className="mk-cta">
        <h2>Have a look around</h2>
        <p>The workspace opens with sample data, so you can click on everything.</p>
        <div className="row wrap" style={{ justifyContent: "center" }}>
          <Link className="btn btn-dark btn-lg" to="/app">Open the workspace</Link>
          <Link className="btn btn-ghost btn-lg" to="/guide" style={{ borderColor: "rgba(8,37,26,.3)" }}>Read the guide</Link>
        </div>
      </div>

      <footer className="mk-footer">
        <div className="mk-footer-inner">
          <div>
            <Logo />
            <p style={{ marginTop: 16, maxWidth: 300, fontSize: 14 }}>All your marketing in one place, for online shops and every other business.</p>
          </div>
          {SECTIONS.filter((s) => ["Attract", "Sell"].includes(s.sec)).map((s) => <div key={s.sec}><h4>{s.goal}</h4>{s.tools.slice(0, 6).map((t) => <Link key={t.to} to={t.to}>{t.label}</Link>)}</div>)}
          <div>
            <h4>Learn</h4>
            <Link to="/guide">Platform guide</Link>
            <Link to="/help">Help centre</Link>
            <Link to="/calculators">Free calculators</Link>
            <a href="/showcase">Showcase store</a>
            <Link to="/app/developers">Developers</Link>
          </div>
          <div>
            <h4>Workspace</h4>
            <Link to="/app">Home</Link>
            <Link to="/app/growth">Growth Plan</Link>
            <Link to="/app/apps">Growth Apps</Link>
            <Link to="/app/agents">AI agents</Link>
          </div>
        </div>
        <div className="legal">
          <Copyright />
          <span><Link to="/legal/privacy">Privacy</Link> · <Link to="/legal/terms">Terms</Link></span>
        </div>
      </footer>
    </div>
  );
}
