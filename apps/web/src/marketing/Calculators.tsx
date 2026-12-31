// Free calculators for online shops. Everything is worked out in the browser; nothing is sent or kept.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { discount, discountProfit, gst, lifetimeValue, rtoCost, shippingCost, whatsappLink } from "@vireo/core/shopMath";
import { CopyButton } from "../app/hub/shared.tsx";
import { Logo } from "../ui.tsx";
import "./marketing.css";

const money = (n: number): string => n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
type Values = Record<string, string>;
interface Input { key: string; label: string; start: number; unit?: string; max?: number }
interface Calculator { id: string; name: string; title: string; text: string; inputs: Input[]; extra?: (v: Values, set: (k: string, x: string) => void) => ReactNode; start?: Values; result: (n: (k: string) => number, v: Values) => ReactNode }

const Result = ({ label, value, rows, note }: { label: string; value: string; rows: [string, string][]; note?: string }) => (
  <div className="calc-result" aria-live="polite"><span>{label}</span><b>{value}</b><dl>{rows.map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>{note && <p>{note}</p>}</div>
);
const Pick = ({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) => (
  <fieldset className="calc-pick"><legend>{label}</legend><div>{options.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} className={value === k ? "on" : ""} onClick={() => onChange(k)}>{l}</button>)}</div></fieldset>
);

const ALL: Calculator[] = [
  {
    id: "rto", name: "Returned parcels (RTO)", title: "What do undelivered orders cost you?", text: "Parcels that nobody accepts cost you the way there, the way back and the packing.",
    inputs: [{ key: "cod", label: "Cash-on-delivery orders a month", start: 1000 }, { key: "codRate", label: "Of those, come back", start: 25, unit: "%", max: 100 }, { key: "pre", label: "Orders paid online a month", start: 500 }, { key: "preRate", label: "Of those, come back", start: 3, unit: "%", max: 100 }, { key: "forward", label: "Sending one parcel", start: 70 }, { key: "back", label: "The way back", start: 60 }, { key: "packing", label: "Packing and handling", start: 25 }, { key: "stock", label: "Goods you can't sell again", start: 20 }, { key: "fewer", label: "If you had fewer of them", start: 20, unit: "%", max: 100 }],
    result: (n) => { const r = rtoCost({ codOrders: n("cod"), codRate: n("codRate"), prepaidOrders: n("pre"), prepaidRate: n("preRate"), forward: n("forward"), back: n("back"), packing: n("packing"), stock: n("stock"), fewer: n("fewer") }); return <><Result label="Cost each month" value={money(r.month)} rows={[["Parcels that come back", money(r.parcels)], ["Of all orders", `${(r.rate * 100).toFixed(1)}%`], ["Each one costs", money(r.each)], ["Cost in a year", money(r.year)], [`With ${n("fewer")}% fewer you save each month`, money(r.saved)]]} /><Link className="btn btn-dark" to="/app/delivery">See which orders come back</Link></>; },
  },
  {
    id: "shipping", name: "Shipping cost", title: "What will this parcel cost?", text: "Couriers charge for weight or size, whichever is more, in steps of half a kilo. Take the prices from your courier's rate card.",
    inputs: [{ key: "grams", label: "Weight", start: 700, unit: "g" }, { key: "length", label: "Length", start: 30, unit: "cm" }, { key: "width", label: "Width", start: 20, unit: "cm" }, { key: "height", label: "Height", start: 10, unit: "cm" }, { key: "divisor", label: "Divide size by", start: 5000 }, { key: "first", label: "First half kilo", start: 45 }, { key: "next", label: "Each further half kilo", start: 35 }, { key: "value", label: "Order value", start: 1500 }, { key: "cod", label: "Cash on delivery, at least", start: 35 }, { key: "codPercent", label: "Or part of the order value", start: 2, unit: "%", max: 100 }, { key: "tax", label: "Tax on shipping", start: 18, unit: "%", max: 100 }],
    result: (n) => { const r = shippingCost({ grams: n("grams"), length: n("length"), width: n("width"), height: n("height"), divisor: n("divisor") || 5000, first: n("first"), next: n("next"), cod: n("cod"), codPercent: n("codPercent"), value: n("value"), tax: n("tax") }); return <Result label="Total with tax" value={money(r.total)} rows={[["Real weight", `${n("grams") / 1000} kg`], ["Weight from its size", `${r.size} kg`], ["You pay for", `${r.charged} kg`], ["Shipping", money(r.freight)], ["Cash on delivery", money(r.cash)], ["Tax", money(r.tax)]]} note={r.size > n("grams") / 1000 ? "You pay for size here. A smaller box makes it cheaper." : undefined} />; },
  },
  {
    id: "gst", name: "GST", title: "GST on a price", text: "Add the tax to a price, or take it out of a price that includes it.", start: { mode: "add", state: "same", rate: "18" },
    inputs: [{ key: "amount", label: "Price", start: 1000 }],
    extra: (v, set) => <><Pick label="Rate" value={v.rate!} onChange={(x) => set("rate", x)} options={["0", "3", "5", "18", "40"].map((r) => [r, `${r}%`])} /><Pick label="The price is" value={v.mode!} onChange={(x) => set("mode", x)} options={[["add", "Without GST"], ["out", "With GST"]]} /><Pick label="You sell" value={v.state!} onChange={(x) => set("state", x)} options={[["same", "In your own state"], ["other", "To another state"]]} /></>,
    result: (n, v) => { const r = gst(n("amount"), n("rate"), v.mode === "out", v.state === "same"); return <Result label={v.mode === "out" ? "Price without GST" : "Price with GST"} value={money(v.mode === "out" ? r.net : r.total)} rows={[["Without GST", money(r.net)], ["GST", money(r.tax)], ...(v.state === "same" ? [["CGST", money(r.cgst)], ["SGST", money(r.sgst)]] : [["IGST", money(r.igst)]]) as [string, string][], ["With GST", money(r.total)]]} note="Which rate your product has depends on its HSN code. Ask your accountant when you are not sure." />; },
  },
  {
    id: "discount", name: "Discount", title: "What is left after a discount?", text: "See the price, and how many more sales you need to earn the same.",
    inputs: [{ key: "price", label: "Price", start: 2000 }, { key: "first", label: "Discount", start: 20, unit: "%", max: 100 }, { key: "second", label: "A second discount on top", start: 0, unit: "%", max: 100 }, { key: "off", label: "And an amount off", start: 0 }, { key: "cost", label: "What the product costs you", start: 900 }],
    result: (n) => { const r = discount(n("price"), n("first"), n("second"), n("off")), p = discountProfit(n("price"), r.pay, n("cost")); return <Result label="Customer pays" value={money(r.pay)} rows={[["Customer saves", `${money(r.saved)} (${r.percent}%)`], ["Your profit before", money(p.before)], ["Your profit now", money(p.after)], ["To earn the same you need", p.moreSales === null ? "—" : `${Math.ceil(p.moreSales)}% more sales`]]} note={p.after <= 0 ? "You lose money on every sale at this price." : undefined} />; },
  },
  {
    id: "ltv", name: "Customer value (LTV)", title: "What is a customer worth?", text: "And how much may you spend on ads to win one?",
    inputs: [{ key: "order", label: "Average order", start: 1200 }, { key: "year", label: "Orders a year", start: 3 }, { key: "years", label: "Years they stay", start: 2 }, { key: "margin", label: "Profit on each order", start: 40, unit: "%", max: 100 }, { key: "acquire", label: "Cost to win one customer", start: 600 }],
    result: (n) => { const r = lifetimeValue(n("order"), n("year"), n("years"), n("margin"), n("acquire")); return <Result label="Profit from one customer" value={money(r.profit)} rows={[["They spend", money(r.revenue)], ["For every 1 spent on winning them you get back", r.ratio === null ? "—" : String(r.ratio)], ["The cost is earned back after", r.paidBackAfter === null ? "—" : `${r.paidBackAfter} ${r.paidBackAfter === 1 ? "order" : "orders"}`]]} note={r.ratio !== null && r.ratio < 3 ? "Many shops aim for 3 or more." : undefined} />; },
  },
  {
    id: "whatsapp", name: "WhatsApp link", title: "A link that starts a WhatsApp chat", text: "Put it on your website, in your bio or on a poster.", start: { phone: "", message: "Hello, I have a question about " }, inputs: [],
    extra: (v, set) => <><label className="calc-field">Your number, with country code<input type="tel" placeholder="91 98765 43210" value={v.phone} onChange={(e) => set("phone", e.target.value)} /></label><label className="calc-field">Message that is ready to send<textarea rows={3} maxLength={500} value={v.message} onChange={(e) => set("message", e.target.value)} /></label></>,
    result: (_, v) => { const link = whatsappLink(v.phone!, v.message!); return <div className="calc-result"><span>Your link</span>{link ? <><code>{link}</code><div className="row"><CopyButton text={link} small={false} /><a className="btn btn-ghost" href={link} target="_blank" rel="noreferrer">Try it</a></div></> : <p>Fill in your number, starting with the country code.</p>}</div>; },
  },
];

function One({ c }: { c: Calculator }) {
  const [v, setV] = useState<Values>(() => ({ ...Object.fromEntries(c.inputs.map((i) => [i.key, String(i.start)])), ...c.start }));
  const set = (k: string, x: string) => setV((old) => ({ ...old, [k]: x }));
  const n = (k: string): number => { const x = Math.max(0, Number(v[k]) || 0); return Math.min(x, c.inputs.find((i) => i.key === k)?.max ?? 1e12); };
  return (
    <section className="calc">
      <div><h2>{c.title}</h2><p className="muted">{c.text}</p><div className="calc-fields">{c.inputs.map((i) => <label key={i.key} className="calc-field">{i.label}{i.unit && ` (${i.unit})`}<input type="number" inputMode="decimal" min="0" max={i.max} value={v[i.key]} onChange={(e) => set(i.key, e.target.value)} /></label>)}</div>{c.extra?.(v, set)}</div>
      <div>{c.result(n, v)}</div>
    </section>
  );
}

export default function Calculators() {
  const [query, setQuery] = useSearchParams();
  const c = ALL.find((x) => x.id === query.get("c")) ?? ALL[0]!;
  useEffect(() => { document.title = `${c.name} calculator · Vireo`; }, [c]);
  return (
    <div className="mk">
      <header className="mk-nav"><div className="mk-nav-inner"><Link to="/" style={{ textDecoration: "none" }}><Logo /></Link><div className="actions"><Link className="btn btn-lime" to="/app">Open workspace</Link></div></div></header>
      <main className="mk-section calc-page">
        <h1>Free calculators for your shop</h1>
        <p className="mk-sub">No sign-up. Your numbers stay in your browser. Use any currency.</p>
        <div className="calc-tabs" role="group" aria-label="Calculators">{ALL.map((x) => <button key={x.id} type="button" className={x === c ? "on" : ""} aria-pressed={x === c} onClick={() => setQuery({ c: x.id }, { replace: true })}>{x.name}</button>)}</div>
        <One key={c.id} c={c} />
      </main>
    </div>
  );
}
