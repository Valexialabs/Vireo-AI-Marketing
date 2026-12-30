// Audiences: reusable visitor segments.
import express from "express";
import { all, get, run, logActivity } from "@vireo/db";
import { bad, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import type { Condition, Operator } from "@vireo/core";
import { OPERATORS } from "@vireo/core";
import { idParam as id } from "../lib/http.ts";

export const router = express.Router();

function validateAudience(b: Body) {
  if (!b.name?.trim()) throw bad("Audience name is required");
  const conditions: Condition[] = (Array.isArray(b.conditions) ? (b.conditions as Body[]) : []).map((c) => {
    if (!c.attribute?.trim()) throw bad("Every condition needs an attribute");
    if (!(OPERATORS as readonly string[]).includes(c.operator)) throw bad(`Unknown operator: ${c.operator}`);
    return { attribute: String(c.attribute).trim(), operator: c.operator as Operator, value: c.value ?? "" };
  });
  return { name: String(b.name).trim(), description: String(b.description || ""), match: b.match === "any" ? "any" : "all", conditions };
}

router.get("/audiences", (req, res) => res.json(all("SELECT * FROM audiences ORDER BY name")));
router.get("/audiences/operators", (req, res) => res.json(OPERATORS));
router.post(
  "/audiences",
  wrap((req, res) => {
    const a = validateAudience(req.body);
    const r = run("INSERT INTO audiences (name, description, match, conditions) VALUES (?,?,?,?)", a.name, a.description, a.match, JSON.stringify(a.conditions));
    logActivity("audience", `Audience "${a.name}" created`);
    res.status(201).json(get("SELECT * FROM audiences WHERE id = ?", r.lastInsertRowid));
  }),
);
router.put(
  "/audiences/:id",
  wrap((req, res) => {
    if (!get("SELECT id FROM audiences WHERE id = ?", id(req))) throw notFound("Audience");
    const a = validateAudience(req.body);
    run("UPDATE audiences SET name=?, description=?, match=?, conditions=? WHERE id=?", a.name, a.description, a.match, JSON.stringify(a.conditions), id(req));
    res.json(get("SELECT * FROM audiences WHERE id = ?", id(req)));
  }),
);
router.delete(
  "/audiences/:id",
  wrap((req, res) => {
    run("DELETE FROM audiences WHERE id = ?", id(req));
    res.status(204).end();
  }),
);
