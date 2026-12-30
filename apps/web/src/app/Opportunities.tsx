// Products that sell better than their number of viewers suggests, and the other way round.
import { useState } from "react";
import { api, num } from "../api.ts";
import { Empty, Field, Icon, Loading, PageHead, useFetch, useSave } from "../ui.tsx";
import type { CollectionRow, Opportunity, OpportunityLevel } from "../types.ts";

const LEVEL: Record<OpportunityLevel, [label: string, color: string, hint: string]> = {
  gem: ["Hidden gem", "#1c5cab", "Sells well, seen by few. Show it to more people."],
  marginal: ["Promising", "#6da7ec", "Sells better than its views suggest."],
  average: ["As expected", "#9aa59f", "Views and sales match."],
  below: ["Below expected", "#eda06f", "Many views, fewer sales."],
  poor: ["Poor performer", "#c9501c", "Seen a lot, hardly sold. Check price, photo and text."],
};
const W = 560, H = 440, L = 46, B = 40, T = 14, R = 14;
const x = (v: number) => L + (v / 100) * (W - L - R);
const y = (v: number) => T + (1 - v / 100) * (H - T - B);

function Plot({ items, picked, onPick }: { items: Opportunity[]; picked: string[]; onPick: (sku: string) => void }) {
  const [over, setOver] = useState<Opportunity | null>(null);
  return (
    <div style={{ position: "relative" }}>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="group" aria-label="Products by visibility and sales">
        <rect x={x(0)} y={y(100)} width={x(100) - x(0)} height={y(0) - y(100)} fill="none" stroke="#e3ecdd" />
        {[50, 20, -20, -50].map((g) => <line key={g} x1={x(Math.max(0, -g))} y1={y(Math.max(0, g))} x2={x(Math.min(100, 100 - g))} y2={y(Math.min(100, 100 + g))} stroke="#dbe5d6" />)}
        {[0, 50, 100].map((t) => <g key={t}><text x={x(t)} y={H - 22} textAnchor="middle">{t}</text><text x={L - 8} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
        <text x={x(50)} y={H - 5} textAnchor="middle">Visibility score</text>
        <text transform={`translate(12 ${y(50)}) rotate(-90)`} textAnchor="middle">Sales score</text>
        {items.map((p) => (
          <g key={p.sku} role="button" tabIndex={0} aria-label={`${p.name}: visibility ${p.visibility}, sales ${p.sales}, ${LEVEL[p.level][0]}`} aria-pressed={picked.includes(p.sku)} style={{ cursor: "pointer" }} onMouseEnter={() => setOver(p)} onMouseLeave={() => setOver(null)} onFocus={() => setOver(p)} onBlur={() => setOver(null)} onClick={() => onPick(p.sku)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(p.sku); } }}>
            <circle cx={x(p.visibility)} cy={y(p.sales)} r="16" fill="transparent" />
            <circle cx={x(p.visibility)} cy={y(p.sales)} r={picked.includes(p.sku) ? 9 : 7} fill={LEVEL[p.level][1]} stroke={picked.includes(p.sku) ? "#08251a" : "#fff"} strokeWidth="2" />
          </g>
        ))}
        {items.filter((p) => p.level === "gem" || p.level === "poor").map((p) => <text key={p.sku} x={x(p.visibility) + (p.visibility > 60 ? -13 : 13)} y={y(p.sales) + 4} textAnchor={p.visibility > 60 ? "end" : "start"} style={{ fill: "var(--ink)", pointerEvents: "none" }}>{p.name}</text>)}
      </svg>
      {over && <div className="tip" style={{ left: `${(x(over.visibility) / W) * 100}%`, top: `${(y(over.sales) / H) * 100}%`, transform: `translate(${over.visibility > 60 ? "calc(-100% - 14px)" : "14px"}, ${over.sales < 30 ? "-100%" : "0"})` }}><b>{over.name}</b><br />{num(over.viewers)} viewers · {num(over.sold)} sold<br />{LEVEL[over.level][0]}</div>}
    </div>
  );
}

export default function Opportunities() {
  const [days, setDays] = useState(90);
  const [q, setQ] = useState("");
  const { data, error } = useFetch<Opportunity[]>(`/opportunities?days=${days}`, [days]);
  const { data: saved, reload } = useFetch<CollectionRow[]>("/collections");
  const { save, busy } = useSave();
  const [d, setD] = useState<{ id?: number; name: string; skus: string[] }>({ name: "", skus: [] });
  const toggle = (sku: string) => setD((c) => ({ ...c, skus: c.skus.includes(sku) ? c.skus.filter((s) => s !== sku) : [...c.skus, sku] }));
  const keep = async () => { if (await save(() => (d.id ? api.put(`/collections/${d.id}`, d) : api.post("/collections", d)), "Collection saved")) { setD({ name: "", skus: [] }); void reload(); } };
  const shown = data?.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="page">
      <PageHead title="Product opportunities" sub="Find products that deserve more attention, and show them together."><select className="input" style={{ width: 150 }} aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 28, 90].map((n) => <option key={n} value={n}>Last {n} days</option>)}</select></PageHead>
      {error ? <div className="card">{error}</div> : !data || !shown ? <Loading /> : data.length < 2 ? <div className="card"><Empty title="Not enough products">Add products in Commerce first.</Empty></div> : (
        <div className="metric-top mb16">
          <div className="card">
            <Plot items={data} picked={d.skus} onPick={toggle} />
            <div className="legend mt8">{Object.values(LEVEL).map(([l, c, h]) => <span key={l} title={h}><i style={{ background: c, borderRadius: "50%" }} />{l}</span>)}</div>
            <p className="small muted" style={{ marginBottom: 0 }}>Both scores compare a product with the others: 80 means more viewers, or more sold, than 80% of them.</p>
          </div>
          <div className="card" style={{ overflowX: "auto" }}>
            <input className="input mb8" aria-label="Search products" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} />
            <div style={{ maxHeight: 440, overflowY: "auto" }}>
              <table className="table"><thead><tr><th>Product</th><th className="num">Visibility</th><th className="num">Sales</th><th /></tr></thead>
                <tbody>{shown.map((p) => <tr key={p.sku}><td><b>{p.rank}. {p.name}</b><div className="small muted"><i className="dot" style={{ background: LEVEL[p.level][1] }} /> {LEVEL[p.level][0]}</div></td><td className="num">{p.visibility}</td><td className="num">{p.sales}</td><td className="num"><button className="needs-edit btn btn-ghost btn-sm" aria-pressed={d.skus.includes(p.sku)} aria-label={`${d.skus.includes(p.sku) ? "Take out" : "Add"} ${p.name}`} onClick={() => toggle(p.sku)}>{d.skus.includes(p.sku) ? "✓ Added" : "Add"}</button></td></tr>)}</tbody>
              </table>
            </div>
          </div>
        </div>
      )}
      <div className="card">
        <h3>Collections</h3>
        <p className="muted" style={{ marginTop: 0 }}>Show one on a page: in the page editor add a Products block and choose the collection. On your own website: <code>vireo.recommend("collection:1")</code>.</p>
        <div className="needs-edit row wrap mb16" style={{ alignItems: "end" }}>
          <Field label={d.id ? "Change collection" : `New collection: ${d.skus.length} product${d.skus.length === 1 ? "" : "s"} picked`}><input className="input" aria-label="Collection name" placeholder="Name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
          <button className="btn btn-dark" style={{ marginBottom: 14 }} disabled={busy || !d.name.trim() || !d.skus.length} onClick={() => void keep()}>Save</button>
          {(d.id || d.skus.length > 0) && <button className="btn btn-ghost" style={{ marginBottom: 14 }} onClick={() => setD({ name: "", skus: [] })}>Cancel</button>}
        </div>
        {saved?.map((c) => <div key={c.id} className="row" style={{ padding: "8px 0", borderTop: "1px solid #eaf1e5" }}><div className="grow"><b>{c.name}</b><div className="small muted">{c.skus.map((s) => data?.find((p) => p.sku === s)?.name ?? s).join(", ")} · <code>collection:{c.id}</code></div></div><button className="needs-edit btn btn-ghost btn-sm" onClick={() => setD({ id: c.id, name: c.name, skus: c.skus })}>Change</button><button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${c.name}`} onClick={async () => { if (confirm(`Delete "${c.name}"?`) && (await save(() => api.del(`/collections/${c.id}`), "Deleted"))) void reload(); }}><Icon name="trash" size={15} /></button></div>)}
      </div>
    </div>
  );
}
