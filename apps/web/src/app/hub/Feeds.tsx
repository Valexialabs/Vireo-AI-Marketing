// Product feeds for Google, Meta and other shopping channels.
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, num } from "../../api.ts";
import { Badge, Empty, Field, Icon, Loading, PageHead, Stat, Switch, useFetch, useSave } from "../../ui.tsx";
import { usd } from "../Selling.tsx";
import { CopyButton } from "./shared.tsx";

interface Settings { on: boolean; brand: string; currency: string; address: string }
interface Data { settings: Settings; ready: boolean; google: string; meta: string; isLocal: boolean; products: { id: number; sku: string; name: string; image: string | null; price: number; ok: boolean; problems: { stop: boolean; text: string }[] }[] }

export default function Feeds() {
  const { data, error, reload } = useFetch<Data>("/feeds");
  const { save, busy } = useSave();
  const [edit, setEdit] = useState<Settings | null>(null);
  const [all, setAll] = useState(false);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const s = edit ?? data.settings;
  const set = (change: Partial<Settings>) => setEdit({ ...s, ...change });
  const good = data.products.filter((p) => p.ok).length;
  const rows = data.products.filter((p) => all || p.problems.length);
  const put = async (body: object, done: string) => { if (await save(() => api.put("/feeds", body), done)) { setEdit(null); void reload(); } };
  return (
    <div className="page">
      <PageHead title="Product feeds" sub="Your catalogue as a file that Google, Facebook, Instagram, TikTok and Pinterest read by themselves."><Badge status={data.settings.on ? "on" : "off"}>{data.settings.on ? "On" : "Off"}</Badge></PageHead>
      <div className="stat-row mb16"><Stat dark label="Products in the feed" value={`${num(good)} of ${num(data.products.length)}`} /><Stat label="Left out" value={num(data.products.length - good)} sub="missing a picture, price or description" /><Stat label="With a warning" value={num(data.products.filter((p) => p.ok && p.problems.length).length)} sub="shown less often" /></div>
      <div className="grid mb16" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", alignItems: "start" }}>
        <div className="card">
          <div className="card-head"><h3>Settings</h3></div>
          <Field label="Address of your product pages" hint="Write {sku} where the product code goes, or {sku_lower} for small letters."><input className="input" aria-label="Address of your product pages" placeholder="https://www.example.com/products/{sku}" value={s.address} onChange={(e) => set({ address: e.target.value })} /></Field>
          <div className="grid g2"><Field label="Brand"><input className="input" aria-label="Brand" value={s.brand} onChange={(e) => set({ brand: e.target.value })} /></Field><Field label="Currency"><input className="input" aria-label="Currency" maxLength={3} value={s.currency} onChange={(e) => set({ currency: e.target.value.toUpperCase() })} /></Field></div>
          <div className="row wrap needs-edit"><label className="row grow"><Switch on={s.on} label="Feeds are on" onChange={(on) => set({ on })} /> {s.on ? "On" : "Off"}</label><button className="btn btn-dark" disabled={busy || !edit} onClick={() => put(s, "Feeds saved")}>Save</button></div>
        </div>
        <div className="card">
          <div className="card-head"><h3>Your addresses</h3></div>
          {data.settings.on ? <>
            {data.isLocal && <p className="notice info" style={{ marginTop: 0 }}>These addresses only work on this computer. Set PUBLIC_URL when you put Vireo online.</p>}
            <Field label="Google Merchant Center, Pinterest, Microsoft (XML)" hint="In Merchant Center: add products, then “Add products from a file”, and paste this address."><div className="row"><code className="address grow">{data.google}</code><CopyButton text={data.google} /></div></Field>
            <Field label="Facebook, Instagram, TikTok (CSV)" hint="In Meta Commerce Manager: Catalogue, Data sources, “Data feed”, and paste this address."><div className="row"><code className="address grow">{data.meta}</code><CopyButton text={data.meta} /></div></Field>
            <button className="needs-edit btn btn-ghost btn-sm" onClick={() => { if (confirm("Make new addresses? The old ones stop working, so you must paste the new ones in Google and Meta.")) void put({ newAddress: true }, "New addresses made"); }}>Make new addresses</button>
          </> : <Empty title="The feeds are off">Fill in the address of your product pages, switch the feeds on and save.</Empty>}
        </div>
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div className="card-head wrap" style={{ padding: "16px 20px 0" }}><h3 className="grow">{all ? "All products" : "Products to fix"}</h3><button className="btn btn-ghost btn-sm" onClick={() => setAll(!all)}>{all ? "Only show problems" : "Show all"}</button></div>
        {rows.length ? <div className="table-scroll"><table className="table"><thead><tr><th>Product</th><th className="num">Price</th><th>In the feed</th><th>What to fix</th></tr></thead><tbody>{rows.map((p) => <tr key={p.id}><td><div className="row">{p.image ? <img className="product-thumb" src={p.image} alt="" /> : <span className="product-thumb"><Icon name="image" size={16} /></span>}<div><b>{p.name}</b><div className="small muted">{p.sku}</div></div></div></td><td className="num">{usd(p.price)}</td><td><Badge status={p.ok ? "on" : "lost"}>{p.ok ? "Yes" : "No"}</Badge></td><td>{p.problems.length ? p.problems.map((x) => x.text).join(", ") : <span className="muted">Nothing</span>}</td></tr>)}</tbody></table></div> : <Empty title={data.products.length ? "Everything looks good" : "No products yet"}>{data.products.length ? "All products are in the feed." : <Link to="/app/store-import">Load your products first.</Link>}</Empty>}
      </div>
    </div>
  );
}
