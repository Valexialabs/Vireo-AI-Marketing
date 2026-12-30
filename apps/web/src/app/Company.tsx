// The company at a glance, and what is behind each number.
import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { money, num, pct, signedPct } from "../api.ts";
import { Icon, LineChart, Loading, PageHead, useFetch } from "../ui.tsx";
import type { AudienceRow, CompanyReport, Horizon, ImpactMetric, MetricReport } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";
import SaveAudience from "./SaveAudience.tsx";

type Num = number | null;
const cents = (v: Num): string => (v === null ? "—" : `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const HORIZON: Record<Horizon, [label: string, show: (v: Num) => string, hint: string]> = {
  lifetimeRevenue: ["Customer lifetime revenue", cents, "What buyers of this period have spent in total so far, on average"],
  revenue: ["Total revenue", money, "All orders"],
  orderValue: ["Average order value", cents, "Revenue per order"],
  ordersPerCustomer: ["Orders per customer", (v) => (v === null ? "—" : v.toFixed(3)), "Orders divided by everyone who came"],
  visits: ["Visits", num, "A new visit starts after half an hour of quiet"],
  revenuePerVisit: ["Revenue per visit", cents, "Revenue divided by visits"],
};
const IMPACT: Record<ImpactMetric, [label: string, show: (v: Num) => string, hint: string]> = {
  newCustomers: ["New customers", num, "Seen for the first time"],
  newBuyers: ["New buyers", num, "Placed their first order"],
  newRepeat: ["New repeat customers", num, "Placed their second order"],
  newLoyal: ["New loyal customers", num, "Placed their fourth order"],
  churned: ["Went quiet", num, "Reached 30 days without a visit"],
  firstRate: ["No purchase to first purchase", pct, "Of visitors who had not bought yet, the part that did"],
  repeatRate: ["First purchase to repeat", pct, "Of customers with one order, the part that ordered again"],
  loyalRate: ["Repeat to loyal", pct, "Of repeat customers, the part that became loyal"],
  returned: ["Came back", num, "Returned after 30 quiet days or more"],
};

function Change({ now, before, less }: { now: Num; before: Num; less?: boolean }) {
  if (now === null || !before) return <span className="small muted">{before === 0 && now ? "new" : "—"}</span>;
  const d = now / before - 1;
  const good = less ? d < 0 : d > 0;
  return <span className={`delta ${Math.abs(d) < 0.0005 ? "" : good ? "good" : "bad"}`}>{d > 0 ? "▲" : d < 0 ? "▼" : ""} {signedPct(d)}</span>;
}

/** The chosen period lives in the address, so it stays when you open a number. */
function usePeriod() {
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? "";
  const own = !!get("from") || get("days") === "own";
  const query = new URLSearchParams(get("from") && get("to") ? { from: get("from"), to: get("to") } : { days: Number(get("days")) ? get("days") : "28" });
  if (get("compare") === "year") query.set("compare", "year");
  const set = (patch: Record<string, string>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) n.set(k, v); else n.delete(k); setParams(n, { replace: true }); };
  const day = (ago: number) => new Date(Date.now() - ago * 86400000).toISOString().slice(0, 10);
  const label = own ? "This period" : `Last ${Number(get("days")) || 28} days`;
  const before = get("compare") === "year" ? "A year earlier" : own ? "The period before" : `Previous ${Number(get("days")) || 28} days`;
  const picker = (
    <div className="row wrap">
      <select className="input" style={{ width: 150 }} aria-label="Period" value={own ? "own" : get("days") || "28"} onChange={(e) => set(e.target.value === "own" ? { days: "own", from: day(27), to: day(0) } : { days: e.target.value, from: "", to: "" })}>{[7, 28, 90].map((d) => <option key={d} value={d}>Last {d} days</option>)}<option value="own">Own dates</option></select>
      {own && <><input type="date" className="input" style={{ width: 150 }} aria-label="From" value={get("from")} max={get("to")} onChange={(e) => e.target.value && set({ from: e.target.value })} /><input type="date" className="input" style={{ width: 150 }} aria-label="To" value={get("to")} min={get("from")} onChange={(e) => e.target.value && set({ to: e.target.value })} /></>}
      <span className="muted">against</span>
      <select className="input" style={{ width: 190 }} aria-label="Compare with" value={get("compare")} onChange={(e) => set({ compare: e.target.value })}><option value="">the period before</option><option value="year">a year earlier</option></select>
    </div>
  );
  return { query: query.toString(), keep: params.toString(), label, before, picker };
}

function Pair({ now, before, show, label, was }: { now: Num; before: Num; show: (v: Num) => string; label: string; was: string }) {
  return <div className="pair"><div><span>{label}</span><b>{show(now)}</b></div><div className="was"><span>{was}</span><b>{show(before)}</b></div></div>;
}

export default function Company() {
  const p = usePeriod();
  const { data, error } = useFetch<CompanyReport>(`/company?${p.query}`, [p.query]);
  return (
    <div className="page">
      <PageHead title="Company overview" sub="The numbers that matter most, and what moves them.">{p.picker}</PageHead>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : (
        <>
          <h2 className="sec-title">Key numbers</h2>
          <div className="card mb16 horizon">
            {data.horizon.map((h) => { const [label, show, hint] = HORIZON[h.key]; return <div key={h.key} title={hint}><div className="row"><b className="grow">{label}</b><Change now={h.now} before={h.before} /></div><Pair now={h.now} before={h.before} show={show} label={p.label} was={p.before} /></div>; })}
          </div>
          <h2 className="sec-title">What moves them <span className="small muted">Open one to see who, when and from which campaign.</span></h2>
          <div className="grid g3">
            {data.impact.map((m) => { const [label, show, hint] = IMPACT[m.key]; return <Link key={m.key} to={`/app/company/${m.key}?${p.keep}`} className="card impact-card" title={hint}><div className="row"><b className="grow">{label} ›</b><Change now={m.now} before={m.before} less={m.key === "churned"} /></div><Pair now={m.now} before={m.before} show={show} label={p.label} was={p.before} /></Link>; })}
          </div>
        </>
      )}
    </div>
  );
}

const SORTS = ["customers", "revenue", "orders"] as const;
export function CompanyMetric() {
  const { metric } = useParams();
  const key = metric as ImpactMetric;
  const go = useNavigate();
  const { can } = useAuth();
  const p = usePeriod();
  const [sort, setSort] = useState<(typeof SORTS)[number]>("customers");
  const [all, setAll] = useState(false);
  const [saving, setSaving] = useState<"audience" | "journey" | null>(null);
  const { data, error } = useFetch<MetricReport>(`/company/${key}?${p.query}`, [key, p.query]);
  const [label, show, hint] = IMPACT[key] ?? ["Not found", String, ""];
  const lines = data ? [...data.campaigns].sort((a, b) => b.now[sort] - a.now[sort] || b.before[sort] - a.before[sort]) : [];
  return (
    <div className="page">
      <PageHead crumb={<Link to={`/app/company?${p.keep}`} className="small muted">Company overview ›</Link>} title={label} sub={hint}>{p.picker}</PageHead>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : (
        <>
          <div className="metric-top mb16">
            <div className="card" style={{ overflowX: "auto" }}>
              <table className="table compare">
                <thead><tr><th>These customers</th><th /><th className="num">{p.label}</th><th className="num">{p.before}</th></tr></thead>
                <tbody>
                  <tr><td><b>{label}</b></td><td className="num"><Change now={data.total.now} before={data.total.before} less={key === "churned"} /></td><td className="num"><b>{show(data.total.now)}</b></td><td className="num">{show(data.total.before)}</td></tr>
                  {data.horizon.map((h) => <tr key={h.key} title={HORIZON[h.key][2]}><td>{HORIZON[h.key][0]}</td><td className="num"><Change now={h.now} before={h.before} /></td><td className="num">{HORIZON[h.key][1](h.now)}</td><td className="num">{HORIZON[h.key][1](h.before)}</td></tr>)}
                </tbody>
              </table>
            </div>
            <div className="card">
              <b className="small">Customers per {data.series.length > 1 && Date.parse(data.series[1]!.x) - Date.parse(data.series[0]!.x) > 86400000 * 2 ? "week" : "day"}</b>
              <LineChart height={280} data={data.series} xFormat={(x) => new Date(x).toLocaleDateString(undefined, { day: "numeric", month: "short" })} series={[{ key: "now", label: p.label, color: "#145238" }, { key: "before", label: p.before, color: "#8a968f" }]} />
            </div>
          </div>
          <div className="card mb16" style={{ overflowX: "auto" }}>
            <h3>Campaigns behind it</h3>
            <p className="small muted" style={{ marginTop: 0 }}>The visit in which it happened, or the last one before. Tag your links with <code>utm_campaign</code>, <code>utm_medium</code> and <code>utm_source</code>.</p>
            {!lines.length ? <p className="muted">Nobody in these periods.</p> : (
              <table className="table">
                <thead><tr><th>Campaign</th><th>Medium</th><th>Source</th>{SORTS.map((s) => <th key={s} className="num" colSpan={2}><button className="link-btn" aria-pressed={sort === s} onClick={() => setSort(s)}>{s === "customers" ? "Customers" : s === "revenue" ? "Revenue" : "Orders"}{sort === s ? " ▼" : ""}</button></th>)}</tr></thead>
                <tbody>{lines.slice(0, all ? 50 : 6).map((c) => <tr key={`${c.campaign}|${c.medium}|${c.source}`}><td><b>{c.campaign}</b></td><td>{c.medium}</td><td>{c.source}</td>{SORTS.map((s) => [<td key={s} className="num">{s === "revenue" ? money(c.now[s]) : num(c.now[s])}<div className="small muted">{s === "revenue" ? money(c.before[s]) : num(c.before[s])}</div></td>, <td key={`${s}d`}><Change now={c.now[s]} before={c.before[s]} less={key === "churned"} /></td>])}</tr>)}</tbody>
              </table>
            )}
            {lines.length > 6 && <button className="btn btn-ghost btn-sm mt8" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${lines.length}`}</button>}
          </div>
          <div className="card row wrap">
            <div className="grow" style={{ minWidth: 240 }}><b className="small muted">Improve this number</b><h3 style={{ margin: "4px 0" }}>{data.next.name}</h3><div>{num(data.next.customers)} customers, {pct(data.next.share)} of all. {data.next.why}</div></div>
            {can("audiences", "edit") && <><button className="btn btn-dark" onClick={() => setSaving("journey")}><Icon name="arrow" size={15} /> Start a journey for them</button><button className="btn btn-ghost" onClick={() => setSaving("audience")}>Save as audience</button></>}
          </div>
          {saving && <SaveAudience name={data.next.name} conditions={data.next.conditions} onClose={() => setSaving(null)} onSaved={(a: AudienceRow) => { if (saving === "journey") go(`/app/journeys?new=${a.id}`); }} />}
        </>
      )}
    </div>
  );
}
