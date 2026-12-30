// Moving in from another shop, in three steps: file, preview, load.
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, num } from "../../api.ts";
import { Icon, PageHead, Stat, useSave } from "../../ui.tsx";
import { useAuth } from "../AuthGate.tsx";
import { FileText } from "./shared.tsx";

type Kind = "products" | "customers" | "orders";
interface Report { found: number; added: number; changed: number; skipped: number; notes: string[]; sample: Record<string, string | number>[]; applied: boolean }
const KINDS: Record<Kind, { label: string; module: "commerce" | "customers"; shopify: string; woo: string; to: string; next: string }> = {
  products: { label: "Products", module: "commerce", shopify: "Products, Export, “All products”, CSV for Excel", woo: "Products, Export, Generate CSV", to: "/app/commerce", next: "See your products" },
  customers: { label: "Customers", module: "customers", shopify: "Customers, Export, “All customers”", woo: "Use a customer export plugin, or load orders instead: they bring their customers", to: "/app/customers", next: "See your customers" },
  orders: { label: "Orders", module: "customers", shopify: "Orders, Export, “All orders”, CSV for Excel", woo: "Use an order export plugin, with order number, date, status, total and billing email", to: "/app/lifecycles", next: "See who comes back" },
};

export default function StoreImport() {
  const { can } = useAuth();
  const kinds = (Object.keys(KINDS) as Kind[]).filter((k) => can(KINDS[k].module, "edit"));
  const [kind, setKind] = useState<Kind>(kinds[0] ?? "products");
  const [text, setText] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const { save, busy } = useSave();
  const k = KINDS[kind];
  const clear = () => { setText(""); setReport(null); setAgreed(false); };
  const send = (apply: boolean) => save(async () => setReport(await api.post<Report>(`/store-import/${kind}`, { text, agreed, apply })), apply ? "Loaded" : undefined);
  if (!kinds.length) return <div className="page"><PageHead title="Move in from another shop" /><div className="card">You need edit access to Commerce or Customer data. Ask an admin.</div></div>;
  return (
    <div className="page">
      <PageHead title="Move in from another shop" sub="Bring your products, customers and orders from Shopify, WooCommerce or a spreadsheet." />
      <div className="tabs">{kinds.map((x) => <button key={x} className={`tab ${x === kind ? "active" : ""}`} onClick={() => { setKind(x); clear(); }}>{KINDS[x].label}</button>)}</div>
      {report?.applied ? <div className="card" style={{ textAlign: "center", padding: 40 }}><Icon name="check" size={36} /><h2 className="mt8">{num(report.added)} new {report.added === 1 ? kind.slice(0, -1) : kind}{report.changed ? `, ${num(report.changed)} updated` : ""}</h2><p className="muted">{report.notes.join(" ")}</p><div className="row" style={{ justifyContent: "center" }}><Link className="btn btn-dark" to={k.to}>{k.next}</Link><button className="btn btn-ghost" onClick={clear}>Load another file</button></div></div> : <>
        <div className="card mb16">
          <table className="table mb16"><thead><tr><th>Where to find the file</th><th /></tr></thead><tbody><tr><td><b>Shopify</b></td><td>{k.shopify}</td></tr><tr><td><b>WooCommerce</b></td><td>{k.woo}</td></tr><tr><td><b>Something else</b></td><td>Any CSV with clear headings</td></tr></tbody></table>
          <FileText key={kind} value={text} onChange={(t) => { setText(t); setReport(null); }} />
          {kind === "customers" && <label className="row mb16"><input type="checkbox" checked={agreed} onChange={(e) => { setAgreed(e.target.checked); setReport(null); }} /> If the file doesn't say it: these people agreed to marketing emails</label>}
          <button className="btn btn-dark" disabled={busy || !text.trim()} onClick={() => send(false)}>{busy && !report ? "Reading…" : "Show me what will happen"}</button>
        </div>
        {report && <div className="card">
          <div className="card-head"><h3>Nothing is saved yet</h3></div>
          <div className="stat-row mb16"><Stat dark label="New" value={num(report.added)} /><Stat label={kind === "products" ? "Will be updated" : "Changed"} value={num(report.changed)} sub={kind === "products" ? "same product code" : undefined} /><Stat label="Left out" value={num(report.skipped)} sub={kind === "products" ? undefined : "already here, or not usable"} /></div>
          {report.sample.length > 0 && <div className="table-scroll"><table className="table"><thead><tr>{Object.keys(report.sample[0]!).map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{report.sample.map((r, i) => <tr key={i}>{Object.values(r).map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody></table></div>}
          {report.notes.length > 0 && <ul className="small muted">{report.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <button className="btn btn-dark" disabled={busy || !(report.added + report.changed)} onClick={() => send(true)}>{busy ? "Loading…" : `Load ${num(report.added + report.changed)} ${report.added + report.changed === 1 ? kind.slice(0, -1) : kind}`}</button>
        </div>}
      </>}
    </div>
  );
}
