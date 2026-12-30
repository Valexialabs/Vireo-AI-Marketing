// Agent experience: which AI assistants read the site, the guide they get (llms.txt),
// and what they may do on it (WebMCP actions).
import express from "express";
import { all, get, logActivity, run, setSetting } from "@vireo/db";
import type { SiteActionRow } from "@vireo/db";
import { bad, idParam, notFound, percent, safeLink, slugify, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { botReport, draftLlms, importLog } from "../services/bots.ts";

export const router = express.Router();

const actions = () => all<SiteActionRow>("SELECT * FROM site_actions ORDER BY id").map((a) => ({ ...a, enabled: !!a.enabled }));
router.get("/agentx", (req, res) => res.json({ ...botReport(percent(req.query.days, 30, 1, 365)), actions: actions() }));
router.post(
  "/agentx/import",
  wrap((req, res) => {
    if (typeof req.body?.text !== "string" || !req.body.text.trim()) throw bad("Choose a log file");
    const r = importLog(req.body.text);
    if (r.visits) logActivity("agent", `${r.visits} AI visits loaded from a server log`);
    res.json(r);
  }),
);
router.post("/agentx/llms/draft", wrap((req, res) => res.json({ text: draftLlms() })));
router.put(
  "/agentx/llms",
  wrap((req, res) => {
    const text = String(req.body?.text ?? "").trim().slice(0, 100_000);
    if (text && !text.startsWith("# ")) throw bad("The first line must be a title that starts with #");
    setSetting("llms_txt", text);
    logActivity("agent", "llms.txt saved");
    res.json({ text });
  }),
);

function validate(b: Body, old?: SiteActionRow) {
  const key = old?.key ?? slugify(b.key);
  const description = String(b.description ?? old?.description ?? "").trim().slice(0, 400);
  const kind: SiteActionRow["kind"] = b.kind ?? old?.kind;
  let target = String(b.target ?? old?.target ?? "").trim().slice(0, 500);
  if (key.length < 2) throw bad("Give the action a short name, like open_returns");
  if (!description) throw bad("Tell the assistant what the action does");
  if (!["open", "click", "search_products"].includes(kind)) throw bad("Pick what the action does");
  if (kind === "open" && !safeLink(target)) throw bad("The page must start with https:// or /");
  if (kind === "click" && !target) throw bad("Name the button to press, for example #add-to-cart");
  if (kind === "search_products") target = "";
  return [key, description, kind, target, (b.enabled ?? (old ? !!old.enabled : true)) ? 1 : 0] as const;
}
router.post(
  "/agentx/actions",
  wrap((req, res) => {
    const a = validate(req.body ?? {});
    if (get("SELECT id FROM site_actions WHERE key = ?", a[0])) throw bad(`There is already an action called ${a[0]}`);
    run("INSERT INTO site_actions (key, description, kind, target, enabled) VALUES (?,?,?,?,?)", ...a);
    logActivity("agent", `Site action "${a[0]}" added`);
    res.status(201).json(actions());
  }),
);
router.put(
  "/agentx/actions/:id",
  wrap((req, res) => {
    const old = get<SiteActionRow>("SELECT * FROM site_actions WHERE id = ?", idParam(req));
    if (!old) throw notFound("Action");
    run("UPDATE site_actions SET key=?, description=?, kind=?, target=?, enabled=? WHERE id=?", ...validate(req.body ?? {}, old), old.id);
    res.json(actions());
  }),
);
router.delete(
  "/agentx/actions/:id",
  wrap((req, res) => {
    run("DELETE FROM site_actions WHERE id = ?", idParam(req));
    res.json(actions());
  }),
);
