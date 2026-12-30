// Scheduled agent runs.
import express from "express";
import type { Response } from "express";
import { wrap, idParam, HttpError } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { missingForDrafts } from "../services/permissions.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { CADENCES, getAutomation, listAutomations, createAutomation, updateAutomation, deleteAutomation, runAutomation } from "../services/automations.ts";

export const router = express.Router();
const runLimit = rateLimit({ windowMs: 60_000, max: 10, name: "manual automation runs" });

/** An automation that writes drafts may only be saved by someone who could create those drafts. */
function checkDrafts(res: Response, body: Record<string, unknown>, id?: number): void {
  const merged = { ...(id === undefined ? {} : getAutomation(id)), ...body };
  const missing = merged.allow_writes ? missingForDrafts(String(merged.agent_id), principalOf(res).permissions) : [];
  if (missing.length) throw new HttpError(403, `This automation creates drafts. You need edit access to ${missing.join(", ")}, or turn off "Allow creating drafts".`);
}

router.get("/automations", (req, res) => res.json({ cadences: Object.entries(CADENCES).map(([id, c]) => ({ id, label: c.label })), automations: listAutomations() }));
router.post("/automations", wrap((req, res) => {
  checkDrafts(res, req.body || {});
  res.status(201).json(createAutomation(req.body || {}));
}));
router.put("/automations/:id", wrap((req, res) => {
  checkDrafts(res, req.body || {}, idParam(req));
  res.json(updateAutomation(idParam(req), req.body || {}));
}));
router.post("/automations/:id/run", runLimit, wrap(async (req, res) => res.json(await runAutomation(idParam(req), "automation"))));
router.delete("/automations/:id", (req, res) => {
  deleteAutomation(idParam(req));
  res.status(204).end();
});
