// Types shared by the agent catalog, tools and runner.
import type { TOOLS } from "./tools.ts";

export type Severity = "critical" | "warning" | "good" | "info";

export interface Finding {
  severity: Severity;
  title: string;
  detail: string;
  recommendation: string;
}

export interface Artifact {
  title: string;
  text: string;
}

/** A report as an agent submits it (fields may be missing or loosely typed). */
export interface RawReport {
  summary?: unknown;
  findings?: unknown;
  next_steps?: unknown;
  artifact?: { title?: unknown; text?: unknown } | null;
}

/** A report after normalizeReport(): every field present and well-typed. */
export interface Report {
  summary: string;
  findings: Finding[];
  next_steps: string[];
  artifact?: Artifact;
}

/** What an offline playbook returns. */
export interface PlaybookReport {
  summary: string;
  findings: Finding[];
  next_steps: string[];
  artifact?: Artifact;
}

export type ItemType = "experiment" | "flag" | "audience" | "content" | "campaign" | "plan";

/** Something an agent created, shown as a link and queued for review. */
export interface AgentAction {
  type: ItemType;
  id: number;
  label: string;
  link: string;
}

export type ToolOutcome<R = unknown> = { ok: true; result: R } | { ok: false; error: string };

export type Step =
  | { kind: "tool"; tool: string; write: boolean; input: unknown; ok: boolean; summary: string; result: string | null }
  | { kind: "thought"; text: string }
  | { kind: "delegate"; agent: string; agentName: string | undefined; task: string; summary: string; runId: number; source: RunSource };

/** Passed to every tool: who is calling, whether writes are allowed, and where to record what happened. */
export interface ToolContext {
  agentName: string;
  allowWrites: boolean;
  steps: Step[];
  actions: AgentAction[];
  action(a: AgentAction): void;
  recordTool(tool: string, input: unknown, outcome: ToolOutcome): void;
}

type Tools = typeof TOOLS;
export type ToolName = keyof Tools;
type FirstParam<F> = F extends (input: infer I, ...rest: never[]) => unknown ? I : never;
export type ToolInput<N extends ToolName> = FirstParam<Tools[N]["run"]>;
export type ToolResult<N extends ToolName> = Awaited<ReturnType<Tools[N]["run"]>>;

/** The helpers an offline playbook gets: typed tool calls and delegation. */
export interface Toolkit {
  allowWrites: boolean;
  call<N extends ToolName>(name: N, input: ToolInput<N>): ToolResult<N> | null;
  callAsync<N extends ToolName>(name: N, input: ToolInput<N>): Promise<ToolResult<N> | null>;
  lastError(): string | null;
  agentName(id: string): string;
  delegate(id: string, task: string): Promise<Report>;
}

export interface AgentDef {
  id: string;
  name: string;
  role: string;
  icon: string;
  color: string;
  description: string;
  capabilities: string[];
  tools: ToolName[];
  starters: string[];
  prompt: string;
  delegates?: boolean;
  monitor?: boolean;
  /** Made in Agent Studio. */
  custom?: boolean;
  offline(task: string, t: Toolkit): Promise<PlaybookReport>;
}

export type PublicAgent = Omit<AgentDef, "offline" | "prompt">;

export type RunSource = "claude" | "offline";
export type RunTrigger = "manual" | "delegated" | "automation" | "sweep" | "schedule" | (string & {});

export interface AgentRun {
  id: number;
  agent_id: string;
  agentName?: string;
  task: string;
  trigger: RunTrigger;
  source: RunSource;
  model: string | null;
  note: string | null;
  report: Report;
  steps: Step[];
  actions: AgentAction[];
  duration_ms: number;
  /** Quality of the report, 0-100. */
  score: number | null;
  created_at?: string;
}

export interface RunOptions {
  allowWrites?: boolean;
  useAI?: boolean;
  trigger?: RunTrigger;
  depth?: number;
}

export interface SweepSummary {
  at: string;
  runIds: number[];
  trigger: RunTrigger;
  runs: (Omit<AgentRun, "steps"> & { agentName?: string })[];
  counts: Record<Severity, number>;
}
