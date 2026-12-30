// Agent team tests. Run against a fresh, seeded temporary database using the
// offline playbooks, so they need no Claude credentials and cost nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.VIREO_DB = path.join(mkdtempSync(path.join(tmpdir(), "vireo-agents-")), "test.db");
const { seed } = await import("@vireo/engine/seed");
const { db } = await import("@vireo/db");
const { AGENTS } = await import("../src/agents/catalog.ts");
const { runAgent, runSweep, latestSweep } = await import("../src/agents/runner.ts");
const { TOOLS, sampleRatioCheck } = await import("../src/agents/tools.ts");
const count = (sql: string): number => (db.prepare(sql).get() as { n: number }).n;
seed();

test("every agent's tools exist", () => {
  for (const a of AGENTS) for (const t of a.tools) assert.ok(TOOLS[t], `${a.id} uses unknown tool ${t}`);
});

test("every agent runs offline and returns a report", async () => {
  for (const a of AGENTS) {
    const r = await runAgent(a.id, a.starters[0], { useAI: false, allowWrites: false });
    assert.equal(r.source, "offline");
    assert.ok(r.report.summary.length > 10, `${a.id} summary`);
    assert.ok(Array.isArray(r.report.findings), `${a.id} findings`);
    assert.equal(r.actions.length, 0, `${a.id} created items with writes disabled`);
  }
});

test("designer creates a draft experiment when allowed", async () => {
  const before = count("SELECT COUNT(*) n FROM experiments");
  const r = await runAgent("experiment_designer", "Design a checkout test to lift purchases", { useAI: false, allowWrites: true });
  const action = r.actions[0];
  assert.equal(action?.type, "experiment");
  const e = db.prepare("SELECT status FROM experiments WHERE id = ?").get(action!.id) as { status: string };
  assert.equal(e.status, "draft");
  assert.equal(count("SELECT COUNT(*) n FROM experiments"), before + 1);
});

test("copilot delegates to specialists", async () => {
  const r = await runAgent("copilot", "Audit my feature flags", { useAI: false, allowWrites: false });
  assert.ok(r.steps.some((s) => s.kind === "delegate" && s.agent === "release_guardian"));
});

test("sample ratio mismatch is detected", () => {
  const exp = { key: "srm_test", variations: [{ key: "a", weight: 50 }, { key: "b", weight: 50 }] };
  const ins = db.prepare("INSERT INTO events (user_id, type, name, experiment_key, variation_key) VALUES (?, 'impression', 'impression', 'srm_test', ?)");
  for (let i = 0; i < 1000; i++) ins.run(`u${i}`, i < 600 ? "a" : "b");
  assert.equal(sampleRatioCheck(exp).mismatch, true);
  const ok = { key: "srm_ok", variations: exp.variations };
  const ins2 = db.prepare("INSERT INTO events (user_id, type, name, experiment_key, variation_key) VALUES (?, 'impression', 'impression', 'srm_ok', ?)");
  for (let i = 0; i < 1000; i++) ins2.run(`v${i}`, i % 2 ? "a" : "b");
  assert.equal(sampleRatioCheck(ok).mismatch, false);
});

test("health sweep runs every monitor", async () => {
  await runSweep({ useAI: false });
  const s = latestSweep();
  assert.equal(s?.runs.length, AGENTS.filter((a) => a.monitor).length);
});
