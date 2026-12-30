// Public website help chat (no sign-in). Sees no workspace data.
import express from "express";
import { supportChat, SUPPORT_STARTERS } from "@vireo/ai";
import { setting } from "../services/settings.ts";
import { bad, wrap } from "../lib/http.ts";

export const router = express.Router();

// Claude answers are capped per day so a public chat can't run up a bill.
// After the cap the chat keeps working with built-in answers.
let day = "";
let claudeToday = 0;
function takeClaudeSlot(): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    claudeToday = 0;
  }
  if (!setting("supportChatAI") || claudeToday >= setting("supportDailyLimit")) return false;
  claudeToday++;
  return true;
}

router.get("/config", (req, res) => res.json({ enabled: setting("supportChat"), starters: SUPPORT_STARTERS }));

router.post(
  "/chat",
  wrap(async (req, res) => {
    if (!setting("supportChat")) {
      res.status(404).json({ error: "The help chat is turned off" });
      return;
    }
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    if (!message) throw bad("Type a question first");
    if (message.length > 500) throw bad("Please keep your question under 500 characters");
    res.json(await supportChat({ message, history: req.body.history, useClaude: takeClaudeSlot() }));
  }),
);
