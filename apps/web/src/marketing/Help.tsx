import { useState } from "react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Copyright, Icon, Logo } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import "./marketing.css";

// The Help centre: how a person uses Vireo day to day, written for non-developers first.

interface Task {
  icon: IconName;
  title: string;
  who: string;
  to: string;
  steps: string[];
}

const START: [string, string, string][] = [
  ["1", "Open the workspace", "Click Open workspace. Home shows your numbers and what needs you today. Press Ctrl K to find any tool."],
  ["2", "Move in", "Open Move In and load your products, customers and orders from a file."],
  ["3", "Say what you run", "Open Growth Plan, choose your kind of business, and click Start with drafts."],
  ["4", "Finish the drafts", "Replace the words in [brackets] with your own and switch things on."],
  ["5", "Connect your website", "Someone who edits your website pastes one small script from Developers into it. Visits and sales are counted from then on."],
  ["6", "See what earns", "Home, Ad Returns and Links & QR Codes show which posts and ads bring in sales."],
];

const TASKS: Task[] = [
  {
    icon: "zap",
    title: "See what to do next",
    who: "Owners, marketers",
    to: "/app/growth",
    steps: [
      "Open Growth Plan and choose what you run at the top.",
      "Read the score and the list Do this next. Each line opens the right tool.",
      "Click Start with drafts to get a form, a survey, an email, social posts and content plans. Nothing is live yet.",
      "Open each draft, replace the words in [brackets], and switch it on.",
    ],
  },
  {
    icon: "store",
    title: "Move in from Shopify, WooCommerce or a spreadsheet",
    who: "Owners, admins",
    to: "/app/store-import",
    steps: [
      "Download your products, customers or orders from your old shop as a CSV file.",
      "Open Move In, choose what the file holds, and pick the file.",
      "Click Show me what will happen. You see what is new, what changes and what is left out.",
      "Save it. Loading the same file again changes nothing.",
    ],
  },
  {
    icon: "share",
    title: "Plan your social posts",
    who: "Marketers",
    to: "/app/social",
    steps: [
      "Open Social Posts and click New post, or Write with the agent for a first draft per channel.",
      "Choose the channel, add a picture from Assets, and pick a day and time.",
      "Vireo reminds you when the post is due. Place it on the channel yourself.",
      "Click Mark as posted.",
    ],
  },
  {
    icon: "link",
    title: "Find out which post or poster sold",
    who: "Marketers",
    to: "/app/links",
    steps: [
      "Open Links & QR Codes and click New link.",
      "Paste the page address and say where you will use it. Vireo adds the campaign tags.",
      "Use the short link in your post, or click QR code for a picture you can print.",
      "Come back to see clicks, orders and sales for each link.",
    ],
  },
  {
    icon: "form",
    title: "Collect leads or ask customers for a score",
    who: "Marketers, support",
    to: "/app/forms",
    steps: [
      "Open Forms & Surveys and click New form or New survey.",
      "Write the title and add your questions.",
      "Open the form for answers and copy its address into a post, an email or a QR code.",
      "Click Read answers to see them, or Download as CSV.",
    ],
  },
  {
    icon: "coins",
    title: "See which ads earn money",
    who: "Marketers, owners",
    to: "/app/ad-returns",
    steps: [
      "Open Ad Returns and click Margin and budgets. Say how much of each sale you keep.",
      "Click Load a report and choose the file from your ad account, or type costs under Costs by hand.",
      "Use links from Links & QR Codes in your ads, so sales are matched to the right campaign.",
      "Read the profit per channel. Red means the ad costs more than it brings in.",
    ],
  },
  {
    icon: "star",
    title: "Collect and answer reviews",
    who: "Support, marketers",
    to: "/app/reviews",
    steps: [
      "Open Reviews and click Copy review page. Send that address to customers after an order.",
      "Check new reviews and click Publish or Hide.",
      "Click Answer. Write it yourself, or let the agent write a first version.",
    ],
  },
  {
    icon: "gift",
    title: "Start a loyalty program",
    who: "Owners, marketers",
    to: "/app/loyalty",
    steps: [
      "Open Loyalty & Referrals and click Rules. Set the points for every $1 and for bringing a friend.",
      "Add your levels and rewards.",
      "Switch the program on. New orders earn points by themselves.",
      "Search for a customer to see their points or give a reward.",
    ],
  },
  {
    icon: "store",
    title: "Get fewer cash-on-delivery orders back",
    who: "Owners, operations",
    to: "/app/delivery",
    steps: [
      "Open Delivery Risk and click Load orders. Load your shop's order file, then your courier's delivery report.",
      "Click Costs and rules and fill in what sending and returning a parcel costs you.",
      "Go through the orders to check: send the WhatsApp message, then click Confirmed or Cancel.",
      "Switch the checkout rules on when your developer has added vireo.checkCod to your checkout.",
    ],
  },
  {
    icon: "truck",
    title: "Save parcels that go wrong",
    who: "Support, operations",
    to: "/app/delivery",
    steps: [
      "Load your courier's report in Delivery Risk every day.",
      "Open Parcels that need your help. Failed deliveries come first, then late ones.",
      "Click WhatsApp, send the message, then click Message sent.",
      "Under Messages and order page, switch on the page where customers follow their order themselves.",
    ],
  },
  {
    icon: "clock",
    title: "Remind people of a cart they left",
    who: "Marketers, owners",
    to: "/app/carts",
    steps: [
      "Your developer adds the add_to_cart code from Developers once.",
      "Make a sign-up pop-up or prize wheel in On-site Messages, so you know who your visitors are.",
      "Open Left Carts and fill in the address of your cart under Reminder text.",
      "Click WhatsApp or Email, send the message, then click Reminder sent.",
    ],
  },
  {
    icon: "cycle",
    title: "Let customers return an order",
    who: "Support, owners",
    to: "/app/returns",
    steps: [
      "Load your delivered orders in Delivery Risk first. Customers can only return orders Vireo knows.",
      "Open Returns, click Rules, set the number of days and the bonus for store credit, and switch the page on.",
      "Share the address of the page with your customers.",
      "Approve or decline each request. Click Finish when the goods have arrived.",
    ],
  },
  {
    icon: "calendar",
    title: "Plan and approve a campaign",
    who: "Marketers, editors",
    to: "/app/planner",
    steps: [
      "Go to Content Planner and click New item. Add a title, a campaign, an owner, a due date and a short brief.",
      "Write the headline and text, and add an image from Assets.",
      "Click Ask for review. A reviewer opens it and clicks Approve, or writes what should change.",
      "Click Send to CMS. It becomes a draft in Content, where you publish it.",
      "Use the Calendar view to see what is due and what is late.",
    ],
  },
  {
    icon: "cart",
    title: "Sell to a business customer",
    who: "Sales, e-commerce managers",
    to: "/app/commerce",
    steps: [
      "In Commerce, open Products and add what you sell.",
      "Open Business customers and click New customer. Set their discount, contract prices and which products they may order.",
      "Set an approval limit if large orders need a second look.",
      "Open Orders and click New order. Their own prices are filled in for you.",
      "Orders above the limit wait: click Approve or Cancel. Vireo does not take payments.",
    ],
  },
  {
    icon: "user",
    title: "Know who your customers are",
    who: "Marketers, support",
    to: "/app/customers",
    steps: [
      "Go to Customer Data. Unknown visitors lists people who have no name yet.",
      "Open one and click Create profile to add a name, an email and what you know about them.",
      "Add their other visitor ids, so phone and laptop count as one person.",
      "Audiences can use what you add. For example, plan equals enterprise shows them your enterprise content.",
    ],
  },
  {
    icon: "database",
    title: "Measure a test with your own data",
    who: "Analysts",
    to: "/app/warehouse",
    steps: [
      "Go to Warehouse Analytics, pick a test and click Download visitors.",
      "Join that list with your own data by user_id, in your warehouse or in Excel.",
      "Export a CSV with user_id and value columns, plus date if you have it.",
      "Click Import a metric and choose the file. The result shows which version really earned more.",
    ],
  },
  {
    icon: "gear",
    title: "Change workspace settings",
    who: "Whoever runs Vireo",
    to: "/app/admin",
    steps: [
      "Open Workspace. Set the name, AI limits, help chat and rate limits.",
      "Open the Areas tab to switch a whole product on or off.",
      "Sign-in is off, so anyone who can open this address has full access. Turn it on before you put Vireo on the internet.",
    ],
  },
  {
    icon: "flask",
    title: "Run an A/B test",
    who: "Marketers, product managers",
    to: "/app/experiments",
    steps: [
      "Go to Experiments and click New experiment.",
      "Name it, write your hypothesis (\"If we…, then…, because…\") and the page it runs on.",
      "Add a variation for each idea. The first one is the control (your current page).",
      "Pick the metric that decides the winner, for example purchase or signup.",
      "Click Start. Visitors are split automatically and see the same version every time.",
      "When one version wins with 95% confidence, click Conclude and choose it.",
    ],
  },
  {
    icon: "flag",
    title: "Release a feature safely",
    who: "Product managers, developers",
    to: "/app/flags",
    steps: [
      "Go to Feature Flags and click New flag. Developers wrap the new feature in this flag.",
      "Turn it on in Development first and check it works.",
      "In Production, start with a small rollout (for example 5%) and watch your metrics.",
      "Add targeting rules to switch it on for one audience first, such as internal staff.",
      "Raise the rollout step by step. If something breaks, switch it off: it takes effect at once.",
    ],
  },
  {
    icon: "target",
    title: "Show different content to different people",
    who: "Marketers, content teams",
    to: "/app/personalization",
    steps: [
      "Create the content first in Content (headline, body, button).",
      "Go to Personalization and click New campaign.",
      "For each audience, choose the content it should see. The first match wins.",
      "Choose what everyone else sees, then switch the campaign on.",
      "Use Preview as visitor on the campaign card to check each profile.",
    ],
  },
  {
    icon: "doc",
    title: "Write and publish content",
    who: "Content editors",
    to: "/app/content",
    steps: [
      "Go to Content and click New. Write the headline, body and call to action.",
      "Click Suggest headlines to get AI-written alternatives.",
      "Publish now, or schedule it for a date and time.",
      "Every save is a version. You can restore any earlier version in one click.",
    ],
  },
  {
    icon: "bot",
    title: "Get help from the AI agents",
    who: "Everyone",
    to: "/app/agents",
    steps: [
      "Go to AI Agent Team and pick a specialist, or use the Copilot for anything.",
      "Type what you need in plain words, or click a suggested task, then Run agent.",
      "Read the findings and next steps. Drafts it created are listed at the top.",
      "Open the Review queue to approve or reject each draft. Nothing goes live without you.",
      "Put an agent on a schedule in Automations, for example a Monday test review.",
    ],
  },
  {
    icon: "chart",
    title: "Understand your traffic",
    who: "Marketers, analysts",
    to: "/app/analytics",
    steps: [
      "Go to Analytics and pick 7, 14 or 30 days.",
      "See visitors, conversions, revenue and the funnel from first visit to purchase.",
      "Break results down by device, country and traffic source.",
      "Watch Live events to confirm your website is sending data.",
    ],
  },
  {
    icon: "target",
    title: "Change a page without code",
    who: "Marketers",
    to: "/app/experiments",
    steps: [
      "In Experiments, make a new test and enter the page address.",
      "On a variation, click Change the page without code, then Pick on the page.",
      "Your site opens in a new window. Click what you want to change.",
      "Type the new text, colour, image or link. The other window shows it right away.",
      "Save and start the test. The Vireo SDK must be on your site for this.",
    ],
  },
  {
    icon: "chat",
    title: "Show a pop-up or a bar",
    who: "Marketers",
    to: "/app/messages",
    steps: [
      "Go to On-site Messages and click New message.",
      "Start from an example, such as Leaving with a full cart.",
      "Choose who sees it and when. Keep 10% held back so you can see the effect.",
      "Switch it on. Click Effect later to see what it added.",
    ],
  },
  {
    icon: "search",
    title: "Find out where visitors stop",
    who: "Marketers, analysts",
    to: "/app/explore",
    steps: [
      "Go to Explore and choose the steps of your funnel.",
      "Read how many visitors are left at each step, and compare devices or countries.",
      "Open Retention to see who comes back, and Paths to see what people do next.",
      "Save the report, or add an alert for sudden changes.",
    ],
  },
  {
    icon: "cart",
    title: "Give a business customer their own portal",
    who: "Sales teams",
    to: "/app/commerce",
    steps: [
      "In Commerce, open Business customers and click Portal link.",
      "Copy the link and send it to the buyer. It is shown only once.",
      "They order at their own prices or ask for a quote.",
      "Answer quotes on the Quotes tab. The buyer accepts in the portal.",
    ],
  },
  {
    icon: "gear",
    title: "Make your own AI agent",
    who: "Everyone",
    to: "/app/studio",
    steps: [
      "Go to Agent Studio and pick a ready-made teammate, or click New agent.",
      "Write its instructions as you would for a new colleague.",
      "Fill in Brand guidelines and Company knowledge, so every agent uses them.",
      "On Workflows, put several agents in a row and choose when they start.",
    ],
  },
  {
    icon: "globe",
    title: "Check if AI assistants can read your site",
    who: "Marketers, SEO",
    to: "/app/agent-readiness",
    steps: [
      "Go to Agent Readiness and enter your website address.",
      "Vireo runs 12 checks and gives a score and a grade.",
      "Fix the top three items it lists first; each one says exactly what to change.",
    ],
  },
  {
    icon: "gear",
    title: "Keep the workspace secure",
    who: "Admins",
    to: "/app/settings",
    steps: [
      "Settings → Security shows which protections are on and how to fix the rest.",
      "Settings → Webhooks & Slack sends alerts to your team when an agent finds a critical problem.",
      "Settings → Audit log lists every change, who made it and when. Export it as CSV.",
    ],
  },
  {
    icon: "users",
    title: "Build an audience",
    who: "Marketers, product managers",
    to: "/app/audiences",
    steps: [
      "Go to Audiences and click New audience.",
      "Give it a clear name, such as \"Mobile shoppers in India\".",
      "Add rules: pick an attribute (device, country, plan, source), an operator and a value.",
      "Choose All to require every rule, or Any to match on one.",
      "Save. The audience is now available in experiments, flags and personalization campaigns.",
    ],
  },
  {
    icon: "inbox",
    title: "Approve or reject AI drafts",
    who: "Everyone who reviews work",
    to: "/app/review",
    steps: [
      "Open the Review queue. The sidebar badge shows how many drafts are waiting.",
      "Each card shows what the agent made and why.",
      "Click Approve to publish or enable it, or Reject to discard it.",
      "Every decision is written to the audit log with your name and the time.",
    ],
  },
  {
    icon: "clock",
    title: "Schedule an agent",
    who: "Admins, team leads",
    to: "/app/automations",
    steps: [
      "Go to Automations and pick the agent you want to run regularly.",
      "Choose how often it runs, for example every Monday morning.",
      "Switch it on. Results appear under AI Agent Team, and drafts go to the Review queue.",
      "Click Run now any time to test it.",
    ],
  },
  {
    icon: "code",
    title: "Install Vireo on your website",
    who: "Developers",
    to: "/app/developers",
    steps: [
      "Go to Developers and copy the install snippet; it already contains your SDK key.",
      "Paste it before the closing </body> tag on every page.",
      "Pass visitor attributes you know (device, plan, country) in Vireo.init.",
      "Call vireo.track(\"purchase\", { value }) where conversions happen.",
      "Open Analytics → Live events and load your site: your visit should appear within seconds.",
    ],
  },
];

const TROUBLE: [string, string, string][] = [
  ["Live events stays empty", "The snippet isn't loading, or the SDK key is wrong", "Open your site's browser console; check vireo.js loads and the key matches Developers"],
  ["Experiment shows no visitors", "The experiment isn't running, or its audience excludes everyone", "Check the status is Running and test the audience with a sample visitor"],
  ["A flag is on in testing but not live", "Flags are set per environment", "Switch it on in Production too, and check the rollout percentage"],
  ["Result stays \"not significant\"", "Not enough visitors yet, or the real difference is small", "Compare visitors with the recommended sample size; keep it running"],
  ["Agent answers look generic", "Claude isn't connected, so the offline playbook ran", "Ask your admin to add an Anthropic API key in the server settings"],
  ["A page or button is missing", "The area is switched off for the workspace", "Open Workspace > Areas and switch it on"],
  ["\"Too many requests\" message", "The rate limit was reached", "Wait a few minutes and try again"],
];

const PRACTICES: string[] = [
  "Write the hypothesis before you build the test: what you change, what you expect and why.",
  "Pick one primary metric per experiment. Extra metrics are for learning, not for picking the winner.",
  "Check the recommended sample size first. If you can't reach it in four weeks, test a bolder change.",
  "Run every test for at least one full week, even if it looks decided earlier.",
  "Roll winners out behind a feature flag so you can switch back instantly.",
  "Name audiences, flags and experiments so a new teammate understands them without asking.",
];

const ROLES: [string, string][] = [
  ["Owner", "Home, Growth Plan, Ad Returns, Reviews, Loyalty & Referrals"],
  ["Marketer", "Social Posts, Links & QR Codes, Forms & Surveys, Growth Apps, Email Campaigns, Experiments"],
  ["Product manager", "Experiments, Feature Flags, AI agents, Review queue"],
  ["Content editor", "Content (write, schedule, version), Personalization"],
  ["Developer", "Developers (SDK key, install snippet), Feature Flags, the REST API"],
  ["Admin", "Settings (security, webhooks, audit log), Automations"],
];

const FAQ: [string, ReactNode][] = [
  ["Do I need to code?", "Only once: a developer installs the script tag. After that, everything is done in the workspace."],
  ["Will visitors see the page flicker?", "Decisions come back in one fast request and are cached per visitor, so the right version shows on load."],
  ["Does a visitor always see the same version?", "Yes. Vireo hashes the visitor ID, so the same person gets the same variation on every visit and device that shares the ID."],
  ["When is a test finished?", "When the result is significant at 95% confidence and you've reached the recommended sample size shown on the experiment."],
  ["Can the AI publish things by itself?", "No. Agents only create drafts and switched-off items. A person approves them in the Review queue."],
  ["What if the AI is unavailable?", "Every agent has a built-in offline playbook, so you still get findings without Claude credits."],
  ["Where is my data stored?", <>In your own Vireo server's database. See the <Link to="/legal/privacy">privacy notice</Link>.</>],
  ["Can several people use one workspace?", "Yes. Everyone signs in with the workspace's admin access, and the audit log records who changed what."],
  ["Can I undo a content change?", "Yes. Every save is a version; open the entry and restore any earlier version."],
  ["Does Vireo work on single-page apps?", "Yes. Call the SDK when the view changes, and track events whenever they happen."],
  ["How do I see it working?", <>Open the <a href="/showcase">showcase store</a>, change the visitor profile, and click Buy. The event appears in Analytics within seconds.</>],
];

function SiteHeader() {
  return (
    <header className="mk-nav">
      <div className="mk-nav-inner">
        <Link to="/" style={{ textDecoration: "none" }}><Logo /></Link>
        <div className="actions">
          <Link className="btn btn-ghost-light" to="/guide">Platform guide</Link>
          <Link className="btn btn-lime" to="/app">Open workspace</Link>
        </div>
      </div>
    </header>
  );
}

export default function Help() {
  const [open, setOpen] = useState<string | null>(TASKS[0]?.title ?? null);
  return (
    <div className="mk">
      <SiteHeader />
      <section className="mk-hero" style={{ paddingBottom: 60 }}>
        <div className="mk-hero-inner">
          <span className="mk-eyebrow"><Icon name="book" size={14} /> Help centre</span>
          <h1 style={{ fontSize: "clamp(40px,6vw,76px)" }}>How to use Vireo</h1>
          <p className="lead">Step-by-step help for marketers, product teams, editors and developers. Start at the top, or jump to the task you need.</p>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 50, paddingBottom: 30 }}>
        <div className="mk-kicker">Getting started</div>
        <h2 className="mk-h2" style={{ fontSize: 38, marginBottom: 24 }}>Your first hour</h2>
        <div className="card" style={{ padding: 0, overflow: "auto" }}>
          <table className="table">
            <thead><tr><th style={{ paddingLeft: 20, width: 60 }}>Step</th><th style={{ width: 220 }}>Do this</th><th>How</th></tr></thead>
            <tbody>
              {START.map(([n, t, d]) => (
                <tr key={n}><td style={{ paddingLeft: 20 }}><span className="badge running plain">{n}</span></td><td><b>{t}</b></td><td>{d}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 30, paddingBottom: 30 }}>
        <div className="mk-kicker">Common tasks</div>
        <h2 className="mk-h2" style={{ fontSize: 38, marginBottom: 24 }}>Step by step</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {TASKS.map((t) => {
            const isOpen = open === t.title;
            return (
              <div key={t.title} className="card" style={{ padding: 0 }}>
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? null : t.title)}
                  aria-expanded={isOpen}
                  style={{ all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: 14, padding: "16px 20px", width: "calc(100% - 40px)" }}
                >
                  <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--forest)", color: "var(--lime)", display: "grid", placeItems: "center", flexShrink: 0 }}><Icon name={t.icon} size={17} /></span>
                  <span style={{ flex: 1 }}><b style={{ fontSize: 16 }}>{t.title}</b><span className="small muted" style={{ display: "block" }}>For: {t.who}</span></span>
                  <span className="muted">{isOpen ? "−" : "+"}</span>
                </button>
                {isOpen && (
                  <div style={{ padding: "0 20px 18px 70px" }}>
                    <ol style={{ margin: "0 0 12px", paddingLeft: 18, lineHeight: 1.7 }}>{t.steps.map((s) => <li key={s}>{s}</li>)}</ol>
                    <Link className="btn btn-dark btn-sm" to={t.to}>Go there <Icon name="arrow" size={13} /></Link>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 30, paddingBottom: 30 }}>
        <div className="mk-kicker">Who uses what</div>
        <h2 className="mk-h2" style={{ fontSize: 38, marginBottom: 24 }}>Find your area</h2>
        <div className="card" style={{ padding: 0, overflow: "auto" }}>
          <table className="table">
            <thead><tr><th style={{ paddingLeft: 20, width: 200 }}>Role</th><th>Where you'll spend your time</th></tr></thead>
            <tbody>{ROLES.map(([r, w]) => <tr key={r}><td style={{ paddingLeft: 20 }}><b>{r}</b></td><td>{w}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 30, paddingBottom: 30 }}>
        <div className="mk-kicker">Fix a problem</div>
        <h2 className="mk-h2" style={{ fontSize: 38, marginBottom: 24 }}>Troubleshooting</h2>
        <div className="card" style={{ padding: 0, overflow: "auto" }}>
          <table className="table">
            <thead><tr><th style={{ paddingLeft: 20 }}>What you see</th><th>Likely cause</th><th>What to do</th></tr></thead>
            <tbody>{TROUBLE.map(([s, c, f]) => <tr key={s}><td style={{ paddingLeft: 20 }}><b>{s}</b></td><td>{c}</td><td>{f}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 30, paddingBottom: 30 }}>
        <div className="mk-kicker">Get better results</div>
        <h2 className="mk-h2" style={{ fontSize: 38, marginBottom: 24 }}>Best practices</h2>
        <div className="mk-steps" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", marginTop: 0 }}>
          {PRACTICES.map((p, i) => (
            <div key={p} className="mk-step"><span className="num">{i + 1}</span><p style={{ color: "var(--fg, inherit)" }}>{p}</p></div>
          ))}
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 30, paddingBottom: 30 }}>
        <div className="mk-kicker">Questions</div>
        <h2 className="mk-h2" style={{ fontSize: 38, marginBottom: 24 }}>Frequently asked</h2>
        <div className="card" style={{ padding: 0, overflow: "auto" }}>
          <table className="table">
            <tbody>{FAQ.map(([q, a]) => <tr key={q}><td style={{ paddingLeft: 20, width: 320 }}><b>{q}</b></td><td>{a}</td></tr>)}</tbody>
          </table>
        </div>
      </section>

      <section className="mk-section" style={{ paddingTop: 30, paddingBottom: 80 }}>
        <div className="mk-kicker">Still stuck?</div>
        <h2 className="mk-h2" style={{ fontSize: 38, marginBottom: 24 }}>More ways to get help</h2>
        <div className="mk-teams" style={{ marginTop: 0 }}>
          <div className="mk-team"><span className="ic"><Icon name="bot" size={18} /></span><h3 style={{ fontSize: 19 }}>Ask the Copilot</h3><p className="muted">It knows your workspace and can explain any screen or result.</p><Link className="btn btn-dark btn-sm" to="/app/agent">Open Copilot</Link></div>
          <div className="mk-team"><span className="ic"><Icon name="book" size={18} /></span><h3 style={{ fontSize: 19 }}>Read the platform guide</h3><p className="muted">How statistics, bucketing, flags and the API work in detail.</p><Link className="btn btn-dark btn-sm" to="/guide">Open guide</Link></div>
          <div className="mk-team"><span className="ic"><Icon name="play" size={18} /></span><h3 style={{ fontSize: 19 }}>See it live</h3><p className="muted">Watch personalization and testing work on the showcase store.</p><a className="btn btn-dark btn-sm" href="/showcase">Open showcase</a></div>
        </div>
      </section>

      <footer className="mk-footer">
        <div className="legal">
          <Copyright />
          <span><Link to="/legal/privacy">Privacy</Link> · <Link to="/legal/terms">Terms</Link> · <Link to="/guide">Platform guide</Link></span>
        </div>
      </footer>
    </div>
  );
}
