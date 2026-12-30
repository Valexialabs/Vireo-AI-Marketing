// Returns: the requests customers sent, what they are about, and the rules of the page.
import { useState } from "react";
import { Link } from "react-router-dom";
import { ago, api, num, pct } from "../../api.ts";
import { Badge, BarList, Empty, Field, Icon, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave } from "../../ui.tsx";
import type { BarItem } from "../../ui.tsx";
import { CopyButton } from "./shared.tsx";

type Wants = "exchange" | "credit" | "refund";
interface Policy { on: boolean; days: number; wants: Wants[]; bonus: number; autoUpTo: number; reasons: string[]; intro: string }
interface Item { id: number; ref: string; name: string; email: string; phone: string; lines: { name: string; quantity: number }[]; amount: number; bonus: number; reason: string; note: string; wants: Wants; status: "requested" | "approved" | "declined" | "done"; code: string; created_at: string }
interface Data { policy: Policy; address: string; currency: string; requests: Item[]; delivered: number; totals: { waiting: number; recent: number; value: number; kept: number }; reasons: BarItem[]; products: BarItem[] }
const WANTS: Record<Wants, string> = { exchange: "Exchange", credit: "Store credit", refund: "Refund" };
const STATUS = { requested: ["New", "pending"], approved: ["Waiting for the goods", "running"], declined: ["Declined", "off"], done: ["Finished", "ok"] } as const;

function Rules({ data, onClose, onSaved }: { data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [p, setP] = useState({ ...data.policy, days: String(data.policy.days), bonus: String(data.policy.bonus), autoUpTo: String(data.policy.autoUpTo), reasons: data.policy.reasons.join("\n") });
  return (
    <Modal wide title="Return rules" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put("/returns", p), "Rules saved")) onSaved(); }}>Save</button></>}>
      <label className="row mb16"><Switch on={p.on} label="Return page is on" onChange={(on) => setP({ ...p, on })} /> <b>The page for customers is {p.on ? "on" : "off"}</b></label>
      <Field label="What customers can choose">{(Object.keys(WANTS) as Wants[]).map((w) => <label key={w} className="row mb8"><input type="checkbox" checked={p.wants.includes(w)} onChange={(e) => setP({ ...p, wants: e.target.checked ? [...p.wants, w] : p.wants.filter((x) => x !== w) })} /> {WANTS[w]}</label>)}</Field>
      <div className="grid g2">
        <Field label="Days to return" hint="Counted from the delivery date, or from the order date when the file had none. Check the law in your country for the minimum."><input className="input" type="number" min="1" max="365" aria-label="Days to return" value={p.days} onChange={(e) => setP({ ...p, days: e.target.value })} /></Field>
        <Field label="Extra for store credit (%)" hint="10 means: 100 back becomes 110 to spend with you."><input className="input" type="number" min="0" max="100" aria-label="Extra for store credit" value={p.bonus} onChange={(e) => setP({ ...p, bonus: e.target.value })} /></Field>
        <Field label={`Approve by itself up to (${data.currency})`} hint="0: a person looks at every request."><input className="input" type="number" min="0" aria-label="Approve by itself up to" value={p.autoUpTo} onChange={(e) => setP({ ...p, autoUpTo: e.target.value })} /></Field>
      </div>
      <Field label="Reasons" hint="One per line."><textarea className="input" rows={6} aria-label="Reasons" value={p.reasons} onChange={(e) => setP({ ...p, reasons: e.target.value })} /></Field>
      <Field label="Text at the top of the page"><textarea className="input" rows={2} aria-label="Text at the top" placeholder="Where to send the parcel, who pays for it…" value={p.intro} onChange={(e) => setP({ ...p, intro: e.target.value })} /></Field>
    </Modal>
  );
}

export default function Returns() {
  const { data, error, reload } = useFetch<Data>("/returns");
  const { save, busy } = useSave();
  const [rules, setRules] = useState(false);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const cash = (n: number) => `${data.currency}${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  const t = data.totals;
  const move = async (r: Item, status: Item["status"], ask?: string) => { if ((!ask || confirm(ask)) && (await save(() => api.post(`/returns/${r.id}/status`, { status }), "Saved"))) void reload(); };
  const finish = (r: Item) => move(r, "done", r.wants === "credit" ? `Have the goods arrived? This makes a code worth ${cash(r.amount * (1 + r.bonus / 100))}.` : r.wants === "refund" ? `Have the goods arrived, and did you pay back ${cash(r.amount)} in your shop? Vireo does not move money.` : "Have the goods arrived, and did you send the replacement?");
  return (
    <div className="page">
      <PageHead title="Returns" sub="Customers ask on a page of their own, and see an exchange or store credit before a refund."><Badge status={data.policy.on ? "on" : "off"}>{data.policy.on ? "On" : "Off"}</Badge><button className="needs-edit btn btn-dark" onClick={() => setRules(true)}><Icon name="sliders" /> Rules</button></PageHead>
      {!data.delivered && <p className="notice info">Vireo doesn't know any delivered orders yet, so customers can't return one. <Link to="/app/delivery">Load your orders in Delivery Risk</Link> first.</p>}
      {data.policy.on ? <div className="card mb16"><Field label="The page for your customers"><div className="row"><code className="address grow">{data.address}</code><CopyButton text={data.address} /><a className="btn btn-ghost btn-sm" href="/returns" target="_blank" rel="noreferrer">Open</a></div></Field></div> : <p className="notice info">The page for customers is off. Open Rules to switch it on.</p>}
      <div className="stat-row mb16"><Stat dark label="Waiting for you" value={num(t.waiting)} /><Stat label="Returns, last 90 days" value={num(t.recent)} sub={`worth ${cash(t.value)}`} /><Stat label="Kept in your shop" value={t.value ? pct(t.kept / t.value, 0) : "—"} sub="exchange or store credit" /></div>
      {t.recent > 0 && <div className="grid mb16" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}><div className="card"><div className="card-head"><h3>Why</h3></div><BarList items={data.reasons} /></div><div className="card"><div className="card-head"><h3>What comes back most</h3></div><BarList items={data.products} /></div></div>}
      <div className="card table-scroll" style={{ padding: 0 }}>
        {data.requests.length ? <table className="table"><thead><tr><th>Order</th><th>Products</th><th>Reason</th><th>Wants</th><th>Status</th><th /></tr></thead><tbody>{data.requests.map((r) => <tr key={r.id}>
          <td><b>{r.ref}</b><div className="small muted">{[r.name, r.email || r.phone].filter(Boolean).join(" · ")}</div><div className="small muted">{ago(r.created_at)}</div></td>
          <td>{r.lines.map((l, i) => <div key={i}>{l.quantity} × {l.name}</div>)}<div className="small muted">{cash(r.amount)}</div></td>
          <td>{r.reason}{r.note && <div className="small muted">“{r.note}”</div>}</td>
          <td>{WANTS[r.wants]}{r.wants === "credit" && <div className="small muted">{cash(r.amount * (1 + r.bonus / 100))}</div>}</td>
          <td><Badge status={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge>{r.code && <div className="row small mt8"><code>{r.code}</code><CopyButton text={r.code} /></div>}</td>
          <td><div className="needs-edit row" style={{ justifyContent: "flex-end" }}>{r.status === "requested" && <button className="btn btn-dark btn-sm" disabled={busy} onClick={() => void move(r, "approved")}>Approve</button>}{r.status === "approved" && <button className="btn btn-dark btn-sm" disabled={busy} onClick={() => void finish(r)}>Finish</button>}{(r.status === "requested" || r.status === "approved") && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void move(r, "declined", `Decline the return of order ${r.ref}?`)}>Decline</button>}</div></td>
        </tr>)}</tbody></table> : <Empty title="No returns yet">Requests from your customers appear here.</Empty>}
      </div>
      <p className="small muted">Vireo doesn't write to the customer: send them the answer and the code yourself. The webhook “return.done” can pass the code to your email service. A store credit code works once, for a year, in Vireo Commerce. If you sell somewhere else, make the same code there.</p>
      {rules && <Rules data={data} onClose={() => setRules(false)} onSaved={() => { setRules(false); void reload(); }} />}
    </div>
  );
}
