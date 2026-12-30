// Warehouse analytics: judge experiments by the company's own numbers. Data comes in as a CSV
// export with a user_id column; the visitors of each test can be downloaded to join the other way.
import express from "express";
import { all, get, logActivity, run, tx, db } from "@vireo/db";
import type { ExperimentRow, WarehouseMetricRow } from "@vireo/db";
import { warehouseResults } from "@vireo/engine";
import { bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { parseCsv } from "../lib/csv.ts";

export const router = express.Router();
const MAX_ROWS = 200_000;

const metrics = (where = "1=1", ...params: (string | number)[]) =>
  all<WarehouseMetricRow & { rows: number; users: number }>(`SELECT m.*, COUNT(r.user_id) AS rows, COUNT(DISTINCT r.user_id) AS users FROM warehouse_metrics m LEFT JOIN warehouse_rows r ON r.metric_id = m.id WHERE ${where} GROUP BY m.id ORDER BY m.name`, ...params);

/** ISO time for a cell. A date without a time counts until the end of that day. */
function when(cell: string, line: number): string | null {
  if (!cell) return null;
  const t = new Date(/^\d{4}-\d{2}-\d{2}$/.test(cell) ? `${cell}T23:59:59.999Z` : cell);
  if (!/^\d{4}-\d{2}-\d{2}/.test(cell) || Number.isNaN(t.getTime())) throw bad(`Line ${line}: "${cell.slice(0, 40)}" is not a date like 2026-01-31`);
  return t.toISOString();
}

router.get("/warehouse/metrics", (req, res) => res.json(metrics()));

/** Import a CSV. A metric with the same name is replaced, so re-importing a fresh export is safe. */
router.post(
  "/warehouse/metrics",
  wrap((req, res) => {
    const b: Body = req.body ?? {};
    const name = String(b.name ?? "").trim().slice(0, 80);
    const { kind } = b;
    if (!name) throw bad("Name the metric, for example Margin");
    if (kind !== "conversion" && kind !== "value") throw bad("Choose what the metric measures");
    const [head, ...rows] = parseCsv(String(b.csv ?? ""));
    if (!head) throw bad("The file is empty");
    const cols = head.map((h) => h.trim().toLowerCase());
    const col = { user: cols.indexOf("user_id"), value: cols.indexOf("value"), date: cols.indexOf("date") };
    if (col.user < 0) throw bad("The first line needs a user_id column");
    if (kind === "value" && col.value < 0) throw bad("An amount metric needs a value column");
    if (rows.length > MAX_ROWS) throw bad(`Import up to ${MAX_ROWS.toLocaleString("en")} rows at a time`);
    const clean = rows.map((r, i) => {
      const line = i + 2;
      const user = (r[col.user] ?? "").trim();
      if (!user || user.length > 128) throw bad(`Line ${line}: user_id is missing or too long`);
      const cell = col.value < 0 ? "1" : (r[col.value] ?? "").trim();
      const value = kind === "conversion" ? 1 : cell === "" ? NaN : Number(cell);
      if (!Number.isFinite(value)) throw bad(`Line ${line}: "${cell.slice(0, 40)}" is not a number`);
      return { user, value, ts: col.date < 0 ? null : when((r[col.date] ?? "").trim(), line) };
    });
    if (!clean.length) throw bad("The file has no rows");
    const id = tx(() => {
      run("DELETE FROM warehouse_metrics WHERE name = ?", name);
      const id = run("INSERT INTO warehouse_metrics (name, kind, source) VALUES (?,?,?)", name, kind, String(b.source ?? "").trim().slice(0, 120)).lastInsertRowid;
      const ins = db.prepare("INSERT INTO warehouse_rows (metric_id, user_id, ts, value) VALUES (?,?,?,?)");
      for (const r of clean) ins.run(id, r.user, r.ts, r.value);
      return Number(id);
    });
    logActivity("warehouse", `Warehouse metric "${name}" imported: ${clean.length.toLocaleString("en")} rows`);
    res.status(201).json(metrics("m.id = ?", id)[0]);
  }),
);
router.delete(
  "/warehouse/metrics/:id",
  wrap((req, res) => {
    const m = get<WarehouseMetricRow>("SELECT * FROM warehouse_metrics WHERE id = ?", idParam(req));
    if (!m) throw notFound("Metric");
    run("DELETE FROM warehouse_metrics WHERE id = ?", m.id);
    logActivity("warehouse", `Warehouse metric "${m.name}" deleted`);
    res.status(204).end();
  }),
);

const experiment = (key: unknown): ExperimentRow => {
  const e = get<ExperimentRow>("SELECT * FROM experiments WHERE key = ?", String(key ?? ""));
  if (!e) throw notFound("Experiment");
  return e;
};
/** Tests that have visitors, for the picker. */
router.get("/warehouse/experiments", (req, res) => res.json(all("SELECT key, name, status FROM experiments WHERE status != 'draft' ORDER BY id")));
router.get(
  "/warehouse/results/:key/:id",
  wrap((req, res) => {
    const m = metrics("m.id = ?", idParam(req))[0];
    if (!m) throw notFound("Metric");
    res.json({ metric: m, variations: warehouseResults(experiment(req.params.key), m) });
  }),
);
/** Who saw what, to join with orders or margin inside the company's own warehouse. */
router.get(
  "/warehouse/visitors/:key",
  wrap((req, res) => {
    const e = experiment(req.params.key);
    const rows = all<{ user_id: string; variation_key: string; t: string }>("SELECT user_id, variation_key, MIN(ts) t FROM events WHERE experiment_key = ? AND type = 'impression' GROUP BY user_id ORDER BY t", e.key);
    // Visitor ids come from browsers: quote them, and stop spreadsheets from running them as formulas.
    const cell = (s: string): string => `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
    res.type("text/csv").attachment(`${e.key}-visitors.csv`).send(["user_id,variation,first_seen", ...rows.map((r) => `${cell(r.user_id)},${cell(r.variation_key)},${r.t}`)].join("\n"));
  }),
);
