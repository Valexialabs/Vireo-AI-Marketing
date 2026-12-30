// HTTP API for the agent team, mounted at /api/agents.
import express from "express";
import { publicAgents, AGENT_MAP, runAgent, listRuns, getRun, runSweep, latestSweep, agentUsageToday } from "@vireo/ai";
import { rateLimit } from "../middleware/rateLimit.ts";

import { wrap, queryString } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { missingForDrafts } from "../services/permissions.ts";

export const router = express.Router();
// Agent runs can call Claude (billed), so they get a tighter limit than the rest of the API.
const runLimit = rateLimit({ windowMs: 60_000, max: 20, name: "agent runs" });

router.get("/", (req, res) => res.json({ agents: publicAgents(), usage: agentUsageToday() }));

router.get("/runs", (req, res) => res.json(listRuns({ agent: queryString(req.query.agent), limit: queryString(req.query.limit) })));
router.get("/runs/:id", (req, res) => {
  const r = getRun(req.params.id);
  if (!r) return res.status(404).json({ error: "Run not found" });
  res.json(r);
});

router.get("/sweep/latest", (req, res) => res.json(latestSweep()));
router.post("/sweep", runLimit, wrap(async (req, res) => res.json(await runSweep({ useAI: req.body?.useAI !== false, trigger: "manual" }))));

router.post(
  "/:id/run",
  runLimit,
  wrap(async (req, res) => {
    if (!AGENT_MAP.has(req.params.id)) return res.status(404).json({ error: "Unknown agent" });
    const { task, allowWrites = true, useAI = true } = req.body || {};
    const missing = allowWrites === false ? [] : missingForDrafts(req.params.id, principalOf(res).permissions);
    const result = await runAgent(req.params.id, task, { allowWrites: allowWrites !== false && !missing.length, useAI: useAI !== false });
    if (missing.length) result.note = `${result.note ? `${result.note} ` : ""}Drafts were off for this run: you need edit access to ${missing.join(", ")}.`;
    res.json(result);
  }),
);

