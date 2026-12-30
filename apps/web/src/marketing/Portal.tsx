// The page a business customer opens with their private link: order, ask for a quote, follow orders.
import { useCallback, useEffect, useState } from "react";
import { errMsg } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, useSave } from "../ui.tsx";
import type { OrderRow, QuoteRow } from "../types.ts";
import { usd } from "../app/Selling.tsx";

interface PortalData {
  account: { name: string; code: string; approval_limit: number | null };
  catalog: { id: number; sku: string; name: string; description: string; category: string; price: number; listPrice: number; stock: number; image: string | null }[];
  orders: OrderRow[];
  quotes: QuoteRow[];
}
interface Price { subtotal: number; discount: number; total: number }
const STATUS: Record<OrderRow["status"], [string, string]> = { awaiting_approval: ["paused", "Waiting for approval"], confirmed: ["on", "Confirmed"], shipped: ["concluded", "Shipped"], cancelled: ["off", "Cancelled"] };
const QUOTES: Record<QuoteRow["status"], [string, string]> = { requested: ["paused", "We are working on it"], sent: ["running", "Ready for you"], accepted: ["on", "Accepted"], declined: ["off", "Declined"] };

// The secret stays behind the # so it is never sent in an address or a log.
const token = (): string => window.location.hash.slice(1);
async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/portal${path}`, { method, headers: { "x-portal-token": token(), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error || "Something went wrong. Please try again.");
  return d;
}

export default function Portal() {
  const [data, setData] = useState<PortalData | null>(null);
  const [error, setError] = useState("");
  const [qty, setQty] = useState<Record<number, string>>({});
  const [q, setQ] = useState("");
  const [po, setPo] = useState("");
  const [promo, setPromo] = useState("");
  const [message, setMessage] = useState("");
  const [price, setPrice] = useState<Price | null>(null);
  const { save, busy } = useSave();
  const load = useCallback(() => call<PortalData>("GET", "").then(setData).catch((e: unknown) => setError(errMsg(e))), []);
  useEffect(() => void load(), [load]);
  if (error) return <div className="page"><div className="card"><Empty title="This page can't be opened">{error}</Empty></div></div>;
  if (!data) return <Loading />;
  const items = data.catalog.flatMap((p) => (Number(qty[p.id]) > 0 ? [{ product_id: p.id, quantity: Number(qty[p.id]) }] : []));
  const subtotal = items.reduce((s, i) => s + i.quantity * data.catalog.find((p) => p.id === i.product_id)!.price, 0);
  const total = price?.total ?? subtotal;
  const limit = data.account.approval_limit;
  const change = (next: Record<number, string>) => { setQty(next); setPrice(null); };
  const done = () => { change({}); setPo(""); setPromo(""); setMessage(""); void load(); };
  const again = (o: OrderRow) => { change(Object.fromEntries(o.lines.filter((l) => data.catalog.some((p) => p.id === l.product_id && p.stock)).map((l) => [l.product_id, String(l.quantity)]))); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const shown = data.catalog.filter((p) => `${p.name} ${p.sku} ${p.category}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="page" style={{ margin: "0 auto" }}>
      <div className="page-head"><div className="grow"><h1>{data.account.name}</h1><p>Your products at your prices. Customer code {data.account.code}.</p></div><input className="input" style={{ width: 240 }} aria-label="Search products" placeholder="Search products" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
        <div className="card" style={{ padding: 0, overflowX: "auto", gridColumn: "span 2" }}>
          <table className="table">
            <thead><tr><th>Product</th><th className="num">In stock</th><th className="num">Your price</th><th className="num">Quantity</th></tr></thead>
            <tbody>{shown.map((p) => <tr key={p.id}><td><div className="row">{p.image ? <img className="product-thumb" src={p.image} alt="" /> : <span className="product-thumb"><Icon name="cart" size={16} /></span>}<div><b>{p.name}</b><div className="small muted">{p.description || p.sku}</div></div></div></td><td className="num">{p.stock || "Sold out"}</td><td className="num"><b>{usd(p.price)}</b>{p.price < p.listPrice && <div className="small muted"><s>{usd(p.listPrice)}</s></div>}</td><td className="num"><input className="input" style={{ width: 90, textAlign: "right" }} type="number" min="0" aria-label={`Quantity of ${p.name}`} value={qty[p.id] ?? ""} onChange={(e) => change({ ...qty, [p.id]: e.target.value })} /></td></tr>)}</tbody>
          </table>
          {!shown.length && <Empty title="No products found">Try another word.</Empty>}
        </div>
        <div className="card">
          <h3 className="mb16">Your order</h3>
          <Field label="Purchase order number"><input className="input" aria-label="Purchase order number" value={po} onChange={(e) => setPo(e.target.value)} /></Field>
          <Field label="Promotion code"><div className="row"><input className="input" aria-label="Promotion code" value={promo} onChange={(e) => { setPromo(e.target.value); setPrice(null); }} /><button className="btn btn-ghost btn-sm" disabled={busy || !promo.trim() || !items.length} onClick={() => void save(async () => setPrice(await call<Price>("POST", "/price", { items, promo_code: promo })), "Code applied")}>Apply</button></div></Field>
          {price && price.discount > 0 && <div className="row small"><span>Discount</span><span className="right pos">−{usd(price.discount)}</span></div>}
          <div className="row" style={{ fontSize: 18, margin: "8px 0 14px" }}><b>Total</b><b className="right">{usd(total)}</b></div>
          {limit != null && total > limit && <p className="small muted">Orders above {usd(limit)} are checked by us before they are confirmed.</p>}
          <button className="btn btn-dark" style={{ width: "100%", justifyContent: "center" }} disabled={busy || !items.length} onClick={async () => { if (await save(() => call("POST", "/orders", { items, po_number: po, promo_code: promo }), "Thank you. We have your order.")) done(); }}>Place order</button>
          <hr style={{ border: 0, borderTop: "1px solid var(--line)", margin: "18px 0" }} />
          <Field label="Buying a lot? Ask for a price"><textarea className="input" rows={2} aria-label="Message with your quote request" placeholder="What do you need, and by when?" value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
          <button className="btn btn-ghost btn-sm" disabled={busy || !items.length} onClick={async () => { if (await save(() => call("POST", "/quotes", { items, message }), "Request sent. The answer appears on this page.")) done(); }}>Ask for a quote</button>
        </div>
      </div>
      {data.quotes.length > 0 && (
        <div className="card mt16" style={{ overflowX: "auto" }}>
          <h3 className="mb8">Quotes</h3>
          <table className="table"><tbody>{data.quotes.map((x) => { const ended = x.status === "sent" && !!x.valid_until && x.valid_until < new Date().toISOString().slice(0, 10); return <tr key={x.id}><td><b>#{x.id}</b></td><td className="small">{x.lines.map((l) => <div key={l.product_id}>{l.quantity} × {l.name} at {usd(l.price)}</div>)}</td><td className="num"><b>{usd(x.total)}</b></td><td><Badge status={ended ? "off" : QUOTES[x.status][0]}>{ended ? "No longer valid" : QUOTES[x.status][1]}</Badge>{x.status === "sent" && x.valid_until && !ended && <div className="small muted">until {x.valid_until}</div>}</td><td className="num" style={{ whiteSpace: "nowrap" }}>{x.status === "sent" && !ended && <><button className="btn btn-lime btn-sm" disabled={busy} onClick={async () => { if (await save(() => call("POST", `/quotes/${x.id}/accept`, { po_number: po }), "Accepted. We made your order.")) void load(); }}>Accept and order</button>{" "}<button className="btn btn-ghost btn-sm" disabled={busy} onClick={async () => { if (await save(() => call("POST", `/quotes/${x.id}/decline`, {}), "Declined")) void load(); }}>Decline</button></>}</td></tr>; })}</tbody></table>
        </div>
      )}
      <div className="card mt16" style={{ overflowX: "auto" }}>
        <h3 className="mb8">Past orders</h3>
        {!data.orders.length ? <p className="muted">None yet.</p> : <table className="table"><tbody>{data.orders.map((o) => <tr key={o.id}><td><b>#{o.id}</b><div className="small muted">{o.po_number && `PO ${o.po_number}`}</div></td><td className="small">{o.lines.map((l) => <div key={l.product_id}>{l.quantity} × {l.name}</div>)}</td><td className="num"><b>{usd(o.total)}</b></td><td><Badge status={STATUS[o.status][0]}>{STATUS[o.status][1]}</Badge></td><td className="num"><button className="btn btn-ghost btn-sm" onClick={() => again(o)}>Order again</button></td></tr>)}</tbody></table>}
      </div>
    </div>
  );
}
