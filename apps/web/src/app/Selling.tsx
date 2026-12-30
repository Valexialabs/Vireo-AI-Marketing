// Commerce tabs for promotions and quotes, and the self-service link of a business customer.
import { useState } from "react";
import { api, ago, num } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, Switch, useFetch, useSave, useToast } from "../ui.tsx";
import type { Account, Product, Promotion, Quote } from "../types.ts";

export const usd = (n: number): string => n.toLocaleString("en-US", { style: "currency", currency: "USD" });

function PromotionEditor({ promo, categories, onClose, onSaved }: { promo: Promotion | null; categories: string[]; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [f, setF] = useState({ code: promo?.code ?? "", name: promo?.name ?? "", kind: promo?.kind ?? "percent", value: String(promo?.value ?? 10), min_total: String(promo?.min_total ?? 0), category: promo?.category ?? "", starts_on: promo?.starts_on ?? "", ends_on: promo?.ends_on ?? "", max_uses: promo?.max_uses == null ? "" : String(promo.max_uses), active: promo?.active ?? true });
  const input = (k: "code" | "name" | "value" | "min_total" | "starts_on" | "ends_on" | "max_uses", label: string, type = "text", hint?: string) => <Field label={label} hint={hint}><input className="input" aria-label={label} type={type} min={type === "number" ? 0 : undefined} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></Field>;
  const submit = async () => {
    if (await save(() => (promo ? api.put(`/commerce/promotions/${promo.id}`, f) : api.post("/commerce/promotions", f)), "Promotion saved")) onSaved();
  };
  return (
    <Modal title={promo?.name ?? "New promotion"} onClose={onClose} footer={<>{promo && <button className="btn btn-danger" style={{ marginRight: "auto" }} disabled={busy} onClick={async () => { if (confirm(`Delete "${promo.name}"? Past orders keep their discount.`) && (await save(() => api.del(`/commerce/promotions/${promo.id}`), "Deleted"))) onSaved(); }}>Delete</button>}<button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !f.name.trim() || !f.code.trim()} onClick={() => void submit()}>Save</button></>}>
      <div className="grid g2">{input("name", "Name")}{input("code", "Code", "text", "What the buyer types in")}</div>
      <div className="grid g3">
        <Field label="Discount type"><select className="input" aria-label="Discount type" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Promotion["kind"] })}><option value="percent">Percent off</option><option value="amount">Fixed amount off</option></select></Field>
        {input("value", f.kind === "percent" ? "Percent" : "Amount (USD)", "number")}
        {input("min_total", "Order from (USD)", "number")}
      </div>
      <div className="grid g3">{input("starts_on", "First day", "date")}{input("ends_on", "Last day", "date")}{input("max_uses", "Uses in total", "number", "Empty means no limit")}</div>
      <div className="grid g2">
        <Field label="Only for"><select className="input" aria-label="Only for" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Every product</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Active"><Switch label="Active" on={f.active} onChange={(active) => setF({ ...f, active })} /></Field>
      </div>
    </Modal>
  );
}

export function Promotions({ products }: { products: Product[] }) {
  const { data, error, reload } = useFetch<Promotion[]>("/commerce/promotions");
  const [editing, setEditing] = useState<Promotion | "new" | null>(null);
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  const today = new Date().toISOString().slice(0, 10);
  const state = (p: Promotion): [string, string] => (!p.active ? ["off", "Off"] : p.ends_on && p.ends_on < today ? ["off", "Ended"] : p.starts_on && p.starts_on > today ? ["draft", "Planned"] : p.max_uses != null && p.uses >= p.max_uses ? ["off", "Used up"] : ["on", "Active"]);
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Codes work on orders you enter here and in the buyers' own portal.</p><button className="needs-edit btn btn-dark right" onClick={() => setEditing("new")}><Icon name="plus" /> New promotion</button></div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {data.length === 0 ? <Empty title="No promotions yet">Make a code that gives a discount.</Empty> : (
          <table className="table">
            <thead><tr><th>Promotion</th><th>Discount</th><th>For</th><th>Dates</th><th className="num">Used</th><th>Status</th><th /></tr></thead>
            <tbody>{data.map((p) => { const [css, label] = state(p); return <tr key={p.id}><td><b>{p.name}</b><div className="mono muted">{p.code}</div></td><td>{p.kind === "percent" ? `${p.value}%` : usd(p.value)}{p.min_total > 0 && <div className="small muted">from {usd(p.min_total)}</div>}</td><td>{p.category || "Every product"}</td><td className="small">{p.starts_on || p.ends_on ? `${p.starts_on ?? "now"} to ${p.ends_on ?? "no end"}` : "Always"}</td><td className="num">{num(p.uses)}{p.max_uses != null && ` of ${num(p.max_uses)}`}</td><td><Badge status={css}>{label}</Badge></td><td className="num"><button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(p)}>Edit</button></td></tr>; })}</tbody>
          </table>
        )}
      </div>
      {editing && <PromotionEditor promo={editing === "new" ? null : editing} categories={[...new Set(products.map((p) => p.category).filter(Boolean))].sort()} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
    </>
  );
}

export const QUOTE: Record<Quote["status"], [css: string, label: string]> = { requested: ["paused", "Waiting for your price"], sent: ["running", "Sent to the buyer"], accepted: ["on", "Accepted"], declined: ["off", "Declined"] };

function QuoteEditor({ quote, onClose, onSaved }: { quote: Quote; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(quote.lines.map((l) => [l.product_id, String(l.price)])));
  const [until, setUntil] = useState(() => new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10));
  const total = quote.lines.reduce((s, l) => s + l.quantity * Number(prices[l.product_id] || 0), 0);
  return (
    <Modal wide title={`Quote #${quote.id} for ${quote.account_name}`} onClose={onClose} footer={<><b style={{ marginRight: "auto" }}>Total {usd(total)} <span className="small muted">was {usd(quote.total)}</span></b><button className="btn btn-ghost" disabled={busy} onClick={async () => { if (confirm("Decline this request?") && (await save(() => api.post(`/commerce/quotes/${quote.id}/decline`), "Declined"))) onSaved(); }}>Decline</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.post(`/commerce/quotes/${quote.id}/send`, { prices, valid_until: until }), "Quote is in the buyer's portal")) onSaved(); }}>Send quote</button></>}>
      {quote.message && <p className="notice info mt0">"{quote.message}"</p>}
      <table className="table">
        <thead><tr><th>Product</th><th className="num">Quantity</th><th className="num">Price each</th><th className="num">Total</th></tr></thead>
        <tbody>{quote.lines.map((l) => <tr key={l.product_id}><td><b>{l.name}</b><div className="mono muted">{l.sku}</div></td><td className="num">{l.quantity}</td><td className="num"><input className="input" style={{ width: 110, textAlign: "right" }} aria-label={`Price for ${l.name}`} type="number" min="0" step="0.01" value={prices[l.product_id] ?? ""} onChange={(e) => setPrices({ ...prices, [l.product_id]: e.target.value })} /></td><td className="num">{usd(l.quantity * Number(prices[l.product_id] || 0))}</td></tr>)}</tbody>
      </table>
      <Field label="Valid until"><input className="input" style={{ width: 180 }} type="date" aria-label="Valid until" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
    </Modal>
  );
}

export function Quotes({ quotes, reload }: { quotes: Quote[]; reload: () => void }) {
  const [open, setOpen] = useState<Quote | null>(null);
  return (
    <>
      <p className="muted mt0">Buyers ask for a special price in their portal. You answer here, and they accept it there.</p>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {quotes.length === 0 ? <Empty title="No quotes yet">Give a business customer their own link on the "Business customers" tab. Their requests show up here.</Empty> : (
          <table className="table">
            <thead><tr><th>Quote</th><th>Customer</th><th>Products</th><th className="num">Total</th><th>Status</th><th /></tr></thead>
            <tbody>{quotes.map((q) => <tr key={q.id}><td><b>#{q.id}</b><div className="small muted">{ago(q.created_at)}</div></td><td>{q.account_name}</td><td className="small">{q.lines.map((l) => <div key={l.product_id}>{l.quantity} × {l.name}</div>)}</td><td className="num"><b>{usd(q.total)}</b></td><td><Badge status={QUOTE[q.status][0]}>{QUOTE[q.status][1]}</Badge>{q.status === "sent" && q.valid_until && <div className="small muted">until {q.valid_until}</div>}{q.order_id && <div className="small muted">order #{q.order_id}</div>}</td><td className="num">{q.status === "requested" && <button className="needs-edit btn btn-dark btn-sm" onClick={() => setOpen(q)}>Answer</button>}</td></tr>)}</tbody>
          </table>
        )}
      </div>
      {open && <QuoteEditor quote={open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }} />}
    </>
  );
}

/** Make, show once, and switch off the private link of one business customer. */
export function PortalLink({ account, onChanged }: { account: Account; onChanged: () => void }) {
  const toast = useToast();
  const { save, busy } = useSave();
  const [link, setLink] = useState<string | null>(null);
  const make = async () => {
    if (account.portal && !confirm(`Make a new link for ${account.name}? The old one stops working.`)) return;
    await save(async () => setLink(`${window.location.origin}/portal#${(await api.post<{ token: string }>(`/commerce/accounts/${account.id}/portal`)).token}`));
  };
  return (
    <>
      <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={() => void make()}>{account.portal ? "New portal link" : "Portal link"}</button>{" "}
      {account.portal && <button className="needs-edit btn btn-ghost btn-sm" disabled={busy} onClick={async () => { if (confirm(`Switch off the portal for ${account.name}?`) && (await save(() => api.del(`/commerce/accounts/${account.id}/portal`), "Portal is off"))) onChanged(); }}>Switch off</button>}
      {link && (
        <Modal title={`Portal for ${account.name}`} onClose={() => { setLink(null); onChanged(); }} footer={<button className="btn btn-dark" onClick={() => { void navigator.clipboard?.writeText(link).then(() => toast("Copied")); }}>Copy link</button>}>
          <p className="mt0">Send this link to the buyer. They can order at their own prices, ask for quotes and see past orders, without an account.</p>
          <input className="input mono" readOnly aria-label="Portal link" value={link} onFocus={(e) => e.target.select()} />
          <p className="small muted">Copy it now: it is not shown again. Anyone who has it can order for {account.name}.</p>
        </Modal>
      )}
    </>
  );
}
