// Growth apps: the gallery, projects made with an app, and the Slack connection of the marketing agent.
import express from "express";
import type { Response } from "express";
import { get, logActivity, run, tx } from "@vireo/db";
import { CATEGORIES, agentUsageToday, canRefine, editBlock, publicApps, refineBlock } from "@vireo/ai";
import type { AppResult, Block } from "@vireo/ai";
import { HttpError, bad, idParam, notFound, queryString, slugify, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { allows } from "../services/permissions.ts";
import { articleFields, canUse, createProject, findApp, findProject, isRepeat, isRunning, listProjects, projectView, startProject, updateProject } from "../services/growthApps.ts";
import type { Project } from "../services/growthApps.ts";
import { connectSlack, disconnectSlack, slackStatus } from "../services/slack.ts";

export const router = express.Router();
const runLimit = rateLimit({ windowMs: 60_000, max: 20, name: "app runs" });
const perms = (res: Response) => principalOf(res).permissions;
const view = (p: Project) => ({ ...projectView(p), result: p.result && { ...p.result, blocks: p.result.blocks.map((b) => ({ ...b, canRefine: canRefine(b) })) } });

router.get("/apps", (req, res) => res.json({ categories: CATEGORIES, apps: publicApps().map((a) => ({ ...a, locked: !canUse(findApp(a.id), perms(res)) })), usage: agentUsageToday(), projects: listProjects(perms(res)).slice(0, 12) }));
router.get("/apps/projects", (req, res) => res.json(listProjects(perms(res), queryString(req.query.app))));

router.post(
  "/apps/:appId/projects",
  runLimit,
  wrap((req, res) => {
    const def = findApp(String(req.params.appId));
    if (!canUse(def, perms(res))) throw new HttpError(403, `This app shows ${def.needs === "customers" ? "contact details" : "workspace data"}. Ask an admin for access to ${def.needs === "customers" ? "Customer data" : def.needs === "agents" ? "the AI agent team" : "Analytics"}.`);
    const b: Body = req.body ?? {};
    const id = createProject(def, b.input, b.name, principalOf(res).name);
    void startProject(id, { useAI: b.useAI !== false });
    logActivity("app", `${def.name} started`);
    res.status(202).json(view(findProject(id, perms(res))));
  }),
);

router.get("/apps/projects/:id", wrap((req, res) => res.json(view(findProject(idParam(req), perms(res))))));
router.post(
  "/apps/projects/:id/run",
  runLimit,
  wrap((req, res) => {
    const p = findProject(idParam(req), perms(res));
    void startProject(p.id, { useAI: req.body?.useAI !== false });
    res.status(202).json(view(findProject(p.id, perms(res))));
  }),
);

function resultOf(p: Project): AppResult {
  if (isRunning(p.id)) throw new HttpError(409, "The agent is still working on this. Wait until it is done.");
  if (!p.result) throw bad("There is no result yet");
  return p.result;
}
const blockAt = (r: AppResult, id: unknown): { block: Block; index: number } => {
  const index = r.blocks.findIndex((b) => b.id === id);
  if (index < 0) throw notFound("This part");
  return { block: r.blocks[index]!, index };
};

/** Rename, repeat, or save changes to one part of the result. */
router.put(
  "/apps/projects/:id",
  wrap((req, res) => {
    const p = findProject(idParam(req), perms(res));
    const b: Body = req.body ?? {};
    const name = String(b.name ?? p.name).trim().slice(0, 120);
    if (!name) throw bad("Give the project a name");
    const repeat = b.repeat ?? p.repeat;
    if (!isRepeat(repeat) || (repeat !== "off" && !findApp(p.app_id).repeat)) throw bad("This app can't repeat like that");
    let result = p.result;
    if (b.block) {
      const r = resultOf(p);
      const { block, index } = blockAt(r, b.block.id);
      result = { ...r, blocks: r.blocks.with(index, editBlock(block, b.block)) };
    }
    updateProject(p, { name, repeat, result });
    res.json(view(findProject(p.id, perms(res))));
  }),
);
router.post(
  "/apps/projects/:id/refine",
  runLimit,
  wrap(async (req, res) => {
    const p = findProject(idParam(req), perms(res));
    const request = String(req.body?.request ?? "").trim().slice(0, 1000);
    if (!request) throw bad("Tell the agent what to change");
    const { block } = blockAt(resultOf(p), req.body?.block);
    const changed = await refineBlock(block, request);
    // Someone may have saved another part, or started a new run, while the agent was writing.
    const now = findProject(p.id, perms(res));
    const r = resultOf(now);
    const { block: current, index } = blockAt(r, block.id);
    if (JSON.stringify(current) !== JSON.stringify(block)) throw new HttpError(409, "This part was changed in the meantime. Ask again.");
    updateProject(now, { name: now.name, repeat: now.repeat, result: { ...r, blocks: r.blocks.with(index, changed) } });
    run("INSERT INTO app_runs (project_id, source) VALUES (?, 'claude')", p.id);
    res.json(view(findProject(p.id, perms(res))));
  }),
);
/** Put an article in Content as a draft. */
router.post(
  "/apps/projects/:id/send",
  wrap((req, res) => {
    const p = findProject(idParam(req), perms(res));
    if (!allows(perms(res), "content", "edit")) throw new HttpError(403, "You need edit access to Content. Ask an admin.");
    const { block } = blockAt(resultOf(p), req.body?.block);
    if (block.type !== "article") throw bad("Only an article can be sent to Content");
    const base = slugify(block.article.title).replace(/_/g, "-") || "article";
    let slug = base;
    for (let i = 2; get("SELECT id FROM content WHERE slug = ?", slug); i++) slug = `${base}-${i}`;
    const fields = JSON.stringify(articleFields(block.article));
    const id = tx(() => {
      const c = Number(run("INSERT INTO content (type, title, slug, fields, status, author) VALUES ('article', ?, ?, ?, 'draft', ?)", block.article.title, slug, fields, principalOf(res).name).lastInsertRowid);
      run("INSERT INTO content_versions (content_id, version, title, fields) VALUES (?,1,?,?)", c, block.article.title, fields);
      return c;
    });
    logActivity("content", `Draft "${block.article.title}" made with Growth Apps`);
    res.status(201).json({ id, slug });
  }),
);
router.delete(
  "/apps/projects/:id",
  wrap((req, res) => {
    const p = findProject(idParam(req), perms(res));
    run("DELETE FROM app_projects WHERE id = ?", p.id);
    logActivity("app", `Project "${p.name}" deleted`);
    res.status(204).end();
  }),
);

// Admins only: whoever is in the Slack workspace can ask the agent.
router.get("/admin/slack", (req, res) => res.json(slackStatus()));
router.put("/admin/slack", wrap(async (req, res) => {
  await connectSlack(req.body ?? {});
  res.json(slackStatus());
}));
router.delete("/admin/slack", (req, res) => {
  disconnectSlack();
  res.json(slackStatus());
});
