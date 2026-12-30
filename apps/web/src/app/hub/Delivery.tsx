// Delivery risk: which cash-on-delivery orders come back, what that costs, and which open orders to check first.
import { useState } from "react";
import { api, num, pct } from "../../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave } from "../../ui.tsx";
import { FileText } from "./shared.tsx";

interface Setup { currency: string; dial: string; confirmText: string; costs: { forward: number; back: number; packing: number; stock: number }; rules: { on: boolean; maxTotal: number | null; pins: string[]; refusals: number; confirmAt: number; prepaidAt: number; message: string } }
interface Tally { n: number; back: number }
interface OpenOrder { id: number; ref: string; ordered_on: string; name: string; total: number; pincode: string; confirmed: boolean; chance: number | null; reasons: string[]; refused: number; advice: { cod: "allow" | "confirm" | "prepaid"; why: string }; whatsapp: string | null }
interface Data { setup: Setup; days: number; total: Tally; cod: Tally; prepaid: Tally; lost: { each: number; cost: number; sales: number }; groups: Record<"pincode" | "courier" | "product", (Tally & { label: string })[]>; history: { have: number; needed: number; back: number }; open: OpenOrder[]; openCount: number; orders: number }
interface Report { orders: number; added: number; changed: number; skipped: number; statuses: Record<string, number>; notes: string[]; applied: boolean }

const STATUS: Record<string, string> = { open: "not sent yet", shipped: "on the way", delivered: "delivered", came_back: "came back", cancelled: "cancelled" };
const ADVICE = { allow: ["Send it", "ok"], confirm: ["Ask first", "pending"], prepaid: ["Ask for payment", "critical"] } as const;
const GROUPS = { pincode: "Postcode", courier: "Courier", product: "Product" } as const;
const rate = (t: Tally) => (t.n ? pct(t.back / t.n) : "—");

function Load({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { save, busy } = useSave();
  const [text, setText] = useState("");
  const [r, setR] = useState<Report | null>(null);
  const send = (apply: boolean) => save(async () => { setR(await api.post<Report>("/delivery/import", { text, apply })); if (apply) onDone(); }, apply ? "Orders loaded" : undefined);
  return (
    <Modal wide title="Load orders" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button>{r ? <button className="btn btn-dark" disabled={busy || !(r.added + r.changed)} onClick={() => void send(true)}>{busy ? "Loading…" : `Load ${num(r.added + r.changed)} orders`}</button> : <button className="btn btn-dark" disabled={busy || !text.trim()} onClick={() => void send(false)}>{busy ? "Reading…" : "Check the file"}</button>}</>}>
      <table className="table mb16"><thead><tr><th>File</th><th>What Vireo takes from it</th></tr></thead><tbody>
        <tr><td><b>Your shop's orders</b><div className="small muted">Shopify: Orders, Export, CSV</div></td><td>Order number, date, payment method, total, phone, email, postcode, products</td></tr>
        <tr><td><b>Your courier's report</b><div className="small muted">Any courier or shipping panel, CSV</div></td><td>Order number, delivery status, courier, delivery date</td></tr>
      </tbody></table>
      <FileText value={text} onChange={(t) => { setText(t); setR(null); }} hint="Load both, one after the other. Vireo joins them by order number. Loading a file twice changes nothing." />
      {r && <>
        <div className="stat-row mb8"><Stat dark label="New" value={num(r.added)} /><Stat label="Updated" value={num(r.changed)} /><Stat label="Left out" value={num(r.skipped)} /></div>
        <p>{Object.entries(r.statuses).map(([k, n]) => `${num(n)} ${STATUS[k] ?? k}`).join(" · ")}</p>
        {r.notes.length > 0 && <ul className="small muted">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <p className="small muted">Nothing is saved until you click Load.</p>
      </>}
    </Modal>
  );
}

function SetupForm({ setup, onClose, onSaved }: { setup: Setup; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [c, setC] = useState({ forward: String(setup.costs.forward), back: String(setup.costs.back), packing: String(setup.costs.packing), stock: String(setup.costs.stock) });
  const [r, setR] = useState({ ...setup.rules, maxTotal: String(setup.rules.maxTotal ?? ""), pins: setup.rules.pins.join(", "), refusals: String(setup.rules.refusals), confirmAt: String(setup.rules.confirmAt), prepaidAt: String(setup.rules.prepaidAt) });
  const [s, setS] = useState({ currency: setup.currency, dial: setup.dial, confirmText: setup.confirmText });
  const cost = (k: keyof typeof c, label: string, hint?: string) => <Field label={label} hint={hint}><input className="input" type="number" min="0" aria-label={label} value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} /></Field>;
  return (
    <Modal wide title="Costs and rules" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put("/delivery", { ...s, costs: c, rules: r }), "Saved")) onSaved(); }}>Save</button></>}>
      <h3 className="mb8">What one returned parcel costs you</h3>
      <div className="grid g2">{cost("forward", "Sending it")}{cost("back", "The way back")}{cost("packing", "Packing and handling")}{cost("stock", "Damaged goods", "The average per returned parcel. Fill in 0 if you can sell everything again.")}</div>
      <h3 className="mt16 mb8">Who may pay on delivery</h3>
      <label className="row mb16"><Switch on={r.on} label="Checkout rules are on" onChange={(on) => setR({ ...r, on })} /> <span><b>Checkout rules are {r.on ? "on" : "off"}</b><span className="small muted"> · they only work when your checkout asks Vireo (see Developers)</span></span></label>
      <div className="grid g2">
        <Field label="Largest order" hint="Above this, customers pay online. Empty: no limit."><input className="input" type="number" min="0" aria-label="Largest order" value={r.maxTotal} onChange={(e) => setR({ ...r, maxTotal: e.target.value })} /></Field>
        <Field label="Refused orders" hint="After this many, a customer pays online. 0: never."><input className="input" type="number" min="0" max="50" aria-label="Refused orders" value={r.refusals} onChange={(e) => setR({ ...r, refusals: e.target.value })} /></Field>
        <Field label="Ask first, from a chance of (%)"><input className="input" type="number" min="0" max="100" aria-label="Ask first, from" value={r.confirmAt} onChange={(e) => setR({ ...r, confirmAt: e.target.value })} /></Field>
        <Field label="Pay online, from a chance of (%)"><input className="input" type="number" min="0" max="100" aria-label="Pay online, from" value={r.prepaidAt} onChange={(e) => setR({ ...r, prepaidAt: e.target.value })} /></Field>
      </div>
      <Field label="Postcodes without cash on delivery" hint="Separate them with commas. 1100* means every postcode that starts with 1100."><textarea className="input" rows={2} aria-label="Postcodes without cash on delivery" placeholder="110001, 1100*" value={r.pins} onChange={(e) => setR({ ...r, pins: e.target.value })} /></Field>
      <Field label="What the customer reads when they have to pay online"><input className="input" aria-label="What the customer reads" value={r.message} onChange={(e) => setR({ ...r, message: e.target.value })} /></Field>
      <h3 className="mt16 mb8">WhatsApp message</h3>
      <Field label="Text" hint="{name}, {order} and {total} are filled in for each order. You send the message yourself."><textarea className="input" rows={3} aria-label="WhatsApp text" value={s.confirmText} onChange={(e) => setS({ ...s, confirmText: e.target.value })} /></Field>
      <div className="grid g2"><Field label="Country code" hint="For phone numbers without one, such as 91."><input className="input" inputMode="numeric" aria-label="Country code" value={s.dial} onChange={(e) => setS({ ...s, dial: e.target.value })} /></Field><Field label="Currency sign"><input className="input" maxLength={4} aria-label="Currency sign" value={s.currency} onChange={(e) => setS({ ...s, currency: e.target.value })} /></Field></div>
    </Modal>
  );
}

export default function Delivery() {
  const [days, setDays] = useState(90);
  const { data, error, reload } = useFetch<Data>(`/delivery?days=${days}`, [days]);
  const { save, busy } = useSave();
  const [modal, setModal] = useState<"load" | "setup" | null>(null);
  const [group, setGroup] = useState<keyof typeof GROUPS>("pincode");
  const [less, setLess] = useState(20);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const cash = (n: number) => `${data.setup.currency}${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  const act = async (o: OpenOrder, action: "confirm" | "cancel") => {
    if (action === "cancel" && !confirm(`Cancel order ${o.ref} here? Cancel it in your shop too: Vireo can't do that for you.`)) return;
    if (await save(() => api.post(`/delivery/orders/${o.id}`, { action }), action === "confirm" ? "Marked as confirmed" : "Cancelled")) void reload();
  };
  const g = data.groups[group];
  const learned = data.history.have >= data.history.needed && data.history.back > 0;
  return (
    <div className="page">
      <PageHead title="Delivery risk" sub="Cash-on-delivery orders that come back unpaid (RTO): why, what they cost, and which ones to check before you send them.">
        <button className="needs-edit btn btn-ghost" onClick={() => setModal("setup")}><Icon name="sliders" /> Costs and rules</button>
        <button className="needs-edit btn btn-dark" onClick={() => setModal("load")}><Icon name="plus" /> Load orders</button>
      </PageHead>
      {!data.orders ? <div className="card"><Empty title="No orders yet">Load your shop's order file and your courier's delivery report. Vireo then shows what comes back.</Empty></div> : <>
        <div className="tabs">{[30, 90, 365].map((d) => <button key={d} className={`tab ${d === days ? "active" : ""}`} onClick={() => setDays(d)}>{d === 365 ? "Last year" : `Last ${d} days`}</button>)}</div>
        <div className="stat-row mb16">
          <Stat dark label="Came back" value={rate(data.total)} sub={`${num(data.total.back)} of ${num(data.total.n)} finished orders`} />
          <Stat label="Cash on delivery" value={rate(data.cod)} sub={`${num(data.cod.back)} of ${num(data.cod.n)}`} />
          <Stat label="Paid online" value={rate(data.prepaid)} sub={`${num(data.prepaid.back)} of ${num(data.prepaid.n)}`} />
          <Stat label="What it cost you" value={data.lost.each ? cash(data.lost.cost) : "—"} sub={data.lost.each ? `${cash(data.lost.each)} for each parcel` : "Fill in your costs first"} />
        </div>
        <div className="grid mb16" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
          <div className="card">
            <div className="card-head wrap"><h3 className="grow">Where it goes wrong</h3><div className="chips">{(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((k) => <button key={k} className={`chip ${k === group ? "on" : ""}`} onClick={() => setGroup(k)}>{GROUPS[k]}</button>)}</div></div>
            {g.length ? <table className="table"><thead><tr><th>{GROUPS[group]}</th><th className="num">Orders</th><th className="num">Came back</th></tr></thead><tbody>{g.map((x) => <tr key={x.label}><td><b>{x.label}</b></td><td className="num">{num(x.n)}</td><td className="num"><b>{rate(x)}</b></td></tr>)}</tbody></table> : <p className="muted">Nothing to compare yet.{group !== "courier" && " A line appears from 5 finished orders."}</p>}
          </div>
          <div className="card">
            <div className="card-head"><h3>What fewer returns would save</h3></div>
            {data.lost.each ? <>
              <Field label={`If ${less}% fewer orders came back`}><input type="range" min="5" max="60" step="5" aria-label="Fewer orders that come back" value={less} onChange={(e) => setLess(Number(e.target.value))} /></Field>
              <p style={{ fontSize: 28, margin: "4px 0" }}><b>{cash(data.lost.cost * less / 100)}</b></p>
              <p className="small muted">in {days} days: {num(data.total.back)} parcels came back, at {cash(data.lost.each)} each. Those orders were worth {cash(data.lost.sales)}.</p>
            </> : <p className="muted">Click Costs and rules and fill in what a returned parcel costs you.</p>}
          </div>
        </div>
        <div className="card" style={{ padding: 0 }}>
          <div className="card-head wrap" style={{ padding: "16px 20px 0" }}><h3 className="grow">Cash-on-delivery orders to check before sending{data.openCount > 0 && ` (${num(data.openCount)})`}</h3></div>
          {!learned && <p className="notice info" style={{ margin: "12px 20px" }}>{data.history.have < data.history.needed ? `Vireo shows a chance from ${data.history.needed} finished cash-on-delivery orders. You have ${num(data.history.have)}.` : "None of your cash-on-delivery orders came back so far, so there is nothing to learn from."} Until then, only your own rules count.</p>}
          {data.open.length ? <div className="table-scroll"><table className="table"><thead><tr><th>Order</th><th className="num">Total</th><th className="num">Chance it comes back</th><th>Why</th><th>Advice</th><th /></tr></thead><tbody>{data.open.map((o) => <tr key={o.id}>
            <td><b>{o.ref}</b><div className="small muted">{[o.name, o.pincode].filter(Boolean).join(" · ")}</div><div className="small muted" style={{ whiteSpace: "nowrap" }}>{o.ordered_on}</div></td>
            <td className="num">{cash(o.total)}</td><td className="num"><b>{o.chance === null ? "—" : pct(o.chance, 0)}</b></td>
            <td className="small">{o.reasons.length ? o.reasons.map((x) => <div key={x}>{x}</div>) : <span className="muted">Nothing unusual</span>}</td>
            <td>{o.confirmed ? <Badge status="ok">Confirmed</Badge> : <><Badge status={ADVICE[o.advice.cod][1]}>{ADVICE[o.advice.cod][0]}</Badge>{o.advice.cod === "prepaid" && <div className="small muted">{o.advice.why}</div>}</>}</td>
            <td><div className="row" style={{ justifyContent: "flex-end" }}>{o.whatsapp && !o.confirmed && <a className="btn btn-ghost btn-sm" href={o.whatsapp} target="_blank" rel="noreferrer">WhatsApp</a>}{!o.confirmed && <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => void act(o, "confirm")}>Confirmed</button>}<button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => void act(o, "cancel")}>Cancel</button></div></td>
          </tr>)}</tbody></table></div> : <Empty title="Nothing to check">Open cash-on-delivery orders appear here after you load your shop's order file.</Empty>}
        </div>
        <p className="small muted">The chance is worked out with fixed rules from your own finished orders of the last year: postcode, order size, product and customer. It is an estimate, not a fact about a person.</p>
      </>}
      {modal === "load" && <Load onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} />}
      {modal === "setup" && <SetupForm setup={data.setup} onClose={() => setModal(null)} onSaved={() => { setModal(null); void reload(); }} />}
    </div>
  );
}
