// Automations: run any agent on a schedule ("every Monday, ask the Results
// Analyst which tests to act on"). Results land in agent history, and critical
// findings go out through webhooks.
import { all, get, run, logActivity } from "@vireo/db";
import type { AutomationRow } from "@vireo/db";
import { AGENT_MAP, runAgent } from "@vireo/ai";
import type { AgentRun, RunTrigger } from "@vireo/ai";
import { HttpError } from "../lib/http.ts";

export type Cadence = "hourly" | "daily" | "weekly";

/** An automation as the API returns it: flags as booleans plus the agent's name. */
export interface Automation extends Omit<AutomationRow, "use_ai" | "allow_writes" | "notify" | "enabled"> {
  use_ai: boolean;
  allow_writes: boolean;
  notify: boolean;
  enabled: boolean;
  agentName: string;
}

type AutomationValues = Pick<AutomationRow, "name" | "agent_id" | "task" | "use_ai" | "allow_writes" | "notify" | "enabled"> & { cadence: Cadence };

export const CADENCES: Record<Cadence, { label: string; ms: number }> = {
  hourly: { label: "Every hour", ms: 3600_000 },
  daily: { label: "Every day", ms: 86400_000 },
  weekly: { label: "Every week", ms: 7 * 86400_000 },
};

const isCadence = (v: unknown): v is Cadence => typeof v === "string" && Object.hasOwn(CADENCES, v);
const nextRun = (cadence: Cadence, from = Date.now()): string => new Date(from + CADENCES[cadence].ms).toISOString();
const shape = (a: AutomationRow): Automation => ({ ...a, use_ai: !!a.use_ai, allow_writes: !!a.allow_writes, notify: !!a.notify, enabled: !!a.enabled, agentName: AGENT_MAP.get(a.agent_id)?.name || a.agent_id });

export function validateAutomation(b: Record<string, any>, existing: Partial<AutomationRow> = {}): AutomationValues {
  const v: Record<string, any> = { ...existing, ...b };
  const err = (m: string) => new HttpError(400, m);
  if (!String(v.name || "").trim()) throw err("Give the automation a name");
  if (!AGENT_MAP.has(v.agent_id)) throw err("Pick an agent");
  if (!String(v.task || "").trim()) throw err("Describe the task");
  if (!isCadence(v.cadence)) throw err("Pick how often it runs");
  return { name: String(v.name).trim().slice(0, 120), agent_id: v.agent_id, task: String(v.task).trim().slice(0, 2000), cadence: v.cadence, use_ai: v.use_ai ? 1 : 0, allow_writes: v.allow_writes ? 1 : 0, notify: v.notify === false || v.notify === 0 ? 0 : 1, enabled: v.enabled === false || v.enabled === 0 ? 0 : 1 };
}

export const listAutomations = (): Automation[] => all<AutomationRow>("SELECT * FROM automations ORDER BY id DESC").map(shape);
export function getAutomation(id: number | bigint): Automation | undefined {
  const row = get<AutomationRow>("SELECT * FROM automations WHERE id = ?", Number(id));
  return row && shape(row);
}

export function createAutomation(b: Record<string, any>): Automation | undefined {
  const a = validateAutomation(b);
  const r = run(
    "INSERT INTO automations (name, agent_id, task, cadence, use_ai, allow_writes, notify, enabled, next_run_at) VALUES (?,?,?,?,?,?,?,?,?)",
    a.name, a.agent_id, a.task, a.cadence, a.use_ai, a.allow_writes, a.notify, a.enabled, nextRun(a.cadence, Date.now() - CADENCES[a.cadence].ms + 60_000),
  );
  logActivity("automation", `Automation "${a.name}" created (${CADENCES[a.cadence].label.toLowerCase()})`);
  return getAutomation(r.lastInsertRowid);
}

export function updateAutomation(id: number, b: Record<string, any>): Automation | undefined {
  const existing = get<AutomationRow>("SELECT * FROM automations WHERE id = ?", Number(id));
  if (!existing) throw new HttpError(404, "Automation not found");
  const a = validateAutomation(b, existing);
  const next = a.cadence !== existing.cadence ? nextRun(a.cadence) : existing.next_run_at;
  run("UPDATE automations SET name=?, agent_id=?, task=?, cadence=?, use_ai=?, allow_writes=?, notify=?, enabled=?, next_run_at=? WHERE id=?", a.name, a.agent_id, a.task, a.cadence, a.use_ai, a.allow_writes, a.notify, a.enabled, next, existing.id);
  return getAutomation(existing.id);
}

export function deleteAutomation(id: number): void {
  const a = get<AutomationRow>("SELECT * FROM automations WHERE id = ?", Number(id));
  if (a) {
    run("DELETE FROM automations WHERE id = ?", a.id);
    logActivity("automation", `Automation "${a.name}" deleted`);
  }
}

const running = new Set<number>();
export async function runAutomation(id: number, trigger: RunTrigger = "automation"): Promise<AgentRun> {
  const a = get<AutomationRow>("SELECT * FROM automations WHERE id = ?", Number(id));
  if (!a) throw new HttpError(404, "Automation not found");
  if (running.has(a.id)) throw new HttpError(409, "This automation is already running");
  running.add(a.id);
  try {
    const result = await runAgent(a.agent_id, a.task, { useAI: !!a.use_ai, allowWrites: !!a.allow_writes, trigger });
    run("UPDATE automations SET last_run_id=?, last_run_at=?, next_run_at=? WHERE id=?", result.id, new Date().toISOString(), nextRun(isCadence(a.cadence) ? a.cadence : "daily"), a.id);
    return result;
  } finally {
    running.delete(a.id);
  }
}

/** Run every enabled automation that is due. Called by the scheduler each minute. */
export async function runDueAutomations(): Promise<void> {
  const due = all<{ id: number }>("SELECT id FROM automations WHERE enabled = 1 AND next_run_at <= ?", new Date().toISOString());
  for (const { id } of due) {
    try {
      await runAutomation(id);
    } catch (e) {
      console.error(`Automation ${id} failed:`, e instanceof Error ? e.message : e);
    }
  }
}
