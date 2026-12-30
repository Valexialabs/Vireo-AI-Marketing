// Runs Vireo agents. With Claude configured, each agent works in a tool-use
// loop: it reads the workspace through its tools, makes safe drafts, can hand
// work to other agents (Copilot), and finishes by submitting a structured
// report. Without Claude, the agent's offline playbook runs the same tools.
import Anthropic from "@anthropic-ai/sdk";
import { run, get, all, db, bus, getSetting, setSetting } from "@vireo/db";
import { describeError } from "../assistant.ts";
import { TOOLS, toolDefs, callTool, isWriteTool } from "./tools.ts";
import type { ToolDef } from "./tools.ts";
import { AGENTS, AGENT_MAP } from "./catalog.ts";
import { scoreReport } from "./studio.ts";
import { brandPrompt, knowledgePrompt } from "../brand.ts";
import type { AgentDef, AgentRun, RawReport, Report, RunOptions, RunSource, RunTrigger, Severity, SweepSummary, ToolContext, ToolInput, Toolkit, ToolName, ToolOutcome, ToolResult } from "./types.ts";

type BetaTool = Anthropic.Beta.Messages.BetaTool;
type BetaToolUnion = Anthropic.Beta.Messages.BetaToolUnion;
type BetaMessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type BetaToolUseBlock = Anthropic.Beta.Messages.BetaToolUseBlock;
type BetaToolResultBlockParam = Anthropic.Beta.Messages.BetaToolResultBlockParam;
// Tool results are arbitrary JSON; summarizeResult only peeks at well-known fields.
type LooseResult = Record<string, any>;

const MODEL = process.env.VIREO_AI_MODEL || "claude-opus-5-5";
const MAX_TURNS = 14;
// Cost guards: a daily cap on Claude-powered runs and a cap on concurrent ones.
// Over either limit the agent still runs, on its free offline playbook.
// Admins change both in Users & access > Workspace; the environment sets the defaults.
const dailyLimit = (): number => Number(getSetting("cfg.agentDailyLimit") ?? process.env.VIREO_AGENT_DAILY_LIMIT ?? 200);
const maxConcurrent = (): number => Number(getSetting("cfg.agentMaxConcurrent") ?? process.env.VIREO_AGENT_MAX_CONCURRENT ?? 3);
let activeClaudeRuns = 0;

export function agentUsageToday() {
  // Growth apps share the daily limit with the agents.
  const r = db.prepare("SELECT (SELECT COUNT(*) FROM agent_runs WHERE source = 'claude' AND created_at >= date('now')) + (SELECT COUNT(*) FROM app_runs WHERE source = 'claude' AND created_at >= date('now')) n").get() as { n: number };
  return { claudeRunsToday: r.n, dailyLimit: dailyLimit(), maxConcurrent: maxConcurrent(), activeClaudeRuns };
}
/** Why work can't use Claude right now, or null when it can. */
export function claudeBusy(): string | null {
  if (agentUsageToday().claudeRunsToday >= dailyLimit()) return `The daily limit of ${dailyLimit()} Claude tasks was reached.`;
  if (activeClaudeRuns >= maxConcurrent()) return `${maxConcurrent()} Claude tasks are already running.`;
  return null;
}
/** Count a piece of work as a running Claude task until it finishes. */
export async function withClaudeSlot<T>(fn: () => Promise<T>): Promise<T> {
  activeClaudeRuns++;
  try {
    return await fn();
  } finally {
    activeClaudeRuns--;
  }
}
let client: Anthropic | null = null;
const getClient = (): Anthropic => (client ??= new Anthropic()); // ANTHROPIC_API_KEY or an `ant auth login` profile

const BASE_SYSTEM = `You are one of the AI agents inside Vireo, a digital experience platform (A/B testing, feature flags,
personalization, CMS and analytics) used by marketing and product teams.
Work like a careful senior specialist:
- Ground every claim in data from your tools. Never invent numbers, keys or ids.
- Never overstate statistical evidence. Below 95% confidence there is no winner.
- Anything you create is a draft or switched off; a person reviews it before it goes live. Say so when you create something.
- Be concise and specific: name the experiment, flag, page or segment and the number.
- When you are done, call submit_report exactly once. Findings are ordered most important first; severity is
  critical (broken or risky now), warning (needs attention soon), good (a win or healthy sign) or info.`;

const REPORT_TOOL: BetaTool = {
  name: "submit_report",
  description: "Submit your final report to the user. Call this exactly once, as your last action.",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "Two or three plain sentences: what you found and the most important action." },
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            severity: { type: "string", enum: ["critical", "warning", "good", "info"] },
            title: { type: "string" },
            detail: { type: "string", description: "The evidence, with numbers." },
            recommendation: { type: "string", description: "What to do about it." },
          },
          required: ["severity", "title", "detail", "recommendation"],
          additionalProperties: false,
        },
      },
      next_steps: { type: "array", items: { type: "string" } },
      artifact: {
        type: "object",
        description: "Optional deliverable such as an llms.txt file, rollout plan or email copy.",
        properties: { title: { type: "string" }, text: { type: "string" } },
        required: ["title", "text"],
        additionalProperties: false,
      },
    },
    required: ["summary", "findings", "next_steps"],
    additionalProperties: false,
  },
};

const specialists = (): AgentDef[] => [...AGENT_MAP.values()].filter((a) => !a.delegates);
const delegateTool = (): BetaTool => ({
  name: "delegate_to_agent",
  description: `Hand a focused task to a specialist agent and get its report back. Specialists:\n${specialists().map((a) => `- ${a.id}: ${a.description}`).join("\n")}`,
  input_schema: {
    type: "object",
    properties: {
      agent_id: { type: "string", enum: specialists().map((a) => a.id) },
      task: { type: "string", description: "A clear, self-contained task for the specialist." },
    },
    required: ["agent_id", "task"],
    additionalProperties: false,
  },
});

const SEVERITIES: readonly Severity[] = ["critical", "warning", "good", "info"];
function normalizeReport(r: RawReport = {}): Report {
  return {
    summary: String(r.summary || "").trim() || "Done.",
    findings: (Array.isArray(r.findings) ? r.findings : []).map((f) => ({
      severity: SEVERITIES.includes(f.severity) ? f.severity : "info",
      title: String(f.title || ""),
      detail: String(f.detail || ""),
      recommendation: String(f.recommendation || ""),
    })),
    next_steps: (Array.isArray(r.next_steps) ? r.next_steps : []).map(String),
    ...(r.artifact?.text ? { artifact: { title: String(r.artifact.title || "Deliverable"), text: String(r.artifact.text) } } : {}),
  };
}

function summarizeResult(value: unknown): string {
  if (value == null) return "no result";
  if (Array.isArray(value)) return `${value.length} result${value.length === 1 ? "" : "s"}`;
  if (typeof value !== "object") return String(value);
  const result = value as LooseResult;
  if (Array.isArray(result)) return `${result.length} result${result.length === 1 ? "" : "s"}`;
  if (result.created === true) return `created ${result.key || result.slug || `#${result.id}`}`;
  if (result.created === false) return result.note || "already exists";
  if (result.score != null) return `score ${result.score}/100`;
  if (result.mismatch != null) return result.mismatch ? `SRM detected (p=${result.pValue})` : `split OK (p=${result.pValue})`;
  if (result.perVariation) return `${result.perVariation.toLocaleString()} per variation`;
  if (result.anomalies) return `${result.days} days, ${result.anomalies.length} anomaly(ies)`;
  if (result.segments) return `${result.segments.length} segments`;
  if (result.baselineRate != null) return `baseline ${(result.baselineRate * 100).toFixed(2)}%`;
  if (result.leader) return `${result.totalVisitors?.toLocaleString?.() ?? 0} visitors, ${result.leader.status}`;
  return Object.keys(result).slice(0, 4).join(", ");
}
const clip = (x: unknown, n = 1500): string => {
  const s = typeof x === "string" ? x : (JSON.stringify(x) ?? "");
  return s.length > n ? `${s.slice(0, n)}…` : s;
};

function makeCtx(agent: AgentDef, allowWrites: boolean): ToolContext {
  const ctx: ToolContext = {
    agentName: agent.name,
    allowWrites,
    steps: [],
    actions: [],
    action: (a) => ctx.actions.push(a),
    recordTool(tool, input, outcome) {
      ctx.steps.push({ kind: "tool", tool, write: isWriteTool(tool), input, ok: outcome.ok, summary: outcome.ok ? summarizeResult(outcome.result) : outcome.error, result: outcome.ok ? clip(outcome.result) : null });
    },
  };
  return ctx;
}

// --------------------------------------------------------------- Claude loop
async function runWithClaude(agent: AgentDef, task: string, ctx: ToolContext, depth: number): Promise<Report> {
  const tools: BetaToolUnion[] = [
    ...toolDefs(agent.tools.filter((n) => ctx.allowWrites || !isWriteTool(n))),
    ...(agent.delegates && depth === 0 ? [delegateTool()] : []),
    REPORT_TOOL,
  ];
  const system = `${BASE_SYSTEM}

Your role: ${agent.name} (${agent.role}). ${agent.description}
${agent.prompt}${brandPrompt()}${knowledgePrompt()}

Today is ${new Date().toISOString().slice(0, 10)}. ${ctx.allowWrites ? "You may create drafts with your create_* tools." : "Creating items is turned off for this run: describe changes as recommendations."}`;
  const messages: BetaMessageParam[] = [{ role: "user", content: task }];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system,
      tools,
      messages,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default", // if a safety classifier declines, the API retries on a suitable fallback model
      output_config: { effort: "medium" },
    });
    if (response.stop_reason === "refusal") throw new Error(`Claude declined: ${(response.stop_details?.type === "refusal" && response.stop_details.explanation) || "request declined"}`);
    messages.push({ role: "assistant", content: response.content }); // keep thinking blocks intact

    const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("").trim();
    if (text) ctx.steps.push({ kind: "thought", text: clip(text, 2000) });
    if (response.stop_reason === "pause_turn") continue;

    const uses = response.content.filter((b): b is BetaToolUseBlock => b.type === "tool_use");
    if (!uses.length) return normalizeReport({ summary: text || "Done.", findings: [], next_steps: [] });

    const results: BetaToolResultBlockParam[] = [];
    let report: Report | null = null;
    for (const u of uses) {
      if (u.name === "submit_report") {
        report = normalizeReport(u.input as RawReport);
        results.push({ type: "tool_result", tool_use_id: u.id, content: "Report received." });
      } else if (u.name === "delegate_to_agent") {
        const input = u.input as { agent_id: string; task: string };
        const child = await runAgent(input.agent_id, input.task, { allowWrites: ctx.allowWrites, useAI: true, trigger: "delegated", depth: depth + 1 });
        ctx.steps.push({ kind: "delegate", agent: input.agent_id, agentName: AGENT_MAP.get(input.agent_id)?.name, task: input.task, summary: child.report.summary, runId: child.id, source: child.source });
        ctx.actions.push(...child.actions);
        results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(child.report) });
      } else {
        const outcome = await callTool(u.name, u.input, ctx);
        ctx.recordTool(u.name, u.input, outcome);
        results.push(outcome.ok ? { type: "tool_result", tool_use_id: u.id, content: JSON.stringify(outcome.result) } : { type: "tool_result", tool_use_id: u.id, content: outcome.error, is_error: true });
      }
    }
    if (report) return report;
    messages.push({ role: "user", content: results }); // all results in one message
  }
  return normalizeReport({ summary: `Stopped after ${MAX_TURNS} steps without a final report.`, findings: [], next_steps: ["Try a narrower task."] });
}

// ------------------------------------------------------------- offline path
async function runOffline(agent: AgentDef, task: string, ctx: ToolContext, depth: number): Promise<Report> {
  let lastError: string | null = null;
  const t: Toolkit = {
    allowWrites: ctx.allowWrites,
    call<N extends ToolName>(name: N, input: ToolInput<N>): ToolResult<N> | null {
      const tool = (TOOLS as Record<string, ToolDef<never, unknown>>)[name]!;
      let outcome: ToolOutcome;
      if (tool.write && !ctx.allowWrites) outcome = { ok: false, error: "Creating items is turned off for this run." };
      else {
        try {
          outcome = { ok: true, result: tool.run(input as never, ctx) };
        } catch (e) {
          outcome = { ok: false, error: e instanceof Error ? e.message : String(e) };
        }
      }
      ctx.recordTool(name, input, outcome);
      if (!outcome.ok) lastError = outcome.error;
      return outcome.ok ? (outcome.result as ToolResult<N>) : null;
    },
    async callAsync<N extends ToolName>(name: N, input: ToolInput<N>): Promise<ToolResult<N> | null> {
      const outcome = await callTool(name, input, ctx);
      ctx.recordTool(name, input, outcome);
      if (!outcome.ok) lastError = outcome.error;
      return outcome.ok ? (outcome.result as ToolResult<N>) : null;
    },
    lastError: () => lastError,
    agentName: (id) => AGENT_MAP.get(id)?.name || id,
    async delegate(id, subtask) {
      const child = await runAgent(id, subtask, { allowWrites: ctx.allowWrites, useAI: false, trigger: "delegated", depth: depth + 1 });
      ctx.steps.push({ kind: "delegate", agent: id, agentName: AGENT_MAP.get(id)?.name, task: subtask, summary: child.report.summary, runId: child.id, source: child.source });
      ctx.actions.push(...child.actions);
      return child.report;
    },
  };
  return normalizeReport(await agent.offline(task, t));
}

// ------------------------------------------------------------------ public
export async function runAgent(agentId: string, task: unknown, { allowWrites = true, useAI = true, trigger = "manual", depth = 0 }: RunOptions = {}): Promise<AgentRun> {
  const agent = AGENT_MAP.get(agentId);
  if (!agent) throw Object.assign(new Error(`Unknown agent "${agentId}"`), { status: 404 });
  const text = String(task || "").trim().slice(0, 4000) || agent.starters[0] || "";
  const started = Date.now();
  let ctx = makeCtx(agent, !!allowWrites);
  let report: Report | undefined;
  let source: RunSource = "offline";
  let note: string | null = null;

  if (useAI && depth === 0 && agentUsageToday().claudeRunsToday >= dailyLimit()) {
    useAI = false;
    note = `Daily limit of ${dailyLimit()} Claude agent runs reached; ran the offline playbook.`;
  } else if (useAI && depth === 0 && activeClaudeRuns >= maxConcurrent()) {
    useAI = false;
    note = `${maxConcurrent()} Claude agent runs are already in progress; ran the offline playbook.`;
  }
  if (useAI) {
    if (depth === 0) activeClaudeRuns++;
    try {
      report = await runWithClaude(agent, text, ctx, depth);
      source = "claude";
    } catch (err) {
      note = `${describeError(err).replace(/showing built-in suggestions/, "ran the offline playbook")}`;
      const kept = ctx.actions; // drafts already created stay listed
      ctx = makeCtx(agent, !!allowWrites);
      ctx.actions.push(...kept);
    } finally {
      if (depth === 0) activeClaudeRuns--;
    }
  }
  if (!report) {
    report = await runOffline(agent, text, ctx, depth);
    source = "offline";
    note ??= "Ran the offline playbook (rules engine).";
  }

  const durationMs = Date.now() - started;
  const { score } = scoreReport(report, ctx.steps);
  const r = run(
    "INSERT INTO agent_runs (agent_id, task, trigger, source, model, note, report, steps, actions, duration_ms, score) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    agentId, text, trigger, source, source === "claude" ? MODEL : null, note, JSON.stringify(report), JSON.stringify(ctx.steps), JSON.stringify(ctx.actions), durationMs, score,
  );
  const out: AgentRun = { id: Number(r.lastInsertRowid), agent_id: agentId, agentName: agent.name, task: text, trigger, source, model: source === "claude" ? MODEL : null, note, report, steps: ctx.steps, actions: ctx.actions, duration_ms: durationMs, score };
  if (trigger !== "delegated") bus.emit("agent.run", out);
  return out;
}

export function listRuns({ agent, limit = 30 }: { agent?: string; limit?: number | string } = {}) {
  const n = Math.min(200, Math.max(1, Number(limit) || 30));
  const rows = agent
    ? all<AgentRun>("SELECT * FROM agent_runs WHERE agent_id = ? AND trigger != 'delegated' ORDER BY id DESC LIMIT ?", agent, n)
    : all<AgentRun>("SELECT * FROM agent_runs WHERE trigger != 'delegated' ORDER BY id DESC LIMIT ?", n);
  return rows.map(({ steps, ...r }) => ({ ...r, stepCount: steps.length }));
}
export const getRun = (id: number | string): AgentRun | undefined => get<AgentRun>("SELECT * FROM agent_runs WHERE id = ?", Number(id));

const SWEEP_TASK = "Run your routine check of the whole workspace and report anything that needs attention.";
let sweeping: Promise<SweepSummary | null> | null = null;
/** Run every monitoring agent and remember the result as the latest sweep. */
export function runSweep({ useAI = false, trigger = "manual" }: { useAI?: boolean; trigger?: RunTrigger } = {}): Promise<SweepSummary | null> {
  sweeping ??= (async () => {
    try {
      const runs: AgentRun[] = [];
      for (const a of AGENTS.filter((x) => x.monitor)) runs.push(await runAgent(a.id, SWEEP_TASK, { allowWrites: false, useAI, trigger }));
      setSetting("last_sweep", JSON.stringify({ at: new Date().toISOString(), runIds: runs.map((r) => r.id), trigger }));
      return latestSweep();
    } finally {
      sweeping = null;
    }
  })();
  return sweeping;
}
export function latestSweep(): SweepSummary | null {
  const s = JSON.parse(getSetting("last_sweep", "null") || "null") as Pick<SweepSummary, "at" | "runIds" | "trigger"> | null;
  if (!s) return null;
  const runs = s.runIds.map((id) => getRun(id)).filter((r): r is AgentRun => !!r).map(({ steps, ...r }) => ({ ...r, agentName: AGENT_MAP.get(r.agent_id)?.name }));
  const counts: Record<Severity, number> = { critical: 0, warning: 0, good: 0, info: 0 };
  for (const r of runs) for (const f of r.report.findings || []) counts[f.severity]++;
  return { ...s, runs, counts };
}
