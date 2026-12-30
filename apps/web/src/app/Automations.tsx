import { useEffect, useState } from "react";
import type { ChangeEvent } from "react";
import { Link } from "react-router-dom";
import { api, ago, errMsg } from "../api.ts";
import type { Agent, AgentRun, Automation } from "../types.ts";
import { Icon, PageHead, Spinner, Loading, Empty, Modal, Field, Switch, useToast } from "../ui.tsx";
import { AgentIcon } from "./Agents.tsx";

type AutomationDraft = Pick<Automation, "name" | "agent_id" | "task" | "cadence" | "use_ai" | "allow_writes" | "notify" | "enabled"> & { id?: number };
interface Cadence {
  id: string;
  label: string;
}
interface AutomationList {
  cadences: Cadence[];
  automations: Automation[];
}

const blank: AutomationDraft = { name: "", agent_id: "results_analyst", task: "", cadence: "weekly", use_ai: true, allow_writes: false, notify: true, enabled: true };

const TEMPLATES = [
  { name: "Monday test review", agent_id: "results_analyst", task: "Which experiments should I act on this week?", cadence: "weekly" },
  { name: "Daily metrics watch", agent_id: "analytics_insights", task: "What changed in my metrics yesterday? Flag anomalies.", cadence: "daily" },
  { name: "Weekly flag clean-up", agent_id: "release_guardian", task: "Audit all my feature flags and list the ones we can delete.", cadence: "weekly" },
  { name: "Weekly content check", agent_id: "content_qa", task: "Review all content for problems, published items first.", cadence: "weekly" },
];

interface EditorProps {
  value: AutomationDraft;
  agents: Agent[];
  cadences: Cadence[];
  onClose: () => void;
  onSaved: (a: Automation) => void;
}

function Editor({ value, agents, cadences, onClose, onSaved }: EditorProps) {
  const toast = useToast();
  const [f, setF] = useState<AutomationDraft>(value);
  const [busy, setBusy] = useState(false);
  const text = (k: "name" | "agent_id" | "cadence" | "task") => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const flag = (k: "use_ai" | "allow_writes" | "enabled") => (on: boolean) => setF((x) => ({ ...x, [k]: on }));
  async function save() {
    setBusy(true);
    try {
      const saved = f.id ? await api.put<Automation>(`/automations/${f.id}`, f) : await api.post<Automation>("/automations", f);
      toast(f.id ? "Automation saved" : "Automation created");
      onSaved(saved);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={f.id ? "Edit automation" : "New automation"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={save}>{busy ? <Spinner /> : "Save"}</button></>}>
      {!f.id && (
        <div className="chips mb8">{TEMPLATES.map((t) => <button key={t.name} type="button" className="chip" onClick={() => setF({ ...f, ...t })}>{t.name}</button>)}</div>
      )}
      <Field label="Name"><input className="input" value={f.name} onChange={text("name")} placeholder="Monday test review" /></Field>
      <div className="grid g2">
        <Field label="Agent"><select className="input" value={f.agent_id} onChange={text("agent_id")}>{agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="How often"><select className="input" value={f.cadence} onChange={text("cadence")}>{cadences.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
      </div>
      <Field label="Task" hint="What the agent should do each time it runs."><textarea className="input" rows={3} value={f.task} onChange={text("task")} /></Field>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="row small"><Switch on={f.use_ai} onChange={flag("use_ai")} label="Use Claude" /> Use Claude <span className="muted">(billed; otherwise the free offline playbook)</span></div>
        <div className="row small"><Switch on={f.allow_writes} onChange={flag("allow_writes")} label="Allow drafts" /> Allow creating drafts <span className="muted">(they land in the Review queue)</span></div>
        <div className="row small"><Switch on={f.enabled} onChange={flag("enabled")} label="Enabled" /> Enabled</div>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>Critical findings are sent to your webhooks and Slack (Settings → Webhooks).</p>
    </Modal>
  );
}

export default function Automations() {
  const toast = useToast();
  const [data, setData] = useState<AutomationList | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [edit, setEdit] = useState<AutomationDraft | null>(null);
  const [running, setRunning] = useState<number | null>(null);
  const load = () => api.get<AutomationList>("/automations").then(setData);
  useEffect(() => {
    void load();
    void api.get<{ agents: Agent[] }>("/agents").then((d) => setAgents(d.agents));
  }, []);
  async function runNow(a: Automation) {
    setRunning(a.id);
    try {
      const r = await api.post<AgentRun>(`/automations/${a.id}/run`, {});
      toast(`${a.name}: ${r.report.findings.length} finding(s)`);
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setRunning(null);
    }
  }
  async function toggle(a: Automation) {
    await api.put(`/automations/${a.id}`, { ...a, enabled: !a.enabled });
    load();
  }
  async function remove(a: Automation) {
    if (!confirm(`Delete "${a.name}"?`)) return;
    await api.del(`/automations/${a.id}`);
    load();
  }
  if (!data) return <Loading />;
  const agentOf = (id: string) => agents.find((a) => a.id === id);
  return (
    <div className="page">
      <PageHead title="Automations" sub="Put agents on a schedule. Each run is saved to the agent's history; critical findings go to Slack or your webhooks.">
        <button className="needs-edit btn btn-dark" onClick={() => setEdit(blank)}><Icon name="plus" /> New automation</button>
      </PageHead>
      {data.automations.length === 0 ? (
        <div className="card"><Empty title="No automations yet" action={<button className="needs-edit btn btn-lime" onClick={() => setEdit(blank)}><Icon name="plus" /> Create one</button>}>Try “Monday test review”: the Results Analyst tells you every week which tests to ship or stop.</Empty></div>
      ) : (
        <div className="card">
          <table className="table">
            <thead><tr><th>Automation</th><th>Agent</th><th>Schedule</th><th>Last run</th><th>Next run</th><th>On</th><th /></tr></thead>
            <tbody>
              {data.automations.map((a) => {
                const ag = agentOf(a.agent_id);
                return (
                <tr key={a.id}>
                  <td><b>{a.name}</b><div className="small muted">{a.task.slice(0, 90)}</div></td>
                  <td><div className="row" style={{ gap: 8 }}>{ag && <AgentIcon a={ag} size={26} />}<span className="small">{a.agentName}</span></div></td>
                  <td className="small">{data.cadences.find((c) => c.id === a.cadence)?.label}{a.use_ai ? " · Claude" : " · offline"}</td>
                  <td className="small">{a.last_run_id ? <Link to={`/app/agents?agent=${a.agent_id}`}>{ago(a.last_run_at)}</Link> : <span className="muted">never</span>}</td>
                  <td className="small muted">{!a.enabled ? "paused" : a.next_run_at ? new Date(a.next_run_at).toLocaleString() : "—"}</td>
                  <td><span className="needs-edit"><Switch on={a.enabled} onChange={() => toggle(a)} label="Enabled" /></span></td>
                  <td>
                    <div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                      <button className="needs-edit btn btn-ghost btn-sm" disabled={running === a.id} onClick={() => runNow(a)}>{running === a.id ? <Spinner /> : <Icon name="play" size={13} />} Run now</button>
                      <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEdit(a)}>Edit</button>
                      <button className="needs-edit btn btn-ghost btn-sm" onClick={() => remove(a)} aria-label="Delete"><Icon name="trash" size={14} /></button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {edit && <Editor value={edit} agents={agents} cadences={data.cadences} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}
