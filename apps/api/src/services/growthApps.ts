// Growth apps on the server: runs an app in the background, keeps its result as a
// project, and runs projects again on a schedule.
import { all, count, get, logActivity, run, tx } from "@vireo/db";
import type { AppProjectRow } from "@vireo/db";
import { APP_MAP, cleanInput, runApp } from "@vireo/ai";
import type { AppDef, AppResult, Block } from "@vireo/ai";
import { HttpError, bad, notFound } from "../lib/http.ts";
import { allows, isModuleOn } from "./permissions.ts";
import type { Permissions } from "./permissions.ts";

const EVERY = { daily: 86400_000, weekly: 7 * 86400_000 } as const;
export type Repeat = AppProjectRow["repeat"];
export const isRepeat = (v: unknown): v is Repeat => v === "off" || v === "daily" || v === "weekly";
const next = (r: Repeat): string | null => (r === "off" ? null : new Date(Date.now() + EVERY[r]).toISOString());
/** More would make every one of them slow. */
const MAX_RUNNING = 5;

export type Project = Omit<AppProjectRow, "result"> & { result: AppResult | null };
export const findApp = (id: string): AppDef => {
  const a = APP_MAP.get(id);
  if (!a) throw notFound("App");
  return a;
};
/** Apps that show contacts or workspace numbers also need access to those areas. */
export const canUse = (def: AppDef | undefined, p: Permissions): boolean => !!def && (!def.needs || allows(p, def.needs, "view"));
export function findProject(id: number, p: Permissions): Project {
  const row = get<Project>("SELECT * FROM app_projects WHERE id = ?", id);
  // The same answer for a missing project and a hidden one, so nobody learns what exists.
  if (!row || !canUse(APP_MAP.get(row.app_id), p)) throw notFound("Project");
  return row;
}
export const projectView = (p: Project) => ({
  ...p,
  history: all<{ at: string; value: number }>("SELECT created_at at, metric value FROM app_runs WHERE project_id = ? AND metric IS NOT NULL ORDER BY id DESC LIMIT 60", p.id).reverse(),
});
export function listProjects(p: Permissions, appId?: string) {
  return all<Pick<Project, "id" | "app_id" | "name" | "status" | "source" | "repeat" | "created_by" | "updated_at"> & { summary: string | null }>(
    "SELECT id, app_id, name, status, source, repeat, created_by, updated_at, json_extract(result, '$.summary') summary FROM app_projects WHERE (?1 IS NULL OR app_id = ?1) ORDER BY updated_at DESC, id DESC LIMIT 200", appId ?? null,
  ).filter((x) => canUse(APP_MAP.get(x.app_id), p));
}

const running = new Set<number>();
/** Decisions someone already made stay when the same suggestion comes back. */
function keepDecisions(now: AppResult, before: AppResult | null): AppResult {
  const made = new Map((before?.blocks ?? []).flatMap((b) => (b.type === "actions" ? b.items.filter((i) => i.status !== "open").map((i) => [i.title, i.status] as const) : [])));
  for (const b of now.blocks) if (b.type === "actions") for (const i of b.items) i.status = made.get(i.title) ?? i.status;
  return now;
}

/** Start the agent. Returns at once; `done` settles when the result is saved. */
export function startProject(id: number, { useAI = true }: { useAI?: boolean } = {}): Promise<void> {
  if (running.has(id)) throw new HttpError(409, "The agent is already working on this");
  if (running.size >= MAX_RUNNING) throw new HttpError(429, "Several apps are running right now. Try again in a minute.");
  const p = get<Project>("SELECT * FROM app_projects WHERE id = ?", id);
  if (!p) throw notFound("Project");
  const def = findApp(p.app_id);
  running.add(id);
  const steps: string[] = [];
  run("UPDATE app_projects SET status = 'running', steps = '[]', note = NULL WHERE id = ?", id);
  return (async () => {
    try {
      const { result, source, note } = await runApp(def, p.input, {
        useAI, previous: p.result,
        onStep: (m) => {
          // "3 of 25" replaces "2 of 25" instead of filling the list.
          const same = (s: string): string => s.replace(/\d+/g, "#");
          if (steps.length && same(steps.at(-1)!) === same(m)) steps[steps.length - 1] = m;
          else steps.push(m);
          run("UPDATE app_projects SET steps = ? WHERE id = ?", JSON.stringify(steps), id);
        },
      });
      tx(() => {
        const saved = run("UPDATE app_projects SET status = 'done', result = ?, source = ?, note = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", JSON.stringify(keepDecisions(result, p.result)), source, note, id);
        // The project may have been deleted while the agent was working; the run still counts for the daily limit.
        run("INSERT INTO app_runs (project_id, source, metric) VALUES (?,?,?)", saved.changes ? id : null, source, result.metric?.value ?? null);
      });
      logActivity("app", `${def.name}: "${p.name}" is ready`);
    } catch (e) {
      const expected = e instanceof Error && (e as { status?: number }).status === 400;
      if (!expected) console.error(`App ${def.id} failed:`, e);
      run("UPDATE app_projects SET status = 'failed', note = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", expected ? (e as Error).message : "Something went wrong while the agent was working. Try again.", id);
    } finally {
      running.delete(id);
    }
  })();
}

export function createProject(def: AppDef, input: unknown, name: unknown, createdBy: string): number {
  if (running.size >= MAX_RUNNING) throw new HttpError(429, "Several apps are running right now. Try again in a minute.");
  if (count("SELECT COUNT(*) n FROM app_projects") >= 5000) throw bad("There are too many projects. Delete some first.");
  const clean = cleanInput(def, input);
  // Without a name, use the first words that were filled in. A number or a subtitle time says nothing.
  const hint = def.inputs.filter((f) => ["text", "url", "area"].includes(f.kind)).map((f) => String(clean[f.key] ?? "").split("\n")[0]!.trim()).find((s) => /\p{L}{2}/u.test(s) && !/^WEBVTT|-->/.test(s)) ?? "";
  const title = String(name ?? "").trim().slice(0, 120) || (hint.length > 60 ? `${hint.slice(0, 59)}…` : hint) || def.name;
  return Number(run("INSERT INTO app_projects (app_id, name, input, created_by) VALUES (?,?,?,?)", def.id, title, JSON.stringify(clean), createdBy).lastInsertRowid);
}
export function updateProject(p: Project, change: { name: string; repeat: Repeat; result: AppResult | null }): void {
  const due = change.repeat === p.repeat ? p.next_run_at : next(change.repeat);
  run("UPDATE app_projects SET name = ?, repeat = ?, next_run_at = ?, result = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?", change.name, change.repeat, due, JSON.stringify(change.result), p.id);
}
export const isRunning = (id: number): boolean => running.has(id);

/** An article as blocks for the page editor: one text block for each heading. */
export function articleFields(a: Extract<Block, { type: "article" }>["article"]) {
  const [intro = "", ...parts] = a.body.replace(/\r/g, "").split(/^#{2,3}\s+/m);
  const blocks = [{ kind: "text", headline: a.title, body: intro.trim() }, ...parts.map((s) => { const [head = "", ...rest] = s.split("\n"); return { kind: "text", headline: head.trim(), body: rest.join("\n").trim() }; })];
  return { headline: a.title, body: a.description, cta_label: "", cta_url: "", blocks };
}

export async function runDueApps(): Promise<void> {
  for (const p of all<Pick<AppProjectRow, "id" | "repeat">>("SELECT id, repeat FROM app_projects WHERE repeat != 'off' AND next_run_at <= ?", new Date().toISOString())) {
    run("UPDATE app_projects SET next_run_at = ? WHERE id = ?", next(p.repeat), p.id);
    if (!running.has(p.id) && isModuleOn("apps")) await startProject(p.id);
  }
}
/** Anything still marked as running was cut off by a restart. */
export function closeUnfinishedApps(): void {
  run("UPDATE app_projects SET status = 'failed', note = 'The server restarted while the agent was working. Run it again.' WHERE status = 'running'");
}
