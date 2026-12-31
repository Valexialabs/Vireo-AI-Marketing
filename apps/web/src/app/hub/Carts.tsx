// Left carts: people who put something in the cart, did not buy, and may be reminded.
import { useState } from "react";
import { Link } from "react-router-dom";
import { ago, api, num } from "../../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Stat, useFetch, useSave } from "../../ui.tsx";
import { Filters, FirstSteps } from "./shared.tsx";

interface Cart { who: string; name: string; email: string; phone: string; items: { name: string; quantity: number }[]; value: number; at: string; contacted: string | null; whatsapp: string | null; mail: string | null }
interface Data { setup: { text: string; link: string; code: string }; currency: string; dial: string; list: Cart[]; unknown: number; waiting: number; won: { written: number; bought: number; value: number }; tracked: boolean }

function Setup({ data, onClose, onSaved }: { data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [s, setS] = useState(data.setup);
  return (
    <Modal title="Reminder" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put("/carts", s), "Saved")) onSaved(); }}>Save</button></>}>
      <Field label="Text" hint="{name}, {items}, {link} and {code} are filled in for each person."><textarea className="input" rows={4} aria-label="Text" value={s.text} onChange={(e) => setS({ ...s, text: e.target.value })} /></Field>
      <Field label="Address of your cart"><input className="input" aria-label="Address of your cart" placeholder="https://yourshop.com/cart" value={s.link} onChange={(e) => setS({ ...s, link: e.target.value })} /></Field>
      <Field label="Discount code" hint="Optional. Write {code} in the text to use it. The code must also work in your shop."><input className="input" aria-label="Discount code" value={s.code} onChange={(e) => setS({ ...s, code: e.target.value })} /></Field>
      <p className="small muted">The country code for phone numbers comes from Delivery Risk{data.dial ? `: +${data.dial}` : ", and is still empty"}.</p>
    </Modal>
  );
}

export default function Carts() {
  const { data, error, reload } = useFetch<Data>("/carts");
  const { save, busy } = useSave();
  const [setup, setSetup] = useState(false);
  const [show, setShow] = useState<"open" | "written">("open");
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const cash = (n: number) => `${data.currency}${n.toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  const lists = { open: data.list.filter((c) => !c.contacted), written: data.list.filter((c) => c.contacted) };
  const done = async (c: Cart) => { if (await save(() => api.post("/carts/contacted", { who: c.who }), "Marked as reminded")) void reload(); };
  return (
    <div className="page">
      <PageHead title="Left carts" sub="People who put something in the cart in the last 14 days and did not buy. Remind them while they still want it."><button className="needs-edit btn btn-dark" onClick={() => setSetup(true)}><Icon name="chat" /> Reminder text</button></PageHead>
      <FirstSteps steps={[
        { title: "Tell Vireo what goes in the cart", text: <>Your website sends <code>vireo.track("add_to_cart", {"{ sku }"})</code> and <code>"purchase"</code>.</>, done: data.tracked, action: <Link className="btn btn-dark btn-sm" to="/app/developers">Show the code</Link> },
        { title: "Get to know your visitors", text: "A sign-up pop-up or the prize wheel collects an email address or phone number, with permission.", done: data.list.length > 0, action: <Link className="btn btn-dark btn-sm" to="/app/messages">Make a pop-up</Link> },
        { title: "Fill in the address of your cart", text: "So the reminder brings people straight back to it.", done: !!data.setup.link, action: <button className="needs-edit btn btn-dark btn-sm" onClick={() => setSetup(true)}>Fill in</button> },
      ]} />
      <div className="stat-row four mb16">
        <Stat dark label="To remind" value={num(lists.open.length)} sub={`carts worth ${cash(data.waiting)}`} />
        <Stat label="Reminded, last 30 days" value={num(data.won.written)} />
        <Stat label="Bought afterwards" value={num(data.won.bought)} sub={`within a week, for ${cash(data.won.value)}`} />
        <Stat label="Can't be reached" value={num(data.unknown)} sub="no contact, or no permission" />
      </div>
      <div className="card mb16">
        <div className="card-head wrap"><h3 className="grow">Carts</h3>{data.list.length > 0 && <Filters label="Which carts" value={show} onChange={setShow} options={[["open", "To remind", lists.open.length], ["written", "Reminded", lists.written.length]]} />}</div>
        {lists[show].length ? <ul className="queue">{lists[show].map((c) => (
          <li key={c.who} className="q-parcel">
            <div><b>{c.name || c.email || c.phone}</b><div className="small muted">{[c.name && c.email, c.phone].filter(Boolean).join(" · ")}</div></div>
            <div className="small">{c.items.map((i, k) => <div key={k}>{i.quantity} × {i.name}</div>)}</div>
            <div><b>{c.value ? cash(c.value) : "—"}</b><div className="small muted">{ago(c.at)}</div></div>
            <div className="q-buttons">{c.contacted && <Badge status="running">Reminded</Badge>}{c.whatsapp && <a className={`btn btn-sm ${c.contacted ? "btn-ghost" : "btn-dark"}`} href={c.whatsapp} target="_blank" rel="noreferrer" aria-label={`Remind ${c.name || c.phone} on WhatsApp`}>WhatsApp</a>}{c.mail && <a className={`btn btn-sm ${c.contacted || c.whatsapp ? "btn-ghost" : "btn-dark"}`} href={c.mail} aria-label={`Remind ${c.name || c.email} by email`}>Email</a>}{!c.contacted && <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => void done(c)}>Reminder sent</button>}</div>
          </li>))}</ul> : <Empty title={data.list.length ? "Nothing here" : "No carts to remind"}>{data.list.length ? "No cart fits this choice." : "A cart appears here half an hour after somebody you can reach left it."}</Empty>}
      </div>
      <p className="small muted">Only people who gave permission are listed. “Bought afterwards” counts orders after your reminder; some of them would have bought anyway. To send reminders without a click, make a <Link to="/app/journeys">journey</Link> for the audience “cart_abandoned”.</p>
      {setup && <Setup data={data} onClose={() => setSetup(false)} onSaved={() => { setSetup(false); void reload(); }} />}
    </div>
  );
}
