// Delivery risk: which cash-on-delivery orders come back, what that costs, and which open orders to check first.
import { useState } from "react";
import { api, num, pct } from "../../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave } from "../../ui.tsx";
import { CopyButton, FileText, Filters, FirstSteps } from "./shared.tsx";

interface Setup { currency: string; dial: string; confirmText: string; payText: string; helpText: string; lateText: string; offers: { cashFee: number; onlinePercent: number; onlineMax: number; partPercent: number; payLink: string }; tracking: { on: boolean; link: string; phone: string; products: boolean; lateDays: number }; costs: { forward: number; back: number; packing: number; stock: number }; rules: { on: boolean; maxTotal: number | null; pins: string[]; refusals: number; confirmAt: number; prepaidAt: number; message: string } }
interface Tally { n: number; back: number }
interface OpenOrder { id: number; ref: string; ordered_on: string; name: string; total: number; pincode: string; confirmed: boolean; chance: number | null; reasons: string[]; refused: number; advice: { cod: "allow" | "confirm" | "prepaid"; why: string }; whatsapp: string | null; offer: string | null; courier: string | null }
interface Parcel { id: number; ref: string; name: string; total: number; pincode: string; courier: string; tracking: string; payment: string; problem: string; out: number; limit: number; asked: boolean; link: string | null; whatsapp: string | null }
interface Area { area: string; n: number; courier: string; back: number; days: number | null; others: { back: number; days: number | null } }
interface Data { parcels: Parcel[]; parcelCount: number; areas: Area[]; speed: { half: number; most: number; n: number } | null; trackAddress: string; sent: number; setup: Setup; days: number; total: Tally; cod: Tally; prepaid: Tally; lost: { each: number; cost: number; sales: number }; groups: Record<"pincode" | "courier" | "product", (Tally & { label: string })[]>; history: { have: number; needed: number; back: number }; open: OpenOrder[]; openCount: number; risky: number; orders: number; finished: number }
interface Report { orders: number; added: number; changed: number; skipped: number; statuses: Record<string, number>; notes: string[]; applied: boolean }

const STATUS: Record<string, string> = { open: "not sent yet", shipped: "on the way", delivered: "delivered", came_back: "came back", cancelled: "cancelled" };
const ADVICE = { allow: ["Send it", "running"], confirm: ["Ask first", "paused"], prepaid: ["Ask for payment", "lost"] } as const;
type Show = "check" | "all" | "confirmed";
const risky = (o: OpenOrder): boolean => !o.confirmed && o.advice.cod !== "allow";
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
        <tr><td><b>Your courier's report</b><div className="small muted">Any courier or shipping panel, CSV</div></td><td>Order number, delivery status, courier, tracking number, delivery date, why a delivery failed</td></tr>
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
  const [o, setO] = useState({ cashFee: String(setup.offers.cashFee || ""), onlinePercent: String(setup.offers.onlinePercent || ""), onlineMax: String(setup.offers.onlineMax || ""), partPercent: String(setup.offers.partPercent || "") });
  const offer = (k: keyof typeof o, label: string, hint: string, max?: number) => <Field label={label} hint={hint}><input className="input" type="number" min="0" max={max} placeholder="0" aria-label={label} value={o[k]} onChange={(e) => setO({ ...o, [k]: e.target.value })} /></Field>;
  const cost = (k: keyof typeof c, label: string, hint?: string) => <Field label={label} hint={hint}><input className="input" type="number" min="0" aria-label={label} value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} /></Field>;
  return (
    <Modal wide title="Costs and rules" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put("/delivery", { costs: c, rules: r, offers: o }), "Saved")) onSaved(); }}>Save</button></>}>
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
      <h3 className="mt16 mb8">Make paying online the better choice</h3>
      <p className="small muted" style={{ marginTop: 0 }}>Vireo works out these amounts for your checkout. Your checkout shows them and takes the payment. Leave a box empty to skip it.</p>
      <div className="grid g2">
        {offer("onlinePercent", "Discount for paying online (%)", "Also offered on WhatsApp for orders you have not sent yet.", 90)}
        {offer("onlineMax", "Never more than", "The largest discount, as an amount. Empty: no limit.")}
        {offer("cashFee", "Price for cash on delivery", "Added to orders that are paid at the door.")}
        {offer("partPercent", "Pay a part now (%)", "For customers who would have to pay online: this part now, the rest at the door. Not for the postcodes above.", 99)}
      </div>
    </Modal>
  );
}

/** Everything the customer reads: the page to follow an order, and the four messages. */
function TalkForm({ data, onClose, onSaved }: { data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const { setup } = data;
  const [t, setT] = useState({ ...setup.tracking, lateDays: String(setup.tracking.lateDays) });
  const [s, setS] = useState({ currency: setup.currency, dial: setup.dial, confirmText: setup.confirmText, payText: setup.payText, helpText: setup.helpText, lateText: setup.lateText });
  const [payLink, setPayLink] = useState(setup.offers.payLink);
  const text = (k: "confirmText" | "payText" | "helpText" | "lateText", label: string, hint: string) => <Field label={label} hint={hint}><textarea className="input" rows={3} aria-label={label} value={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.value })} /></Field>;
  return (
    <Modal wide title="Messages and order page" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put("/delivery", { ...s, tracking: t, offers: { payLink } }), "Saved")) onSaved(); }}>Save</button></>}>
      <h3 className="mb8">The page where customers follow their order</h3>
      <label className="row mb16"><Switch on={t.on} label="Order page is on" onChange={(on) => setT({ ...t, on })} /> <b>The page is {t.on ? "on" : "off"}</b></label>
      <Field label="Your courier's tracking page" hint="Put {tracking} where the parcel number goes, such as https://courier.com/track/{tracking}"><input className="input" aria-label="Your courier's tracking page" placeholder="https://" value={t.link} onChange={(e) => setT({ ...t, link: e.target.value })} /></Field>
      <div className="grid g2">
        <Field label="Your WhatsApp number for questions" hint="With the country code. Empty: no button."><input className="input" inputMode="tel" aria-label="Your WhatsApp number" value={t.phone} onChange={(e) => setT({ ...t, phone: e.target.value })} /></Field>
        <Field label="A parcel is late after (days)" hint="Only used until Vireo knows how long your deliveries take."><input className="input" type="number" min="1" max="90" aria-label="A parcel is late after" value={t.lateDays} onChange={(e) => setT({ ...t, lateDays: e.target.value })} /></Field>
      </div>
      <label className="row mb16"><input type="checkbox" checked={t.products} onChange={(e) => setT({ ...t, products: e.target.checked })} /> <span>Show products they may like<span className="small muted"> · needs the product address from Product Feeds</span></span></label>
      <h3 className="mt16 mb8">WhatsApp messages</h3>
      <p className="small muted" style={{ marginTop: 0 }}>{"{name}, {order} and {total} are filled in for each order. You press send yourself."}</p>
      {text("confirmText", "Ask first", "For cash-on-delivery orders that you have not sent yet.")}
      {text("payText", "Offer to pay online", "{saving} and {newtotal} come from your discount for paying online, {link} is your payment page.")}
      <Field label="Your payment page"><input className="input" aria-label="Your payment page" placeholder="https://" value={payLink} onChange={(e) => setPayLink(e.target.value)} /></Field>
      {text("helpText", "The courier could not deliver", "{track} is the order page, when it is on.")}
      {text("lateText", "The parcel is late", "{track} is the order page, when it is on.")}
      <div className="grid g2"><Field label="Country code" hint="For phone numbers without one, such as 91."><input className="input" inputMode="numeric" aria-label="Country code" value={s.dial} onChange={(e) => setS({ ...s, dial: e.target.value })} /></Field><Field label="Currency sign"><input className="input" maxLength={4} aria-label="Currency sign" value={s.currency} onChange={(e) => setS({ ...s, currency: e.target.value })} /></Field></div>
    </Modal>
  );
}

/** Parcels on their way that went wrong or are late. After a message a parcel rests for two days. */
function Parcels({ data, cash, busy, onAsked }: { data: Data; cash: (n: number) => string; busy: boolean; onAsked: (p: Parcel) => void }) {
  const lists = { failed: data.parcels.filter((p) => !p.asked && p.problem), late: data.parcels.filter((p) => !p.asked && !p.problem), asked: data.parcels.filter((p) => p.asked) };
  const [pick, setPick] = useState<keyof typeof lists | null>(null);
  const show = pick ?? (lists.failed.length ? "failed" : lists.late.length ? "late" : "asked");
  return (
    <div className="card mb16">
      <div className="card-head wrap"><h3 className="grow">Parcels that need your help</h3>{data.parcels.length > 0 && <Filters label="Which parcels" value={show} onChange={setPick} options={[["failed", "Could not deliver", lists.failed.length], ["late", "Late", lists.late.length], ["asked", "Message sent", lists.asked.length]]} />}</div>
      {lists[show].length ? <ul className="queue">{lists[show].map((p) => (
        <li key={p.id} className="q-parcel">
          <div><b>{p.name || `Order ${p.ref}`}</b> <span className="q-sum">{cash(p.total)}</span><div className="small muted">{[p.name && p.ref, p.pincode, p.payment === "cod" ? "cash on delivery" : ""].filter(Boolean).join(" · ")}</div></div>
          <div className="small"><Badge status={p.problem ? "lost" : "paused"}>{p.problem ? "Could not deliver" : "Late"}</Badge><div className="mt8">{p.problem || `Ordered ${p.out} days ago. Nearly all others arrive within ${p.limit}.`}</div></div>
          <div className="small">{p.courier || <span className="muted">Courier unknown</span>}{p.tracking && <div>{p.link ? <a href={p.link} target="_blank" rel="noreferrer">{p.tracking}</a> : <span className="muted">{p.tracking}</span>}</div>}</div>
          <div className="q-buttons">{p.whatsapp ? <a className={`btn btn-sm ${p.asked ? "btn-ghost" : "btn-dark"}`} href={p.whatsapp} target="_blank" rel="noreferrer" aria-label={`Write about order ${p.ref} on WhatsApp`}>WhatsApp</a> : <span className="small muted">No phone number</span>}{!p.asked && <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => onAsked(p)}>Message sent</button>}</div>
        </li>))}</ul> : <Empty title={data.parcels.length ? "Nothing here" : "All parcels are on time"}>{data.parcels.length ? "No parcel fits this choice." : "Load your courier's report every day, so failed deliveries appear here while you can still save them."}</Empty>}
      {show === "asked" && lists.asked.length > 0 && <p className="small muted" style={{ marginBottom: 0 }}>A parcel comes back to the list after two days if it still has not arrived.</p>}
    </div>
  );
}

export default function Delivery() {
  const [days, setDays] = useState(90);
  const { data, error, reload } = useFetch<Data>(`/delivery?days=${days}`, [days]);
  const { save, busy } = useSave();
  const [modal, setModal] = useState<"load" | "setup" | "talk" | null>(null);
  const [group, setGroup] = useState<keyof typeof GROUPS>("pincode");
  const [less, setLess] = useState(20);
  const [pick, setPick] = useState<Show | null>(null);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const cash = (n: number) => `${data.setup.currency}${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  const act = async (o: OpenOrder, action: "confirm" | "cancel" | "paid") => {
    if (action === "paid" && !confirm(`Did you receive ${cash(o.total)} or the lower price for order ${o.ref}? It then counts as paid online.`)) return;
    if (action === "cancel" && !confirm(`Cancel order ${o.ref} here? Cancel it in your shop too: Vireo can't do that for you.`)) return;
    if (await save(() => api.post(`/delivery/orders/${o.id}`, { action }), action === "confirm" ? "Marked as confirmed" : action === "paid" ? "Marked as paid online" : "Cancelled")) void reload();
  };
  const g = data.groups[group];
  const top = Math.max(...g.map((x) => x.back / x.n), 0.01);
  const lists: Record<Show, OpenOrder[]> = { check: data.open.filter(risky), all: data.open, confirmed: data.open.filter((o) => o.confirmed) };
  const show: Show = pick ?? (lists.check.length ? "check" : "all");
  const learned = data.history.have >= data.history.needed && data.history.back > 0;
  return (
    <div className="page">
      <PageHead title="Delivery risk" sub="Cash-on-delivery orders that come back unpaid (RTO): why, what they cost, which ones to check first, and parcels you can still save.">
        <button className="needs-edit btn btn-ghost" onClick={() => setModal("talk")}><Icon name="chat" /> Messages and order page</button>
        <button className="needs-edit btn btn-ghost" onClick={() => setModal("setup")}><Icon name="sliders" /> Costs and rules</button>
        <button className="needs-edit btn btn-dark" onClick={() => setModal("load")}><Icon name="plus" /> Load orders</button>
      </PageHead>
      <FirstSteps steps={[
        { title: "Load your shop's orders", text: "The file with all orders, such as the export from Shopify.", done: data.orders > 0, action: <button className="needs-edit btn btn-dark btn-sm" onClick={() => setModal("load")}>Load orders</button> },
        { title: "Load your courier's delivery report", text: "It tells Vireo which parcels arrived and which came back.", done: data.finished > 0, action: data.orders > 0 && <button className="needs-edit btn btn-dark btn-sm" onClick={() => setModal("load")}>Load report</button> },
        { title: "Fill in what a returned parcel costs", text: "Then you see what it costs you, and what you could save.", done: data.lost.each > 0, action: <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setModal("setup")}>Fill in costs</button> },
      ]} />
      {data.setup.tracking.on && <div className="card mb16 page-link"><b>Customers follow their order here</b><code className="address">{data.trackAddress}</code><div className="row"><CopyButton text={data.trackAddress} /><a className="btn btn-ghost btn-sm" href="/track" target="_blank" rel="noreferrer">Open</a></div></div>}
      {data.orders > 0 && <>
        <div className="tabs">{[30, 90, 365].map((d) => <button key={d} className={`tab ${d === days ? "active" : ""}`} onClick={() => setDays(d)}>{d === 365 ? "Last year" : `Last ${d} days`}</button>)}</div>
        <div className="stat-row four mb16">
          <Stat dark label="Came back" value={rate(data.total)} sub={`${num(data.total.back)} of ${num(data.total.n)} finished orders`} />
          <Stat label="Cash on delivery" value={rate(data.cod)} sub={`${num(data.cod.back)} of ${num(data.cod.n)}`} />
          <Stat label="Paid online" value={rate(data.prepaid)} sub={`${num(data.prepaid.back)} of ${num(data.prepaid.n)}`} />
          <Stat label="What it cost you" value={data.lost.each ? cash(data.lost.cost) : "—"} sub={data.lost.each ? `${cash(data.lost.each)} for each parcel` : "Fill in your costs first"} />
        </div>
        <div className="grid mb16" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
          <div className="card">
            <div className="card-head wrap"><h3 className="grow">Where it goes wrong</h3><div className="chips">{(Object.keys(GROUPS) as (keyof typeof GROUPS)[]).map((k) => <button key={k} className={`chip ${k === group ? "on" : ""}`} onClick={() => setGroup(k)}>{GROUPS[k]}</button>)}</div></div>
            {g.length ? <table className="table rates"><thead><tr><th>{GROUPS[group]}</th><th>Came back</th><th className="num">Of orders</th></tr></thead><tbody>{g.map((x) => <tr key={x.label}><td><b>{x.label}</b></td><td><div className="row"><div className="bar-track grow"><div className="bar-fill" style={{ width: `${(x.back / x.n / top) * 100}%` }} /></div><b className="rate">{rate(x)}</b></div></td><td className="num muted">{num(x.back)} of {num(x.n)}</td></tr>)}</tbody></table> : <p className="muted">Nothing to compare yet.{group !== "courier" && " A line appears from 5 finished orders."}</p>}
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
        {(data.sent > 0 || data.parcels.length > 0) && <Parcels data={data} cash={cash} busy={busy} onAsked={async (p) => { if (await save(() => api.post(`/delivery/orders/${p.id}`, { action: "asked" }), "Back on the list in two days if it has not arrived")) void reload(); }} />}
        <div className="card mb16">
          <div className="card-head wrap"><h3 className="grow">Cash-on-delivery orders not sent yet</h3>{data.open.length > 0 && <Filters label="Which orders" value={show} onChange={setPick} options={[["check", "Check first", lists.check.length], ["confirmed", "Confirmed", lists.confirmed.length], ["all", "All", lists.all.length]]} />}</div>
          {!learned && <p className="notice info" style={{ marginTop: 0 }}>{data.history.have < data.history.needed ? `Vireo shows a chance from ${data.history.needed} finished cash-on-delivery orders. You have ${num(data.history.have)}.` : "None of your cash-on-delivery orders came back so far, so there is nothing to learn from."} Until then, only your own rules count.</p>}
          {lists[show].length ? <ul className="queue">{lists[show].map((o) => { const [advice, tone] = o.confirmed ? ["Confirmed", "running"] : ADVICE[o.advice.cod]; return (
            <li key={o.id} className="q-delivery">
              <div className={`q-chance ${tone}`}><b>{o.chance === null ? "—" : pct(o.chance, 0)}</b><span className="small muted">{o.chance === null ? "no chance yet" : "may come back"}</span>{o.chance !== null && <div className="bar-track"><div className="bar-fill" style={{ width: `${o.chance * 100}%` }} /></div>}</div>
              <div><b>{o.name || `Order ${o.ref}`}</b> <span className="q-sum">{cash(o.total)}</span><div className="small muted">{[o.name && o.ref, o.pincode].filter(Boolean).map((x) => `${x} · `)}<span style={{ whiteSpace: "nowrap" }}>{o.ordered_on}</span></div></div>
              <div className="small">{o.reasons.length ? o.reasons.map((x) => <div key={x}>{x}</div>) : <span className="muted">Nothing unusual</span>}{o.courier && <div className="muted">Best courier: <b>{o.courier}</b></div>}</div>
              <div className="q-do"><div><Badge status={tone}>{advice}</Badge>{!o.confirmed && o.advice.cod === "prepaid" && <div className="small muted">{o.advice.why}</div>}</div>
                <div className="q-buttons">{o.whatsapp && !o.confirmed && <a className={`btn btn-sm ${risky(o) ? "btn-dark" : "btn-ghost"}`} href={o.whatsapp} target="_blank" rel="noreferrer" aria-label={`Ask about order ${o.ref} on WhatsApp`}>WhatsApp</a>}{o.offer && <a className="btn btn-ghost btn-sm" href={o.offer} target="_blank" rel="noreferrer" aria-label={`Offer online payment for order ${o.ref} on WhatsApp`}>Offer to pay online</a>}{o.offer && <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => void act(o, "paid")}>Paid online</button>}{!o.confirmed && <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => void act(o, "confirm")}>Confirmed</button>}<button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => void act(o, "cancel")}>Cancel</button></div></div>
            </li>); })}</ul> : <Empty title={data.open.length ? "Nothing here" : "Nothing to check"}>{data.open.length ? "No order fits this choice." : "Open cash-on-delivery orders appear here after you load your shop's order file."}</Empty>}
          {data.openCount > data.open.length && <p className="small muted" style={{ marginBottom: 0 }}>You see the {num(data.open.length)} orders with the highest chance, of {num(data.openCount)}.</p>}
        </div>
        <div className="card mb16">
          <div className="card-head wrap"><h3 className="grow">Best courier for each area</h3>{data.speed && <span className="small muted">Half of your orders arrive within {data.speed.half} days, 85% within {data.speed.most}</span>}</div>
          {data.areas.length ? <div style={{ overflowX: "auto" }}><table className="table"><thead><tr><th>Postcodes</th><th>Send with</th><th className="num">Came back</th><th className="num">Others</th><th className="num">Days</th><th className="num">Others</th></tr></thead><tbody>{data.areas.map((a) => <tr key={a.area}><td><b>{a.area}…</b><div className="small muted">{num(a.n)} orders</div></td><td><b>{a.courier}</b></td><td className="num">{pct(a.back)}</td><td className="num muted">{pct(a.others.back)}</td><td className="num">{a.days ?? "—"}</td><td className="num muted">{a.others.days ?? "—"}</td></tr>)}</tbody></table></div> : <p className="muted" style={{ marginBottom: 0 }}>A courier appears here when two or more have each finished 10 orders in the same area, and one is clearly better.</p>}
        </div>
        <p className="small muted">The chance is worked out with fixed rules from your own finished orders of the last year: postcode, order size, product and customer. It is an estimate, not a fact about a person.</p>
      </>}
      {modal === "load" && <Load onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} />}
      {modal === "talk" && <TalkForm data={data} onClose={() => setModal(null)} onSaved={() => { setModal(null); void reload(); }} />}
      {modal === "setup" && <SetupForm setup={data.setup} onClose={() => setModal(null)} onSaved={() => { setModal(null); void reload(); }} />}
    </div>
  );
}
