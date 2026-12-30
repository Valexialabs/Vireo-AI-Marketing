import { useState } from "react";
import { api, num, pct } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Switch, useFetch, useSave } from "../ui.tsx";
import type { AudienceRow, SiteMessage, SiteMessageRow } from "../types.ts";
import Impact from "./Impact.tsx";

const KINDS: Record<SiteMessageRow["kind"], string> = { popup: "Pop-up", bar: "Bar at the top", social_proof: "Social proof" };
const TRIGGERS: Record<SiteMessageRow["trigger"], string> = { load: "Right away", delay: "After some seconds", scroll: "After scrolling down", exit: "When about to leave" };
const EXAMPLES: { name: string; kind: SiteMessageRow["kind"]; trigger: SiteMessageRow["trigger"]; settings: Partial<SiteMessageRow["settings"]>; text: string }[] = [
  { name: "Leaving with a full cart", kind: "popup", trigger: "exit", settings: { headline: "Your cart is still here", body: "Finish your order today and delivery is on us.", button: "Go to cart", url: "/cart" }, text: "Win back people who are about to leave." },
  { name: "Free delivery bar", kind: "bar", trigger: "load", settings: { headline: "Free delivery on orders over $75", button: "Shop now", url: "/" }, text: "One line everyone sees at the top." },
  { name: "Free delivery meter", kind: "bar", trigger: "load", settings: { widget: "shipping", goal: 75, currency: "$", headline: "Add {left} more for free delivery", body: "Your order ships free", every_days: 0 }, text: "Shows how much is missing, and follows the cart." },
  { name: "Cart rewards", kind: "bar", trigger: "load", settings: { widget: "rewards", currency: "$", steps: [{ at: 50, text: "Free delivery" }, { at: 80, text: "10% off" }, { at: 120, text: "Free gift" }], headline: "Add {left} more for: {reward}", body: "You have every reward", every_days: 0 }, text: "Several rewards in a row, so a bigger cart always gets more." },
  { name: "Sale countdown", kind: "bar", trigger: "load", settings: { widget: "countdown", headline: "The sale ends in {time}", button: "Shop the sale", url: "/", every_days: 0 }, text: "Counts down to a real end date, then disappears." },
  { name: "Newsletter sign-up", kind: "popup", trigger: "scroll", settings: { headline: "Get 10% off your first order", body: "One email a month. Unsubscribe any time.", button: "Sign me up", url: "/newsletter", delay: 60 }, text: "Ask after they have read most of the page." },
  { name: "People are looking at this", kind: "social_proof", trigger: "delay", settings: { delay: 5 }, text: "Real numbers of viewers and orders for a product. Nothing is made up." },
];

type Draft = Pick<SiteMessageRow, "name" | "kind" | "trigger" | "holdback" | "settings"> & { id?: number; audience_id: number | string | null };
const blank: Draft = { name: "", kind: "popup", trigger: "load", audience_id: null, holdback: 10, settings: { headline: "", body: "", button: "", url: "", delay: 5, every_days: 7 } };

/** The time a date input shows is local; what we save is not. */
const localTime = (iso?: string): string => { const t = Date.parse(iso ?? ""); return Number.isFinite(t) ? new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ""; };

function Preview({ d }: { d: Draft }) {
  const first = d.settings.steps?.[0];
  const s = { ...d.settings, headline: d.kind !== "bar" ? d.settings.headline : d.settings.widget === "rewards" ? d.settings.headline.replace("{left}", `${d.settings.currency || "$"}${Math.round((first?.at || 0) * 0.4)}`).replace("{reward}", first?.text ?? "") : d.settings.widget === "shipping" ? d.settings.headline.replace("{left}", `${d.settings.currency || "$"}${Math.round((d.settings.goal ?? 0) * 0.4)}`) : d.settings.widget === "countdown" ? (d.settings.headline.includes("{time}") ? d.settings.headline : `${d.settings.headline} {time}`).replace("{time}", "02:14:09") : d.settings.headline };
  return (
    <div className="msg-stage">
      {d.kind === "bar" ? <div className="msg-bar"><b>{s.headline || "Headline"}</b>{s.button && <span className="btn btn-lime btn-sm">{s.button}</span>}{s.widget === "rewards" && <div className="small" style={{ flexBasis: "100%" }}>{(s.steps ?? []).map((x) => x.text).filter(Boolean).join("  →  ")}</div>}</div>
        : d.kind === "popup" ? <div className="msg-pop" style={s.position === "side" ? { justifySelf: "end", alignSelf: "end", maxWidth: 220, padding: 14 } : undefined}><h3>{s.headline || "Headline"}</h3>{s.body && <p>{s.body}</p>}{s.button && <span className="btn btn-dark btn-sm">{s.button}</span>}</div>
        : <div className="msg-proof small"><b>12 people</b> are looking at this now</div>}
    </div>
  );
}

function Editor({ initial, audiences, onClose, onSaved }: { initial: Draft; audiences: AudienceRow[]; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [d, setD] = useState(initial);
  const s = d.settings;
  const setS = (patch: Partial<Draft["settings"]>) => setD({ ...d, settings: { ...s, ...patch } });
  const submit = async () => {
    if (await save(() => (d.id ? api.put(`/messages/${d.id}`, d) : api.post("/messages", d)), "Message saved")) onSaved();
  };
  return (
    <Modal wide title={d.id ? `Edit ${initial.name}` : "New message"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !d.name.trim()} onClick={() => void submit()}>Save</button></>}>
      <div className="grid g2">
        <div>
          <Field label="Name"><input className="input" aria-label="Name" autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
          <div className="grid g2">
            <Field label="Type"><select className="input" aria-label="Type" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value as Draft["kind"] })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            <Field label="Show it"><select className="input" aria-label="Show it" value={d.trigger} onChange={(e) => setD({ ...d, trigger: e.target.value as Draft["trigger"], settings: { ...s, delay: e.target.value === "scroll" ? 50 : 5 } })}>{Object.entries(TRIGGERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          </div>
          {(d.trigger === "delay" || d.trigger === "scroll") && <Field label={d.trigger === "delay" ? "Seconds" : "How far down the page (%)"}><input className="input input-xs" type="number" min="1" aria-label="Amount" value={s.delay} onChange={(e) => setS({ delay: Number(e.target.value) })} /></Field>}
          {d.kind !== "social_proof" && (
            <>
              {d.kind === "bar" && <Field label="What it counts"><select className="input" aria-label="What it counts" value={s.widget ?? ""} onChange={(e) => setS({ widget: (e.target.value || undefined) as Draft["settings"]["widget"], ...(e.target.value ? { every_days: 0 } : {}), ...(e.target.value === "rewards" && !s.steps?.length ? { steps: [{ at: 50, text: "Free delivery" }] } : {}) })}><option value="">Nothing, just text</option><option value="countdown">Time until an offer ends</option><option value="shipping">Amount left for free delivery</option><option value="rewards">Several rewards, one after another</option></select></Field>}
              {d.kind === "bar" && s.widget === "countdown" && <Field label="Ends at" hint="The bar disappears at this moment. Use the date the offer really ends."><input className="input" type="datetime-local" aria-label="Ends at" value={localTime(s.ends_at)} onChange={(e) => setS({ ends_at: e.target.value ? new Date(e.target.value).toISOString() : undefined })} /></Field>}
              {d.kind === "bar" && s.widget === "shipping" && <>
                <div className="grid g2"><Field label="Free delivery from"><input className="input" type="number" min="1" aria-label="Free delivery from" value={s.goal ?? ""} onChange={(e) => setS({ goal: Number(e.target.value) })} /></Field><Field label="Currency sign"><input className="input" maxLength={4} aria-label="Currency sign" value={s.currency ?? "$"} onChange={(e) => setS({ currency: e.target.value })} /></Field></div>
                <Field label="Text when they reach it"><input className="input" aria-label="Text when they reach it" value={s.body} placeholder="Your order ships free" onChange={(e) => setS({ body: e.target.value })} /></Field>
                <p className="small muted">Your website tells Vireo the cart total with <code>vireo.setCart(total)</code>, each time it changes.</p>
              </>}
              {d.kind === "bar" && s.widget === "rewards" && <>
                <Field label="Rewards" hint="The bar shows them. Your shop gives them, so set up the same discounts and gifts there.">
                  {(s.steps ?? []).map((x, i) => <div key={i} className="row mb8"><span className="small muted">from</span><input className="input input-xs" type="number" min="1" aria-label={`Reward ${i + 1} from`} value={x.at || ""} onChange={(e) => setS({ steps: s.steps!.with(i, { ...x, at: Number(e.target.value) }) })} /><input className="input grow" aria-label={`Reward ${i + 1}`} placeholder="Free gift" value={x.text} onChange={(e) => setS({ steps: s.steps!.with(i, { ...x, text: e.target.value }) })} /><button type="button" className="btn btn-ghost btn-sm" disabled={s.steps!.length === 1} aria-label={`Remove reward ${i + 1}`} onClick={() => setS({ steps: s.steps!.filter((_, k) => k !== i) })}><Icon name="trash" size={15} /></button></div>)}
                  {(s.steps?.length ?? 0) < 4 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setS({ steps: [...(s.steps ?? []), { at: 0, text: "" }] })}><Icon name="plus" size={15} /> Add a reward</button>}
                </Field>
                <div className="grid g2"><Field label="Currency sign"><input className="input" maxLength={4} aria-label="Currency sign" value={s.currency ?? "$"} onChange={(e) => setS({ currency: e.target.value })} /></Field><Field label="Text when they have all"><input className="input" aria-label="Text when they have all" value={s.body} placeholder="You have every reward" onChange={(e) => setS({ body: e.target.value })} /></Field></div>
                <p className="small muted">Your website tells Vireo the cart total with <code>vireo.setCart(total)</code>, each time it changes.</p>
              </>}
              <Field label="Headline" hint={d.kind !== "bar" ? undefined : s.widget === "rewards" ? "{left} is the amount still missing, {reward} the next reward." : s.widget === "countdown" ? "{time} is where the clock goes." : s.widget === "shipping" ? "{left} is the amount still missing." : undefined}><input className="input" aria-label="Headline" value={s.headline} onChange={(e) => setS({ headline: e.target.value })} /></Field>
              {d.kind === "popup" && <Field label="Where"><select className="input" aria-label="Where" value={s.position ?? "middle"} onChange={(e) => setS({ position: e.target.value as "middle" | "side" })}><option value="middle">In the middle of the page</option><option value="side">A small card in the corner</option></select></Field>}
              {d.kind === "popup" && <Field label="Text"><textarea className="input" aria-label="Text" rows={2} value={s.body} onChange={(e) => setS({ body: e.target.value })} /></Field>}
              <div className="grid g2">
                <Field label="Button"><input className="input" aria-label="Button" value={s.button} onChange={(e) => setS({ button: e.target.value })} /></Field>
                <Field label="Button opens"><input className="input" aria-label="Button opens" value={s.url} placeholder="/cart" onChange={(e) => setS({ url: e.target.value })} /></Field>
              </div>
            </>
          )}
        </div>
        <div>
          <Preview d={d} />
          <Field label="Who sees it"><select className="input" aria-label="Who sees it" value={d.audience_id ?? ""} onChange={(e) => setD({ ...d, audience_id: e.target.value || null })}><option value="">Everyone</option>{audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
          <Field label="Show again after (days)" hint="0 means on every visit."><input className="input input-xs" type="number" min="0" aria-label="Show again after" value={s.every_days} onChange={(e) => setS({ every_days: Number(e.target.value) })} /></Field>
          <Field label={`Held back to measure the effect: ${d.holdback}%`} hint="These visitors never see it, so you can see what it really adds."><input type="range" min="0" max="50" step="5" aria-label="Held back" value={d.holdback} onChange={(e) => setD({ ...d, holdback: Number(e.target.value) })} /></Field>
        </div>
      </div>
    </Modal>
  );
}

export default function Messages() {
  const { data, error, reload } = useFetch<SiteMessage[]>("/messages");
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  const { save } = useSave();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [measuring, setMeasuring] = useState<SiteMessage | null>(null);
  const [picking, setPicking] = useState(false);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  return (
    <div className="page">
      <PageHead title="On-site messages" sub="Pop-ups, bars and social proof, shown at the right moment and measured.">
        <button className="needs-edit btn btn-dark" onClick={() => setPicking(true)}><Icon name="plus" /> New message</button>
      </PageHead>
      {!data || !audiences ? <Loading /> : (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          {data.length === 0 ? <Empty title="No messages yet">Start from an example or a blank one.</Empty> : (
            <table className="table">
              <thead><tr><th>Message</th><th>Shown</th><th>To</th><th className="num">Seen by</th><th className="num">Clicked</th><th>Status</th><th /></tr></thead>
              <tbody>
                {data.map((m) => (
                  <tr key={m.id}>
                    <td><b>{m.name}</b><div className="small muted">{KINDS[m.kind]}</div></td>
                    <td>{TRIGGERS[m.trigger]}</td>
                    <td>{audiences.find((a) => a.id === m.audience_id)?.name ?? "Everyone"}</td>
                    <td className="num">{num(m.seen)}</td>
                    <td className="num">{m.seen ? pct(m.clicked / m.seen) : "—"}</td>
                    <td><div className="row"><span className="needs-edit"><Switch label={`Run ${m.name}`} on={m.status === "running"} onChange={async (on) => { if (await save(() => api.post(`/messages/${m.id}/status`, { status: on ? "running" : "paused" }), on ? "Message is live" : "Message paused")) void reload(); }} /></span><Badge status={m.status} /></div></td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => setMeasuring(m)}>Effect</button>{" "}
                      <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(m)}>Edit</button>{" "}
                      <button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${m.name}`} onClick={async () => { if (confirm(`Delete "${m.name}"?`) && (await save(() => api.del(`/messages/${m.id}`), "Deleted"))) void reload(); }}><Icon name="trash" size={15} /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      {picking && (
        <Modal wide title="Start from" onClose={() => setPicking(false)}>
          <div className="cards3">
            {EXAMPLES.map((x) => <button key={x.name} className="pick" onClick={() => { setEditing({ ...blank, name: x.name, kind: x.kind, trigger: x.trigger, settings: { ...blank.settings, ...x.settings } }); setPicking(false); }}><b>{x.name}</b><div className="small muted">{x.text}</div></button>)}
            <button className="pick" onClick={() => { setEditing(blank); setPicking(false); }}><b>Blank</b><div className="small muted">Write your own.</div></button>
          </div>
        </Modal>
      )}
      {editing && audiences && <Editor initial={editing} audiences={audiences} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
      {measuring && (
        <Modal wide title={`Effect of ${measuring.name}`} onClose={() => setMeasuring(null)}>
          <Impact url={`/messages/${measuring.id}/impact`} on="could see it" off="were held back" empty={measuring.holdback ? "Nothing to compare yet. Results appear as visitors arrive." : "Nobody is held back, so there is nothing to compare with. Edit the message and hold back 10%."} note="Counts what visitors did after the message was first meant for them." />
        </Modal>
      )}
    </div>
  );
}
