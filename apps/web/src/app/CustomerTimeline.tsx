// Everything one customer did, by month and visit.
import { useState } from "react";
import { money } from "../api.ts";
import type { CustomerView } from "../types.ts";

type Event = CustomerView["events"][number];
type Category = "campaign" | "subscription" | "shop" | "app" | "other";
const CATEGORY: Record<Category, [label: string, color: string]> = {
  campaign: ["Campaign", "#2a78d6"], subscription: ["Subscription", "#eb6834"], shop: ["E-commerce", "#1baf7a"], app: ["App", "#4a3aa7"], other: ["Other", "#8a968f"],
};
function categoryOf(e: Event): Category {
  if (e.type !== "event") return "campaign";
  if (/^(message|email|journey|card|campaign)_/.test(e.name) || (e.name === "pageview" && e.attributes?.utm_campaign)) return "campaign";
  if (/subscri|newsletter/.test(e.name)) return "subscription";
  if (/purchase|cart|checkout|product|order|quote/.test(e.name)) return "shop";
  if (/pageview|click|search|signup|login|form/.test(e.name)) return "app";
  return "other";
}
const titleOf = (e: Event): string => { const t = e.type === "impression" ? `Joined the test ${e.experiment_key}` : e.type === "conversion" ? `Reached a test goal: ${e.name}` : e.name; const s = t.replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };
const when = (ts: string, o: Intl.DateTimeFormatOptions): string => new Date(ts).toLocaleString(undefined, o);

export default function CustomerTimeline({ events, total }: { events: Event[]; total: number }) {
  const [only, setOnly] = useState<Category | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  if (!events.length) return <p className="muted">Nothing yet.</p>;
  const shown = events.filter((e) => !only || categoryOf(e) === only);
  // Newest first. A gap of half an hour starts another visit.
  const months: { name: string; visits: Event[][] }[] = [];
  let last = 0;
  for (const e of shown) {
    const name = when(e.ts, { month: "long", year: "numeric" });
    const t = Date.parse(e.ts);
    let m = months.at(-1);
    if (m?.name !== name) { m = { name, visits: [] }; months.push(m); last = 0; }
    if (!last || last - t > 1800000) m!.visits.push([]);
    m!.visits.at(-1)!.push(e);
    last = t;
  }
  return (
    <>
      <div className="chips mb16">{(Object.keys(CATEGORY) as Category[]).map((c) => <button key={c} className={`chip ${only === c ? "active" : ""}`} aria-pressed={only === c} onClick={() => setOnly(only === c ? null : c)}><i className="dot" style={{ background: CATEGORY[c][1] }} /> {CATEGORY[c][0]} {events.filter((e) => categoryOf(e) === c).length}</button>)}</div>
      {!shown.length && <p className="muted">Nothing of this kind.</p>}
      {months.map((m) => (
        <section key={m.name} className="tl-month">
          <div className="row"><h4 className="grow">{m.name}</h4><span className="small muted">{m.visits.length} visit{m.visits.length === 1 ? "" : "s"}</span></div>
          <div className="tl-dots" aria-hidden="true">{m.visits.flat().slice(0, 80).reverse().map((e) => <i key={e.id} className="dot" title={`${titleOf(e)}, ${when(e.ts, { dateStyle: "medium" })}`} style={{ background: CATEGORY[categoryOf(e)][1] }} />)}</div>
          {m.visits.map((v) => {
            const key = String(v[0]!.id);
            const spent = v.reduce((n, e) => n + (e.type === "event" && e.name === "purchase" ? e.value ?? 0 : 0), 0);
            return (
              <div key={key} className="tl-visit">
                <button className="link-btn row no-line" style={{ width: "100%", textAlign: "left" }} aria-expanded={open === key} onClick={() => setOpen(open === key ? null : key)}>
                  <span className="small muted" style={{ width: 96, flexShrink: 0 }}>{when(v[0]!.ts, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                  <span className="grow">{[...new Set(v.map(titleOf))].slice(0, 3).join(", ")}{new Set(v.map(titleOf)).size > 3 && " and more"}</span>
                  {spent > 0 && <b>{money(spent)}</b>}<span className="small muted">{v.length} {open === key ? "▲" : "▼"}</span>
                </button>
                {open === key && v.map((e) => {
                  const facts = Object.entries(e.attributes ?? {}).filter(([, x]) => x !== null && x !== "" && typeof x !== "object");
                  return <div key={e.id} className="tl-event"><i className="dot" style={{ background: CATEGORY[categoryOf(e)][1] }} /><div className="grow"><b>{titleOf(e)}</b> <span className="small muted">{CATEGORY[categoryOf(e)][0]} · {when(e.ts, { hour: "2-digit", minute: "2-digit" })}{e.type === "impression" && ` · saw ${e.variation_key}`}</span>{facts.length > 0 && <div className="small muted" style={{ overflowWrap: "anywhere" }}>{facts.map(([k, x]) => `${k.replace(/_/g, " ")}: ${String(x)}`).join(" · ")}</div>}</div>{e.value != null && <span>{money(e.value)}</span>}</div>;
                })}
              </div>
            );
          })}
        </section>
      ))}
      {total > events.length && <p className="small muted">Latest {events.length} of {total.toLocaleString()}.</p>}
    </>
  );
}
