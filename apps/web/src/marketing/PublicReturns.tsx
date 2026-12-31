// The page where a customer sends an order back: find it, pick products, choose what they get.
import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { Loading } from "../ui.tsx";
import { Closed, Frame, Problem, Trap, useLoad, useSend } from "./PublicPages.tsx";
import type { Look } from "./PublicPages.tsx";

type Wants = "exchange" | "credit" | "refund";
interface Page { look: Look; currency: string; days: number; wants: Wants[]; bonus: number; fee: number; reasons: string[]; intro: string }
interface Found { order: string; status: "requested" | "approved" | "done" | null; wants?: Wants; ideas?: string[]; items?: { name: string; quantity: number; each: number; stays: boolean }[] }
const STAGES = [["requested", "Asked"], ["approved", "Approved"], ["done", "Finished"]] as const;
const NOW = { requested: "We are looking at your return. You will hear from us.", approved: "Your return is approved. Please send the products back to us.", done: "Your return is finished." };

export default function PublicReturns() {
  const { data, error } = useLoad<Page>("/public/returns");
  const { busy, error: problem, send } = useSend();
  const [who, setWho] = useState({ order: "", contact: "" });
  const [found, setFound] = useState<Found | null>(null);
  const [q, setQ] = useState<Record<number, number>>({});
  const [d, setD] = useState<{ reason: string; note: string; wants: Wants | ""; website: string }>({ reason: "", note: "", wants: "", website: "" });
  useEffect(() => { if (data) document.title = `Returns · ${data.look.workspace}`; }, [data]);
  if (error) return <Closed text={error} />;
  if (!data) return <Loading />;
  const cash = (v: number) => { const n = Math.round(v * 100) / 100; return `${data.currency}${n.toLocaleString(undefined, { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`; };
  if (found?.status) return <Frame look={data.look}><h1>Order {found.order}</h1><p role="status">{NOW[found.status]}</p>
      <ol className="pub-stages">{STAGES.map(([k, label], i) => { const at = STAGES.findIndex(([s]) => s === found.status); return <li key={k} className={i <= at ? "on" : ""} aria-current={i === at ? "step" : undefined}>{label}</li>; })}</ol>
      {found.status === "approved" && data.intro && <p>{data.intro}</p>}</Frame>;
  if (!found) return (
    <Frame look={data.look}>
      <h1>Return an order</h1><p>You can send products back within {data.days} days.{data.intro && ` ${data.intro}`}</p>
      <form onSubmit={(e) => { e.preventDefault(); void send(async () => setFound(await api.post<Found>("/public/returns/find", who))); }}>
        <label className="pub-field">Order number<input required value={who.order} onChange={(e) => setWho({ ...who, order: e.target.value })} /></label>
        <label className="pub-field">Email or phone you ordered with<input required autoComplete="email" value={who.contact} onChange={(e) => setWho({ ...who, contact: e.target.value })} /></label>
        <Problem text={problem} />
        <button className="pub-btn" disabled={busy}>{busy ? "Looking…" : "Find my order"}</button>
      </form>
    </Frame>
  );
  const items = found.items ?? [];
  const total = items.reduce((s, x, i) => s + x.each * (q[i] ?? 0), 0);
  const [credit, refund] = [total * (1 + data.bonus / 100), Math.max(0, total - data.fee)];
  const more = Math.round((credit - refund) * 100) / 100;
  const choice: Record<Wants, string> = { exchange: `Exchange it for something else${data.fee ? " (free)" : ""}`, credit: `Store credit${total ? `: ${cash(credit)}` : ""}${data.bonus ? ` (${data.bonus}% extra)` : ""}`, refund: `Money back${total ? `: ${cash(refund)}` : ""}${data.fee ? ` (after ${cash(data.fee)} for the return)` : ""}` };
  return (
    <Frame look={data.look}>
      <h1>Order {found.order}</h1>
      <form onSubmit={(e) => { e.preventDefault(); void send(async () => setFound({ order: found.order, ...(await api.post<{ status: "requested" | "approved" }>("/public/returns", { ...who, ...d, quantities: q })) })); }}>
        <fieldset className="pub-pick"><legend>What are you sending back?</legend>
          {items.map((x, i) => x.stays ? <label key={i} className="off"><span>{x.name}<small>This product can't be sent back</small></span></label> : <label key={i}><span>{x.name}<small>{cash(x.each)}</small></span><select aria-label={`How many of ${x.name}`} value={q[i] ?? 0} onChange={(e) => setQ({ ...q, [i]: Number(e.target.value) })}>{Array.from({ length: x.quantity + 1 }, (_, n) => <option key={n}>{n}</option>)}</select></label>)}
        </fieldset>
        <label className="pub-field">Why?<select required value={d.reason} onChange={(e) => setD({ ...d, reason: e.target.value })}><option value="">Pick one</option>{data.reasons.map((r) => <option key={r}>{r}</option>)}</select></label>
        <fieldset className="pub-pick"><legend>What would you like?</legend>
          {data.wants.map((w) => <label key={w}><span>{choice[w]}</span><input type="radio" name="wants" required checked={d.wants === w} onChange={() => setD({ ...d, wants: w })} /></label>)}
        </fieldset>
        {d.wants === "refund" && total > 0 && more > 0 && data.wants.includes("credit") && <p className="notice info pub-nudge">With store credit you get {cash(more)} more. <button type="button" onClick={() => setD({ ...d, wants: "credit" })}>Take store credit</button></p>}
        {d.wants === "exchange" && !!found.ideas?.length && <div className="pub-ideas"><span>You may like</span>{found.ideas.map((n) => <button key={n} type="button" className={d.note.includes(n) ? "on" : ""} onClick={() => setD({ ...d, note: n })}>{n}</button>)}</div>}
        <label className="pub-field">{d.wants === "exchange" ? "What would you like instead?" : <>Anything else? <small>(optional)</small></>}<textarea rows={3} maxLength={1000} required={d.wants === "exchange"} value={d.note} onChange={(e) => setD({ ...d, note: e.target.value })} /></label>
        <Trap value={d.website} onChange={(website) => setD({ ...d, website })} />
        <Problem text={problem} />
        <button className="pub-btn" disabled={busy || !total && !Object.values(q).some(Boolean)}>{busy ? "Sending…" : "Ask for the return"}</button>
      </form>
    </Frame>
  );
}
