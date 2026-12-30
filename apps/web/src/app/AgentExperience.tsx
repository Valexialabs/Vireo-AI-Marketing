// How AI assistants use the website: who visits, the guide they get, and what they may do.
import { useRef, useState } from "react";
import { api, ago, errMsg, num } from "../api.ts";
import { Empty, Field, Icon, LineChart, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave, useToast } from "../ui.tsx";
import type { AgentExperience as Data, SiteAction } from "../types.ts";

const PURPOSE: Record<string, string> = { answers: "Answering someone now", search: "AI search", training: "Training models" };
const KIND: Record<SiteAction["kind"], string> = { open: "Open a page", click: "Press a button", search_products: "Search the products" };

function Visits({ data, days, setDays, reload }: { data: Data; days: number; setDays: (d: number) => void; reload: () => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function load(f: File) {
    setBusy(true);
    try {
      const r = await api.post<{ lines: number; visits: number }>("/agentx/import", { text: await f.text() });
      toast(`${num(r.visits)} AI visits found in ${num(r.lines)} lines`);
      reload();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }
  const total = data.bots.reduce((s, b) => s + b.visits, 0);
  const errors = data.bots.reduce((s, b) => s + b.errors, 0);
  return (
    <>
      <div className="row mb16">
        <div className="tabs" style={{ marginBottom: 0 }}>{[7, 30, 90].map((d) => <button key={d} className={`tab ${days === d ? "active" : ""}`} onClick={() => setDays(d)}>{d} days</button>)}</div>
        <input ref={file} type="file" hidden accept=".log,.txt,text/plain" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f); }} />
        <button className="needs-edit btn btn-ghost right" disabled={busy} onClick={() => file.current?.click()}><Icon name="database" size={15} /> {busy ? "Reading…" : "Load a server log"}</button>
      </div>
      {total === 0 ? <div className="card"><Empty title="No AI visits seen yet">Pages published in Content are counted by themselves. For your own website, load its access log (nginx or Apache format) here.</Empty></div> : (
        <>
          <div className="grid g4 mb16">
            <Stat dark label="AI visits" value={num(total)} sub={`last ${days} days`} />
            <Stat label="Different AI bots" value={data.bots.length} />
            <Stat label="Visits that failed" value={num(errors)} sub={errors ? "pages AI could not read" : "every page could be read"} />
            <Stat label="Answering someone" value={num(data.bots.filter((b) => b.purpose === "answers").reduce((s, b) => s + b.visits, 0))} sub="a person asked an assistant" />
          </div>
          <div className="card mb16"><h3 className="mb8">Visits per day</h3><LineChart area data={data.daily.map((d) => ({ ...d, x: d.date }))} series={[{ key: "visits", label: "AI visits" }]} xFormat={(x) => String(x).slice(5)} /></div>
          <div className="grid g2">
            <div className="card" style={{ overflowX: "auto" }}><h3 className="mb8">Who visits</h3><table className="table"><thead><tr><th>Bot</th><th>Why</th><th className="num">Visits</th><th>Last</th></tr></thead><tbody>{data.bots.map((b) => <tr key={b.bot}><td><b>{b.bot}</b><div className="small muted">{b.company}</div></td><td className="small">{PURPOSE[b.purpose ?? ""] ?? "Unknown"}</td><td className="num">{num(b.visits)}</td><td className="small muted">{ago(b.last)}</td></tr>)}</tbody></table></div>
            <div className="card" style={{ overflowX: "auto" }}><h3 className="mb8">What they read</h3><table className="table"><thead><tr><th>Page</th><th className="num">Visits</th><th className="num">Bots</th><th className="num">Failed</th></tr></thead><tbody>{data.pages.map((p) => <tr key={p.path}><td className="mono">{p.path}</td><td className="num">{num(p.visits)}</td><td className="num">{p.bots}</td><td className={`num ${p.errors ? "neg" : ""}`}>{p.errors || "—"}</td></tr>)}</tbody></table></div>
          </div>
        </>
      )}
    </>
  );
}

function Guide({ data, reload }: { data: Data; reload: () => void }) {
  const { save, busy } = useSave();
  const [text, setText] = useState(data.llms);
  return (
    <div className="card">
      <p className="muted mt0">llms.txt is a short guide to your website for AI assistants. It is served at <a href="/llms.txt" target="_blank" rel="noreferrer">/llms.txt</a>. Copy it to the same place on your own website if that runs elsewhere.</p>
      <textarea className="input mono" aria-label="llms.txt" rows={18} placeholder="# Your company" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row mt8 needs-edit"><button className="btn btn-ghost" disabled={busy} onClick={() => { if (!text.trim() || confirm("Replace the text above with a new draft?")) void save(async () => setText((await api.post<{ text: string }>("/agentx/llms/draft")).text), "Draft written from your published content and products"); }}><Icon name="sparkle" size={15} /> Write a draft</button><button className="btn btn-dark right" disabled={busy || text === data.llms} onClick={async () => { if (await save(() => api.put("/agentx/llms", { text }), text.trim() ? "Published" : "Removed")) reload(); }}>Publish</button></div>
    </div>
  );
}

function Actions({ data, reload }: { data: Data; reload: () => void }) {
  const { save, busy } = useSave();
  const [a, setA] = useState<(Pick<SiteAction, "key" | "description" | "kind" | "target"> & { id?: number }) | null>(null);
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Tell AI assistants in the browser what they may do on your site. Works where the browser supports WebMCP and the Vireo SDK is installed. It is still a new standard, so few browsers have it.</p><button className="needs-edit btn btn-dark right" style={{ flexShrink: 0 }} onClick={() => setA({ key: "", description: "", kind: "open", target: "" })}><Icon name="plus" /> New action</button></div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {data.actions.length === 0 ? <Empty title="No actions yet">For example: open the returns page, or search the products.</Empty> : (
          <table className="table"><thead><tr><th>Action</th><th>What it does</th><th>On</th><th /></tr></thead><tbody>{data.actions.map((x) => <tr key={x.id}><td><b className="mono">{x.key}</b><div className="small muted">{x.description}</div></td><td>{KIND[x.kind]}{x.target && <div className="mono muted">{x.target}</div>}</td><td><span className="needs-edit"><Switch label={`${x.key} on`} on={x.enabled} onChange={async (enabled) => { if (await save(() => api.put(`/agentx/actions/${x.id}`, { enabled }))) reload(); }} /></span></td><td className="num needs-edit" style={{ whiteSpace: "nowrap" }}><button className="btn btn-ghost btn-sm" onClick={() => setA(x)}>Edit</button>{" "}<button className="btn btn-ghost btn-sm" aria-label={`Delete ${x.key}`} onClick={async () => { if (confirm(`Delete "${x.key}"?`) && (await save(() => api.del(`/agentx/actions/${x.id}`), "Deleted"))) reload(); }}><Icon name="trash" size={14} /></button></td></tr>)}</tbody></table>
        )}
      </div>
      {a && (
        <Modal title={a.id ? a.key : "New action"} onClose={() => setA(null)} footer={<><button className="btn btn-ghost" onClick={() => setA(null)}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => (a.id ? api.put(`/agentx/actions/${a.id}`, a) : api.post("/agentx/actions", a)), "Action saved")) { setA(null); reload(); } }}>Save</button></>}>
          <Field label="Name" hint="Short, with underscores"><input className="input mono" aria-label="Name" disabled={!!a.id} placeholder="open_returns" value={a.key} onChange={(e) => setA({ ...a, key: e.target.value })} /></Field>
          <Field label="Explain it to the assistant"><textarea className="input" aria-label="Explain it to the assistant" rows={2} placeholder="Opens the page where a customer can start a return." value={a.description} onChange={(e) => setA({ ...a, description: e.target.value })} /></Field>
          <div className="grid g2">
            <Field label="What it does"><select className="input" aria-label="What it does" value={a.kind} onChange={(e) => setA({ ...a, kind: e.target.value as SiteAction["kind"] })}>{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
            {a.kind !== "search_products" && <Field label={a.kind === "open" ? "Page" : "Button (CSS selector)"}><input className="input mono" aria-label="Target" placeholder={a.kind === "open" ? "/returns" : "#add-to-cart"} value={a.target} onChange={(e) => setA({ ...a, target: e.target.value })} /></Field>}
          </div>
        </Modal>
      )}
    </>
  );
}

const TABS = [["visits", "AI visits"], ["guide", "Guide for AI (llms.txt)"], ["actions", "Actions for AI"]] as const;
export default function AgentExperience() {
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("visits");
  const { data, error, reload } = useFetch<Data>(`/agentx?days=${days}`, [days]);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const p = { data, reload: () => void reload() };
  return (
    <div className="page">
      <PageHead title="AI Visitors" sub="See which AI assistants read your website, guide them, and decide what they may do." />
      <div className="tabs">{TABS.map(([id, l]) => <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{l}</button>)}</div>
      {tab === "visits" && <Visits {...p} days={days} setDays={setDays} />}
      {tab === "guide" && <Guide {...p} />}
      {tab === "actions" && <Actions {...p} />}
    </div>
  );
}
