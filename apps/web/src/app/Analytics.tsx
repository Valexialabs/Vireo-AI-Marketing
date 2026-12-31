import { useEffect, useState } from "react";
import { api, num, money, pct, ago } from "../api.ts";
import { useFetch, Stat, LineChart, BarList, Loading, PageHead, Badge } from "../ui.tsx";
import type { Analytics as AnalyticsData, Breakdown, EventRow } from "../types.ts";

function LiveEvents() {
  const [events, setEvents] = useState<EventRow[]>([]);
  useEffect(() => {
    let on = true;
    const load = () => api.get<EventRow[]>("/events/recent?limit=25").then((e) => on && setEvents(e)).catch(() => {});
    load();
    const t = setInterval(load, 4000);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, []);
  return (
    <div className="card">
      <div className="card-head"><h3>Live events</h3><span className="badge running right">live · refreshes every 4s</span></div>
      <div style={{ maxHeight: 360, overflow: "auto" }}>
        <table className="table">
          <thead><tr><th>When</th><th>Type</th><th>Event</th><th>User</th><th>Experiment</th><th className="num">Value</th></tr></thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id}>
                <td className="muted small">{ago(e.ts)}</td>
                <td><Badge status={e.type === "conversion" ? "running" : e.type === "impression" ? "concluded" : "draft"}>{e.type}</Badge></td>
                <td className="mono">{e.name}</td>
                <td className="mono muted" style={{ maxWidth: 180, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{e.user_id}</td>
                <td className="mono small">{e.experiment_key ? `${e.experiment_key} → ${e.variation_key}` : "—"}</td>
                <td className="num">{e.value != null ? money(e.value) : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function Analytics() {
  const [days, setDays] = useState(14);
  const { data } = useFetch<AnalyticsData>(`/analytics?days=${days}`, [days]);
  if (!data) return <Loading />;
  const totals = data.daily.reduce((s, d) => ({ visitors: s.visitors + d.visitors, conversions: s.conversions + d.conversions, revenue: s.revenue + d.revenue }), { visitors: 0, conversions: 0, revenue: 0 });
  const top = data.funnel[0]?.users || 1;
  return (
    <div className="page">
      <PageHead title="Analytics" sub="Traffic, conversions, funnels and audience breakdowns.">
        <div className="tabs" style={{ marginBottom: 0 }}>
          {[7, 14, 30].map((d) => <button key={d} className={`tab ${days === d ? "active" : ""}`} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </PageHead>
      <div className="grid g4">
        <Stat dark label="Daily visitors (sum)" value={num(totals.visitors)} sub={`last ${days} days`} />
        <Stat label="Experiment conversions" value={num(totals.conversions)} sub="attributed to running tests" />
        <Stat label="Attributed revenue" value={money(totals.revenue)} sub="from purchase conversions" />
        <Stat label="Funnel conversion" value={pct((data.funnel.at(-1)?.users || 0) / top)} sub="pageview → purchase" />
      </div>
      <div className="grid mt16" style={{ gridTemplateColumns: "2fr 1fr" }}>
        <div className="card">
          <h3 className="mb16">Visitors and conversions</h3>
          <LineChart data={data.daily.map((d) => ({ x: d.d, visitors: d.visitors, conversions: d.conversions }))} series={[{ key: "visitors", label: "Visitors" }, { key: "conversions", label: "Conversions" }]} xFormat={(x) => String(x).slice(5)} format={(v) => Math.round(v).toLocaleString()} area />
        </div>
        <div className="card">
          <h3 className="mb16">Funnel</h3>
          {data.funnel.map((s, i) => (
            <div key={s.step} style={{ marginBottom: 12 }}>
              <div className="row wrap small" style={{ gap: "0 12px", marginBottom: 4 }}><b className="mono">{s.step}</b><span className="right">{num(s.users)} <span className="muted">· {pct(s.users / top, 0)}{i > 0 ? ` · ${pct(s.users / (data.funnel[i - 1]?.users || 1), 0)} step` : ""}</span></span></div>
              <div className="bar-track" style={{ height: 22, borderRadius: 8 }}><div className="bar-fill" style={{ width: `${(s.users / top) * 100}%`, borderRadius: 8, background: i === data.funnel.length - 1 ? "#7ccf1f" : "var(--forest-3)" }} /></div>
            </div>
          ))}
        </div>
      </div>
      <div className="grid g3 mt16">
        {([["By device", data.byDevice], ["By country", data.byCountry], ["By traffic source", data.bySource]] satisfies [string, Breakdown[]][]).map(([t, rows]) => (
          <div className="card" key={t}>
            <h3 className="mb16">{t}</h3>
            <BarList items={rows.map((r) => ({ label: String(r.k), value: r.users, sub: `${num(r.conversions)} conv.` }))} />
          </div>
        ))}
      </div>
      <div className="grid mt16" style={{ gridTemplateColumns: "1fr 2fr" }}>
        <div className="card">
          <h3 className="mb16">Top events</h3>
          <BarList items={data.topEvents.map((e) => ({ label: e.name, value: e.n, sub: `${num(e.users)} users` }))} color="#7ccf1f" />
        </div>
        <LiveEvents />
      </div>
    </div>
  );
}
