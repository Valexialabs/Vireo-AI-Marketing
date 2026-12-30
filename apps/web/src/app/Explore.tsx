// Ask your own questions of the visitor data: funnels, retention, paths, segments and alerts.
import { useState } from "react";
import { api, num, pct, signedPct, money } from "../api.ts";
import { BarList, Empty, Field, Icon, Loading, Modal, PageHead, Switch, useFetch, useSave } from "../ui.tsx";
import type { Cohort, FunnelGroup, MetricAlert, Paths, SavedReportRow, SegmentRow } from "../types.ts";

type Kind = SavedReportRow["kind"];
interface Config {
  steps: string[];
  hours: number;
  by: string;
  days: number;
  weeks: number;
  event: string;
  start: string;
}
const TABS: [Kind | "alerts", string][] = [["funnel", "Funnel"], ["retention", "Retention"], ["paths", "Paths"], ["segments", "Segments"], ["alerts", "Alerts"]];
const nice = (event: string): string => event.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const wait = (m: number): string => (m < 60 ? `${m} min` : m < 1440 ? `${Math.round(m / 6) / 10} h` : `${Math.round(m / 144) / 10} days`);

const EventPick = ({ value, events, onChange, label, any }: { value: string; events: string[]; onChange: (v: string) => void; label: string; any?: string }) => (
  <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
    {any && <option value="">{any}</option>}
    {[...new Set([value, ...events])].filter(Boolean).map((e) => <option key={e} value={e}>{nice(e)}</option>)}
  </select>
);
const Period = ({ days, onChange }: { days: number; onChange: (d: number) => void }) => (
  <Field label="Period"><select className="input" aria-label="Period" value={days} onChange={(e) => onChange(Number(e.target.value))}>{[7, 14, 30, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}</select></Field>
);

function Funnel({ c, set, events, dimensions }: { c: Config; set: (p: Partial<Config>) => void; events: string[]; dimensions: string[] }) {
  const { data, error } = useFetch<FunnelGroup[]>(`/explore/funnel?${new URLSearchParams({ steps: c.steps.join(","), days: String(c.days), hours: String(c.hours), by: c.by })}`, [c]);
  return (
    <>
      <div className="card mb16">
        <b className="small">Steps, in order</b>
        <div className="row wrap mt8 mb16">
          {c.steps.map((s, i) => (
            <span key={i} className="row" style={{ gap: 4 }}>
              {i > 0 && <span className="muted">→</span>}
              <span style={{ width: 170 }}><EventPick label={`Step ${i + 1}`} value={s} events={events} onChange={(v) => set({ steps: c.steps.map((x, j) => (j === i ? v : x)) })} /></span>
              {c.steps.length > 2 && <button className="btn btn-ghost btn-sm" aria-label={`Remove step ${i + 1}`} onClick={() => set({ steps: c.steps.filter((_, j) => j !== i) })}><Icon name="trash" size={14} /></button>}
            </span>
          ))}
          {c.steps.length < 8 && <button className="btn btn-ghost btn-sm" onClick={() => set({ steps: [...c.steps, events.find((e) => !c.steps.includes(e)) ?? events[0] ?? "purchase"] })}><Icon name="plus" size={14} /> Step</button>}
        </div>
        <div className="grid g3">
          <Period days={c.days} onChange={(days) => set({ days })} />
          <Field label="Finished within"><select className="input" aria-label="Finished within" value={c.hours} onChange={(e) => set({ hours: Number(e.target.value) })}><option value={1}>1 hour</option><option value={24}>1 day</option><option value={168}>7 days</option><option value={720}>30 days</option></select></Field>
          <Field label="Compare by"><select className="input" aria-label="Compare by" value={c.by} onChange={(e) => set({ by: e.target.value })}><option value="">Everyone together</option>{dimensions.map((d) => <option key={d} value={d}>{nice(d)}</option>)}</select></Field>
        </div>
      </div>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : data[0]!.steps[0]!.users === 0 ? <div className="card"><Empty title="Nobody started">No visitor did the first step in this period.</Empty></div> : (
        <div className="grid" style={{ gridTemplateColumns: data.length > 1 ? "repeat(auto-fit, minmax(340px, 1fr))" : undefined }}>
          {data.map((g) => (
            <div key={g.group} className="card">
              <div className="row mb16"><h3>{nice(g.group)}</h3><span className="right"><b>{pct(g.steps.at(-1)!.fromStart)}</b> <span className="small muted">finished</span></span></div>
              {g.steps.map((s, i) => (
                <div key={i} className="mb16">
                  <div className="row small"><b>{i + 1}. {nice(s.event)}</b><span className="right">{num(s.users)} visitors · {pct(s.fromStart)}</span></div>
                  <div className="bar-track" style={{ height: 22, marginTop: 4 }}><div className="bar-fill" style={{ width: `${s.fromStart * 100}%`, background: "var(--forest-3)" }} /></div>
                  {i > 0 && <div className="small muted">{pct(1 - s.fromPrevious)} left before this step{s.medianMinutes != null && ` · usually took ${wait(s.medianMinutes)}`}</div>}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Retention({ c, set, events }: { c: Config; set: (p: Partial<Config>) => void; events: string[] }) {
  const { data, error } = useFetch<Cohort[]>(`/explore/retention?${new URLSearchParams({ weeks: String(c.weeks), event: c.event })}`, [c.weeks, c.event]);
  return (
    <>
      <div className="card mb16"><div className="grid g2">
        <Field label="Weeks to show"><select className="input" aria-label="Weeks to show" value={c.weeks} onChange={(e) => set({ weeks: Number(e.target.value) })}>{[4, 6, 8, 12].map((w) => <option key={w}>{w}</option>)}</select></Field>
        <Field label="Came back and did"><EventPick label="Came back and did" any="Anything" value={c.event} events={events} onChange={(event) => set({ event })} /></Field>
      </div></div>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : (
        <div className="card" style={{ overflowX: "auto" }}>
          <table className="table heat">
            <thead><tr><th>First visit in week of</th><th className="num">Visitors</th>{data.map((_, k) => <th key={k} className="num">{k === 0 ? "Same week" : `+${k}`}</th>)}</tr></thead>
            <tbody>{data.map((r) => <tr key={r.week}><td>{r.week}</td><td className="num">{num(r.users)}</td>{r.back.map((v, k) => <td key={k} className="num" style={v == null ? undefined : { background: `rgba(20,82,56,${0.05 + v * 0.85})`, color: v > 0.5 ? "#fff" : undefined }}>{v == null ? "" : pct(v, 0)}</td>)}</tr>)}</tbody>
          </table>
          <p className="small muted">Read a row from left to right: of the visitors who first came that week, how many were back 1, 2, 3… weeks later. The current week is not over yet.</p>
        </div>
      )}
    </>
  );
}

function PathsView({ c, set, events }: { c: Config; set: (p: Partial<Config>) => void; events: string[] }) {
  const { data, error } = useFetch<Paths>(`/explore/paths?${new URLSearchParams({ start: c.start, days: String(c.days) })}`, [c.start, c.days]);
  return (
    <>
      <div className="card mb16"><div className="grid g2"><Field label="Start from"><EventPick label="Start from" value={c.start} events={events} onChange={(start) => set({ start })} /></Field><Period days={c.days} onChange={(days) => set({ days })} /></div></div>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : !data.users ? <div className="card"><Empty title="Nobody did this">Pick another start or a longer period.</Empty></div> : (
        <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))" }}>
          {data.levels.map((l, i) => (
            <div key={i} className="card">
              <h3 className="mb16">{i === 0 ? `First thing after "${nice(c.start)}"` : `Step ${i + 1}`}</h3>
              <BarList items={l.map((p) => ({ label: `${i ? `${nice(p.from)} → ` : ""}${p.to === "(left)" ? "Left" : nice(p.to)}`, value: p.users, sub: pct(p.users / data.users, 0) }))} color="var(--forest-3)" />
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function Segments({ c, set, events, dimensions }: { c: Config; set: (p: Partial<Config>) => void; events: string[]; dimensions: string[] }) {
  const event = c.event || "purchase";
  const by = c.by || "device";
  const { data, error } = useFetch<SegmentRow[]>(`/explore/segments?${new URLSearchParams({ event, by, days: String(c.days) })}`, [event, by, c.days]);
  const max = Math.max(...(data ?? []).map((r) => r.rate), 0.0001);
  return (
    <>
      <div className="card mb16"><div className="grid g3">
        <Field label="How many did"><EventPick label="How many did" value={event} events={events} onChange={(v) => set({ event: v })} /></Field>
        <Field label="Compare by"><select className="input" aria-label="Compare by" value={by} onChange={(e) => set({ by: e.target.value })}>{dimensions.map((d) => <option key={d} value={d}>{nice(d)}</option>)}</select></Field>
        <Period days={c.days} onChange={(days) => set({ days })} />
      </div></div>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          {data.length === 0 ? <Empty title="No visitors in this period">Try a longer one.</Empty> : (
            <table className="table">
              <thead><tr><th>{nice(by)}</th><th className="num">Visitors</th><th className="num">Did it</th><th style={{ width: "35%" }}>Share</th><th className="num">Value</th></tr></thead>
              <tbody>{data.map((r) => <tr key={r.group}><td><b>{r.group}</b></td><td className="num">{num(r.users)}</td><td className="num">{num(r.did)}</td><td><div className="row"><div className="bar-track grow"><div className="bar-fill" style={{ width: `${(r.rate / max) * 100}%`, background: "var(--forest-3)" }} /></div><span style={{ width: 52, textAlign: "right" }}>{pct(r.rate)}</span></div></td><td className="num">{r.value ? money(r.value) : "—"}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      )}
    </>
  );
}

function Alerts({ events }: { events: string[] }) {
  const { data, error, reload } = useFetch<MetricAlert[]>("/explore/alerts");
  const { save, busy } = useSave();
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ event: events.includes("purchase") ? "purchase" : (events[0] ?? ""), direction: "drop", percent: 30 });
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Compares yesterday with the 7 days before. Alerts show in the activity list and go to your webhooks, for example Slack.</p><button className="needs-edit btn btn-dark right" onClick={() => setAdding(true)}><Icon name="plus" /> New alert</button></div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {data.length === 0 ? <Empty title="No alerts yet">Get told when something important suddenly changes.</Empty> : (
          <table className="table">
            <thead><tr><th>Tell me when</th><th>Now</th><th>Last alert</th><th>On</th><th /></tr></thead>
            <tbody>{data.map((a) => (
              <tr key={a.id}><td><b>{nice(a.event)}</b> {a.direction === "drop" ? "falls" : "rises"} {a.percent}% or more</td><td>{a.now ? <>{num(a.now.value)} <span className="small muted">normal {num(a.now.typical)} ({signedPct(a.now.change, 0)})</span></> : <span className="muted">Not enough history</span>}</td><td className="small">{a.last_message ?? <span className="muted">None</span>}</td>
                <td><span className="needs-edit"><Switch label={`Alert on ${a.event}`} on={a.enabled} onChange={async (enabled) => { if (await save(() => api.put(`/explore/alerts/${a.id}`, { enabled }))) void reload(); }} /></span></td>
                <td className="num"><button className="needs-edit btn btn-ghost btn-sm" aria-label="Delete alert" onClick={async () => { if (confirm("Delete this alert?") && (await save(() => api.del(`/explore/alerts/${a.id}`), "Deleted"))) void reload(); }}><Icon name="trash" size={15} /></button></td></tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {adding && (
        <Modal title="New alert" onClose={() => setAdding(false)} footer={<><button className="btn btn-ghost" onClick={() => setAdding(false)}>Cancel</button><button className="btn btn-dark" disabled={busy || !f.event} onClick={async () => { if (await save(() => api.post("/explore/alerts", f), "Alert is on")) { setAdding(false); void reload(); } }}>Save</button></>}>
          <div className="grid g3">
            <Field label="Watch"><EventPick label="Watch" value={f.event} events={events} onChange={(event) => setF({ ...f, event })} /></Field>
            <Field label="Tell me when it"><select className="input" aria-label="Direction" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="drop">falls</option><option value="rise">rises</option></select></Field>
            <Field label="by at least (%)"><input className="input" aria-label="Percent" type="number" min="5" value={f.percent} onChange={(e) => setF({ ...f, percent: Number(e.target.value) })} /></Field>
          </div>
        </Modal>
      )}
    </>
  );
}

const START: Config = { steps: ["pageview", "add_to_cart", "purchase"], hours: 168, by: "", days: 30, weeks: 6, event: "", start: "pageview" };

export default function Explore() {
  const { data, error } = useFetch<{ events: string[]; dimensions: string[] }>("/explore/events");
  const reports = useFetch<SavedReportRow[]>("/explore/reports");
  const { save } = useSave();
  const [tab, setTab] = useState<Kind | "alerts">("funnel");
  const [c, setC] = useState(START);
  const set = (p: Partial<Config>) => setC({ ...c, ...p });
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const p = { c, set, events: data.events, dimensions: data.dimensions };
  async function keep() {
    const name = prompt("Name of this report");
    if (name && (await save(() => api.post("/explore/reports", { name, kind: tab, config: c }), "Report saved"))) void reports.reload();
  }
  return (
    <div className="page">
      <PageHead title="Explore" sub="Find out where visitors stop, whether they come back, and what they do next.">
        {tab !== "alerts" && <button className="needs-edit btn btn-dark" onClick={() => void keep()}><Icon name="plus" /> Save this report</button>}
      </PageHead>
      {!!reports.data?.length && (
        <div className="chips mb16">
          {reports.data.map((r) => (
            <span key={r.id} className="chip"><button className="link-btn" onClick={() => { setTab(r.kind); setC({ ...START, ...(r.config as Partial<Config>) }); }}>{r.name}</button> <button className="link-btn needs-edit" aria-label={`Delete ${r.name}`} onClick={async () => { if (confirm(`Delete "${r.name}"?`) && (await save(() => api.del(`/explore/reports/${r.id}`), "Deleted"))) void reports.reload(); }}>×</button></span>
          ))}
        </div>
      )}
      <div className="tabs">{TABS.map(([id, l]) => <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{l}</button>)}</div>
      {tab === "funnel" && <Funnel {...p} />}
      {tab === "retention" && <Retention {...p} />}
      {tab === "paths" && <PathsView {...p} />}
      {tab === "segments" && <Segments {...p} />}
      {tab === "alerts" && <Alerts events={data.events} />}
    </div>
  );
}
