// Review queue: everything the agents created, waiting for a person to approve
// (start / publish / keep) or reject (delete). Nothing an agent makes goes live
// until it is approved here or in its own page.
import { all, get, run, tx, logActivity } from "@vireo/db";
import type { AudienceRow, CampaignRow, ContentRow, ExperimentRow, FlagRow, PlanItemRow, ReviewDecisionRow, Row } from "@vireo/db";
import type { AgentAction } from "@vireo/ai";
import { HttpError } from "../lib/http.ts";

export type ReviewType = "experiment" | "flag" | "content" | "campaign" | "audience" | "plan";
export type Decision = "approve" | "reject";

const TABLE: Record<ReviewType, string> = { experiment: "experiments", flag: "flags", content: "content", campaign: "campaigns", audience: "audiences", plan: "plan_items" };
const APPROVE_LABEL: Record<ReviewType, string> = { experiment: "Start experiment", content: "Publish", campaign: "Start campaign", flag: "Keep flag", audience: "Keep audience", plan: "Keep in plan" };
const isReviewType = (t: unknown): t is ReviewType => typeof t === "string" && Object.hasOwn(TABLE, t);

export interface ItemSummary {
  title: string;
  status: string;
  detail: string | undefined;
  meta: string;
  link: string;
  pending: boolean;
}

export interface PendingItem extends ItemSummary {
  type: ReviewType;
  id: number;
  approveLabel: string;
  runId: number;
  agentId: string;
  task: string;
  createdAt: string;
}

function describe(type: ReviewType, row: Row): ItemSummary {
  switch (type) {
    case "experiment": {
      const item = row as ExperimentRow;
      return { title: item.name, status: item.status, detail: item.hypothesis, meta: `${item.variations.length} variations · ${item.metrics.map((m) => m.event).join(", ")} · ${item.page_url || "any page"}`, link: `/app/experiments/${item.id}`, pending: item.status === "draft" };
    }
    case "content": {
      const item = row as ContentRow;
      const headline = item.fields?.headline;
      return { title: item.title, status: item.status, detail: typeof headline === "string" ? headline : undefined, meta: `${item.type} · /${item.slug}`, link: "/app/content", pending: item.status === "draft" };
    }
    case "campaign": {
      const item = row as CampaignRow;
      return { title: item.name, status: item.status, detail: `${item.experiences.length} experience(s)`, meta: item.key, link: "/app/personalization", pending: item.status === "draft" };
    }
    case "flag": {
      const item = row as FlagRow;
      return { title: item.name, status: item.environments?.production?.enabled ? "on" : "off", detail: item.description, meta: item.key, link: "/app/flags", pending: true };
    }
    case "audience": {
      const item = row as AudienceRow;
      return { title: item.name, status: "new", detail: item.description, meta: item.conditions.map((c) => `${c.attribute} ${c.operator} ${c.value}`).join(item.match === "any" ? " OR " : " AND "), link: "/app/audiences", pending: true };
    }
    case "plan": {
      const item = row as PlanItemRow;
      return { title: item.title, status: item.stage, detail: item.brief, meta: [item.type, item.channel, item.due_date && `due ${item.due_date}`].filter(Boolean).join(" · "), link: "/app/planner", pending: item.stage === "idea" };
    }
  }
}

interface RunRow {
  id: number;
  agent_id: string;
  task: string;
  actions: AgentAction[];
  created_at: string;
}

/** Agent-created items still waiting for a decision. */
export function pendingItems(): PendingItem[] {
  const decided = new Set(all<Pick<ReviewDecisionRow, "item_type" | "item_id">>("SELECT item_type, item_id FROM review_decisions").map((d) => `${d.item_type}:${d.item_id}`));
  const seen = new Set<string>();
  const out: PendingItem[] = [];
  for (const r of all<RunRow>("SELECT id, agent_id, task, actions, created_at FROM agent_runs WHERE actions != '[]' ORDER BY id DESC LIMIT 500")) {
    for (const a of r.actions) {
      const key = `${a.type}:${a.id}`;
      if (seen.has(key) || decided.has(key) || !isReviewType(a.type)) continue;
      seen.add(key);
      const item = get(`SELECT * FROM ${TABLE[a.type]} WHERE id = ?`, a.id);
      if (!item) continue;
      const d = describe(a.type, item);
      if (!d.pending) continue;
      out.push({ type: a.type, id: a.id, ...d, approveLabel: APPROVE_LABEL[a.type], runId: r.id, agentId: r.agent_id, task: r.task, createdAt: r.created_at });
    }
  }
  return out;
}

export function recentDecisions(limit = 20): ReviewDecisionRow[] {
  return all<ReviewDecisionRow>("SELECT * FROM review_decisions ORDER BY id DESC LIMIT ?", limit);
}

export interface DecisionResult {
  ok: true;
  type: ReviewType;
  id: number;
  decision: Decision;
}

export function decide(type: unknown, id: unknown, decision: unknown, note = ""): DecisionResult {
  if (!isReviewType(type)) throw new HttpError(400, "Unknown item type");
  if (decision !== "approve" && decision !== "reject") throw new HttpError(400, "Decision must be approve or reject");
  const item = get(`SELECT * FROM ${TABLE[type]} WHERE id = ?`, Number(id));
  if (!item) throw new HttpError(404, "Item not found");
  const name: string = item.name || item.title;
  tx(() => {
    if (decision === "approve") {
      if (type === "experiment" && item.status === "draft") run("UPDATE experiments SET status='running', started_at=COALESCE(started_at, datetime('now')) WHERE id=?", item.id);
      if (type === "content" && item.status === "draft") run("UPDATE content SET status='published', publish_at=NULL, updated_at=datetime('now') WHERE id=?", item.id);
      if (type === "campaign" && item.status === "draft") run("UPDATE campaigns SET status='running' WHERE id=?", item.id);
    } else {
      if (type === "experiment") run("DELETE FROM events WHERE experiment_key = ?", item.key);
      run(`DELETE FROM ${TABLE[type]} WHERE id = ?`, item.id);
    }
    run(
      "INSERT INTO review_decisions (item_type, item_id, decision, note) VALUES (?,?,?,?) ON CONFLICT(item_type, item_id) DO UPDATE SET decision=excluded.decision, note=excluded.note, decided_at=excluded.decided_at",
      type, item.id, decision, `${name}${note ? ` - ${note}` : ""}`,
    );
  });
  const approved: Partial<Record<ReviewType, string>> = { experiment: "approved and started", content: "approved and published", campaign: "approved and started" };
  const verb = decision === "approve" ? approved[type] || "approved" : "rejected and deleted";
  logActivity("review", `Agent draft ${type} "${name}" ${verb}`, { type, id: item.id, decision, name });
  return { ok: true, type, id: item.id, decision };
}
