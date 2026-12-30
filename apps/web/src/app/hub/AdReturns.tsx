// Ad returns: cost, sales and profit per channel and campaign.
import { useState } from "react";
import { api, money, num } from "../../api.ts";
import { Badge, Empty, Field, Icon, LineChart, Loading, Modal, PageHead, Stat, useFetch, useSave, useToast } from "../../ui.tsx";
import type { SpendRow } from "@vireo/db/types";
import { ImportModal } from "./shared.tsx";

interface Line { spend: number; clicks: number; impressions: number; orders: number; revenue: number; newCustomers: number; profit: number; return: number | null; perOrder: number | null; perCustomer: number | null; verdict: "none" | "early" | "good" | "close" | "bad" }
interface Data {
  from: string; to: string; margin: number; breakEven: number; total: Line; channels: (Line & { id: string; label: string })[]; campaigns: (Line & { id: string; channel: string; name: string })[];
  other: { source: string; orders: number; revenue: number; newCustomers: number }[]; days: { x: string; spend: number; revenue: number }[];
  budgets: { id: string; label: string; budget: number | null; spent: number; expected: number }[]; choices: { id: string; label: string }[]; settings: { margin: number; budgets: Record<string, number> }; entries: SpendRow[];
}
const VERDICT: Record<Line["verdict"], [css: string, text: string]> = { none: ["draft", "No costs loaded"], early: ["draft", "Too early to say"], good: ["on", "Earns money"], close: ["paused", "Almost even"], bad: ["lost", "Loses money"] };
const day = (offset: number) => new Date(Date.now() - offset * 86400000).toISOString().slice(0, 10);
const dollars = (n: number | null) => (n == null ? "—" : `${n < 0 ? "-" : ""}$${Math.abs(n).toLocaleString(undefined, { maximumFractionDigits: Math.abs(n) < 100 ? 2 : 0 })}`);

function Rows({ rows, first }: { rows: (Line & { id: string; title: string; sub?: string })[]; first: string }) {
  return (
    <div className="card table-scroll mb16" style={{ padding: 0 }}><table className="table">
      <thead><tr><th>{first}</th><th className="num">Cost</th><th className="num">Orders</th><th className="num">Sales</th><th className="num">Sales per $1</th><th className="num">Cost per new customer</th><th className="num">Profit</th><th>Verdict</th></tr></thead>
      <tbody>{rows.map((c) => <tr key={c.id}><td><b>{c.title}</b>{c.sub && <div className="small muted">{c.sub}</div>}</td><td className="num">{dollars(c.spend)}</td><td className="num">{num(c.orders)}</td><td className="num">{dollars(c.revenue)}</td><td className="num">{c.return === null ? "—" : `$${c.return.toFixed(2)}`}</td><td className="num">{dollars(c.perCustomer)}</td><td className="num"><b>{dollars(c.profit)}</b></td><td><Badge status={VERDICT[c.verdict][0]}>{VERDICT[c.verdict][1]}</Badge></td></tr>)}</tbody>
    </table></div>
  );
}
function Settings({ data, onClose, onSaved }: { data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [margin, setMargin] = useState(String(data.settings.margin));
  const [budgets, setBudgets] = useState<Record<string, string>>(Object.fromEntries(Object.entries(data.settings.budgets).map(([k, v]) => [k, String(v)])));
  return (
    <Modal title="Margin and budgets" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put("/ad-returns/settings", { margin, budgets }), "Saved")) onSaved(); }}>Save</button></>}>
      <Field label="What is left of $100 in sales, before ads?" hint="Take off the product, packaging, delivery and payment costs. 40 means you keep $40."><input className="input" type="number" min="1" max="100" aria-label="Margin" value={margin} onChange={(e) => setMargin(e.target.value)} /></Field>
      <h3 className="mb8">Budget per month</h3>
      <div className="grid g2">{data.choices.map((c) => <Field key={c.id} label={c.label}><input className="input" type="number" min="0" aria-label={`Budget for ${c.label}`} placeholder="No budget" value={budgets[c.id] ?? ""} onChange={(e) => setBudgets({ ...budgets, [c.id]: e.target.value })} /></Field>)}</div>
    </Modal>
  );
}
function AddCost({ data, onClose, onSaved }: { data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [d, setD] = useState({ day: day(0), channel: "google", campaign: "", amount: "", clicks: "" });
  const input = (k: "campaign" | "amount" | "clicks", label: string, type = "text", hint?: string) => <Field label={label} hint={hint}><input className="input" type={type} min="0" aria-label={label} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} /></Field>;
  return (
    <Modal wide title="Costs by hand" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Close</button><button className="btn btn-dark" disabled={busy || !d.amount} onClick={async () => { if (await save(() => api.post("/ad-returns/spend", d), "Cost saved")) { setD({ ...d, amount: "", clicks: "" }); onSaved(); } }}>Save cost</button></>}>
      <div className="grid g2"><Field label="Day"><input className="input" type="date" aria-label="Day" value={d.day} onChange={(e) => setD({ ...d, day: e.target.value })} /></Field><Field label="Channel"><select className="input" aria-label="Channel" value={d.channel} onChange={(e) => setD({ ...d, channel: e.target.value })}>{data.choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>{input("campaign", "Campaign", "text", "The same name as in your links.")}{input("amount", "Cost in $", "number")}{input("clicks", "Clicks (optional)", "number")}</div>
      <h3 className="mb8">Latest costs</h3>
      {data.entries.length ? <div style={{ maxHeight: 260, overflow: "auto" }}><table className="table"><tbody>{data.entries.map((e) => <tr key={e.id}><td>{e.day}</td><td>{data.choices.find((c) => c.id === e.channel)?.label}<div className="small muted">{e.campaign}</div></td><td className="num">{dollars(e.amount)}</td><td className="num"><button className="btn btn-ghost btn-sm" aria-label="Delete this cost" onClick={async () => { if (await save(() => api.del(`/ad-returns/spend/${e.id}`), "Deleted")) onSaved(); }}><Icon name="trash" size={15} /></button></td></tr>)}</tbody></table></div> : <p className="muted">None yet.</p>}
    </Modal>
  );
}

export default function AdReturns() {
  const [days, setDays] = useState(30);
  const { data, error, reload } = useFetch<Data>(`/ad-returns?from=${day(days - 1)}&to=${day(0)}`, [days]);
  const toast = useToast();
  const [modal, setModal] = useState<"import" | "settings" | "add" | null>(null);
  const [channel, setChannel] = useState("google");
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const t = data.total;
  return (
    <div className="page">
      <PageHead title="Ad returns" sub="What your ads cost, what they sold, and what is left."><select className="input" style={{ width: "auto" }} aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>{[7, 30, 90, 365].map((n) => <option key={n} value={n}>Last {n} days</option>)}</select><button className="needs-edit btn btn-ghost" onClick={() => setModal("settings")}>Margin and budgets</button><button className="needs-edit btn btn-ghost" onClick={() => setModal("add")}>Costs by hand</button><button className="needs-edit btn btn-dark" onClick={() => setModal("import")}><Icon name="download" /> Load a report</button></PageHead>
      {!data.channels.length ? <div className="card mb16"><Empty title="No costs yet">Download a report by day from Google Ads, Meta or TikTok, and load it here.</Empty></div> : <>
        <div className="stat-row mb16"><Stat dark label="Profit after ads" value={dollars(t.profit)} sub={`you keep ${data.margin}% of sales`} /><Stat label="Cost" value={money(t.spend)} /><Stat label="Sales from ads" value={money(t.revenue)} sub={`${num(t.orders)} orders`} /><Stat label="Sales per $1 of ads" value={t.return === null ? "—" : `$${t.return.toFixed(2)}`} sub={`you need $${data.breakEven.toFixed(2)} to break even`} /><Stat label="Cost per new customer" value={dollars(t.perCustomer)} /></div>
        <div className="card mb16"><div className="card-head"><h3>Cost and sales per day</h3></div><LineChart data={data.days} series={[{ key: "revenue", label: "Sales from ads" }, { key: "spend", label: "Cost", color: "#eb6834" }]} format={(v) => `$${Math.round(v).toLocaleString()}`} xFormat={(x) => String(x).slice(5)} /></div>
        <h2 className="sec-title">Channels</h2><Rows first="Channel" rows={data.channels.map((c) => ({ ...c, title: c.label }))} />
        <h2 className="sec-title">Campaigns</h2><Rows first="Campaign" rows={data.campaigns.map((c) => ({ ...c, title: c.name, sub: c.channel }))} />
      </>}
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
        <div className="card"><div className="card-head"><h3>Budgets this month</h3></div>{data.budgets.length ? data.budgets.map((b) => { const share = b.budget ? b.spent / b.budget : 0; const over = !!b.budget && b.expected > b.budget * 1.1; return <div key={b.id} className="mb16"><div className="row small"><b className="grow">{b.label}</b><span>{dollars(b.spent)}{b.budget ? ` of ${dollars(b.budget)}` : ", no budget set"}</span></div>{b.budget && <div className="bar-track mt8"><div className="bar-fill" style={{ width: `${Math.min(100, share * 100)}%`, background: over ? "#eb6834" : undefined }} /></div>}<div className="small muted mt8">{over ? "Will go over: " : "On course for "}{dollars(b.expected)} at the end of the month</div></div>; }) : <p className="muted">Set a budget per channel under “Margin and budgets”.</p>}</div>
        <div className="card"><div className="card-head"><h3>Orders from other sources</h3></div>{data.other.length ? <table className="table"><thead><tr><th>Source</th><th className="num">Orders</th><th className="num">Sales</th></tr></thead><tbody>{data.other.map((o) => <tr key={o.source}><td>{o.source.replace(/_/g, " ")}</td><td className="num">{num(o.orders)}</td><td className="num">{dollars(o.revenue)}</td></tr>)}</tbody></table> : <p className="muted">None in this period.</p>}</div>
      </div>
      <p className="small muted mt16">An order counts for an ad when the customer's last visit came through a link tagged as an ad (medium cpc, paid or display), or with a campaign name you loaded costs for. Orders after a “look now, buy next week on another phone” are missed, so real returns are often a little higher.</p>
      {modal === "import" && <ImportModal title="Load an ad report" hint="Export a report split by day, as CSV. Read are: day, cost, campaign, clicks and impressions. Loading a day again replaces it." onClose={() => setModal(null)} extra={<Field label="Where is it from?" hint="Not needed when the file has a channel column."><select className="input" aria-label="Channel of this report" value={channel} onChange={(e) => setChannel(e.target.value)}>{data.choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>} onLoad={async (text) => { const r = await api.post<{ added: number; skipped: number }>("/ad-returns/import", { text, channel }); toast(`${r.added} lines loaded${r.skipped ? `, ${r.skipped} left out (no clear date or cost)` : ""}`); void reload(); }} />}
      {modal === "settings" && <Settings data={data} onClose={() => setModal(null)} onSaved={() => { setModal(null); void reload(); }} />}
      {modal === "add" && <AddCost data={data} onClose={() => setModal(null)} onSaved={() => void reload()} />}
    </div>
  );
}
