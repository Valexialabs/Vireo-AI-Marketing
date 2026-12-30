import { useState } from "react";
import { num } from "../api.ts";
import { Empty, Field, Icon, Loading, PageHead, Stat, useFetch } from "../ui.tsx";
import type { Recommendations as Data } from "../types.ts";

export default function Recommendations() {
  const [algorithm, setAlgorithm] = useState("popular");
  const [sku, setSku] = useState("");
  const [userId, setUserId] = useState("");
  const { data, error } = useFetch<Data>(`/recommendations?${new URLSearchParams({ algorithm, ...(sku && { sku }), ...(userId && { userId }) })}`, [algorithm, sku, userId]);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const needsProduct = algorithm === "together" || algorithm === "similar";
  const needsVisitor = algorithm === "recent" || algorithm === "for_you";
  const options = `{ ${[needsProduct && `sku: "${sku || data.products[0]?.sku || "SKU"}"`, "limit: 4"].filter(Boolean).join(", ")} }`;
  return (
    <div className="page">
      <PageHead title="Product recommendations" sub="Vireo picks products from what your visitors view, add and buy. Try each method here, then use it on your site." />
      <div className="card mb16">
        <div className="chips mb16">{data.algorithms.map((a) => <button key={a.key} className={`chip ${algorithm === a.key ? "active" : ""}`} onClick={() => setAlgorithm(a.key)}>{a.label}</button>)}</div>
        <div className="grid g2">
          <Field label="Product being looked at" hint={needsProduct ? "This method starts from a product." : undefined}><select className="input" aria-label="Product being looked at" value={sku} onChange={(e) => setSku(e.target.value)}><option value="">None</option>{data.products.map((p) => <option key={p.sku} value={p.sku}>{p.name}</option>)}</select></Field>
          <Field label="Visitor" hint={needsVisitor ? "This method needs a visitor. Pick one who was here lately." : undefined}><select className="input" aria-label="Visitor" value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Someone new</option>{data.visitors.map((v) => <option key={v} value={v}>{v}</option>)}</select></Field>
        </div>
      </div>
      {data.picks.length === 0 ? <div className="card"><Empty title="No picks for this choice">{needsProduct && !sku ? "Choose a product above." : needsVisitor && !userId ? "Choose a visitor above." : "There isn't enough visitor data for this method yet."}</Empty></div> : (
        <div className="asset-grid">
          {data.picks.map((p) => (
            <div key={p.sku} className="asset" style={{ cursor: "default" }}>
              {p.product?.image ? <img src={p.product.image} alt="" /> : <span className="asset-kind"><Icon name="cart" size={26} /></span>}
              <b>{p.product?.name ?? p.sku}</b>
              <span className="small muted">{p.why}</span>
            </div>
          ))}
        </div>
      )}
      <div className="grid g2 mt16">
        <div className="card">
          <h3 className="mb8">Use it on your site</h3>
          <pre className="code">{`const picks = await vireo.recommend("${algorithm}", ${options});\n// [{ sku, name, price, image, why }, …]`}</pre>
          <p className="small muted">For better picks, tell Vireo which product people look at: <code>{'vireo.track("product_view", { sku: "…" })'}</code>. You can also add a "Products" block to any page in Content.</p>
        </div>
        <div className="card">
          <h3 className="mb8">Social proof {sku ? "for this product" : "for the whole store"}</h3>
          <div className="grid g2"><Stat label="Looking now (last 30 min)" value={num(data.proof.viewers)} /><Stat label="Bought in the last 24 hours" value={num(data.proof.purchases)} /></div>
          <p className="small muted">Real counts from your visitors, never invented. Show them with a "Social proof" message.</p>
        </div>
      </div>
    </div>
  );
}
