import { Link } from "react-router-dom";
import { PageHead } from "../ui.tsx";
import type { ModuleId } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";

// How the products feed each other. Positions are in the drawing's own units; it scales to the page.
interface Box {
  x: number;
  y: number;
  w?: number;
  title: string;
  text: string;
  to: string;
  module?: ModuleId;
}
const W = 390;
const H = 110;
const [A, B, C] = [35, 477, 919];
const BOXES: Box[] = [
  { x: A, y: 50, title: "Content Planner", text: "Plans, writes and approves", to: "/app/planner", module: "planner" },
  { x: B, y: 50, title: "Assets", text: "Stores images and videos", to: "/app/assets", module: "assets" },
  { x: C, y: 50, title: "Content (CMS)", text: "Builds and publishes pages", to: "/app/content", module: "content" },
  { x: A, y: 300, title: "Commerce", text: "Catalogue, prices and orders", to: "/app/commerce", module: "commerce" },
  { x: C, y: 300, title: "Feature Flags", text: "Switch features on or off", to: "/app/flags", module: "flags" },
  { x: A, y: 600, title: "Customer Data", text: "One profile per customer", to: "/app/customers", module: "customers" },
  { x: B, y: 600, title: "Personalization", text: "Picks who sees what", to: "/app/personalization", module: "personalization" },
  { x: C, y: 600, title: "Analytics", text: "Shows what people do", to: "/app/analytics", module: "analytics" },
  { x: A, y: 795, w: C + W - A, title: "AI Agent Team", text: "AI agents that carry out tasks inside the other products", to: "/app/agents", module: "agents" },
];
const ARROWS = ["M425 105H471", "M867 105H913", "M1114 160V228H672V294", "M425 355H471", "M919 355H873", "M566 410V492H318V594", "M425 655H471", "M672 600V416", "M778 410V492H1114V594"];

const PROBLEMS: [problem: string, product: string, does: string, to: string, module: ModuleId][] = [
  ["Ads, SEO, leads and videos take too long", "Growth Apps", "23 ready-made apps where an agent does the work and you approve it", "/app/apps", "apps"],
  ["What should we do first?", "Growth Plan", "Scores your marketing, shows the next steps, and makes ready drafts for your kind of business", "/app/growth", "marketing"],
  ["Which post, ad or flyer brought the sale?", "Links & QR Codes", "Short addresses with campaign tags, click counts and QR codes", "/app/links", "marketing"],
  ["Visitors leave and we don't know who they were", "Forms & Surveys", "Hosted forms, bookings and customer scores that fill Customer Data", "/app/forms", "customers"],
  ["New visitors don't trust us yet", "Reviews", "Collects, checks and answers reviews, and shows them on the website", "/app/reviews", "marketing"],
  ["Customers have no reason to come back", "Loyalty & Referrals", "Points, levels, rewards, and a thank-you for bringing friends", "/app/loyalty", "customers"],
  ["Our products don't show up in Google Shopping or Instagram", "Product Feeds", "Sends the catalogue to shopping channels and finds what they would refuse", "/app/feeds", "commerce"],
  ["Do our ads earn money?", "Ad Returns", "Cost, sales, profit and budget per channel and campaign", "/app/ad-returns", "marketing"],
  ["A competitor got cheaper and we missed it", "Price Watch", "Reads competitor prices every day", "/app/price-watch", "marketing"],
  ["We forget to post", "Social Posts", "Writes, plans and reminds, for 8 channels", "/app/social", "marketing"],
  ["Cash-on-delivery orders come back unpaid", "Delivery Risk", "Shows what came back and why, which orders to confirm first, late parcels, the best courier, and a page to follow an order", "/app/delivery", "customers"],
  ["People fill a cart and leave", "Left Carts", "Lists who left what, with a WhatsApp or email reminder ready to send", "/app/carts", "customers"],
  ["Every return ends in a refund", "Returns", "A page for customers that offers an exchange or store credit first", "/app/returns", "customers"],
  ["Everything is still in our old shop", "Move In", "Loads products, customers and orders from Shopify, WooCommerce or a spreadsheet", "/app/store-import", "commerce"],
  ["Which page version sells more?", "Experiments", "A/B tests on web pages", "/app/experiments", "experiments"],
  ["Is this new feature safe to release?", "Feature Flags", "Turns features on for some users first, and measures the effect", "/app/flags", "flags"],
  ["Everyone sees the same page", "Personalization", "Shows different content to different audiences", "/app/personalization", "personalization"],
  ["Visitors leave without buying", "On-site Messages", "Pop-ups, bars and real social proof at the right moment", "/app/messages", "personalization"],
  ["Shoppers don't find the right product", "Recommendations", "Picks products from what visitors view and buy", "/app/recommendations", "personalization"],
  ["Updating the website is slow", "Content (CMS)", "Edit, preview, schedule and publish without a developer", "/app/content", "content"],
  ["Campaign work is scattered", "Content Planner", "Planning, writing and approvals in one place", "/app/planner", "planner"],
  ["Nobody can find the right image", "Assets", "One library for images, videos and documents", "/app/assets", "assets"],
  ["B2B buyers need custom prices and catalogues", "Commerce", "Contract prices, own catalogues and order approval", "/app/commerce", "commerce"],
  ["We don't know who our customers are", "Customer Data", "Joins every visit and order into one profile per customer", "/app/customers", "customers"],
  ["We email everyone the same thing", "Email Campaigns", "Sends to one audience, tests two subject lines, counts clicks", "/app/email", "customers"],
  ["One message is not enough", "Journeys", "A series of messages that stops when the customer buys", "/app/journeys", "customers"],
  ["First buyers never come back", "Lifecycles", "Shows who is new, loyal, cooling off or lost", "/app/lifecycles", "customers"],
  ["Are we doing better than last month?", "Company Overview", "Key numbers against the period before, and what moved them", "/app/company", "customers"],
  ["Good products go unseen", "Product Opportunities", "Finds products that sell well but are seen by few", "/app/opportunities", "commerce"],
  ["Where do visitors stop, and do they come back?", "Explore", "Funnels, retention, paths, segments and alerts", "/app/explore", "analytics"],
  ["Our results sit in a separate tool", "Warehouse Analytics", "Measures tests against the company's own data", "/app/warehouse", "warehouse"],
  ["The team has too much manual work", "AI Agent Team", "AI agents that draft, check and report", "/app/agents", "agents"],
  ["AI doesn't know our company", "Agent Studio", "Your own agents, workflows, brand guidelines and company facts", "/app/studio", "agents"],
  ["Do AI assistants read our website?", "AI Visitors", "Shows which AI bots visit, and gives them a guide", "/app/ai-visitors", "readiness"],
];

export default function ProductMap() {
  const { can } = useAuth();
  return (
    <div className="page">
      <PageHead title="Product map" sub="How the products feed each other. Click any box to open it." />
      <div className="card map-scroll" tabIndex={0} role="group" aria-label="Product diagram">
        <svg className="map" viewBox="0 0 1344 930">
          <defs>
            <marker id="tip" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0l10 5-10 5z" /></marker>
          </defs>
          <text x={A} y={32}>1. Make the content</text>
          <text x={A} y={282}>2. The visitor uses it</text>
          <text x={A} y={582}>3. Learn and adjust</text>
          <text x={A} y={777}>Works across all of them</text>
          {ARROWS.map((d) => <path key={d} className="map-line" d={d} markerEnd="url(#tip)" />)}
          <text x={404} y={478} textAnchor="middle">visitor activity</text>
          <text x={690} y={548}>right version</text>
          <a href="/showcase" target="_blank" rel="noreferrer">
            <rect className="map-box main" x={B} y={300} width={W} height={H} rx={14} />
            <text className="map-title" x={B + W / 2} y={346}>Website, app or store</text>
            <text x={B + W / 2} y={378} textAnchor="middle">What the visitor sees</text>
          </a>
          {can("warehouse") ? <Link to="/app/warehouse"><text className="map-link" x={1000} y={478} textAnchor="middle">via data warehouse</text></Link> : <text x={1000} y={478} textAnchor="middle">via data warehouse</text>}
          {BOXES.map((b) => {
            const mid = b.x + (b.w ?? W) / 2;
            const body = (
              <>
                <rect className="map-box" x={b.x} y={b.y} width={b.w ?? W} height={H} rx={14} />
                <text className="map-title" x={mid} y={b.y + 46}>{b.title}</text>
                <text x={mid} y={b.y + 78} textAnchor="middle">{b.text}</text>
              </>
            );
            return !b.module || can(b.module) ? <Link key={b.title} to={b.to}>{body}</Link> : <g key={b.title} opacity="0.5">{body}</g>;
          })}
        </svg>
      </div>
      <h2 style={{ fontSize: 20, margin: "32px 0 12px" }}>Which product solves which problem</h2>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="table">
          <thead><tr><th style={{ paddingLeft: 20 }}>The problem</th><th>Product</th><th>What it does</th></tr></thead>
          <tbody>
            {PROBLEMS.map(([problem, product, does, to, module]) => (
              <tr key={product}><td style={{ paddingLeft: 20 }}>{problem}</td><td style={{ whiteSpace: "nowrap" }}>{can(module) ? <Link to={to}><b>{product}</b></Link> : <b>{product}</b>}</td><td className="muted">{does}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
