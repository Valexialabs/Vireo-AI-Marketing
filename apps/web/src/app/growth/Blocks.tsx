// Draws each part of an app's result, and saves what people change in it.
import { useEffect, useMemo, useState } from "react";
import type { ActionItem, Article, Block as AppBlock, Column, Message, Row } from "@vireo/ai/apps/types";
import { Link, useParams } from "react-router-dom";
import { api, num } from "../../api.ts";
import { BarList, Empty, Icon, LineChart, Modal, Spinner, Stat, useSave, useToast } from "../../ui.tsx";
import { useAuth } from "../AuthGate.tsx";
import { Ads } from "./Ads.tsx";
import { Cutter } from "./Cutter.tsx";
import { Videos } from "./Videos.tsx";
import { download, fileName, toCsv } from "./files.ts";

export type Block = AppBlock & { canRefine?: boolean };
type Of<T extends AppBlock["type"]> = Extract<AppBlock, { type: T }>;
interface Props { block: Block; projectId: number; name: string; useAI: boolean; onSave: (block: object) => Promise<boolean>; onRefined: (project: unknown) => void }

const amount = (v: number): string => v.toLocaleString("en-US", { maximumFractionDigits: Math.abs(v) < 100 ? 2 : 0 });
const isLink = (s: string): boolean => /^https?:\/\/\S+$/i.test(s) || /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(s);
const linkTo = (s: string): string => (/^https?:\/\//i.test(s) ? s : `https://${s}`);
const Out = ({ to, children }: { to: string; children: string }) => <a href={linkTo(to)} target="_blank" rel="noreferrer noopener">{children}</a>;

export function BlockCard(p: Props) {
  const { block: b } = p;
  if (b.type === "stats") return <div className="stat-row">{b.items.map((s, i) => <Stat key={s.label} dark={i === 0} label={s.label} value={s.value} sub={s.sub} />)}</div>;
  return (
    <section className="card">
      <div className="card-head">
        <div className="grow"><h3>{b.title}</h3>{"note" in b && b.note && <div className="small muted">{b.note}</div>}</div>
        {b.canRefine && p.useAI && <Refine {...p} />}
        <Tools {...p} />
      </div>
      <Body {...p} />
    </section>
  );
}
function Body({ block: b, name, onSave }: Props) {
  switch (b.type) {
    case "line": return b.data.length ? <LineChart data={b.data} series={b.series} format={amount} area={b.series.length === 1} /> : <Empty title="No data yet" />;
    case "bars": return b.items.length ? <BarList items={b.items} format={amount} /> : <Empty title="Nothing to show" />;
    case "notes": return b.items.length ? <div className="note-grid">{b.items.map((n, i) => <div key={i} className="note-item"><b>{n.link ? <Out to={n.link}>{n.title}</Out> : n.title}</b><p className="muted">{n.text}</p></div>)}</div> : <Empty title="Nothing found">That can be good news.</Empty>;
    case "table": return <Table block={b} onSave={onSave} />;
    case "actions": return <Actions block={b} onSave={onSave} />;
    case "article": return <ArticleEditor block={b} onSave={onSave} />;
    case "messages": return <Messages block={b} onSave={onSave} />;
    case "ads": return <Ads items={b.items} onSave={(items) => onSave({ id: b.id, items })} />;
    case "videos": return <Videos items={b.items} onSave={(items) => onSave({ id: b.id, items })} />;
    case "cuts": return <Cutter cues={b.cues} name={name} onSave={(cues) => onSave({ id: b.id, cues })} />;
    default: return null;
  }
}

/** Ask the agent to rewrite the texts of this part. */
function Refine({ block, projectId, onRefined }: Props) {
  const [open, setOpen] = useState(false);
  const [request, setRequest] = useState("");
  const { save, busy } = useSave();
  const go = async () => { if (await save(async () => onRefined(await api.post(`/apps/projects/${projectId}/refine`, { block: block.id, request })), "Changed")) { setOpen(false); setRequest(""); } };
  return (
    <>
      <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setOpen(true)}><Icon name="sparkle" size={15} /> Ask the agent to change it</button>
      {open && <Modal title="What should change?" onClose={() => setOpen(false)} footer={<button className="btn btn-dark" disabled={busy || !request.trim()} onClick={() => void go()}>{busy ? <><Spinner /> The agent is writing…</> : "Change it"}</button>}>
        <textarea className="input" autoFocus aria-label="What should change?" value={request} onChange={(e) => setRequest(e.target.value)} placeholder="Make it shorter and friendlier" maxLength={1000} />
        <div className="chips mt8">{["Shorter", "Friendlier", "More direct", "Translate to German"].map((t) => <button key={t} type="button" className="chip" onClick={() => setRequest(t)}>{t}</button>)}</div>
      </Modal>}
    </>
  );
}
/** Downloads that fit the kind of result. */
function Tools({ block: b, name }: Props) {
  const save = (columns: { key: string; label: string }[], rows: Row[]) => download(`${fileName(`${name} ${b.id}`)}.csv`, toCsv(columns, rows), "text/csv");
  const csv = b.type === "table" ? () => save(b.columns, b.rows)
    : b.type === "messages" ? () => save([{ key: "to", label: "To" }, { key: "label", label: "Step" }, { key: "subject", label: "Subject" }, { key: "body", label: "Message" }], b.items.map((m) => ({ ...m })))
    : b.type === "actions" && b.items.some((i) => i.status === "approved") ? () => save([{ key: "title", label: "Change" }, { key: "detail", label: "Why" }], b.items.filter((i) => i.status === "approved").map((i) => ({ title: i.title, detail: i.detail })))
    : null;
  return csv && <button className="btn btn-ghost btn-sm" onClick={csv}><Icon name="download" size={15} /> {b.type === "actions" ? "Approved list" : "CSV"}</button>;
}

// ------------------------------------------------------------------ table
const PAGE = 50;
function Table({ block, onSave }: { block: Of<"table">; onSave: Props["onSave"] }) {
  const [rows, setRows] = useState(block.rows);
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<{ key: string; down: boolean } | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState(false);
  useEffect(() => setRows(block.rows), [block.rows]);
  const list = useMemo(() => {
    const f = find.toLowerCase();
    const x = rows.map((r, i) => ({ r, i })).filter(({ r }) => !f || Object.values(r).some((v) => String(v ?? "").toLowerCase().includes(f)));
    if (sort) x.sort((a, b) => { const [p, q] = [a.r[sort.key], b.r[sort.key]]; const d = typeof p === "number" && typeof q === "number" ? p - q : String(p ?? "").localeCompare(String(q ?? ""), undefined, { numeric: true }); return sort.down ? -d : d; });
    return x;
  }, [rows, find, sort]);
  const right = (c: Column) => c.kind === "number" || c.kind === "money" || c.kind === "percent";
  const show = (c: Column, v: Row[string] | undefined) => {
    if (v === null || v === undefined || v === "") return <span className="muted">—</span>;
    if (typeof v === "number") return c.kind === "percent" ? `${(v * 100).toFixed(1)}%` : amount(v);
    return c.kind === "link" && isLink(v) ? <Out to={v}>{v.replace(/^https?:\/\/(www\.)?/, "").slice(0, 48)}</Out> : v;
  };
  const set = (i: number, c: Column, text: string) => setRows(rows.map((r, n) => (n === i ? { ...r, [c.key]: right(c) && text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : text } : r)));
  if (!block.rows.length) return <Empty title="No rows" />;
  return (
    <>
      <div className="row wrap mb8">
        {rows.length > 8 && <input className="input" style={{ maxWidth: 240 }} aria-label="Search this table" placeholder="Search" value={find} onChange={(e) => { setFind(e.target.value); setShown(PAGE); }} />}
        <span className="small muted">{num(list.length)} {list.length === 1 ? "row" : "rows"}</span>
        <span className="right needs-edit row">{editing ? <><button className="btn btn-ghost btn-sm" onClick={() => { setRows(block.rows); setEditing(false); }}>Cancel</button><button className="btn btn-dark btn-sm" onClick={() => void onSave({ id: block.id, rows }).then((ok) => ok && setEditing(false))}>Save table</button></> : <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}>Edit table</button>}</span>
      </div>
      <div className="table-scroll">
        <table className="table">
          <thead><tr>{block.columns.map((c) => <th key={c.key} className={right(c) ? "num" : ""} aria-sort={sort?.key === c.key ? (sort.down ? "descending" : "ascending") : undefined}><button type="button" className="th-btn" onClick={() => setSort({ key: c.key, down: sort?.key === c.key ? !sort.down : right(c) })}>{c.label}{sort?.key === c.key ? (sort.down ? " ↓" : " ↑") : ""}</button></th>)}{editing && <th />}</tr></thead>
          <tbody>{list.slice(0, shown).map(({ r, i }) => (
            <tr key={i}>{block.columns.map((c) => <td key={c.key} className={right(c) ? "num" : c.kind === "long" ? "long" : ""}>{editing ? <input className="input cell" aria-label={`${c.label}, row ${i + 1}`} value={String(r[c.key] ?? "")} onChange={(e) => set(i, c, e.target.value)} /> : show(c, r[c.key])}</td>)}
              {editing && <td><button className="x" aria-label={`Remove row ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}>×</button></td>}</tr>
          ))}</tbody>
        </table>
      </div>
      {list.length > shown && <button className="btn btn-ghost btn-sm mt8" onClick={() => setShown(shown + PAGE * 4)}>Show more</button>}
    </>
  );
}

// ------------------------------------------------------------------ decisions
function Actions({ block, onSave }: { block: Of<"actions">; onSave: Props["onSave"] }) {
  const { can } = useAuth();
  if (!block.items.length) return <Empty title="Nothing to decide">The agent found no change worth making.</Empty>;
  const set = (id: string, status: ActionItem["status"]) => void onSave({ id: block.id, items: block.items.map((i) => (i.id === id ? { ...i, status } : i)) });
  return (
    <div>{block.items.map((i) => (
      <div key={i.id} className={`check-row action ${i.status}`}>
        <span className={`tone ${i.tone}`}>{i.tag}</span>
        <div className="grow"><b>{i.title}</b>{i.detail && <div className="muted">{i.detail}</div>}</div>
        {block.testPage !== undefined && i.status !== "dismissed" && can("experiments", "edit") && <Link className="btn btn-ghost btn-sm" to={`/app/experiments?${new URLSearchParams({ new: "1", name: i.title.slice(0, 120), hypothesis: i.detail, page: block.testPage })}`}>Make a test</Link>}
        {i.status === "open" ? <span className="needs-edit row"><button className="btn btn-dark btn-sm" onClick={() => set(i.id, "approved")}>Approve</button><button className="btn btn-ghost btn-sm" onClick={() => set(i.id, "dismissed")}>Dismiss</button></span>
          : <span className="row"><span className={`badge ${i.status === "approved" ? "on" : "off"}`}>{i.status}</span><button className="needs-edit btn btn-ghost btn-sm" onClick={() => set(i.id, "open")}>Undo</button></span>}
      </div>
    ))}</div>
  );
}

// ------------------------------------------------------------------ writing
function ArticleEditor({ block, onSave }: { block: Of<"article">; onSave: Props["onSave"] }) {
  const { can } = useAuth();
  const [a, setA] = useState<Article>(block.article);
  const [sent, setSent] = useState(false);
  const { save, busy } = useSave();
  useEffect(() => setA(block.article), [block.article]);
  const dirty = JSON.stringify(a) !== JSON.stringify(block.article);
  const { projectId } = useParams();
  const open = (a.body.match(/\[ADD:/g) ?? []).length;
  return (
    <>
      <label className="small muted" htmlFor="art-title">Title, {a.title.length} characters</label>
      <input id="art-title" className="input mb8" value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} />
      <label className="small muted" htmlFor="art-desc">Search description, {a.description.length} characters</label>
      <input id="art-desc" className="input mb8" value={a.description} onChange={(e) => setA({ ...a, description: e.target.value })} />
      <label className="small muted" htmlFor="art-body">Article, {num(a.body.split(/\s+/).filter(Boolean).length)} words. Lines that start with ## are headings.</label>
      <textarea id="art-body" className="input" rows={20} value={a.body} onChange={(e) => setA({ ...a, body: e.target.value })} />
      {open > 0 && <p className="notice info mt8">{open} {open === 1 ? "place" : "places"} marked [ADD: …] still {open === 1 ? "needs" : "need"} your facts.</p>}
      <div className="row wrap mt8">
        <button className="needs-edit btn btn-dark btn-sm" disabled={!dirty} onClick={() => void onSave({ id: block.id, article: a })}>Save</button>
        {can("content", "edit") && (sent ? <Link className="btn btn-lime btn-sm" to="/app/content">Open Content <Icon name="arrow" size={15} /></Link> : <button className="btn btn-lime btn-sm" disabled={dirty || busy} title={dirty ? "Save your changes first" : undefined} onClick={() => void save(async () => { await api.post(`/apps/projects/${projectId}/send`, { block: block.id }); setSent(true); }, "Draft added to Content")}>Send to Content as a draft</button>)}
        <button className="btn btn-ghost btn-sm" onClick={() => download(`${fileName(a.title)}.txt`, `${a.title}\n\n${a.body}`)}><Icon name="download" size={15} /> Text file</button>
      </div>
    </>
  );
}

function Messages({ block, onSave }: { block: Of<"messages">; onSave: Props["onSave"] }) {
  const toast = useToast();
  const [items, setItems] = useState(block.items);
  const [open, setOpen] = useState(0);
  const [find, setFind] = useState("");
  useEffect(() => setItems(block.items), [block.items]);
  const dirty = JSON.stringify(items) !== JSON.stringify(block.items);
  if (!items.length) return <Empty title="No messages" />;
  const m = items[open] ?? items[0]!;
  const set = (c: Partial<Message>) => setItems(items.map((x, i) => (i === open ? { ...x, ...c } : x)));
  const mail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.to);
  return (
    <div className="mail-box">
      <div>
        {items.length > 8 && <input className="input mb8" aria-label="Search messages" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} />}
        <div className="mail-list">{items.map((x, i) => ({ x, i })).filter(({ x }) => !find || `${x.to} ${x.subject} ${x.body}`.toLowerCase().includes(find.toLowerCase())).map(({ x, i }) => <button key={i} type="button" className={i === open ? "on" : ""} onClick={() => setOpen(i)}><b>{x.to || "No name"}</b><span className="small muted">{x.label}</span></button>)}</div>
      </div>
      <div>
        <div className="small muted mb8">To: {m.to || "—"}</div>
        {m.subject !== "" && <input className="input mb8" aria-label="Subject" value={m.subject} onChange={(e) => set({ subject: e.target.value })} />}
        <textarea className="input" rows={11} aria-label="Message" value={m.body} onChange={(e) => set({ body: e.target.value })} />
        <div className="row wrap mt8">
          <button className="btn btn-dark btn-sm" onClick={() => void navigator.clipboard?.writeText(m.body).then(() => toast("Copied"))}>Copy message</button>
          {mail && <a className="btn btn-ghost btn-sm" href={`mailto:${encodeURIComponent(m.to)}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`}><Icon name="mail" size={15} /> Open in my mail app</a>}
          {dirty && <button className="needs-edit btn btn-lime btn-sm" onClick={() => void onSave({ id: block.id, items })}>Save changes</button>}
        </div>
      </div>
    </div>
  );
}
