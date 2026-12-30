import { useEffect, useState } from "react";
import { api, ago, errMsg, num, pct, signedPct } from "../api.ts";
import { Badge, CiBar, Empty, Field, Icon, Loading, Modal, PageHead, Spinner, useFetch, useToast } from "../ui.tsx";
import type { WarehouseMetric, WarehouseResult } from "../types.ts";

function Import({ onClose, onSaved }: { onClose: () => void; onSaved: (m: WarehouseMetric) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: "", kind: "value", source: "", csv: "" });
  const [file, setFile] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const m = await api.post<WarehouseMetric>("/warehouse/metrics", f);
      toast(`${num(m.rows)} rows imported`);
      onSaved(m);
    } catch (e) {
      toast(errMsg(e), "error");
      setBusy(false);
    }
  };
  return (
    <Modal title="Import a metric" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !f.name.trim() || !f.csv} onClick={() => void save()}>{busy ? <Spinner /> : "Import"}</button></>}>
      <Field label="Metric name" hint="Importing the same name again replaces its data."><input className="input" aria-label="Metric name" autoFocus placeholder="Margin after returns" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="What it measures"><select className="input" aria-label="What it measures" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="value">An amount per visitor, such as margin or revenue</option><option value="conversion">Whether it happened, such as a repeat order</option></select></Field>
      <Field label="Where the data comes from (optional)"><input className="input" aria-label="Source" placeholder="Finance export, Snowflake" value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })} /></Field>
      <Field label="CSV file" hint="Up to 200,000 rows. value is needed for amounts; date is optional.">
        <input className="input" aria-label="CSV file" type="file" accept=".csv,text/csv" onChange={(e) => { const x = e.target.files?.[0]; if (!x) return; if (x.size > 18 * 1024 * 1024) return toast("Use a file up to 18 MB", "error"); setFile(x.name); void x.text().then((csv) => setF((v) => ({ ...v, csv }))); }} />
      </Field>
      <pre className="code" style={{ margin: 0 }}>{file && f.csv ? f.csv.split("\n").slice(0, 4).join("\n") : "user_id,value,date\n4f0c1a7e,38.50,2026-12-20\n9b22e8d1,-12.00,2026-12-21"}</pre>
    </Modal>
  );
}

function Results({ experiment, metric }: { experiment: string; metric: number }) {
  const { data, error } = useFetch<WarehouseResult>(`/warehouse/results/${encodeURIComponent(experiment)}/${metric}`);
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  const { metric: m, variations } = data;
  const matched = variations.reduce((s, v) => s + v.matched, 0);
  const best = variations.slice(1).filter((v) => v.significant && (v.uplift ?? 0) > 0).sort((a, b) => (b.uplift ?? 0) - (a.uplift ?? 0))[0];
  const worse = variations.slice(1).filter((v) => v.significant && (v.uplift ?? 0) < 0);
  const verdict = !matched ? "None of this test's visitors are in the imported data. Check that user_id matches the visitor ids in the download." : best ? `${best.name} wins on ${m.name}: ${signedPct(best.uplift)} against ${variations[0]?.name}.` : worse.length ? `${worse.map((v) => v.name).join(" and ")} did worse than ${variations[0]?.name} on ${m.name}.` : `No clear difference on ${m.name} yet.`;
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <h3 style={{ marginBottom: 12 }}>{verdict}</h3>
      <table className="table">
        <thead><tr><th>Variation</th><th className="num">Visitors</th><th className="num">With data</th><th className="num">{m.kind === "value" ? "Average per visitor" : "Rate"}</th><th className="num">Change</th><th style={{ minWidth: 160 }}>95% range</th><th className="num">Confidence</th></tr></thead>
        <tbody>
          {variations.map((v, i) => (
            <tr key={v.key}><td><b>{v.name}</b>{i === 0 && <span className="small muted"> · control</span>}</td><td className="num">{num(v.visitors)}</td><td className="num">{num(v.matched)}</td><td className="num">{m.kind === "value" ? v.rate.toFixed(2) : pct(v.rate, 2)}</td><td className={`num ${v.significant ? ((v.uplift ?? 0) > 0 ? "pos" : "neg") : ""}`}>{i === 0 ? "–" : signedPct(v.uplift)}</td><td>{i > 0 && <CiBar low={v.ciLow} high={v.ciHigh} point={v.uplift} />}</td><td className="num">{i === 0 ? "–" : pct(v.confidence, 0)}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="small muted" style={{ marginBottom: 0 }}>Every visitor in the test counts; those without a row count as zero. Dated rows from before the visitor joined are left out.</p>
    </div>
  );
}

export default function Warehouse() {
  const toast = useToast();
  const metrics = useFetch<WarehouseMetric[]>("/warehouse/metrics");
  const tests = useFetch<{ key: string; name: string; status: string }[]>("/warehouse/experiments");
  const [test, setTest] = useState("");
  const [metric, setMetric] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    if (!test && tests.data?.[0]) setTest(tests.data[0].key);
  }, [tests.data, test]);
  useEffect(() => {
    if (metrics.data && !metrics.data.some((m) => m.id === metric)) setMetric(metrics.data[0]?.id ?? null);
  }, [metrics.data, metric]);
  const error = metrics.error ?? tests.error;
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!metrics.data || !tests.data) return <Loading />;
  return (
    <div className="page">
      <PageHead title="Warehouse analytics" sub="Judge your tests by your company's own numbers: margin, refunds, repeat orders.">
        <button className="needs-edit btn btn-dark" onClick={() => setImporting(true)}><Icon name="plus" /> Import a metric</button>
      </PageHead>
      <div className="card mb16">
        <div className="row wrap" style={{ alignItems: "flex-end" }}>
          <div className="grow" style={{ minWidth: 220 }}><Field label="Test"><select className="input" aria-label="Test" value={test} onChange={(e) => setTest(e.target.value)}>{tests.data.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</select></Field></div>
          <div className="grow" style={{ minWidth: 220 }}><Field label="Metric from your data"><select className="input" aria-label="Metric" value={metric ?? ""} onChange={(e) => setMetric(Number(e.target.value))}>{metrics.data.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field></div>
          {test && <a className="btn btn-ghost" style={{ marginBottom: 14 }} href={`/api/warehouse/visitors/${encodeURIComponent(test)}`} download><Icon name="download" size={16} /> Download visitors</a>}
        </div>
        <p className="small muted" style={{ margin: 0 }}>Download who saw which version, join it with your data in Snowflake, BigQuery or Excel, then import the result as a CSV.</p>
      </div>
      {!tests.data.length ? <div className="card"><Empty title="No tests with visitors yet">Start an experiment first.</Empty></div> : metric === null ? <div className="card"><Empty title="No metrics yet">Import a CSV with a user_id column to begin.</Empty></div> : test && <Results key={`${test}:${metric}`} experiment={test} metric={metric} />}
      {metrics.data.length > 0 && (
        <div className="card mt16" style={{ padding: 0, overflowX: "auto" }}>
          <table className="table">
            <thead><tr><th>Imported metric</th><th>Measures</th><th>Source</th><th className="num">Rows</th><th>Imported</th><th /></tr></thead>
            <tbody>
              {metrics.data.map((m) => <tr key={m.id}><td><b>{m.name}</b></td><td><Badge status="plain">{m.kind === "value" ? "Amount" : "Happened or not"}</Badge></td><td className="muted">{m.source || "–"}</td><td className="num">{num(m.rows)}</td><td className="muted">{ago(m.updated_at)}</td><td className="num"><button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${m.name}`} onClick={async () => { if (!confirm(`Delete "${m.name}" and its data?`)) return; try { await api.del(`/warehouse/metrics/${m.id}`); void metrics.reload(); } catch (e) { toast(errMsg(e), "error"); } }}><Icon name="trash" size={15} /></button></td></tr>)}
            </tbody>
          </table>
        </div>
      )}
      {importing && <Import onClose={() => setImporting(false)} onSaved={(m) => { setImporting(false); void metrics.reload().then(() => setMetric(m.id)); }} />}
    </div>
  );
}
