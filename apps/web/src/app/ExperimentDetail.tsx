import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, num, pct, signedPct, money, errMsg } from "../api.ts";
import type { Ai, ExperimentDetail as Detail, ExperimentStatus, MoneyResult, ResultSummary, SegmentResults, SimulationResult } from "../types.ts";
import { useFetch, Loading, Badge, Icon, LineChart, CiBar, Modal, Field, Spinner, SERIES, useToast, Stat } from "../ui.tsx";
import { useAuth } from "./AuthGate.tsx";
import { ExperimentForm, MODES } from "./Experiments.tsx";

const VERDICT: Record<ResultSummary["verdict"], string> = { ship_variation: "Ship the variation", keep_control: "Keep the control", keep_running: "Keep running", inconclusive: "Inconclusive" };

function AiSummary({ id }: { id: number }) {
  const [state, setState] = useState<(ResultSummary & Ai) | null>(null);
  const [loading, setLoading] = useState(false);
  const toast = useToast();
  async function run() {
    setLoading(true);
    try {
      setState(await api.post<ResultSummary & Ai>(`/ai/experiments/${id}/summary`));
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="ai-panel">
      <div className="row">
        <h3><Icon name="sparkle" size={16} /> Vireo Agent readout</h3>
        <button className="btn btn-lime btn-sm right" onClick={run} disabled={loading}>{loading ? <><Spinner /> Thinking…</> : state ? "Refresh" : "Summarize with AI"}</button>
      </div>
      {!state && !loading && <p className="muted" style={{ marginBottom: 0 }}>Get a plain-language verdict, insights and next steps based on these results.</p>}
      {state && (
        <div className="mt16">
          <div className="row wrap"><span className="badge" style={{ background: "var(--lime)", color: "var(--forest)" }}>{VERDICT[state.verdict] || state.verdict}</span><span className="muted small">{state.source === "claude" ? `by ${state.model}` : "built-in analysis"}</span></div>
          <p style={{ fontSize: 17, fontWeight: 600, color: "#fff", margin: "12px 0 6px" }}>{state.headline}</p>
          <ul>{state.insights.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <p style={{ fontWeight: 600, color: "#fff", margin: "14px 0 0" }}>Next steps</p>
          <ul>{state.next_steps.map((x, i) => <li key={i}>{x}</li>)}</ul>
          {state.note && <p className="muted small" style={{ marginBottom: 0 }}>{state.note}</p>}
        </div>
      )}
    </div>
  );
}

function Money({ rows }: { rows: MoneyResult[] }) {
  return (
    <div className="card mt16" style={{ overflowX: "auto" }}>
      <h3>What each visitor is worth</h3>
      <table className="table">
        <thead><tr><th>Variation</th><th className="num">Orders</th><th className="num">Revenue</th><th className="num">Average order</th><th className="num">Per visitor</th><th className="num">Uplift</th><th>Verdict</th></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={r.key}><td><b>{r.name}</b></td><td className="num">{num(r.orders)}</td><td className="num">{money(r.revenue)}</td><td className="num">{r.aov === null ? "—" : money(r.aov)}</td><td className="num">{r.perVisitor.rate.toLocaleString("en-US", { style: "currency", currency: "USD" })}</td>
              <td className={`num ${(r.perVisitor.uplift ?? 0) > 0 ? "pos" : (r.perVisitor.uplift ?? 0) < 0 ? "neg" : ""}`}>{i === 0 ? "—" : signedPct(r.perVisitor.uplift)}</td>
              <td>{i === 0 ? <span className="muted">baseline</span> : !r.perVisitor.significant ? <span className="muted">No clear difference</span> : (r.perVisitor.uplift ?? 0) > 0 ? <span className="pos">Earns more</span> : <span className="neg">Earns less</span>}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="small muted mt8" style={{ marginBottom: 0 }}>A version can sell more often and still earn less, for example with a discount. This is a classic test: decide on it once the planned number of visitors is reached.</p>
    </div>
  );
}

function Segments({ e }: { e: Detail }) {
  const [by, setBy] = useState("");
  const { data } = useFetch<SegmentResults>(`/experiments/${e.id}/segments${by ? `?by=${encodeURIComponent(by)}` : ""}`, [e]);
  if (!data?.by) return null;
  return (
    <div className="card mt16" style={{ overflowX: "auto" }}>
      <div className="card-head"><h3>Who it works for</h3><select className="input right" style={{ width: 200 }} aria-label="Split visitors by" value={data.by} onChange={(ev) => setBy(ev.target.value)}>{data.attributes.map((a) => <option key={a} value={a}>{a.replace(/_/g, " ")}</option>)}</select></div>
      <table className="table">
        <thead><tr><th>{data.by.replace(/_/g, " ")}</th><th className="num">Visitors</th>{e.variations.map((v) => <th key={v.key} className="num">{v.name}</th>)}</tr></thead>
        <tbody>
          {data.segments.map((s) => (
            <tr key={s.value}><td><b>{s.value}</b></td><td className="num">{num(s.visitors)}</td>
              {s.variations.map((v, i) => <td key={v.variation} className="num">{pct(v.rate, 1)}{i > 0 && v.uplift !== null && <div className={`small ${(v.confidence ?? 0) < 0.95 ? "muted" : v.uplift > 0 ? "pos" : "neg"}`}>{signedPct(v.uplift)}</div>}</td>)}</tr>
          ))}
        </tbody>
      </table>
      <p className="small muted mt8" style={{ marginBottom: 0 }}>Grey numbers are not certain. With many groups, one can look good by chance, so test it on that audience before you act on it.</p>
    </div>
  );
}

export default function ExperimentDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { can } = useAuth();
  const { data: e, error, reload } = useFetch<Detail>(`/experiments/${id}`);
  const [metricIdx, setMetricIdx] = useState(0);
  const [editing, setEditing] = useState(false);
  const [concluding, setConcluding] = useState(false);
  const [winner, setWinner] = useState("");
  const [rollout, setRollout] = useState(true);
  const [simOpen, setSimOpen] = useState(false);
  const [sim, setSim] = useState({ visitors: 2000, days: 7, baseRate: 0.08 });
  const [busy, setBusy] = useState(false);

  if (error) return <div className="page"><div className="card">{error} · <Link to="/app/experiments">Back</Link></div></div>;
  if (!e) return <Loading />;
  const r = e.results;
  const metric = r.metrics[metricIdx] || r.metrics[0];

  const act = async (fn: () => Promise<unknown>, msg?: string) => {
    setBusy(true);
    try {
      await fn();
      if (msg) toast(msg);
      await reload();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setBusy(false);
    }
  };
  const setStatus = (status: ExperimentStatus, extra: { winner?: string; rollout?: boolean } = {}) => act(() => api.post(`/experiments/${e.id}/status`, { status, ...extra }), `Experiment ${status === "running" ? "started" : status}`);

  return (
    <div className="page">
      <div className="page-head">
        <div className="grow">
          <Link className="crumb" to="/app/experiments">← Experiments</Link>
          <div className="row wrap mt8">
            <h1>{e.name}</h1>
            <Badge status={e.status} />
            {e.winner && <Badge status="winner">Winner: {e.variations.find((v) => v.key === e.winner)?.name}</Badge>}
          </div>
          <p className="mono">{e.key}{e.page_url ? ` · ${e.page_url}` : ""} · {e.audience ? `Audience: ${e.audience.name}` : "Everyone"} · {e.traffic_allocation}% traffic{e.group_name && ` · ${e.group_size}% of group ${e.group_name}`}</p>
        </div>
        <div className="row wrap">
          {(e.status === "draft" || e.status === "paused" || e.status === "concluded") && <button className="needs-edit btn btn-lime" disabled={busy} onClick={() => setStatus("running")}><Icon name="play" size={15} /> {e.status === "draft" ? "Start" : "Resume"}</button>}
          {e.status === "running" && <button className="needs-edit btn btn-ghost" disabled={busy} onClick={() => setStatus("paused")}><Icon name="pause" size={15} /> Pause</button>}
          {(e.status === "running" || e.status === "paused") && <button className="needs-edit btn btn-dark" disabled={busy} onClick={() => { setWinner(r.leader?.variation || ""); setConcluding(true); }}><Icon name="check" size={15} /> Conclude</button>}
          <button className="needs-edit btn btn-ghost" onClick={() => setEditing(true)}>Edit</button>
        </div>
      </div>

      {e.hypothesis && <div className="card mb16"><span className="muted small" style={{ fontWeight: 600 }}>HYPOTHESIS</span><p style={{ margin: "4px 0 0", fontSize: 15 }}>{e.hypothesis}</p></div>}

      {e.uneven && <div className="card mb16" role="alert"><b>Visitors are not split as planned</b><p className="muted" style={{ margin: "4px 0 0" }}>The versions got very different numbers of visitors than their weights say. Check that both pages load and run the Vireo script before you trust the result.{e.autopilot ? " Autopilot won't call a winner until this is solved." : ""}</p></div>}

      {e.status === "concluded" && e.winner && e.winner !== e.variations[0]?.key && (
        <div className="card mb16 row wrap"><div className="grow"><b>{e.rollout ? "Everyone sees the winner" : "Visitors see the normal page"}</b><div className="muted small">{e.rollout ? "Vireo keeps showing the winning version until you build it into the website." : "The test is over. Show the winner to everyone while you build it into the website."}</div></div>
          <button className={`needs-edit btn ${e.rollout ? "btn-ghost" : "btn-dark"}`} disabled={busy} onClick={() => act(() => api.post(`/experiments/${e.id}/rollout`, { on: !e.rollout }), e.rollout ? "Visitors see the normal page again" : "Everyone sees the winner now")}>{e.rollout ? "Stop showing it" : "Show it to everyone"}</button></div>
      )}

      {e.autopilot && e.status === "running" && (
        <div className="card mb16"><b>On autopilot</b><p className="muted small" style={{ margin: "4px 0 0" }}>Calls a winner after {num(e.autopilot.min_visitors)} visitors per version and {e.autopilot.min_days} days{e.autopilot.rollout ? ", then shows it to everyone" : ""}.{e.autopilot.guard ? ` Stops a version when "${e.autopilot.guard.event}" clearly falls by ${e.autopilot.guard.max_drop}% or more.` : ""} Checked every five minutes.</p></div>
      )}

      {e.variations.some((v) => v.stopped) && (
        <div className="card mb16"><b>Stopped by autopilot</b>{e.variations.filter((v) => v.stopped).map((v) => <div key={v.key} className="small">{v.name}: {v.stopped}</div>)}<p className="muted small" style={{ margin: "4px 0 0" }}>These visitors see the normal page again. Reset the results to try the version once more.</p></div>
      )}

      {e.mode === "bandit" && (
        <div className="card mb16">
          <b>Auto-optimize: where visitors go now</b>
          <div className="row wrap mt8">{e.variations.map((v, i) => <span key={v.key} className="badge plain"><i style={{ width: 9, height: 9, borderRadius: 3, background: SERIES[i % SERIES.length] }} /> {v.name} {Math.round((v.weight / (e.variations.reduce((s, x) => s + x.weight, 0) || 1)) * 100)}%</span>)}</div>
          <p className="small muted" style={{ margin: "8px 0 0" }}>Updated every hour, once 100 visitors took part.</p>
        </div>
      )}

      <div className="grid g4">
        <Stat dark label="Visitors" value={num(r.totalVisitors)} sub={metric?.recommendedSampleSize ? `~${num(metric.recommendedSampleSize)} per variation recommended` : "bucketed users"} />
        <Stat label="Primary metric" value={r.metrics.find((m) => m.primary)?.name || "—"} sub={r.metrics.find((m) => m.primary)?.event} />
        <Stat label="Result" value={<Badge status={r.leader?.status} />} sub={r.leader?.variation ? `Leader: ${e.variations.find((v) => v.key === r.leader?.variation)?.name}` : "No significant difference yet"} />
        <Stat label="Variations" value={e.variations.length} sub={e.mode === "ab" ? e.variations.map((v) => v.name).join(" · ") : MODES.find((m) => m.id === e.mode)?.label} />
      </div>

      <div className="grid mt16" style={{ gridTemplateColumns: "minmax(0,2fr) minmax(0,1fr)" }}>
        <div className="card">
          <div className="card-head">
            <h3>Results</h3>
            <div className="tabs right" style={{ marginBottom: 0 }}>
              {r.metrics.map((m, i) => <button key={m.event} className={`tab ${i === metricIdx ? "active" : ""}`} onClick={() => setMetricIdx(i)}>{m.name}</button>)}
            </div>
          </div>
          {metric && (
            <div style={{ overflowX: "auto" }}><table className="table">
              <thead><tr><th style={{ minWidth: 104 }}>Variation</th><th className="num">Visitors</th><th className="num">Conversions</th><th className="num">Rate</th><th className="num">Uplift</th><th style={{ width: 110 }}>95% CI (uplift)</th><th className="num">Confidence</th>{metric.event === "purchase" && <th className="num">Revenue</th>}</tr></thead>
              <tbody>
                {metric.variations.map((v, i) => (
                  <tr key={v.key}>
                    <td><span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 3, background: SERIES[i % SERIES.length], marginRight: 8 }} /><b>{v.name}</b>{e.variations[i]?.redirect && <div className="small mono muted">{e.variations[i].redirect}</div>}{i === 0 && <span className="muted small"> · baseline</span>}</td>
                    <td className="num">{num(v.visitors)}</td>
                    <td className="num">{num(v.conversions)}</td>
                    <td className="num">{pct(v.rate, 2)}</td>
                    <td className={`num ${(v.uplift ?? 0) > 0 ? "pos" : (v.uplift ?? 0) < 0 ? "neg" : ""}`}>{i === 0 ? "—" : signedPct(v.uplift)}</td>
                    <td>{i === 0 ? null : <CiBar low={v.ciLow} high={v.ciHigh} point={v.uplift} />}</td>
                    <td className="num">{i === 0 ? "—" : <>{pct(v.confidence)} {v.significant && <span className={(v.uplift ?? 0) > 0 ? "pos" : "neg"}>●</span>}</>}</td>
                    {metric.event === "purchase" && <td className="num">{money(v.revenue)}</td>}
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
          <p className="small muted mt8">{e.stats === "sequential" ? "Always-valid test: you can look at any time and stop as soon as a result is clear." : "Classic two-sided z-test: decide only when the planned number of visitors is reached."} ● marks a statistically significant difference at 95% confidence. Probability to beat baseline: {metric?.variations.slice(1).map((v) => `${v.name} ${pct(v.probabilityToBeat)}`).join(" · ") || "—"}</p>

          {r.parts.length > 0 && (
            <>
              <h3 className="mt24 mb8">What each part adds</h3>
              <table className="table">
                <thead><tr><th>Part</th><th>Option</th><th className="num">Visitors</th><th className="num">Rate</th><th className="num">Uplift</th><th>Verdict</th></tr></thead>
                <tbody>
                  {r.parts.flatMap((p) => p.options.map((o, i) => (
                    <tr key={`${p.part}:${o.option}`}><td>{i === 0 && <b>{p.part}</b>}</td><td>{o.option}</td><td className="num">{num(o.visitors)}</td><td className="num">{pct(o.rate, 2)}</td><td className="num">{i === 0 ? "—" : signedPct(o.uplift)}</td><td>{i === 0 ? <span className="muted">current</span> : !o.significant ? <span className="muted">No clear difference</span> : (o.uplift ?? 0) > 0 ? <span className="pos">Better</span> : <span className="neg">Worse</span>}</td></tr>
                  )))}
                </tbody>
              </table>
            </>
          )}

          <h3 className="mt24 mb8">Cumulative conversion rate · {r.metrics.find((m) => m.primary)?.name}</h3>
          <LineChart data={r.timeseries.map((p) => ({ ...p, x: p.date }))} series={e.variations.map((v) => ({ key: v.key, label: v.name }))} format={(v) => pct(v, 1)} xFormat={(x) => String(x).slice(5)} />
          {e.money && <Money rows={e.money} />}
          {r.totalVisitors > 0 && <Segments e={e} />}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {can("assistant", "edit") && <AiSummary id={e.id} />}
          <div className="card">
            <h3>Traffic simulator</h3>
            <p className="muted small">Send synthetic visitors through the real bucketing engine to see how results evolve. Great for demos and QA.</p>
            <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setSimOpen(true)}><Icon name="zap" size={15} /> Simulate traffic</button>
          </div>
          <div className="card">
            <h3>Implement with the SDK</h3>
            <pre className="code mt8">{`const v = vireo.variation("${e.key}");
// ${e.variations.map((x) => `"${x.key}"`).join(" | ")} | null
const { headline } = vireo.payload("${e.key}") || {};
vireo.track("${r.metrics[0]?.event}");`}</pre>
          </div>
          <div className="card">
            <h3>Data</h3>
            <div className="row wrap mt8">
              <a className="btn btn-ghost btn-sm" href={`/api/experiments/${e.id}/export.csv`}><Icon name="download" size={15} /> Export CSV</a>
              <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => confirm("Delete all collected events for this experiment?") && act(() => api.post(`/experiments/${e.id}/reset`), "Results reset")}>Reset results</button>
              <button className="needs-edit btn btn-danger btn-sm" disabled={busy} onClick={async () => { if (confirm(`Delete "${e.name}" and its data?`)) { await api.del(`/experiments/${e.id}`); toast("Experiment deleted"); nav("/app/experiments"); } }}><Icon name="trash" size={15} /> Delete</button>
            </div>
          </div>
        </div>
      </div>

      {editing && <ExperimentForm initial={e} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}

      {concluding && (
        <Modal title="Conclude experiment" onClose={() => setConcluding(false)} footer={<><button className="btn btn-ghost" onClick={() => setConcluding(false)}>Cancel</button><button className="btn btn-dark" onClick={() => { setConcluding(false); setStatus("concluded", { winner: winner || undefined, rollout }); }}>Conclude</button></>}>
          <p className="muted mt0">Stop sending traffic and record the decision.</p>
          <Field label="Winning variation">
            <select className="input" value={winner} onChange={(ev) => setWinner(ev.target.value)}>
              <option value="">No winner (keep current experience)</option>
              {e.variations.map((v) => <option key={v.key} value={v.key}>{v.name}</option>)}
            </select>
          </Field>
          {winner && winner !== e.variations[0]?.key && <label className="row"><input type="checkbox" checked={rollout} onChange={(ev) => setRollout(ev.target.checked)} /> Show the winner to everyone from now on</label>}
          {r.leader?.status === "inconclusive" && <p className="small" style={{ color: "#8a5a00" }}>Heads up: no variation is statistically significant yet.</p>}
        </Modal>
      )}

      {simOpen && (
        <Modal title="Simulate traffic" onClose={() => setSimOpen(false)} footer={<><button className="btn btn-ghost" onClick={() => setSimOpen(false)}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { await act(async () => { const out = await api.post<SimulationResult>(`/experiments/${e.id}/simulate`, sim); toast(`${num(out.assigned)} of ${num(out.simulated)} visitors bucketed`); }); setSimOpen(false); }}>{busy ? "Simulating…" : "Run simulation"}</button></>}>
          <div className="grid g3">
            <Field label="Visitors"><input className="input" type="number" value={sim.visitors} onChange={(ev) => setSim({ ...sim, visitors: Number(ev.target.value) })} /></Field>
            <Field label="Spread over days"><input className="input" type="number" value={sim.days} onChange={(ev) => setSim({ ...sim, days: Number(ev.target.value) })} /></Field>
            <Field label="Baseline conversion rate"><input className="input" type="number" step="0.01" value={sim.baseRate} onChange={(ev) => setSim({ ...sim, baseRate: Number(ev.target.value) })} /></Field>
          </div>
          <p className="small muted">Each variation gets a hidden true conversion rate (control = baseline, others random −15%…+35%). Visitors only count if they match the audience and traffic allocation.</p>
        </Modal>
      )}
    </div>
  );
}
