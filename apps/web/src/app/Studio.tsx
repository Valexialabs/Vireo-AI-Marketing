// Agent Studio: your own agents, workflows, brand guidelines, company knowledge and usage.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ago, num } from "../api.ts";
import { Badge, BarList, Empty, Field, Icon, LineChart, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave } from "../ui.tsx";
import type { Brand, CustomAgent, KnowledgeRow, Studio as Data, Teammate, Workflow, WorkflowRunRow } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";

type Props = { data: Data; reload: () => void };

// ------------------------------------------------------------------ agents
type AgentDraft = Teammate & { id?: number };
function AgentEditor({ initial, data, onClose, onSaved }: { initial: AgentDraft; data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [a, setA] = useState(initial);
  const base = data.all.find((x) => x.id === a.base_agent);
  return (
    <Modal wide title={a.id ? initial.name : "New agent"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !a.name.trim() || !a.instructions.trim()} onClick={async () => { if (await save(() => (a.id ? api.put(`/studio/agents/${a.id}`, a) : api.post("/studio/agents", a)), "Agent saved")) onSaved(); }}>Save</button></>}>
      <div className="grid g3">
        <Field label="Name"><input className="input" aria-label="Name" autoFocus value={a.name} onChange={(e) => setA({ ...a, name: e.target.value })} /></Field>
        <Field label="Role"><input className="input" aria-label="Role" value={a.role} onChange={(e) => setA({ ...a, role: e.target.value })} /></Field>
        <Field label="Can work with" hint={base?.description}><select className="input" aria-label="Can work with" value={a.base_agent} onChange={(e) => setA({ ...a, base_agent: e.target.value })}>{data.all.filter((x) => !x.custom).map((x) => <option key={x.id} value={x.id}>Same tools as {x.name}</option>)}</select></Field>
      </div>
      <Field label="What it is for"><input className="input" aria-label="What it is for" value={a.description} onChange={(e) => setA({ ...a, description: e.target.value })} /></Field>
      <Field label="Instructions" hint="Write it like a briefing for a new colleague: what to look at, what matters, what to leave out."><textarea className="input" aria-label="Instructions" rows={7} value={a.instructions} onChange={(e) => setA({ ...a, instructions: e.target.value })} /></Field>
      <Field label="Example task"><input className="input" aria-label="Example task" value={a.starter} onChange={(e) => setA({ ...a, starter: e.target.value })} /></Field>
    </Modal>
  );
}
function Agents({ data, reload }: Props) {
  const { save } = useSave();
  const [editing, setEditing] = useState<AgentDraft | null>(null);
  const blank: AgentDraft = { name: "", role: "", description: "", base_agent: data.all.find((a) => !a.custom)?.id ?? "", instructions: "", starter: "" };
  const spare = data.teammates.filter((t) => !data.agents.some((a) => a.name === t.name));
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Agents with your own instructions. They use the tools of a built-in agent and follow your brand guidelines.</p><button className="needs-edit btn btn-dark right" onClick={() => setEditing(blank)}><Icon name="plus" /> New agent</button></div>
      <div className="cards3">
        {data.agents.map((a: CustomAgent) => (
          <div key={a.id} className="card">
            <div className="row"><h3>{a.name}</h3><span className="badge plain right">{a.role || "Custom"}</span></div>
            <p className="small muted">{a.description}</p>
            <div className="row">
              <Link className="btn btn-lime btn-sm" to={`/app/agents?agent=${a.agent_id}`}>Give it a task</Link>
              <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(a)}>Edit</button>
              <button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${a.name}`} onClick={async () => { if (confirm(`Delete "${a.name}"? Its past reports stay.`) && (await save(() => api.del(`/studio/agents/${a.id}`), "Deleted"))) reload(); }}><Icon name="trash" size={15} /></button>
            </div>
          </div>
        ))}
      </div>
      {spare.length > 0 && (
        <>
          <h3 className="mt24 mb8">Ready-made teammates</h3>
          <div className="cards3">{spare.map((t) => <button key={t.name} className="pick" onClick={() => setEditing(t)}><b>{t.name}</b> <span className="small muted">{t.role}</span><div className="small muted mt8">{t.description}</div></button>)}</div>
        </>
      )}
      {editing && <AgentEditor initial={editing} data={data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ workflows
type FlowDraft = Pick<Workflow, "name" | "trigger" | "steps" | "use_ai" | "allow_writes" | "enabled"> & { id?: number };
const RUN: Record<WorkflowRunRow["status"], string> = { running: "running", done: "on", failed: "off" };
function FlowEditor({ initial, data, onClose, onSaved }: { initial: FlowDraft; data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [w, setW] = useState(initial);
  const step = (i: number, patch: Partial<FlowDraft["steps"][number]>) => setW({ ...w, steps: w.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  return (
    <Modal wide title={w.id ? initial.name : "New workflow"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !w.name.trim()} onClick={async () => { if (await save(() => (w.id ? api.put(`/studio/workflows/${w.id}`, w) : api.post("/studio/workflows", w)), "Workflow saved")) onSaved(); }}>Save</button></>}>
      <div className="grid g2">
        <Field label="Name"><input className="input" aria-label="Name" autoFocus value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} /></Field>
        <Field label="Starts"><select className="input" aria-label="Starts" value={w.trigger} onChange={(e) => setW({ ...w, trigger: e.target.value })}>{data.triggers.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></Field>
      </div>
      <b className="small">Steps. Each agent reads what the one before it found.</b>
      {w.steps.map((s, i) => (
        <div key={i} className="inset mt8">
          <div className="row mb8"><span className="badge plain">{i + 1}</span><select className="input" style={{ width: 280 }} aria-label={`Agent for step ${i + 1}`} value={s.agent_id} onChange={(e) => step(i, { agent_id: e.target.value })}>{data.all.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>{w.steps.length > 1 && <button className="btn btn-ghost btn-sm right" aria-label={`Remove step ${i + 1}`} onClick={() => setW({ ...w, steps: w.steps.filter((_, j) => j !== i) })}><Icon name="trash" size={14} /></button>}</div>
          <textarea className="input" rows={2} aria-label={`Task for step ${i + 1}`} placeholder={data.all.find((a) => a.id === s.agent_id)?.starters[0] ?? "What should it do?"} value={s.task} onChange={(e) => step(i, { task: e.target.value })} />
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" disabled={w.steps.length >= 8} onClick={() => setW({ ...w, steps: [...w.steps, { agent_id: data.all[0]?.id ?? "", task: "" }] })}><Icon name="plus" size={14} /> Step</button>
      <div className="row wrap mt16" style={{ gap: 24 }}>
        <span className="row"><Switch label="Use Claude" on={w.use_ai} onChange={(use_ai) => setW({ ...w, use_ai })} /> Use Claude when a key is set</span>
        <span className="row"><Switch label="Allow creating drafts" on={w.allow_writes} onChange={(allow_writes) => setW({ ...w, allow_writes })} /> Allow creating drafts (they wait in the review queue)</span>
      </div>
    </Modal>
  );
}
function Runs({ flow, onClose }: { flow: Workflow; onClose: () => void }) {
  const { data, reload } = useFetch<WorkflowRunRow[]>(`/studio/workflows/${flow.id}/runs`);
  const busy = data?.some((r) => r.status === "running");
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => void reload(), 2000);
    return () => clearInterval(t);
  }, [busy, reload]);
  return (
    <Modal wide title={`Runs of ${flow.name}`} onClose={onClose}>
      {!data ? <Loading /> : data.length === 0 ? <Empty title="It hasn't run yet">Press Run to try it.</Empty> : data.map((r) => (
        <div key={r.id} className="inset">
          <div className="row"><Badge status={RUN[r.status]}>{r.status}</Badge><span className="small muted">{ago(r.created_at)} · started by {r.started_by}</span></div>
          {r.results.map((x, i) => <div key={i} className="mt8"><b className="small">{i + 1}. {x.agentName}</b> {x.run_id && <Link className="small" to={`/app/agents?agent=${x.agent_id}`}>Open its reports</Link>}<div className={`small ${x.ok ? "" : "neg"}`}>{x.summary}</div></div>)}
        </div>
      ))}
    </Modal>
  );
}
function Workflows({ data, reload }: Props) {
  const { save, busy } = useSave();
  const [editing, setEditing] = useState<FlowDraft | null>(null);
  const [runs, setRuns] = useState<Workflow | null>(null);
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Several agents in a row, by hand, on a schedule, or when something happens.</p><button className="needs-edit btn btn-dark right" onClick={() => setEditing({ name: "", trigger: "manual", use_ai: true, allow_writes: false, enabled: true, steps: [{ agent_id: data.all[0]?.id ?? "", task: "" }] })}><Icon name="plus" /> New workflow</button></div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {data.workflows.length === 0 ? <Empty title="No workflows yet">For example: find what changed this week, then write the report.</Empty> : (
          <table className="table">
            <thead><tr><th>Workflow</th><th>Steps</th><th>Last run</th><th>On</th><th /></tr></thead>
            <tbody>{data.workflows.map((w) => (
              <tr key={w.id}>
                <td><b>{w.name}</b><div className="small muted">{data.triggers.find((t) => t.id === w.trigger)?.label}</div></td>
                <td className="small">{w.steps.map((s) => data.all.find((a) => a.id === s.agent_id)?.name ?? "Deleted agent").join(" → ")}</td>
                <td>{w.last ? <button className="link-btn" onClick={() => setRuns(w)}><Badge status={RUN[w.last.status]}>{w.last.status}</Badge> <span className="small muted">{ago(w.last.created_at)}</span></button> : <span className="muted">Never</span>}</td>
                <td><span className="needs-edit"><Switch label={`${w.name} on`} on={w.enabled} onChange={async (enabled) => { if (await save(() => api.put(`/studio/workflows/${w.id}`, { enabled }))) reload(); }} /></span></td>
                <td className="num" style={{ whiteSpace: "nowrap" }}>
                  <button className="needs-edit btn btn-lime btn-sm" disabled={busy} onClick={async () => { if (await save(() => api.post(`/studio/workflows/${w.id}/run`), "Started")) { setRuns(w); reload(); } }}><Icon name="play" size={14} /> Run</button>{" "}
                  <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(w)}>Edit</button>{" "}
                  <button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${w.name}`} onClick={async () => { if (confirm(`Delete "${w.name}"?`) && (await save(() => api.del(`/studio/workflows/${w.id}`), "Deleted"))) reload(); }}><Icon name="trash" size={14} /></button>
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {editing && <FlowEditor initial={editing} data={data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
      {runs && <Runs flow={runs} onClose={() => { setRuns(null); reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ brand and knowledge
function BrandForm({ data, reload }: Props) {
  const { save, busy } = useSave();
  const [b, setB] = useState<Brand>(data.brand);
  const [banned, setBanned] = useState(data.brand.banned.join(", "));
  const pair = (i: number, patch: Partial<Brand["preferred"][number]>) => setB({ ...b, preferred: b.preferred.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  return (
    <div className="card" style={{ maxWidth: 820 }}>
      <p className="muted mt0">Every agent and every copy suggestion follows these. The brand check in Content and the Content Planner uses them too.</p>
      <Field label="How we sound"><textarea className="input" aria-label="How we sound" rows={3} placeholder="Warm and direct. Short sentences. We speak to the reader as you." value={b.voice} onChange={(e) => setB({ ...b, voice: e.target.value })} /></Field>
      <Field label="Who we write for"><input className="input" aria-label="Who we write for" value={b.audience} onChange={(e) => setB({ ...b, audience: e.target.value })} /></Field>
      <Field label="Words we never use" hint="Separate with commas."><input className="input" aria-label="Words we never use" placeholder="cheap, world-class, synergy" value={banned} onChange={(e) => setBanned(e.target.value)} /></Field>
      <b className="small">Say this instead of that</b>
      {b.preferred.map((p, i) => <div key={i} className="row mt8"><input className="input" aria-label="Instead of" placeholder="Instead of" value={p.from} onChange={(e) => pair(i, { from: e.target.value })} /><span>→</span><input className="input" aria-label="Say" placeholder="Say" value={p.to} onChange={(e) => pair(i, { to: e.target.value })} /><button className="btn btn-ghost btn-sm" aria-label="Remove" onClick={() => setB({ ...b, preferred: b.preferred.filter((_, j) => j !== i) })}><Icon name="trash" size={14} /></button></div>)}
      <div className="row mt8 needs-edit"><button className="btn btn-ghost btn-sm" onClick={() => setB({ ...b, preferred: [...b.preferred, { from: "", to: "" }] })}><Icon name="plus" size={14} /> Add</button><button className="btn btn-dark right" disabled={busy} onClick={async () => { if (await save(() => api.put("/studio/brand", { ...b, banned: banned.split(",") }), "Guidelines saved")) reload(); }}>Save</button></div>
    </div>
  );
}
function Knowledge({ data, reload }: Props) {
  const { save, busy } = useSave();
  const [k, setK] = useState<Partial<KnowledgeRow> | null>(null);
  return (
    <>
      <div className="row mb16"><p className="muted" style={{ margin: 0 }}>Facts about your company, such as delivery times or this year's goals. Agents use them and don't contradict them.</p><button className="needs-edit btn btn-dark right" onClick={() => setK({ title: "", body: "" })}><Icon name="plus" /> New note</button></div>
      {data.knowledge.length === 0 ? <div className="card"><Empty title="No notes yet">Add what a new colleague would need to know.</Empty></div> : (
        <div className="cards3">{data.knowledge.map((n) => <div key={n.id} className="card"><h3>{n.title}</h3><p className="small" style={{ whiteSpace: "pre-wrap" }}>{n.body.length > 260 ? `${n.body.slice(0, 260)}…` : n.body}</p><div className="row needs-edit"><button className="btn btn-ghost btn-sm" onClick={() => setK(n)}>Edit</button><button className="btn btn-ghost btn-sm" aria-label={`Delete ${n.title}`} onClick={async () => { if (confirm(`Delete "${n.title}"?`) && (await save(() => api.del(`/studio/knowledge/${n.id}`), "Deleted"))) reload(); }}><Icon name="trash" size={14} /></button></div></div>)}</div>
      )}
      {k && (
        <Modal title={k.id ? "Edit note" : "New note"} onClose={() => setK(null)} footer={<><button className="btn btn-ghost" onClick={() => setK(null)}>Cancel</button><button className="btn btn-dark" disabled={busy || !k.title?.trim() || !k.body?.trim()} onClick={async () => { if (await save(() => api.post("/studio/knowledge", k), "Saved")) { setK(null); reload(); } }}>Save</button></>}>
          <Field label="Title"><input className="input" aria-label="Title" autoFocus value={k.title} onChange={(e) => setK({ ...k, title: e.target.value })} /></Field>
          <Field label="Text"><textarea className="input" aria-label="Text" rows={7} value={k.body} onChange={(e) => setK({ ...k, body: e.target.value })} /></Field>
        </Modal>
      )}
    </>
  );
}

// ------------------------------------------------------------------ usage
function Usage({ data }: Props) {
  const u = data.usage;
  const total = u.agents.reduce((s, a) => s + a.runs, 0);
  return (
    <>
      <div className="grid g4 mb16">
        <Stat dark label="Tasks in 30 days" value={num(total)} />
        <Stat label="Done with Claude" value={num(u.agents.reduce((s, a) => s + a.claude, 0))} sub="the rest ran free, with built-in rules" />
        <Stat label="Claude tasks today" value={`${u.today.claudeRunsToday} of ${u.today.dailyLimit}`} sub="daily limit, set in Settings" />
        <Stat label="Agents used" value={u.agents.length} />
      </div>
      {total === 0 ? <div className="card"><Empty title="No tasks yet">Give an agent a task to see usage here.</Empty></div> : (
        <div className="grid g2">
          <div className="card"><h3 className="mb8">Tasks per day</h3><LineChart data={u.daily.map((d) => ({ ...d, x: d.date }))} series={[{ key: "runs", label: "All tasks" }, { key: "claude", label: "With Claude" }]} xFormat={(x) => String(x).slice(5)} /></div>
          <div className="card"><h3 className="mb8">Tasks per agent</h3><BarList items={u.agents.slice(0, 8).map((a) => ({ label: a.name, value: a.runs }))} color="var(--forest-3)" /></div>
          <div className="card" style={{ gridColumn: "1 / -1", overflowX: "auto" }}>
            <h3 className="mb8">Quality of the reports</h3>
            <table className="table"><thead><tr><th>Agent</th><th className="num">Tasks</th><th className="num">Average score</th><th className="num">Average time</th></tr></thead><tbody>{u.agents.map((a) => <tr key={a.agent_id}><td><b>{a.name}</b></td><td className="num">{a.runs}</td><td className="num">{a.score ?? "—"}</td><td className="num">{a.seconds} s</td></tr>)}</tbody></table>
            <p className="small muted">The score goes from 0 to 100. It is worked out by fixed rules: did the agent look at data, give numbers, say what to do, and follow your brand guidelines?</p>
          </div>
        </div>
      )}
    </>
  );
}

const TABS = [["agents", "Agents"], ["workflows", "Workflows"], ["brand", "Brand guidelines"], ["knowledge", "Company knowledge"], ["usage", "Usage and quality"]] as const;
export default function Studio() {
  const { can } = useAuth();
  const { data, error, reload } = useFetch<Data>("/studio");
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("agents");
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const p = { data, reload: () => void reload() };
  return (
    <div className="page">
      <PageHead title="Agent Studio" sub="Build your own AI agents, connect them into workflows, and teach them your brand." />
      <div className="tabs">{TABS.filter(([id]) => id !== "workflows" || can("automations")).map(([id, l]) => <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{l}</button>)}</div>
      {tab === "agents" && <Agents {...p} />}
      {tab === "workflows" && <Workflows {...p} />}
      {tab === "brand" && <BrandForm {...p} />}
      {tab === "knowledge" && <Knowledge {...p} />}
      {tab === "usage" && <Usage {...p} />}
    </div>
  );
}
