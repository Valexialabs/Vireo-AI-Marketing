// Competitor prices, read once a day.
import { useState } from "react";
import { api, ago } from "../../api.ts";
import { Badge, Empty, Field, Icon, LineChart, Loading, Modal, PageHead, Spinner, useFetch, useSave } from "../../ui.tsx";
import type { PriceWatchRow } from "@vireo/db/types";
import { usd } from "../Selling.tsx";

type Watch = PriceWatchRow & { mine: { name: string; price: number } | null; gap: number | null; history: { x: string; price: number }[] };
interface Data { watches: Watch[]; products: { id: number; name: string; price: number }[] }
type Draft = { id?: number; name: string; url: string; product_id: number | null };

export default function PriceWatch() {
  const { data, error, reload } = useFetch<Data>("/price-watch");
  const { save, busy } = useSave();
  const [d, setD] = useState<Draft | null>(null);
  const [open, setOpen] = useState<Watch | null>(null);
  const [checking, setChecking] = useState(0);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  const check = async (w: Watch) => { setChecking(w.id); if (await save(() => api.post(`/price-watch/${w.id}/check`), "Checked")) await reload(); setChecking(0); };
  return (
    <div className="page">
      <PageHead title="Price watch" sub="See what others charge for the same product. Checked once a day."><button className="needs-edit btn btn-dark" onClick={() => setD({ name: "", url: "", product_id: null })}><Icon name="plus" /> Watch a page</button></PageHead>
      {!data ? <Loading /> : !data.watches.length ? <div className="card"><Empty title="Nothing to watch yet">Paste the address of a competitor's product page.</Empty></div> : <div className="card table-scroll" style={{ padding: 0 }}><table className="table">
        <thead><tr><th>Page</th><th className="num">Their price</th><th className="num">Your price</th><th>Difference</th><th>Checked</th><th /></tr></thead>
        <tbody>{data.watches.map((w) => <tr key={w.id}>
          <td className="long"><a href={w.url} target="_blank" rel="noreferrer nofollow"><b>{w.name}</b></a>{w.error && <div className="small" style={{ color: "#a1262a" }}>{w.error}</div>}</td>
          <td className="num">{w.price === null ? "—" : `${w.price.toLocaleString(undefined, { minimumFractionDigits: 2 })} ${w.currency}`}</td><td className="num">{w.mine ? usd(w.mine.price) : "—"}{w.mine && <div className="small muted">{w.mine.name}</div>}</td>
          <td>{w.gap === null ? "—" : w.currency && w.currency !== "USD" ? <span className="small muted">Another currency</span> : <Badge status={w.gap > 0.05 ? "lost" : w.gap < -0.05 ? "on" : "draft"}>{Math.abs(w.gap) < 0.005 ? "The same" : `You are ${Math.abs(w.gap * 100).toFixed(0)}% ${w.gap > 0 ? "more expensive" : "cheaper"}`}</Badge>}</td><td className="small">{w.checked_at ? ago(w.checked_at) : "not yet"}</td>
          <td><div className="row" style={{ justifyContent: "flex-end" }}><button className="btn btn-ghost btn-sm" disabled={!w.history.length} onClick={() => setOpen(w)}>History</button><button className="needs-edit btn btn-ghost btn-sm" disabled={!!checking} onClick={() => check(w)}>{checking === w.id ? <Spinner /> : "Check now"}</button><button className="needs-edit btn btn-ghost btn-sm" onClick={() => setD(w)}>Edit</button><button className="needs-edit btn btn-ghost btn-sm" aria-label={`Stop watching ${w.name}`} onClick={async () => { if (confirm(`Stop watching "${w.name}"?`) && (await save(() => api.del(`/price-watch/${w.id}`), "Removed"))) void reload(); }}><Icon name="trash" size={15} /></button></div></td>
        </tr>)}</tbody>
      </table></div>}
      <p className="small muted">Vireo only reads the price a shop states for search engines, on public pages, and leaves pages alone when the website asks robots to stay away. Some shops block every robot; those show a message instead of a price.</p>
      {d && data && <Modal title={d.id ? "Edit" : "Watch a page"} onClose={() => setD(null)} footer={<><button className="btn btn-ghost" onClick={() => setD(null)}>Cancel</button><button className="btn btn-dark" disabled={busy || !d.name.trim() || !d.url.trim()} onClick={async () => { const body = { name: d.name, url: d.url, product_id: d.product_id }; if (await save(() => (d.id ? api.put(`/price-watch/${d.id}`, body) : api.post("/price-watch", body)), "Saved")) { setD(null); void reload(); } }}>{busy ? "Reading the page…" : "Save"}</button></>}>
        <Field label="Address of the product page"><input className="input" aria-label="Address of the product page" placeholder="https://" value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })} /></Field>
        <Field label="Name" hint="Such as the shop and the product."><input className="input" aria-label="Name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <Field label="Compare with your product"><select className="input" aria-label="Compare with your product" value={d.product_id ?? ""} onChange={(e) => setD({ ...d, product_id: Number(e.target.value) || null })}><option value="">Don't compare</option>{data.products.map((p) => <option key={p.id} value={p.id}>{p.name} ({usd(p.price)})</option>)}</select></Field>
      </Modal>}
      {open && <Modal title={open.name} onClose={() => setOpen(null)}>{open.history.length > 1 && <LineChart data={open.history} series={[{ key: "price", label: "Price" }]} xFormat={(x) => String(x).slice(5, 10)} format={(v) => v.toFixed(0)} />}<table className="table"><tbody>{[...open.history].reverse().map((h) => <tr key={h.x}><td>{h.x.slice(0, 10)}</td><td className="num"><b>{h.price}</b> {open.currency}</td></tr>)}</tbody></table></Modal>}
    </div>
  );
}
