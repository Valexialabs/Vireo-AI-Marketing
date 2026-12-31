// The page where a customer follows an order: where it is, when it comes, and who to ask.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api.ts";
import { Loading } from "../ui.tsx";
import { Closed, Frame, Problem, useLoad, useSend } from "./PublicPages.tsx";
import type { Look } from "./PublicPages.tsx";

type Status = "open" | "shipped" | "delivered" | "came_back" | "cancelled";
interface Found { order: string; status: Status; ordered_on: string; shipped_on: string | null; delivered_on: string | null; problem: boolean; courier: string; tracking: string; link: string | null; due: { from: string; to: string } | null; late: boolean; items: { name: string; quantity: number }[]; ask: string | null; returns: boolean; more: { name: string; price: number; image: string | null; url: string }[]; currency: string }
const day = (d: string): string => new Date(`${d.slice(0, 10)}T00:00:00Z`).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "long", timeZone: "UTC" });
const STAGES = ["Ordered", "On the way", "Delivered"];

function News({ o }: { o: Found }) {
  if (o.status === "cancelled") return <p role="status">This order was cancelled.</p>;
  if (o.status === "came_back") return <p role="status">This parcel could not be delivered and went back to us.</p>;
  if (o.status === "delivered") return <p role="status">Your order was delivered{o.delivered_on && ` on ${day(o.delivered_on)}`}.</p>;
  if (o.problem) return <p className="notice warn" role="status">The courier could not hand over your parcel. {o.ask ? "Tell us which day suits you, so they can try again." : "They will try again."}</p>;
  if (o.due) return <><p role="status">We expect it</p><p className="pub-due">{o.due.from === o.due.to ? day(o.due.to) : `${day(o.due.from)} – ${day(o.due.to)}`}</p></>;
  return <p role="status">{o.late ? "Your order takes longer than usual. We are sorry about that." : o.status === "open" ? "We are getting your order ready." : "Your order is on its way."}</p>;
}

export default function PublicTracking() {
  const [query] = useSearchParams();
  const { data, error } = useLoad<{ look: Look }>("/public/tracking");
  const { busy, error: problem, send } = useSend();
  const [who, setWho] = useState({ order: query.get("order") ?? "", contact: "" });
  const [o, setO] = useState<Found | null>(null);
  useEffect(() => { if (data) document.title = `Your order · ${data.look.workspace}`; }, [data]);
  if (error) return <Closed text={error} />;
  if (!data) return <Loading />;
  if (!o) return (
    <Frame look={data.look}>
      <h1>Where is my order?</h1><p>Fill in your order number and the email or phone you ordered with.</p>
      <form onSubmit={(e) => { e.preventDefault(); void send(async () => setO(await api.post<Found>("/public/tracking", who))); }}>
        <label className="pub-field">Order number<input required value={who.order} onChange={(e) => setWho({ ...who, order: e.target.value })} /></label>
        <label className="pub-field">Email or phone<input required autoComplete="email" value={who.contact} onChange={(e) => setWho({ ...who, contact: e.target.value })} /></label>
        <Problem text={problem} />
        <button className="pub-btn" disabled={busy}>{busy ? "Looking…" : "Show my order"}</button>
      </form>
    </Frame>
  );
  const at = o.status === "delivered" ? 2 : o.status === "shipped" ? 1 : 0;
  return (
    <Frame look={data.look}>
      <h1>Order {o.order}</h1>
      <News o={o} />
      {o.status !== "cancelled" && o.status !== "came_back" && <ol className="pub-stages">{STAGES.map((s, i) => <li key={s} className={i <= at ? "on" : ""} aria-current={i === at ? "step" : undefined}>{s}{[o.ordered_on, o.shipped_on, o.delivered_on][i] && <small>{day([o.ordered_on, o.shipped_on, o.delivered_on][i]!)}</small>}</li>)}</ol>}
      <dl className="pub-facts">
        {o.courier && <><dt>Courier</dt><dd>{o.courier}</dd></>}
        {o.tracking && <><dt>Parcel number</dt><dd>{o.link ? <a href={o.link} target="_blank" rel="noreferrer">{o.tracking}</a> : o.tracking}</dd></>}
        {o.items.length > 0 && <><dt>In this order</dt><dd>{o.items.map((x, i) => <div key={i}>{x.quantity} × {x.name}</div>)}</dd></>}
      </dl>
      <div className="pub-actions">
        {o.ask && <a className="pub-btn" href={o.ask} target="_blank" rel="noreferrer">Ask us on WhatsApp</a>}
        {o.returns && <Link className="pub-btn plain" to="/returns">Send something back</Link>}
      </div>
      {o.more.length > 0 && <section className="pub-more"><h2>You may also like</h2><div>{o.more.map((p) => <a key={p.url} href={p.url}>{p.image && <img src={p.image} alt="" loading="lazy" />}<b>{p.name}</b><span>{o.currency}{p.price.toLocaleString()}</span></a>)}</div></section>}
    </Frame>
  );
}
