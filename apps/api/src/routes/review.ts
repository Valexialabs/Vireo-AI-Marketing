// Review queue for agent-created drafts.
import express from "express";
import type { Response } from "express";
import { HttpError, wrap } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { ITEM_MODULE, allows } from "../services/permissions.ts";
import { pendingItems, recentDecisions, decide } from "../services/review.ts";

export const router = express.Router();
/** People only see drafts from areas they can open, and need edit access there to decide. */
const moduleOf = (type: string) => (Object.hasOwn(ITEM_MODULE, type) ? ITEM_MODULE[type as keyof typeof ITEM_MODULE] : undefined);
const canDo = (res: Response, type: string, level: "view" | "edit"): boolean => {
  const m = moduleOf(type);
  return !!m && allows(principalOf(res).permissions, m, level);
};
router.get("/review", (req, res) => res.json({ pending: pendingItems().filter((i) => canDo(res, i.type, "view")).map((i) => ({ ...i, canDecide: canDo(res, i.type, "edit") })), recent: recentDecisions().filter((d) => canDo(res, d.item_type, "view")) }));
router.get("/review/count", (req, res) => res.json({ count: allows(principalOf(res).permissions, "review", "view") ? pendingItems().filter((i) => canDo(res, i.type, "view")).length : 0 }));
router.post("/review/:type/:id/:decision", wrap((req, res) => {
  const { type, id, decision } = req.params;
  if (moduleOf(type!) && !canDo(res, type!, "edit")) throw new HttpError(403, `You need edit access to ${moduleOf(type!)} to decide on this ${type}.`);
  res.json(decide(type, id, decision, req.body?.note));
}));
