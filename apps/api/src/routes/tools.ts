// Utility tools: AI-readiness scan and sample-size calculator.
import express from "express";
import { logActivity } from "@vireo/db";
import { bad, wrap } from "../lib/http.ts";
import { sampleSize } from "@vireo/core";
import { auditUrl } from "@vireo/ai";

export const router = express.Router();

router.post(
  "/agent-readiness",
  wrap(async (req, res) => {
    if (!req.body?.url?.trim()) throw bad("Enter a URL to scan");
    try {
      const report = await auditUrl(req.body.url);
      logActivity("agent", `Agent readiness scan: ${report.url} scored ${report.score}`);
      res.json(report);
    } catch (e) {
      throw bad(e instanceof Error ? e.message : String(e));
    }
  }),
);
router.post("/tools/sample-size", (req, res) => {
  const n = sampleSize(Number(req.body.baselineRate), Number(req.body.mde), Number(req.body.alpha) || 0.05, Number(req.body.power) || 0.8);
  res.json({ perVariation: n });
});
