// Lifecycles: how far customers have come, what they do now, and who to win back.
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ago, money, num, pct } from "../api.ts";
import { Empty, Loading, PageHead, useFetch } from "../ui.tsx";
import type { AudienceRow, LifecycleReport, Phase, Stage, Zone } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";
import SaveAudience from "./SaveAudience.tsx";
import { PHASE, PHASE_HINT, SPEND, STAGE, STAGE_HINT, ZONE, ZONE_HINT } from "./customerWords.ts";

const KEYS = ["audience", "stage", "phase", "spend", "zone", "by"];

export default function Lifecycles() {
  const { can } = useAuth();
  const go = useNavigate();
  const [params, setParams] = useSearchParams();
  const get = (k: string): string => params.get(k) ?? "";
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const query = new URLSearchParams(KEYS.flatMap((k) => (get(k) ? [[k, get(k)]] : []))).toString();
  const { data, error } = useFetch<LifecycleReport>(`/lifecycles?${query}`, [query]);
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  const [saving, setSaving] = useState(false);
  const pick = (k: string, any: string, options: [string, string][]) => (
    <select className="input lc-pick" aria-label={any} value={get(k)} onChange={(e) => set({ [k]: e.target.value })}><option value="">{any}</option>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
  );
  const chosen = [get("stage") && STAGE[get("stage") as Stage], get("phase") && PHASE[get("phase") as Phase], get("spend") && SPEND[get("spend") as keyof typeof SPEND], get("zone") && ZONE[get("zone") as Zone]].filter(Boolean);
  // Everyone in a group picked by what they bought has, or has not, moved on. A rate says nothing there.
  const rates = !["stage", "phase", "spend", "zone"].some(get);
  const filtered = ["audience", "stage", "phase", "spend", "zone"].some(get);
  const biggest = data ? Math.max(1, ...data.stages.flatMap((s) => Object.values(s.phases))) : 1;
  return (
    <div className="page">
      <PageHead title="Lifecycles" sub="How far your customers have come, and what would bring them further." />
      <div className="card mb16">
        <div className="lc-filter">
          <span>Customers in</span>{pick("audience", "any audience", (audiences ?? []).map((a) => [String(a.id), a.name]))}
          <span>in</span>{pick("phase", "any phase", Object.entries(PHASE))}
          <span>in</span>{pick("spend", "any spend group", Object.entries(SPEND))}
          <span>split by</span>{pick("by", "nothing", (data?.dimensions ?? []).map((d) => [d, d]))}
          <span className="grow" />
          {filtered && <button className="btn btn-ghost btn-sm" onClick={() => set(Object.fromEntries(KEYS.map((k) => [k, ""])))}>Clear</button>}
          {can("audiences", "edit") && filtered && <button className="btn btn-dark btn-sm" disabled={!data?.segment} title={data && !data.segment ? "Choose a stage, phase, spend group or zone. An audience where any rule is enough can't be combined." : undefined} onClick={() => setSaving(true)}>Save as audience</button>}
        </div>
        {data && <p className="small muted" style={{ margin: "12px 0 0" }}>{num(data.customers)} of {num(data.total)} customers.{data.topSpend !== null && ` Top spenders are the 20% of buyers who spent ${money(data.topSpend)} or more.`} Click a column, a bar or a zone to narrow it down.</p>}
      </div>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : !data.customers ? <div className="card"><Empty title="No customers here">Choose something wider, or clear the filters.</Empty></div> : (
        <>
          <div className="lc-stages mb16">
            {data.stages.map((s) => (
              <div key={s.stage} className={`card lc-stage ${get("stage") === s.stage ? "active" : ""}`}>
                <button className="lc-head" aria-pressed={get("stage") === s.stage} onClick={() => set({ stage: get("stage") === s.stage ? "" : s.stage })}>
                  <b>{STAGE[s.stage]}</b><span className="small muted">{STAGE_HINT[s.stage]}</span>
                  <span className="lc-big">{num(s.customers)}</span><span className="small muted">{pct(s.share)} of these customers</span>
                </button>
                {rates && <div className="lc-next">{s.converted === null ? <span className="muted">{s.stage === "loyal" ? "The last stage" : "Nobody here yet"}</span> : <><b>{pct(s.converted)}</b> go on to the next stage{s.days !== null && <>, after <b>{s.days}</b> days on average</>}</>}</div>}
                <dl className="lc-money mt16"><dt>Total revenue</dt><dd>{money(s.revenue)}</dd><dt>Average order</dt><dd>{money(s.orderValue)}</dd><dt>Average lifetime value</dt><dd>{money(s.lifetimeValue)}</dd></dl>
                {(Object.keys(PHASE) as Phase[]).filter((p) => !(s.stage === "none" && p === "recent")).map((p) => (
                  <button key={p} className={`lc-bar ${get("phase") === p && get("stage") === s.stage ? "active" : ""}`} title={`${PHASE[p]}: ${PHASE_HINT[p]}. ${num(s.phases[p])} customers.`} onClick={() => set(get("phase") === p && get("stage") === s.stage ? { phase: "", stage: "" } : { phase: p, stage: s.stage })}>
                    <span>{PHASE[p]}</span><span className="num">{num(s.phases[p])}</span>
                    <span className="bar-track"><span className="bar-fill" style={{ display: "block", width: `${s.phases[p] ? Math.max(2, (s.phases[p] / biggest) * 100) : 0}%` }} /></span>
                  </button>
                ))}
              </div>
            ))}
          </div>
          <div className="grid g2 mb16" style={{ alignItems: "start" }}>
            <div className="card">
              <h3>Keep them from leaving</h3>
              <p className="small muted" style={{ marginTop: 0 }}>Buyers, by how long they have been away compared with their own rhythm.</p>
              <table className="table"><thead><tr><th>Zone</th><th className="num">Buyers</th><th className="num">Spent so far</th></tr></thead>
                <tbody>{data.zones.map((z) => <tr key={z.zone} className="click" onClick={() => set({ zone: get("zone") === z.zone ? "" : z.zone })}><td><button className="link-btn"><b>{ZONE[z.zone]}</b></button>{get("zone") === z.zone && " ✓"}<div className="small muted">{ZONE_HINT[z.zone]}</div></td><td className="num">{num(z.customers)}</td><td className="num">{money(z.revenue)}</td></tr>)}</tbody>
              </table>
            </div>
            <div className="card" style={{ overflowX: "auto" }}>
              <h3>{chosen.length ? chosen.join(", ") : "Best customers"}</h3>
              <p className="small muted" style={{ marginTop: 0 }}>The {data.people.length} who spent most.</p>
              <div style={{ maxHeight: 330, overflowY: "auto" }}>
                <table className="table"><tbody>{data.people.map((p) => (
                  <tr key={p.userId}><td><Link to={`/app/customers?${p.profileId ? `id=${p.profileId}` : `visitor=${encodeURIComponent(p.userId)}`}`}><b>{p.name ?? p.userId}</b></Link><div className="small muted">{PHASE[p.phase]} · seen {ago(p.lastSeen)}</div></td><td className="num">{money(p.spent)}<div className="small muted">{p.orders} order{p.orders === 1 ? "" : "s"}</div></td></tr>
                ))}</tbody></table>
              </div>
            </div>
          </div>
          {data.split.length > 0 && (
            <div className="card mb16" style={{ overflowX: "auto" }}>
              <h3>By {get("by")}</h3>
              <table className="table"><thead><tr><th>{get("by")}</th><th className="num">Customers</th>{(Object.keys(STAGE) as Stage[]).map((s) => <th key={s} className="num">{STAGE[s]}</th>)}<th className="num">Revenue</th></tr></thead>
                <tbody>{data.split.map((g) => <tr key={g.group}><td><b>{g.group}</b></td><td className="num">{num(g.customers)}</td>{(Object.keys(STAGE) as Stage[]).map((s) => <td key={s} className="num">{pct(g.stages[s] / g.customers)}</td>)}<td className="num">{money(g.revenue)}</td></tr>)}</tbody>
              </table>
            </div>
          )}
          <details className="card"><summary><b>How this is worked out</b></summary>
            <p>From your own events, with fixed rules. A person with a profile counts once, whatever number of devices they use. Visitors made up by a test simulation don't count.</p>
            <table className="table"><tbody>{(Object.keys(PHASE) as Phase[]).map((p) => <tr key={p}><td><b>{PHASE[p]}</b></td><td>{PHASE_HINT[p]}</td></tr>)}<tr><td><b>Usual rhythm</b></td><td>With three or more orders: one and a half times the average number of days between them (14 to 90 days). Otherwise 30 days.</td></tr></tbody></table>
          </details>
        </>
      )}
      {saving && data?.segment && <SaveAudience name={chosen.join(", ") || "Saved customers"} conditions={data.segment} onClose={() => setSaving(false)} onSaved={(a) => go(`/app/lifecycles?audience=${a.id}`)} />}
    </div>
  );
}
