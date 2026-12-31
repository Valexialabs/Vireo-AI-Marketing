// Every tool in Vireo, once. The menu, the search, both home pages and the tool list all read this.
import type { IconName } from "../ui.tsx";
import type { ModuleId } from "../types.ts";

export interface Tool { to: string; icon: IconName; label: string; text: string; end?: boolean; badge?: "review"; module?: ModuleId; or?: ModuleId; and?: ModuleId; admin?: boolean }
export interface Section { sec: string; goal: string; tools: Tool[] }

export const SECTIONS: Section[] = [
  { sec: "Overview", goal: "See where you stand", tools: [
    { to: "/app", icon: "home", label: "Home", text: "Your numbers and what needs you today.", end: true },
    { to: "/app/growth", icon: "zap", label: "Growth Plan", text: "A score for your marketing, and what to do next.", module: "marketing" },
    { to: "/app/apps", icon: "grid", label: "Growth Apps", text: "23 jobs an AI agent does for you, from ads to SEO.", module: "apps" },
    { to: "/app/products", icon: "map", label: "Product Map", text: "What each tool is for and how they connect." },
  ] },
  { sec: "Attract", goal: "Reach new people", tools: [
    { to: "/app/social", icon: "share", label: "Social Posts", text: "Write for every channel and plan the month.", module: "marketing" },
    { to: "/app/links", icon: "link", label: "Links & QR Codes", text: "Short links that show which post or poster sold.", module: "marketing" },
    { to: "/app/forms", icon: "form", label: "Forms & Surveys", text: "Collect leads, bookings and customer scores.", module: "customers" },
    { to: "/app/feeds", icon: "tag", label: "Product Feeds", text: "Your products on Google, Meta and TikTok.", module: "commerce" },
    { to: "/app/ad-returns", icon: "coins", label: "Ad Returns", text: "What each ad cost, sold and earned.", module: "marketing" },
  ] },
  { sec: "Convert", goal: "Turn visitors into customers", tools: [
    { to: "/app/experiments", icon: "flask", label: "Experiments", text: "Test two versions and keep the one that sells.", module: "experiments" },
    { to: "/app/personalization", icon: "target", label: "Personalization", text: "Show each group its own content.", module: "personalization" },
    { to: "/app/messages", icon: "chat", label: "On-site Messages", text: "Pop-ups, a prize wheel, cart offers and bars.", module: "personalization" },
    { to: "/app/recommendations", icon: "thumb", label: "Recommendations", text: "Products each visitor is likely to want.", module: "personalization" },
    { to: "/app/audiences", icon: "users", label: "Audiences", text: "Groups of visitors you can reuse everywhere.", module: "audiences" },
    { to: "/app/flags", icon: "flag", label: "Feature Flags", text: "Switch features on for some people first.", module: "flags" },
  ] },
  { sec: "Create", goal: "Make and plan content", tools: [
    { to: "/app/planner", icon: "calendar", label: "Content Planner", text: "Plan, write, review and approve.", module: "planner" },
    { to: "/app/content", icon: "doc", label: "Content", text: "Build pages from blocks and publish them.", module: "content" },
    { to: "/app/assets", icon: "image", label: "Assets", text: "One library for pictures, videos and files.", module: "assets" },
  ] },
  { sec: "Sell", goal: "Sell, deliver and take back", tools: [
    { to: "/app/commerce", icon: "cart", label: "Commerce", text: "Products, orders, quotes and promotions.", module: "commerce" },
    { to: "/app/delivery", icon: "truck", label: "Delivery Risk", text: "Orders that may come back, late parcels and tracking.", module: "commerce", and: "customers" },
    { to: "/app/carts", icon: "clock", label: "Left Carts", text: "Remind people who did not finish their order.", module: "commerce", and: "customers" },
    { to: "/app/returns", icon: "back", label: "Returns", text: "Exchanges and store credit instead of refunds.", module: "commerce", and: "customers" },
    { to: "/app/price-watch", icon: "eye", label: "Price Watch", text: "What competitors charge, checked every day.", module: "marketing" },
    { to: "/app/opportunities", icon: "bulb", label: "Product Opportunities", text: "Products people look at but don't buy.", module: "commerce" },
  ] },
  { sec: "Keep", goal: "Bring customers back", tools: [
    { to: "/app/email", icon: "mail", label: "Email Campaigns", text: "Choose who gets it and test two subject lines.", module: "customers" },
    { to: "/app/journeys", icon: "route", label: "Journeys", text: "A series of messages that stops when they buy.", module: "customers" },
    { to: "/app/reviews", icon: "star", label: "Reviews", text: "Collect, answer and show what customers say.", module: "marketing" },
    { to: "/app/loyalty", icon: "gift", label: "Loyalty & Referrals", text: "Points for orders and for bringing friends.", module: "customers" },
  ] },
  { sec: "Understand", goal: "Know what works", tools: [
    { to: "/app/company", icon: "building", label: "Company Overview", text: "Key numbers against the month before.", module: "customers" },
    { to: "/app/analytics", icon: "chart", label: "Analytics", text: "Traffic, sales, devices and live events.", module: "analytics" },
    { to: "/app/explore", icon: "search", label: "Explore", text: "Build your own funnels, reports and alerts.", module: "analytics" },
    { to: "/app/customers", icon: "user", label: "Customer Data", text: "One profile for every customer.", module: "customers" },
    { to: "/app/lifecycles", icon: "cycle", label: "Lifecycles", text: "Who is new, loyal or about to leave.", module: "customers" },
    { to: "/app/warehouse", icon: "database", label: "Warehouse Analytics", text: "Judge tests by margin or repeat orders.", module: "warehouse" },
    { to: "/app/agent-readiness", icon: "globe", label: "Agent Readiness", text: "How well AI assistants can read your site.", module: "readiness" },
    { to: "/app/ai-visitors", icon: "layers", label: "AI Visitors", text: "Which AI assistants visit, and what they may do.", module: "readiness" },
  ] },
  { sec: "AI", goal: "Let AI agents help", tools: [
    { to: "/app/agents", icon: "bot", label: "AI Agent Team", text: "13 specialists that draft the work.", module: "agents" },
    { to: "/app/agent", icon: "sparkle", label: "Assistant & Copy", text: "Ask about your numbers, or get copy written.", module: "assistant" },
    { to: "/app/review", icon: "inbox", label: "Review Queue", text: "Approve what agents made before it goes live.", badge: "review", module: "review" },
    { to: "/app/automations", icon: "clock", label: "Automations", text: "Run an agent on a schedule.", module: "automations" },
    { to: "/app/studio", icon: "sliders", label: "Agent Studio", text: "Make your own agents and workflows.", module: "agents" },
  ] },
  { sec: "Set up", goal: "Connect and manage", tools: [
    { to: "/app/store-import", icon: "store", label: "Move In", text: "Bring products, customers and orders with you.", module: "commerce", or: "customers" },
    { to: "/app/developers", icon: "code", label: "Developers", text: "The website script, API and webhooks.", module: "developers" },
    { to: "/app/admin", icon: "lock", label: "Users & Access", text: "Who can see and change what.", admin: true },
    { to: "/app/settings", icon: "gear", label: "Settings", text: "Your brand, sign-in and security.", admin: true },
  ] },
];

/** Keep what this person can open, and drop groups with nothing left. */
export const openFor = (can: (m: ModuleId) => boolean, isAdmin: boolean): Section[] =>
  SECTIONS.map((s) => ({ ...s, tools: s.tools.filter((t) => (t.admin ? isAdmin : t.and && !can(t.and) ? false : !t.module || can(t.module) || (!!t.or && can(t.or)))) })).filter((s) => s.tools.length);
