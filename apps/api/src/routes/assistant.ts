// AI assistant: test ideas, copy variations, result summaries and chat.
import express from "express";
import { all, get, count } from "@vireo/db";
import type { ExperimentRow, FlagRow } from "@vireo/db";
import { bad, notFound, wrap } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { allows } from "../services/permissions.ts";
import type { ModuleId } from "../services/permissions.ts";
import { experimentResults, experimentSummaryRow } from "@vireo/engine";
import { generateIdeas, generateCopy, summarizeExperiment, chat } from "@vireo/ai";
import type { ChatContext } from "@vireo/ai";
import { idParam as id } from "../lib/http.ts";

export const router = express.Router();

router.post("/ai/ideas", wrap(async (req, res) => res.json(await generateIdeas(req.body || {}))));
router.post(
  "/ai/copy",
  wrap(async (req, res) => {
    if (!req.body?.text?.trim()) throw bad("Paste the copy you want variations of");
    res.json(await generateCopy(req.body));
  }),
);
router.post(
  "/ai/experiments/:id/summary",
  wrap(async (req, res) => {
    const e = get<ExperimentRow>("SELECT * FROM experiments WHERE id = ?", id(req));
    if (!e) throw notFound("Experiment");
    res.json(await summarizeExperiment(e, experimentResults(e)));
  }),
);
router.post(
  "/ai/chat",
  wrap(async (req, res) => {
    if (!req.body?.message?.trim()) throw bad("Message is required");
    // The assistant only knows about areas this person can open.
    const can = (id: ModuleId): boolean => allows(principalOf(res).permissions, id, "view");
    const exps = !can("experiments") ? [] : all<ExperimentRow>("SELECT * FROM experiments");
    const flags = !can("flags") ? [] : all<Pick<FlagRow, "key" | "name" | "environments">>("SELECT key, name, environments FROM flags");
    const context: ChatContext = {
      runningExperiments: exps.filter((e) => e.status === "running").map((e) => {
        const s = experimentSummaryRow(e);
        return { name: e.name, hypothesis: e.hypothesis, visitors: s.visitors, leader: s.leader?.status ?? null, bestUplift: s.bestUplift, bestConfidence: s.bestConfidence };
      }),
      concludedExperiments: exps.filter((e) => e.status === "concluded").map((e) => ({ name: e.name, winner: e.winner })),
      flags: flags.length,
      flagList: flags.map((f) => ({ key: f.key, production: f.environments?.production })),
      audiences: !can("audiences") ? [] : all<{ name: string }>("SELECT name FROM audiences").map((a) => a.name),
      publishedContent: !can("content") ? 0 : count("SELECT COUNT(*) n FROM content WHERE status='published'"),
    };
    res.json(await chat({ message: req.body.message, history: req.body.history, context }));
  }),
);
