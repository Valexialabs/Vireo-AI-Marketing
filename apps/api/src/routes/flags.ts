// Feature flags: CRUD, toggles and evaluation.
import express from "express";
import { all, get, run, logActivity } from "@vireo/db";
import type { Env, FlagEnvironment, FlagRow } from "@vireo/db";
import { bad, notFound, wrap, KEY_RE, ENVS, isEnv, slugify, audienceMap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { decideFlag, flagImpact } from "@vireo/engine";
import { staleReason } from "../services/experimentation.ts";
import { percent } from "../lib/http.ts";
import { idParam as id } from "../lib/http.ts";

export const router = express.Router();

function validateFlag(b: Body, existing?: FlagRow) {
  const name = b.name?.trim() || existing?.name;
  if (!name) throw bad("Flag name is required");
  const key = existing ? existing.key : (b.key?.trim() || slugify(name));
  if (!KEY_RE.test(key)) throw bad("Key must be 2-64 lowercase letters, numbers, - or _");
  const variables = (b.variables ?? existing?.variables ?? []).map((v: Body) => {
    if (!v.key) throw bad("Every variable needs a key");
    const type = ["string", "number", "boolean", "json"].includes(v.type) ? v.type : "string";
    let def = v.default;
    if (type === "number") def = Number(def) || 0;
    if (type === "boolean") def = def === true || def === "true";
    return { key: slugify(v.key), type, default: def };
  });
  const envIn: Body = b.environments ?? existing?.environments ?? {};
  const environments: Partial<Record<Env, FlagEnvironment>> = {};
  for (const env of ENVS) {
    const c = envIn[env] || {};
    environments[env] = {
      enabled: !!c.enabled,
      rollout: Math.min(100, Math.max(0, Number(c.rollout ?? 100))),
      rules: (c.rules || []).map((r: Body, i: number) => ({
        id: r.id || `r${Date.now().toString(36)}${i}`,
        audience_id: r.audience_id ? Number(r.audience_id) : null,
        rollout: Math.min(100, Math.max(0, Number(r.rollout ?? 100))),
        enabled: r.enabled !== false,
        variables: r.variables || {},
      })),
    };
  }
  const schedule = ((b.schedule ?? existing?.schedule ?? []) as Body[]).map((s) => {
    const at = new Date(s?.at);
    if (Number.isNaN(at.getTime())) throw bad("Every planned step needs a date and time");
    return { at: at.toISOString(), rollout: percent(s.rollout, 100) };
  }).sort((x, y) => x.at.localeCompare(y.at));
  if (schedule.length > 20) throw bad("A rollout plan can have up to 20 steps");
  const g: Body | null = b.guardrail === undefined ? (existing?.guardrail ?? null) : b.guardrail;
  const guardrail = g && slugify(g.event) ? { event: slugify(g.event), max_drop: percent(g.max_drop, 5, 1) } : null;
  const owner = String(b.owner ?? existing?.owner ?? "").trim().slice(0, 80);
  return { key, name, description: b.description ?? existing?.description ?? "", variables, environments, owner, schedule: JSON.stringify(schedule), guardrail: JSON.stringify(guardrail) };
}

router.get("/flags", (req, res) => res.json(all<FlagRow>("SELECT * FROM flags ORDER BY archived, updated_at DESC").map((f) => ({ ...f, stale: staleReason(f) }))));
router.get(
  "/flags/:id",
  wrap((req, res) => {
    const f = get<FlagRow>("SELECT * FROM flags WHERE id = ?", id(req));
    if (!f) throw notFound("Flag");
    res.json(f);
  }),
);
router.post(
  "/flags",
  wrap((req, res) => {
    const f = validateFlag(req.body);
    if (get("SELECT id FROM flags WHERE key = ?", f.key)) throw bad(`A flag with key "${f.key}" already exists`);
    const r = run("INSERT INTO flags (key, name, description, variables, environments, owner, schedule, guardrail) VALUES (?,?,?,?,?,?,?,?)", f.key, f.name, f.description, JSON.stringify(f.variables), JSON.stringify(f.environments), f.owner, f.schedule, f.guardrail);
    logActivity("flag", `Flag "${f.name}" created`);
    res.status(201).json(get<FlagRow>("SELECT * FROM flags WHERE id = ?", r.lastInsertRowid));
  }),
);
router.put(
  "/flags/:id",
  wrap((req, res) => {
    const existing = get<FlagRow>("SELECT * FROM flags WHERE id = ?", id(req));
    if (!existing) throw notFound("Flag");
    const f = validateFlag(req.body, existing);
    run("UPDATE flags SET name=?, description=?, variables=?, environments=?, owner=?, schedule=?, guardrail=?, updated_at=datetime('now') WHERE id=?", f.name, f.description, JSON.stringify(f.variables), JSON.stringify(f.environments), f.owner, f.schedule, f.guardrail, existing.id);
    logActivity("flag", `Flag "${f.name}" updated`);
    res.json(get<FlagRow>("SELECT * FROM flags WHERE id = ?", existing.id));
  }),
);
router.post(
  "/flags/:id/toggle",
  wrap((req, res) => {
    const f = get<FlagRow>("SELECT * FROM flags WHERE id = ?", id(req));
    if (!f) throw notFound("Flag");
    const env: Env = isEnv(req.body.env) ? req.body.env : "production";
    const envs = f.environments;
    envs[env] = { ...(envs[env] || { rollout: 100, rules: [] }), enabled: !envs[env]?.enabled };
    run("UPDATE flags SET environments=?, updated_at=datetime('now') WHERE id=?", JSON.stringify(envs), f.id);
    logActivity("flag", `Flag "${f.name}" turned ${envs[env].enabled ? "ON" : "OFF"} in ${env}`);
    res.json(get<FlagRow>("SELECT * FROM flags WHERE id = ?", f.id));
  }),
);
/** An archived flag answers "off" everywhere and leaves the list, but keeps its history. */
router.post(
  "/flags/:id/archive",
  wrap((req, res) => {
    const f = get<FlagRow>("SELECT * FROM flags WHERE id = ?", id(req));
    if (!f) throw notFound("Flag");
    const archived = req.body?.archived !== false;
    run("UPDATE flags SET archived=?, updated_at=datetime('now') WHERE id=?", archived ? 1 : 0, f.id);
    logActivity("flag", `Flag "${f.name}" ${archived ? "archived" : "brought back"}`);
    res.json(get<FlagRow>("SELECT * FROM flags WHERE id = ?", f.id));
  }),
);
router.post(
  "/flags/:id/evaluate",
  wrap((req, res) => {
    const f = get<FlagRow>("SELECT * FROM flags WHERE id = ?", id(req));
    if (!f) throw notFound("Flag");
    const env: Env = isEnv(req.body.env) ? req.body.env : "production";
    res.json(decideFlag(f, env, String(req.body.userId || "anonymous"), req.body.attributes || {}, audienceMap()));
  }),
);
router.get(
  "/flags/:id/impact",
  wrap((req, res) => {
    const f = get<FlagRow>("SELECT * FROM flags WHERE id = ?", id(req));
    if (!f) throw notFound("Flag");
    res.json(flagImpact(f.key));
  }),
);
router.delete(
  "/flags/:id",
  wrap((req, res) => {
    const f = get<FlagRow>("SELECT * FROM flags WHERE id = ?", id(req));
    if (f) {
      run("DELETE FROM flags WHERE id = ?", f.id);
      run("DELETE FROM flag_exposures WHERE flag_key = ?", f.key);
      logActivity("flag", `Flag "${f.name}" deleted`);
    }
    res.status(204).end();
  }),
);
