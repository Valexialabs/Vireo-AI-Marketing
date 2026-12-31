// What people may do. Two roles: an admin can do everything; a user gets the
// default permissions an admin sets for each area, plus any personal overrides.
// Every API route is listed here. A route that is not listed is admin only.
import { getSetting, setSetting } from "@vireo/db";
import type { AccessLevel, UserRow } from "@vireo/db";
import { AGENTS, AGENT_MAP, isWriteTool } from "@vireo/ai";
import { bad } from "../lib/http.ts";

interface Module {
  id: string;
  label: string;
  description: string;
  /** Tools are either available or not; they have nothing to "view". */
  tool?: boolean;
  /** Default for users until an admin changes it. */
  initial: AccessLevel;
}

export const MODULES = [
  { id: "experiments", label: "Experiments", description: "A/B tests and their results", initial: "edit" },
  { id: "flags", label: "Feature flags", description: "Switch features on and off", initial: "view" },
  { id: "personalization", label: "Personalization", description: "Campaigns for each audience", initial: "edit" },
  { id: "audiences", label: "Audiences", description: "Visitor groups", initial: "edit" },
  { id: "planner", label: "Content planner", description: "Plan, write and approve campaigns", initial: "edit" },
  { id: "assets", label: "Assets", description: "Images, videos and documents", initial: "edit" },
  { id: "content", label: "Content", description: "Write, schedule and publish", initial: "edit" },
  { id: "commerce", label: "Commerce", description: "Products, business customers and orders", initial: "view" },
  { id: "customers", label: "Customer data", description: "Profiles with names and email addresses", initial: "none" },
  { id: "analytics", label: "Analytics", description: "Traffic, funnel and live events", initial: "view" },
  { id: "warehouse", label: "Warehouse analytics", description: "Test results from your own data", initial: "view" },
  { id: "readiness", label: "Agent readiness", description: "Scan a site for AI agents", tool: true, initial: "edit" },
  { id: "agents", label: "AI agent team", description: "Agent reports can quote data from any area", initial: "edit" },
  { id: "marketing", label: "Marketing tools", description: "Growth plan, links, reviews, social posts, ad returns and prices", initial: "edit" },
  { id: "apps", label: "Growth apps", description: "Ready-made marketing apps run by agents", initial: "edit" },
  { id: "review", label: "Review queue", description: "Approve or reject agent drafts", initial: "view" },
  { id: "automations", label: "Automations", description: "Agents on a schedule", initial: "view" },
  { id: "assistant", label: "Assistant & copy", description: "Chat, test ideas and copywriting", tool: true, initial: "edit" },
  { id: "developers", label: "Developers", description: "SDK key and install steps; Edit can rotate the key", initial: "view" },
] as const satisfies readonly Module[];
export type ModuleId = (typeof MODULES)[number]["id"];
export type Permissions = Record<ModuleId, AccessLevel>;

const modules: readonly Module[] = MODULES;
const RANK: Record<AccessLevel, number> = { none: 0, view: 1, edit: 2 };
const isLevel = (v: unknown): v is AccessLevel => typeof v === "string" && Object.hasOwn(RANK, v);
export const allows = (p: Permissions, id: ModuleId, level: AccessLevel): boolean => RANK[p[id]] >= RANK[level];

const readJson = <T>(key: string, fallback: T): T => {
  try {
    return JSON.parse(getSetting(key) ?? "") as T;
  } catch {
    return fallback;
  }
};

/** Areas an admin switched off for the whole workspace, admins included. */
export const modulesOff = (): ModuleId[] => readJson<ModuleId[]>("access.modules_off", []).filter((id) => modules.some((m) => m.id === id));
export const isModuleOn = (id: ModuleId): boolean => !modulesOff().includes(id);

export function defaultPermissions(): Permissions {
  const saved = readJson<Partial<Permissions>>("access.defaults", {});
  return Object.fromEntries(MODULES.map((m) => [m.id, saved[m.id] ?? m.initial])) as Permissions;
}

/** Check a permissions object from the browser. Areas that are left out are not in the result. */
export function cleanPermissions(input: unknown): Partial<Permissions> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw bad("Permissions must be an object");
  const out: Partial<Permissions> = {};
  for (const [id, level] of Object.entries(input)) {
    const m = modules.find((x) => x.id === id);
    if (!m) throw bad(`Unknown area: ${id}`);
    if (!isLevel(level) || (m.tool && level === "view")) throw bad(`Unknown access level for ${m.label}`);
    out[id as ModuleId] = level;
  }
  return out;
}

export function saveAccess(defaults: unknown, off: unknown): void {
  const next = { ...defaultPermissions(), ...cleanPermissions(defaults ?? {}) };
  if (!Array.isArray(off) || off.some((id) => !modules.some((m) => m.id === id))) throw bad("Unknown area");
  setSetting("access.defaults", JSON.stringify(next));
  setSetting("access.modules_off", JSON.stringify([...new Set(off)]));
}

/** What this person can do right now, with switched-off areas removed. */
export function effectivePermissions(who: "admin" | Pick<UserRow, "role" | "permissions">): Permissions {
  const off = new Set<string>(modulesOff());
  const base = defaultPermissions();
  return Object.fromEntries(
    MODULES.map((m) => {
      if (off.has(m.id)) return [m.id, "none"];
      if (who === "admin" || who.role === "admin") return [m.id, "edit"];
      return [m.id, who.permissions?.[m.id] ?? base[m.id]];
    }),
  ) as Permissions;
}

// ------------------------------------------------------------------ routes
type Grant = [ModuleId, AccessLevel];
/** "member": any active account. "admin": admins only. any/all: module permissions. */
export type Need = "member" | "admin" | { any: Grant[] } | { all: Grant[] };

const RULES: [methods: string, path: RegExp, need: Need][] = [
  ["GET", /^\/dashboard$/, "member"], // filtered to the person's areas in the route
  ["POST", /^\/tools\/sample-size$/, "member"],
  // Pickers inside other pages need the lists.
  ["GET", /^\/audiences(\/operators)?$/, { any: [["audiences", "view"], ["experiments", "view"], ["flags", "view"], ["personalization", "view"]] }],
  // The image picker inside other editors.
  ["GET", /^\/assets$/, { any: [["assets", "view"], ["planner", "edit"], ["content", "edit"], ["commerce", "edit"]] }],
  ["GET", /^\/content$/, { any: [["content", "view"], ["personalization", "view"]] }],
  ["POST", /^\/flags\/[^/]+\/evaluate$/, { any: [["flags", "view"]] }],
  ["GET", /^\/settings\/sdk-key$/, { any: [["developers", "view"], ["personalization", "view"]] }],
  ["POST", /^\/settings\/sdk-key\/rotate$/, { any: [["developers", "edit"]] }],
  ["POST", /^\/agent-readiness$/, { any: [["readiness", "edit"]] }],
  ["POST", /^\/ai\/copy$/, { any: [["assistant", "edit"], ["content", "edit"]] }],
  ["POST", /^\/ai\/experiments\/[^/]+\/summary$/, { all: [["assistant", "edit"], ["experiments", "view"]] }],
  ["POST", /^\/ai\/(ideas|chat)$/, { any: [["assistant", "edit"]] }],
  ["GET", /^\/agents$/, { any: [["agents", "view"], ["automations", "view"]] }],
  // Reading a report only needs the area; checking copy is part of writing it.
  ["POST", /^\/content\/check$/, { any: [["content", "edit"], ["planner", "edit"], ["assistant", "edit"], ["agents", "edit"]] }],
  ["GET", /^\/content\/(types|languages|models)$/, { any: [["content", "view"]] }],
  ["POST", /^\/studio\/workflows\/[^/]+\/run$/, { all: [["agents", "edit"], ["automations", "edit"]] }],
  ["GET", /^\/review\/count$/, "member"], // filtered in the route
  // Marketing helpers that write text with Claude. They live under /ai so the AI limit counts them.
  ["POST", /^\/ai\/(reviews|social)\//, { any: [["marketing", "edit"]] }],
  // Moving in from another shop: products need Commerce, people and their orders need Customer data.
  ["POST", /^\/store-import\/products$/, { any: [["commerce", "edit"]] }],
  ["POST", /^\/store-import\/(customers|orders)$/, { any: [["customers", "edit"]] }],
  // Shop orders and returns carry names, phone numbers and email addresses.
  ["GET", /^\/messages\/[^/]+\/people$/, { all: [["personalization", "view"], ["customers", "view"]] }],
  ["GET", /^\/(delivery|returns|carts)$/, { all: [["commerce", "view"], ["customers", "view"]] }],
  ["PUT", /^\/(delivery|returns|carts)$/, { all: [["commerce", "edit"], ["customers", "edit"]] }],
  ["POST", /^\/(delivery|returns|carts)\//, { all: [["commerce", "edit"], ["customers", "edit"]] }],
  ["GET", /^\/events\/recent$/, { any: [["analytics", "view"]] }],
];
const PREFIXES: [prefix: string, module: ModuleId][] = [
  ["/experiments", "experiments"],
  ["/flags", "flags"],
  ["/campaigns", "personalization"],
  ["/messages", "personalization"],
  ["/recommendations", "personalization"],
  ["/audiences", "audiences"],
  ["/content", "content"],
  ["/plan", "planner"],
  ["/assets", "assets"],
  ["/commerce", "commerce"],
  ["/profiles", "customers"],
  ["/warehouse", "warehouse"],
  ["/analytics", "analytics"],
  ["/explore", "analytics"],
  ["/email", "customers"],
  ["/journeys", "customers"],
  ["/lifecycles", "customers"],
  ["/company", "customers"],
  ["/opportunities", "commerce"],
  ["/collections", "commerce"],
  ["/agentx", "readiness"],
  ["/studio/workflows", "automations"],
  ["/studio", "agents"],
  ["/agents", "agents"],
  ["/apps", "apps"],
  ["/growth-plan", "marketing"],
  ["/links", "marketing"],
  ["/reviews", "marketing"],
  ["/social", "marketing"],
  ["/ad-returns", "marketing"],
  ["/price-watch", "marketing"],
  ["/forms", "customers"],
  ["/loyalty", "customers"],
  ["/feeds", "commerce"],
  ["/review", "review"],
  ["/automations", "automations"],
];

export function needFor(method: string, path: string): Need {
  const m = method === "HEAD" ? "GET" : method;
  for (const [methods, re, need] of RULES) if (methods === m && re.test(path)) return need;
  for (const [prefix, id] of PREFIXES) if (path === prefix || path.startsWith(`${prefix}/`)) return { all: [[id, m === "GET" ? "view" : "edit"]] };
  return "admin";
}

/** Null when allowed, otherwise the message to show. */
export function denial(need: Need, isAdmin: boolean, p: Permissions): string | null {
  if (need === "member") return null;
  if (need === "admin") return isAdmin ? null : "Only an admin can do this.";
  const grants = "any" in need ? need.any : need.all;
  const missing = grants.filter(([id, level]) => !allows(p, id, level));
  if ("any" in need ? missing.length < grants.length : missing.length === 0) return null;
  const [id, level] = missing[0]!;
  const m = modules.find((x) => x.id === id)!;
  if (!isModuleOn(id)) return `${m.label} is switched off for this workspace.`;
  return `You need ${m.tool ? "" : `${level} `}access to ${m.label}. Ask an admin.`;
}

// ------------------------------------------------------------------ agents
/** Which area each kind of item belongs to. */
export const ITEM_MODULE = { experiment: "experiments", flag: "flags", content: "content", campaign: "personalization", audience: "audiences", plan: "planner" } as const satisfies Record<string, ModuleId>;
const TOOL_MODULE: Record<string, ModuleId> = { create_draft_experiment: "experiments", create_flag: "flags", create_audience: "audiences", create_content_draft: "content", create_campaign_draft: "personalization", create_plan_item: "planner" };

/**
 * An agent acts for the person who runs it, so it may only draft items that person
 * could create. Returns the areas they lack; empty means drafts are allowed.
 */
export function missingForDrafts(agentId: string, p: Permissions): string[] {
  const agent = AGENT_MAP.get(agentId);
  if (!agent) return [];
  const tools = (agent.delegates ? AGENTS : [agent]).flatMap((a) => a.tools).filter((t) => isWriteTool(t));
  // A new write tool without a mapping counts as missing, so it can't slip past this check.
  const need = new Set<string>(tools.map((t) => TOOL_MODULE[t] ?? "unknown"));
  return [...need].filter((id) => id === "unknown" || !allows(p, id as ModuleId, "edit")).map((id) => modules.find((m) => m.id === id)?.label ?? id);
}

/** Audit kinds a non-admin may see on the dashboard, by area. Everything else is admin only. */
export const ACTIVITY_MODULE: Record<string, ModuleId> = { experiment: "experiments", simulation: "experiments", flag: "flags", content: "content", personalization: "personalization", audience: "audiences", agent: "agents", app: "apps", marketing: "marketing", automation: "automations", review: "review", plan: "planner", asset: "assets", commerce: "commerce", customer: "customers", warehouse: "warehouse", alert: "analytics" };
