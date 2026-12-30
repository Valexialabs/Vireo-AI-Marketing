// Agent Studio: your own agents, workflows, brand guidelines, company knowledge and usage.
import express from "express";
import type { Response } from "express";
import { all, get, logActivity, run } from "@vireo/db";
import type { KnowledgeRow, WorkflowRunRow } from "@vireo/db";
import { AGENT_MAP, TEAMMATES, agentUsageToday, customId, deleteCustomAgent, getBrand, listCustomAgents, publicAgents, saveBrand, saveCustomAgent } from "@vireo/ai";
import { HttpError, bad, idParam, wrap } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { allows, missingForDrafts } from "../services/permissions.ts";
import { TRIGGERS, findWorkflow, listWorkflows, saveWorkflow, startWorkflow, validateWorkflow } from "../services/workflows.ts";

export const router = express.Router();
const runLimit = rateLimit({ windowMs: 60_000, max: 10, name: "workflow runs" });

/** Usage per agent over the last 30 days. */
function usage() {
  const rows = all<{ agent_id: string; runs: number; claude: number; score: number | null; seconds: number }>(
    "SELECT agent_id, COUNT(*) runs, SUM(source = 'claude') claude, AVG(score) score, AVG(duration_ms) / 1000.0 seconds FROM agent_runs WHERE created_at >= datetime('now','-30 day') GROUP BY agent_id ORDER BY runs DESC",
  );
  return {
    today: agentUsageToday(),
    agents: rows.map((r) => ({ ...r, name: AGENT_MAP.get(r.agent_id)?.name ?? "Deleted agent", score: r.score === null ? null : Math.round(r.score), seconds: Math.round(r.seconds * 10) / 10 })),
    daily: all("SELECT substr(created_at,1,10) date, COUNT(*) runs, SUM(source = 'claude') claude FROM agent_runs WHERE created_at >= datetime('now','-30 day') GROUP BY date ORDER BY date"),
  };
}
const knowledge = () => all<KnowledgeRow>("SELECT * FROM knowledge ORDER BY updated_at DESC, id DESC");

router.get("/studio", (req, res) => res.json({ agents: listCustomAgents().map((a) => ({ ...a, agent_id: customId(a.id) })), teammates: TEAMMATES, all: publicAgents(), triggers: TRIGGERS, workflows: allows(principalOf(res).permissions, "automations", "view") ? listWorkflows() : [], brand: getBrand(), knowledge: knowledge(), usage: usage() }));

router.post(
  "/studio/agents",
  wrap((req, res) => {
    const a = saveCustomAgent(req.body ?? {});
    logActivity("agent", `Agent "${a.name}" created`);
    res.status(201).json({ ...a, agent_id: customId(a.id) });
  }),
);
router.put("/studio/agents/:id", wrap((req, res) => res.json(saveCustomAgent(req.body ?? {}, idParam(req)))));
router.delete(
  "/studio/agents/:id",
  wrap((req, res) => {
    const id = customId(idParam(req));
    const used = [...listWorkflows().filter((w) => w.steps.some((s) => s.agent_id === id)).map((w) => w.name), ...all<{ name: string }>("SELECT name FROM automations WHERE agent_id = ?", id).map((a) => a.name)];
    if (used.length) throw new HttpError(409, `Still used by: ${used.join(", ")}. Change that first.`);
    deleteCustomAgent(idParam(req));
    res.status(204).end();
  }),
);

router.put(
  "/studio/brand",
  wrap((req, res) => {
    const b = saveBrand(req.body ?? {});
    logActivity("agent", "Brand guidelines updated");
    res.json(b);
  }),
);
router.post(
  "/studio/knowledge",
  wrap((req, res) => {
    const title = String(req.body?.title ?? "").trim().slice(0, 160);
    const body = String(req.body?.body ?? "").trim().slice(0, 10_000);
    if (!title || !body) throw bad("Fill in the title and the text");
    if (req.body.id) run("UPDATE knowledge SET title=?, body=?, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?", title, body, Number(req.body.id));
    else run("INSERT INTO knowledge (title, body) VALUES (?,?)", title, body);
    logActivity("agent", `Knowledge "${title}" saved`);
    res.json(knowledge());
  }),
);
router.delete(
  "/studio/knowledge/:id",
  wrap((req, res) => {
    run("DELETE FROM knowledge WHERE id = ?", idParam(req));
    res.json(knowledge());
  }),
);

/** A workflow acts for the person who saves it, so it may only draft what they could create. */
function checkDrafts(res: Response, body: unknown, id?: number): void {
  const w = validateWorkflow((body ?? {}) as Record<string, unknown>, id === undefined ? undefined : findWorkflow(id));
  const missing = w.allow_writes ? [...new Set(w.steps.flatMap((s) => missingForDrafts(s.agent_id, principalOf(res).permissions)))] : [];
  if (missing.length) throw new HttpError(403, `This workflow creates drafts. You need edit access to ${missing.join(", ")}, or turn off "Allow creating drafts".`);
}
router.post(
  "/studio/workflows",
  wrap((req, res) => {
    checkDrafts(res, req.body);
    res.status(201).json(saveWorkflow(req.body ?? {}));
  }),
);
router.put(
  "/studio/workflows/:id",
  wrap((req, res) => {
    checkDrafts(res, req.body, idParam(req));
    res.json(saveWorkflow(req.body ?? {}, idParam(req)));
  }),
);
router.post(
  "/studio/workflows/:id/run",
  runLimit,
  wrap((req, res) => {
    const { run: started, done } = startWorkflow(idParam(req), principalOf(res).name);
    done.catch((e) => console.error("Workflow failed:", e));
    res.status(202).json(started);
  }),
);
router.get("/studio/workflows/:id/runs", wrap((req, res) => res.json(all<WorkflowRunRow>("SELECT * FROM workflow_runs WHERE workflow_id = ? ORDER BY id DESC LIMIT 20", findWorkflow(idParam(req)).id))));
router.delete(
  "/studio/workflows/:id",
  wrap((req, res) => {
    const w = findWorkflow(idParam(req));
    run("DELETE FROM workflows WHERE id = ?", w.id);
    logActivity("automation", `Workflow "${w.name}" deleted`);
    res.status(204).end();
  }),
);
export const workflowRun = (id: number): WorkflowRunRow | undefined => get<WorkflowRunRow>("SELECT * FROM workflow_runs WHERE id = ?", id);
