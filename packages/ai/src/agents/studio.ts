// Agent Studio: agents the workspace makes itself. Each one uses the tools (and the free
// offline playbook) of a built-in agent, with its own name and instructions.
import { all, get, run } from "@vireo/db";
import type { CustomAgentRow } from "@vireo/db";
import { AGENT_MAP, AGENTS } from "./catalog.ts";
import { checkBrand } from "../brand.ts";
import type { AgentDef, Report, Step } from "./types.ts";

export const customId = (id: number | bigint): string => `custom_${id}`;

function build(row: CustomAgentRow): AgentDef | null {
  const base = AGENTS.find((a) => a.id === row.base_agent);
  if (!base) return null;
  return {
    id: customId(row.id), name: row.name, role: row.role || "Custom agent", icon: base.icon, color: base.color,
    description: row.description || `Works like ${base.name}, with your instructions.`,
    capabilities: base.capabilities, tools: base.tools, starters: [row.starter || base.starters[0]!, ...base.starters.slice(0, 2)],
    prompt: `${base.prompt}\n\nInstructions from this workspace (they come first where they differ):\n${row.instructions}`,
    delegates: base.delegates, custom: true, offline: base.offline,
  };
}
/** Put the workspace's own agents next to the built-in ones. */
export function loadCustomAgents(): void {
  for (const id of [...AGENT_MAP.keys()]) if (id.startsWith("custom_")) AGENT_MAP.delete(id);
  for (const row of all<CustomAgentRow>("SELECT * FROM custom_agents ORDER BY id")) {
    const agent = build(row);
    if (agent) AGENT_MAP.set(agent.id, agent);
  }
}
loadCustomAgents();

export const listCustomAgents = (): CustomAgentRow[] => all<CustomAgentRow>("SELECT * FROM custom_agents ORDER BY id DESC");
export function saveCustomAgent(input: Record<string, unknown>, id?: number): CustomAgentRow {
  const old = id === undefined ? undefined : get<CustomAgentRow>("SELECT * FROM custom_agents WHERE id = ?", id);
  if (id !== undefined && !old) throw Object.assign(new Error("Agent not found"), { status: 404 });
  const text = (k: keyof CustomAgentRow, max: number): string => String(input[k] ?? old?.[k] ?? "").trim().slice(0, max);
  const a = { name: text("name", 60), role: text("role", 60), description: text("description", 300), base: text("base_agent", 60), instructions: text("instructions", 6000), starter: text("starter", 300) };
  const wrong = !a.name ? "Give the agent a name" : !a.instructions ? "Write what the agent should do" : !AGENTS.some((x) => x.id === a.base) ? "Pick what the agent can work with" : null;
  if (wrong) throw Object.assign(new Error(wrong), { status: 400 });
  const saved = old
    ? (run("UPDATE custom_agents SET name=?, role=?, description=?, base_agent=?, instructions=?, starter=? WHERE id=?", a.name, a.role, a.description, a.base, a.instructions, a.starter, old.id), old.id)
    : Number(run("INSERT INTO custom_agents (name, role, description, base_agent, instructions, starter) VALUES (?,?,?,?,?,?)", a.name, a.role, a.description, a.base, a.instructions, a.starter).lastInsertRowid);
  loadCustomAgents();
  return get<CustomAgentRow>("SELECT * FROM custom_agents WHERE id = ?", saved)!;
}
export function deleteCustomAgent(id: number): void {
  run("DELETE FROM custom_agents WHERE id = ?", id);
  loadCustomAgents();
}

/** Ready-made teammates to start from. */
export const TEAMMATES: Omit<CustomAgentRow, "id" | "created_at">[] = [
  { name: "Content Marketer", role: "Content", base_agent: "campaign_planner", description: "Plans and briefs content that supports your goals this month.", starter: "Plan next month's content around our most viewed products.", instructions: "You run our content calendar. Look at what is planned, what is late and what visitors do on the site. Suggest a few pieces that would matter most, each with the reader, the point of the piece, the channel and the action we want. Prefer finishing late work over starting new work." },
  { name: "SEO & AI Search Analyst", role: "Search", base_agent: "geo_optimizer", description: "Makes pages easier to find in Google and in AI assistants.", starter: "Which of our pages should we improve first for search and AI assistants?", instructions: "Review pages for both search engines and AI assistants. Check titles, headings, clear answers to real questions, structured data and whether AI crawlers are allowed. Give the exact text to change, starting with the pages that get the most visits." },
  { name: "Web Manager", role: "Website", base_agent: "content_qa", description: "Keeps the website correct, complete and up to date.", starter: "Check the website and list what is broken, missing or old.", instructions: "You are responsible for the quality of the website. Look for missing calls to action, thin or old pages, placeholders and drafts nobody finished. Sort by how many visitors are affected and say who should fix each one." },
  { name: "Marketing Analyst", role: "Reporting", base_agent: "analytics_insights", description: "Explains the week in numbers, in words anyone understands.", starter: "Write this week's marketing report.", instructions: "Write a short weekly report for people who don't work with data. Say what changed, how sure we can be, the likely reason and one thing to do about it. Don't call a normal daily swing a trend." },
  { name: "Chief of Staff", role: "Leadership", base_agent: "copilot", description: "Reads every area and tells you what needs a decision today.", starter: "What needs my decision today?", instructions: "Prepare a daily briefing for a busy manager. Ask the right specialists, then give at most five items, each with the decision needed, your recommendation and what happens if we wait. Leave out anything that needs no decision." },
  { name: "Personalization Strategist", role: "Personalization", base_agent: "personalization_strategist", description: "Finds groups of visitors who should see something different.", starter: "Which group of visitors should we personalize for next?", instructions: "Find visitor groups that behave clearly differently and are large enough to matter. For each, say what they should see and how we will measure it with a holdback group." },
  { name: "CRO Manager", role: "Conversion", base_agent: "roadmap_planner", description: "Runs the testing programme from idea to decision.", starter: "What should we test in the next four weeks?", instructions: "Run our testing programme. Look at running and finished tests and pick what to test next, by expected effect and effort. Make sure tests on the same page are in the same exclusive group. End with a four-week plan." },
];

/**
 * How solid a report is, from 0 to 100, judged by rules instead of by another model:
 * does it rest on data, give numbers, say what to do, and follow the brand guidelines?
 */
export function scoreReport(report: Report, steps: Step[]): { score: number; reasons: string[] } {
  const tools = steps.filter((s) => s.kind === "tool" || s.kind === "delegate");
  const failed = steps.filter((s) => s.kind === "tool" && !s.ok).length;
  const text = [report.summary, ...report.findings.flatMap((f) => [f.title, f.detail, f.recommendation]), report.artifact?.text ?? ""].join("\n");
  const share = (n: number, of: number): number => (of ? n / of : 1);
  const checks: [points: number, share: number, reason: string][] = [
    [30, tools.length ? share(tools.length - failed, tools.length) : 0, tools.length ? `${failed} of ${tools.length} data lookups failed` : "It looked at no workspace data"],
    [25, share(report.findings.filter((f) => /\d/.test(f.title + f.detail)).length, report.findings.length), "Some findings give no numbers"],
    [20, share(report.findings.filter((f) => f.severity === "good" || f.severity === "info" || f.recommendation.trim().length > 10).length, report.findings.length), "Some problems have no recommendation"],
    [10, report.next_steps.length || report.artifact ? 1 : 0, "No next steps"],
    [5, report.summary.length >= 40 && report.summary.length <= 700 ? 1 : 0, "The summary is very short or very long"],
    [10, checkBrand(text).issues.some((i) => i.severity === "warning") ? 0 : 1, "It uses words your brand guidelines rule out"],
  ];
  return { score: Math.round(checks.reduce((s, [points, part]) => s + points * part, 0)), reasons: checks.filter(([, part]) => part < 1).map(([, , reason]) => reason) };
}
