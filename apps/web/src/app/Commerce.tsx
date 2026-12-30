import { useState } from "react";
import { api, ago, num } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave } from "../ui.tsx";
import type { Account, CatalogItem, OrderRow, OrderStatus, Product, Quote } from "../types.ts";
import { ImagePicker } from "./Assets.tsx";
import { PortalLink, Promotions, Quotes, usd } from "./Selling.tsx";

const ORDER: Record<OrderStatus, { label: string; css: string }> = {
  awaiting_approval: { label: "Waiting for approval", css: "paused" },
  confirmed: { label: "Confirmed", css: "on" },
  shipped: { label: "Shipped", css: "concluded" },
  cancelled: { label: "Cancelled", css: "off" },
};

const Thumb = ({ image }: { image: string | null }) => (image ? <img className="product-thumb" src={image} alt="" /> : <span className="product-thumb"><Icon name="cart" size={16} /></span>);
const Stock = ({ n }: { n: number }) => <span className={n === 0 ? "neg" : ""}>{n === 0 ? "Sold out" : num(n)}{n > 0 && n <= 10 && <span className="small muted"> · low</span>}</span>;

// ------------------------------------------------------------------ products
function ProductEditor({ product, onClose, onSaved }: { product: Product | null; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [picking, setPicking] = useState(false);
  const [f, setF] = useState({ name: product?.name ?? "", sku: product?.sku ?? "", category: product?.category ?? "", price: String(product?.price ?? ""), stock: String(product?.stock ?? "0"), description: product?.description ?? "", active: product?.active ?? true, asset_id: product?.asset_id ?? null, image: product?.image ?? null });
  const submit = async () => {
    const { image, ...body } = { ...f, stock: Number(f.stock) };
    if (await save(() => (product ? api.put(`/commerce/products/${product.id}`, body) : api.post("/commerce/products", body)), "Product saved")) onSaved();
  };
  return (
    <Modal title={product?.name ?? "New product"} onClose={() => { if (!picking) onClose(); }} footer={
      <>
        {product && <button className="btn btn-danger" style={{ marginRight: "auto" }} disabled={busy} onClick={async () => { if (confirm(`Delete "${product.name}"? Past orders keep it.`) && (await save(() => api.del(`/commerce/products/${product.id}`), "Deleted"))) onSaved(); }}>Delete</button>}
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !f.name.trim() || !f.sku.trim() || !f.price} onClick={() => void submit()}>Save</button>
      </>
    }>
      <div className="grid g2">
        <Field label="Name"><input className="input" aria-label="Name" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="SKU"><input className="input mono" aria-label="SKU" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} /></Field>
      </div>
      <div className="grid g3">
        <Field label="Category"><input className="input" aria-label="Category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></Field>
        <Field label="List price (USD)"><input className="input" aria-label="List price" type="number" min="0" step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        <Field label="In stock"><input className="input" aria-label="In stock" type="number" min="0" step="1" value={f.stock} onChange={(e) => setF({ ...f, stock: e.target.value })} /></Field>
      </div>
      <Field label="Description"><textarea className="input" aria-label="Description" rows={2} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="row wrap">
        <Thumb image={f.image} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(true)}>{f.image ? "Change image" : "Add an image"}</button>
        {f.image && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setF({ ...f, image: null, asset_id: null })}>Remove image</button>}
        <span className="row right"><Switch label="On sale" on={f.active} onChange={(active) => setF({ ...f, active })} /> On sale</span>
      </div>
      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { setF({ ...f, asset_id: a.id, image: a.url }); setPicking(false); }} />}
    </Modal>
  );
}

function Products({ products, reload }: { products: Product[]; reload: () => void }) {
  const [editing, setEditing] = useState<Product | "new" | null>(null);
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>These products and list prices also feed the showcase store.</p><button className="needs-edit btn btn-dark right" onClick={() => setEditing("new")}><Icon name="plus" /> New product</button></div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {products.length === 0 ? <Empty title="No products yet">Add the first thing you sell.</Empty> : (
          <table className="table">
            <thead><tr><th>Product</th><th>Category</th><th className="num">List price</th><th className="num">In stock</th><th>Status</th><th /></tr></thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id}><td><div className="row"><Thumb image={p.image} /><div><b>{p.name}</b><div className="mono muted">{p.sku}</div></div></div></td><td>{p.category || "–"}</td><td className="num">{usd(p.price)}</td><td className="num"><Stock n={p.stock} /></td><td><Badge status={p.active ? "on" : "off"}>{p.active ? "On sale" : "Hidden"}</Badge></td><td className="num"><button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(p)}>Edit</button></td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && <ProductEditor product={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ business customers
function AccountEditor({ account, products, onClose, onSaved }: { account: Account | null; products: Product[]; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [f, setF] = useState({ name: account?.name ?? "", code: account?.code ?? "", email: account?.email ?? "", discount: String(account?.discount ?? 0), limit: account?.approval_limit == null ? "" : String(account.approval_limit) });
  const [all, setAll] = useState(!account?.product_ids);
  const [ids, setIds] = useState(() => new Set(account?.product_ids ?? products.map((p) => p.id)));
  const [prices, setPrices] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(account?.prices ?? {}).map(([k, v]) => [k, String(v)])));
  const off = Math.min(100, Math.max(0, Number(f.discount) || 0));
  const submit = async () => {
    const body = { name: f.name, code: f.code, email: f.email, discount: Number(f.discount), approval_limit: f.limit, product_ids: all ? null : [...ids], prices };
    if (await save(() => (account ? api.put(`/commerce/accounts/${account.id}`, body) : api.post("/commerce/accounts", body)), "Customer saved")) onSaved();
  };
  return (
    <Modal wide title={account?.name ?? "New business customer"} onClose={onClose} footer={
      <>
        {account && <button className="btn btn-danger" style={{ marginRight: "auto" }} disabled={busy} onClick={async () => { if (confirm(`Delete "${account.name}"? Past orders stay.`) && (await save(() => api.del(`/commerce/accounts/${account.id}`), "Deleted"))) onSaved(); }}>Delete</button>}
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !f.name.trim() || !f.code.trim()} onClick={() => void submit()}>Save</button>
      </>
    }>
      <div className="grid g3">
        <Field label="Company"><input className="input" aria-label="Company" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Customer code" hint="Short and unique, e.g. HARBOUR"><input className="input mono" aria-label="Customer code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <Field label="Order email"><input className="input" aria-label="Order email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      </div>
      <div className="grid g2">
        <Field label="Discount on list prices (%)"><input className="input" aria-label="Discount" type="number" min="0" max="100" value={f.discount} onChange={(e) => setF({ ...f, discount: e.target.value })} /></Field>
        <Field label="Orders above this need approval (USD)" hint="Leave empty for no limit."><input className="input" aria-label="Approval limit" type="number" min="0" value={f.limit} onChange={(e) => setF({ ...f, limit: e.target.value })} /></Field>
      </div>
      <div className="row mb8"><h3 style={{ margin: 0 }}>Catalogue and prices</h3><span className="row right"><Switch label="Every product" on={all} onChange={setAll} /> Every product</span></div>
      <table className="table">
        <thead><tr><th>Can order</th><th className="num">List price</th><th className="num">Contract price</th><th className="num">They pay</th></tr></thead>
        <tbody>
          {products.map((p) => {
            const on = all || ids.has(p.id);
            const contract = prices[p.id] ?? "";
            return (
              <tr key={p.id} style={{ opacity: on ? 1 : 0.5 }}>
                <td><label className="row"><input type="checkbox" checked={on} disabled={all} onChange={(e) => { const next = new Set(ids); if (e.target.checked) next.add(p.id); else next.delete(p.id); setIds(next); }} />{p.name}</label></td>
                <td className="num">{usd(p.price)}</td>
                <td className="num"><input className="input" style={{ width: 110, textAlign: "right" }} aria-label={`Contract price for ${p.name}`} type="number" min="0" step="0.01" disabled={!on} placeholder="none" value={contract} onChange={(e) => setPrices({ ...prices, [p.id]: e.target.value })} /></td>
                <td className="num"><b>{on ? usd(contract === "" ? Math.round(p.price * (100 - off)) / 100 : Number(contract)) : "–"}</b></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </Modal>
  );
}

function Accounts({ accounts, products, reload }: { accounts: Account[]; products: Product[]; reload: () => void }) {
  const [editing, setEditing] = useState<Account | "new" | null>(null);
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Each business customer has its own catalogue, prices and approval limit.</p><button className="needs-edit btn btn-dark right" onClick={() => setEditing("new")}><Icon name="plus" /> New customer</button></div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {accounts.length === 0 ? <Empty title="No business customers yet">Add a company that buys with its own prices.</Empty> : (
          <table className="table">
            <thead><tr><th>Customer</th><th>Catalogue</th><th>Prices</th><th className="num">Approval above</th><th className="num">Orders</th><th className="num">Revenue</th><th /></tr></thead>
            <tbody>
              {accounts.map((a) => {
                const contracts = Object.keys(a.prices).length;
                return <tr key={a.id}><td><b>{a.name}</b><div className="mono muted">{a.code}</div></td><td>{a.product_ids ? `${a.product_ids.length} products` : "Every product"}</td><td>{a.discount}% off{contracts > 0 && `, ${contracts} contract price${contracts === 1 ? "" : "s"}`}</td><td className="num">{a.approval_limit == null ? "No limit" : usd(a.approval_limit)}</td><td className="num">{a.order_count}</td><td className="num">{usd(a.revenue)}</td><td className="num" style={{ whiteSpace: "nowrap" }}><PortalLink account={a} onChanged={reload} />{" "}<button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(a)}>Edit</button></td></tr>;
              })}
            </tbody>
          </table>
        )}
      </div>
      {editing && <AccountEditor account={editing === "new" ? null : editing} products={products} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ orders
function NewOrder({ accounts, onClose, onSaved }: { accounts: Account[]; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [accountId, setAccountId] = useState(accounts[0]!.id);
  const account = accounts.find((a) => a.id === accountId)!;
  const { data: catalog } = useFetch<CatalogItem[]>(`/commerce/accounts/${accountId}/catalog`);
  const [po, setPo] = useState("");
  const [promo, setPromo] = useState("");
  const [qty, setQty] = useState<Record<number, string>>({});
  const items = (catalog ?? []).flatMap((p) => (Number(qty[p.id]) > 0 ? [{ product_id: p.id, quantity: Number(qty[p.id]), price: p.price }] : []));
  const total = items.reduce((s, i) => s + i.price * i.quantity, 0);
  const waits = account.approval_limit != null && total > account.approval_limit;
  const submit = async () => {
    if (await save(() => api.post("/commerce/orders", { account_id: accountId, po_number: po, promo_code: promo, items }), waits ? "Order saved. It waits for approval." : "Order confirmed")) onSaved();
  };
  return (
    <Modal wide title="New order" onClose={onClose} footer={<><span style={{ marginRight: "auto" }}><b>Total {usd(total)}</b>{waits && <span className="small muted"> · above {usd(account.approval_limit!)}, so it needs approval</span>}</span><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !items.length} onClick={() => void submit()}>Place order</button></>}>
      <div className="grid g2">
        <Field label="Customer"><select className="input" aria-label="Customer" value={accountId} onChange={(e) => { setAccountId(Number(e.target.value)); setQty({}); }}>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <div className="grid g2">
          <Field label="Their purchase order number"><input className="input" aria-label="Purchase order number" value={po} onChange={(e) => setPo(e.target.value)} /></Field>
          <Field label="Promotion code" hint="Taken off when you place the order."><input className="input mono" aria-label="Promotion code" value={promo} onChange={(e) => setPromo(e.target.value)} /></Field>
        </div>
      </div>
      {!catalog ? <Loading /> : catalog.length === 0 ? <Empty title="Empty catalogue">Choose products for this customer first.</Empty> : (
        <table className="table">
          <thead><tr><th>Product</th><th className="num">In stock</th><th className="num">Their price</th><th className="num">Quantity</th></tr></thead>
          <tbody>
            {catalog.map((p) => (
              <tr key={p.id}><td><b>{p.name}</b><div className="mono muted">{p.sku}</div></td><td className="num"><Stock n={p.stock} /></td><td className="num">{usd(p.price)}{p.reason !== "list" && <div className="small muted">{p.reason} · list {usd(p.listPrice)}</div>}</td><td className="num"><input className="input" style={{ width: 90, textAlign: "right" }} aria-label={`Quantity of ${p.name}`} type="number" min="0" max={p.stock} step="1" disabled={!p.stock} value={qty[p.id] ?? ""} onChange={(e) => setQty({ ...qty, [p.id]: e.target.value })} /></td></tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

function Orders({ orders, accounts, reload }: { orders: OrderRow[]; accounts: Account[]; reload: () => void }) {
  const { save, busy } = useSave();
  const [creating, setCreating] = useState(false);
  const move = async (o: OrderRow, status: OrderStatus, done: string) => {
    if (await save(() => api.post(`/commerce/orders/${o.id}/status`, { status }), done)) reload();
  };
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Confirming an order takes the products out of stock. No payment is taken here.</p><button className="needs-edit btn btn-dark right" disabled={!accounts.length} title={accounts.length ? undefined : "Add a business customer first"} onClick={() => setCreating(true)}><Icon name="plus" /> New order</button></div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {orders.length === 0 ? <Empty title="No orders yet">Orders from business customers appear here.</Empty> : (
          <table className="table">
            <thead><tr><th>Order</th><th>Customer</th><th>Products</th><th className="num">Total</th><th>Status</th><th /></tr></thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td><b>#{o.id}</b><div className="small muted">{ago(o.created_at)}</div></td>
                  <td>{o.account_name}{o.po_number && <div className="small muted">PO {o.po_number}</div>}</td>
                  <td className="small">{o.lines.map((l) => <div key={l.product_id}>{l.quantity} × {l.name} <span className="muted">at {usd(l.price)}</span></div>)}</td>
                  <td className="num"><b>{usd(o.total)}</b>{o.discount > 0 && <div className="small muted">{o.promo_code} −{usd(o.discount)}</div>}</td>
                  <td><Badge status={ORDER[o.status].css}>{ORDER[o.status].label}</Badge></td>
                  <td className="num" style={{ whiteSpace: "nowrap" }}>
                    <span className="needs-edit">
                      {o.status === "awaiting_approval" && <button className="btn btn-lime btn-sm" disabled={busy} onClick={() => void move(o, "confirmed", "Order approved")}>Approve</button>}{" "}
                      {o.status === "confirmed" && <button className="btn btn-dark btn-sm" disabled={busy} onClick={() => void move(o, "shipped", "Marked as shipped")}>Mark shipped</button>}{" "}
                      {(o.status === "awaiting_approval" || o.status === "confirmed") && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { if (confirm(`Cancel order #${o.id}?`)) void move(o, "cancelled", "Order cancelled"); }}>Cancel</button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && <NewOrder accounts={accounts} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ page
const TABS = [["orders", "Orders"], ["products", "Products"], ["accounts", "Business customers"], ["quotes", "Quotes"], ["promotions", "Promotions"]] as const;

export default function Commerce() {
  const products = useFetch<Product[]>("/commerce/products");
  const accounts = useFetch<Account[]>("/commerce/accounts");
  const orders = useFetch<OrderRow[]>("/commerce/orders");
  const quotes = useFetch<Quote[]>("/commerce/quotes");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("orders");
  const reload = () => void Promise.all([products.reload(), accounts.reload(), orders.reload(), quotes.reload()]);
  const error = products.error ?? accounts.error ?? orders.error ?? quotes.error;
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!products.data || !accounts.data || !orders.data || !quotes.data) return <Loading />;
  const waiting = orders.data.filter((o) => o.status === "awaiting_approval");
  const asked = quotes.data.filter((q) => q.status === "requested").length;
  const soldOut = products.data.filter((p) => p.active && p.stock === 0).length;
  return (
    <div className="page">
      <PageHead title="Commerce" sub="Products, promotions, business customers with their own prices, quotes and orders." />
      <div className="grid g4 mb16">
        <Stat dark label="Business revenue" value={usd(accounts.data.reduce((s, a) => s + a.revenue, 0))} sub="confirmed and shipped orders" />
        <Stat label="Waiting for approval" value={waiting.length} sub={usd(waiting.reduce((s, o) => s + o.total, 0))} />
        <Stat label="Business customers" value={accounts.data.length} />
        <Stat label="Products on sale" value={products.data.filter((p) => p.active).length} sub={soldOut ? `${soldOut} sold out` : "all in stock"} />
      </div>
      <div className="tabs">{TABS.map(([id, l]) => <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{l}{id === "quotes" && asked > 0 && ` (${asked})`}</button>)}</div>
      {tab === "orders" && <Orders orders={orders.data} accounts={accounts.data} reload={reload} />}
      {tab === "products" && <Products products={products.data} reload={reload} />}
      {tab === "accounts" && <Accounts accounts={accounts.data} products={products.data} reload={reload} />}
      {tab === "quotes" && <Quotes quotes={quotes.data} reload={reload} />}
      {tab === "promotions" && <Promotions products={products.data} />}
    </div>
  );
}
