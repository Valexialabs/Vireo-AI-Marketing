import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ago, errMsg } from "../api.ts";
import { Icon, PageHead, Spinner, Switch, Loading, useToast } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import type { Agent, AgentRun, AgentRunListItem, Severity, Step, SweepSummary } from "../types.ts";

/** A run with or without its steps (lists leave them out and send stepCount). */
type RunLike = Omit<AgentRun, "steps"> & { steps?: Step[]; stepCount?: number };

const SEVERITIES = ["critical", "warning", "good", "info"] as const satisfies readonly Severity[];
const SEV_ORDER: Record<Severity, number> = { critical: 0, warning: 1, good: 2, info: 3 };

export const SEV: Record<Severity, { label: string; bg: string; fg: string }> = {
  critical: { label: "Critical", bg: "#ffe5e5", fg: "#a1262a" },
  warning: { label: "Warning", bg: "#fff1d6", fg: "#8a5a00" },
  good: { label: "Good", bg: "#dcfbc0", fg: "#1d6b12" },
  info: { label: "Info", bg: "#e7ecf7", fg: "#3b4e7a" },
};
export const SevBadge = ({ s }: { s: Severity }) => <span className="badge plain" style={{ background: SEV[s]?.bg, color: SEV[s]?.fg }}>{SEV[s]?.label || s}</span>;

export const AgentIcon = ({ a, size = 42 }: { a: Pick<Agent, "icon">; size?: number }) => (
  <span style={{ width: size, height: size, borderRadius: 12, background: "var(--mint-2)", color: "var(--forest-3)", display: "grid", placeItems: "center", flexShrink: 0 }}>
    <Icon name={a.icon as IconName} size={size * 0.48} />
  </span>
);

const WORKING = ["Reading the workspace…", "Calling tools…", "Checking the numbers…", "Writing the report…"];

function SourceLine({ run }: { run: RunLike }) {
  return (
    <div className="row wrap small muted">
      {run.source === "claude" ? <span className="badge ai">Claude · {run.model}</span> : <span className="badge plain">Offline playbook</span>}
      <span>{(run.duration_ms / 1000).toFixed(1)}s</span>
      <span>· {run.steps?.length ?? run.stepCount ?? 0} steps</span>
      {run.created_at && <span>· {ago(run.created_at)}</span>}
      {run.source !== "claude" && run.note && <span>· {run.note}</span>}
    </div>
  );
}

export function RunView({ run, agents }: { run: RunLike; agents?: Agent[] | null }) {
  const toast = useToast();
  const [showSteps, setShowSteps] = useState(false);
  const r = run.report;
  const artifact = r.artifact;
  const steps = run.steps ?? [];
  const nameOf = (id: string) => agents?.find((a) => a.id === id)?.name || id;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div className="card">
        <SourceLine run={run} />
        <p style={{ fontSize: 16, margin: "12px 0 0", lineHeight: 1.6 }}>{r.summary}</p>
      </div>

      {(run.actions?.length ?? 0) > 0 && (
        <div className="card" style={{ borderColor: "#b9e88f", background: "#f6fff0" }}>
          <h3>Created for your review</h3>
          <p className="small muted" style={{ marginTop: 0 }}>Drafts and switched-off items only. Nothing is live until you start or publish it.</p>
          <div className="row wrap">
            {run.actions.map((a, i) => <Link key={i} className="btn btn-ghost btn-sm" to={a.link}><Icon name="check" size={14} /> {a.type}: {a.label}</Link>)}
          </div>
        </div>
      )}

      {(r.findings?.length ?? 0) > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {r.findings.map((f, i) => (
            <div key={i} className="card" style={{ padding: 16, borderLeft: `4px solid ${SEV[f.severity]?.fg}` }}>
              <div className="row wrap"><SevBadge s={f.severity} /><b className="grow">{f.title}</b></div>
              {f.detail && <p style={{ margin: "8px 0 4px", whiteSpace: "pre-wrap" }}>{f.detail}</p>}
              {f.recommendation && <p className="small" style={{ margin: 0 }}><b>Do this:</b> {f.recommendation}</p>}
            </div>
          ))}
        </div>
      )}

      {(r.next_steps?.length ?? 0) > 0 && (
        <div className="card">
          <h3>Next steps</h3>
          <ol style={{ margin: 0, paddingLeft: 20 }}>{r.next_steps.map((s, i) => <li key={i} style={{ marginBottom: 4 }}>{s}</li>)}</ol>
        </div>
      )}

      {artifact && (
        <div className="card">
          <div className="card-head"><h3>{artifact.title}</h3><button className="btn btn-ghost btn-sm right" onClick={() => { void navigator.clipboard?.writeText(artifact.text); toast("Copied"); }}>Copy</button></div>
          <pre style={{ whiteSpace: "pre-wrap", background: "#f4f8f1", padding: 14, borderRadius: 10, margin: 0, fontSize: 13 }}>{artifact.text}</pre>
        </div>
      )}

      {steps.length > 0 && (
        <div className="card">
          <div className="card-head">
            <h3>How the agent worked</h3>
            <button className="btn btn-ghost btn-sm right" onClick={() => setShowSteps(!showSteps)}>{showSteps ? "Hide" : `Show ${steps.length} steps`}</button>
          </div>
          {showSteps && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {steps.map((s, i) => (
                <div key={i} className="row top small" style={{ gap: 10 }}>
                  <span className="mono muted" style={{ minWidth: 22 }}>{i + 1}</span>
                  {s.kind === "tool" && (
                    <div className="grow">
                      <span className="badge plain" style={s.write ? { background: "#dcfbc0", color: "#1d6b12" } : {}}>{s.write ? "change" : "read"}</span> <code>{s.tool}</code>
                      {s.input != null && typeof s.input === "object" && Object.keys(s.input).length > 0 && <span className="muted"> {JSON.stringify(s.input).slice(0, 140)}</span>}
                      <div style={{ color: s.ok ? "inherit" : "#a1262a" }}>→ {s.summary}</div>
                    </div>
                  )}
                  {s.kind === "delegate" && (
                    <div className="grow">
                      <span className="badge ai">handed off</span> to <b>{s.agentName || nameOf(s.agent)}</b>: <span className="muted">{s.task}</span>
                      <div>→ {s.summary}</div>
                    </div>
                  )}
                  {s.kind === "thought" && <div className="grow muted" style={{ whiteSpace: "pre-wrap", fontStyle: "italic" }}>{s.text}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Workspace({ agent, agents, onRan }: { agent: Agent; agents: Agent[]; onRan?: () => void }) {
  const toast = useToast();
  const [task, setTask] = useState(agent.starters[0]);
  const [useAI, setUseAI] = useState(true);
  const [allowWrites, setAllowWrites] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const [result, setResult] = useState<RunLike | null>(null);
  const [history, setHistory] = useState<AgentRunListItem[]>([]);
  const loadHistory = () => api.get<AgentRunListItem[]>(`/agents/runs?agent=${agent.id}&limit=8`).then(setHistory).catch(() => {});

  useEffect(() => {
    setTask(agent.starters[0]);
    setResult(null);
    loadHistory();
  }, [agent.id]);
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setTick((x) => x + 1), 1800);
    return () => clearInterval(t);
  }, [busy]);

  async function go(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setResult(null);
    try {
      const r = await api.post<AgentRun>(`/agents/${agent.id}/run`, { task, useAI, allowWrites });
      setResult(r);
      loadHistory();
      onRan?.();
      if (r.actions?.length) toast(`${r.actions.length} draft item(s) created`);
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setBusy(false);
    }
  }
  async function open(id: number) {
    try {
      setResult(await api.get<AgentRun>(`/agents/runs/${id}`));
    } catch (err) {
      toast(errMsg(err), "error");
    }
  }

  return (
    <div className="grid" style={{ gridTemplateColumns: "360px minmax(0,1fr)", alignItems: "start" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 14, position: "sticky", top: 16 }}>
        <form className="card needs-edit" onSubmit={go}>
          <div className="row" style={{ marginBottom: 12 }}>
            <AgentIcon a={agent} size={38} />
            <div><h3 style={{ margin: 0 }}>{agent.name}</h3><span className="small muted">{agent.role}</span></div>
          </div>
          <p className="small" style={{ marginTop: 0 }}>{agent.description}</p>
          <textarea className="input" rows={4} value={task} onChange={(e) => setTask(e.target.value)} placeholder="What should this agent do?" />
          <div className="chips mt8">{agent.starters.map((s) => <button type="button" key={s} className="chip" onClick={() => setTask(s)}>{s}</button>)}</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8, margin: "14px 0" }}>
            <div className="row small"><Switch on={useAI} onChange={setUseAI} label="Use Claude" /> Use Claude <span className="muted">(else offline playbook)</span></div>
            <div className="row small"><Switch on={allowWrites} onChange={setAllowWrites} label="Allow creating drafts" /> Allow creating drafts <span className="muted">(never goes live)</span></div>
          </div>
          <button className="btn btn-dark" style={{ width: "100%" }} disabled={busy || !task.trim()}>
            {busy ? <><Spinner /> {WORKING[tick % WORKING.length]}</> : <><Icon name="play" size={14} /> Run agent</>}
          </button>
        </form>
        <div className="card">
          <h3>What it can do</h3>
          <ul className="small" style={{ margin: "0 0 10px", paddingLeft: 18 }}>{agent.capabilities.map((c) => <li key={c}>{c}</li>)}</ul>
          <div className="small muted">Tools: {agent.tools.map((t) => <code key={t} style={{ marginRight: 6 }}>{t}</code>)}{agent.delegates && <code>delegate_to_agent</code>}</div>
        </div>
        {history.length > 0 && (
          <div className="card">
            <h3>Recent runs</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {history.map((h) => (
                <button key={h.id} className="chip" style={{ textAlign: "left", justifyContent: "flex-start" }} onClick={() => open(h.id)}>
                  <span className="grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{h.task}</span>
                  <span className="muted" style={{ marginLeft: 8, whiteSpace: "nowrap" }}>{h.trigger === "schedule" ? "auto · " : ""}{ago(h.created_at)}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <div>
        {busy && <div className="card"><div className="row"><Spinner /> <b>{agent.name}</b> is working. Claude runs can take up to a minute or two.</div></div>}
        {!busy && !result && <div className="card muted">Pick a suggested task or write your own, then run the agent. Its findings, the drafts it created and every step it took appear here.</div>}
        {result && <RunView run={result} agents={agents} />}
      </div>
    </div>
  );
}

function Sweep({ agents }: { agents: Agent[] }) {
  const toast = useToast();
  // undefined while loading, null when no sweep has run yet.
  const [data, setData] = useState<SweepSummary | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    api.get<SweepSummary | null>("/agents/sweep/latest").then(setData).catch(() => setData(null));
  }, []);
  async function sweep(useAI: boolean) {
    setBusy(true);
    try {
      setData(await api.post<SweepSummary>("/agents/sweep", { useAI }));
      setOpen(true);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }
  const findings = (data?.runs || []).flatMap((r) => (r.report.findings || []).map((f) => ({ ...f, agent: r.agentName })));
  findings.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  return (
    <div className="card" style={{ background: "var(--forest)", color: "#e8f5ec", border: 0 }}>
      <div className="row wrap">
        <span style={{ width: 42, height: 42, borderRadius: 12, background: "var(--lime)", color: "var(--forest)", display: "grid", placeItems: "center" }}><Icon name="zap" /></span>
        <div className="grow">
          <h3 style={{ color: "#fff", margin: 0 }}>Autonomous health sweep</h3>
          <div className="small" style={{ opacity: 0.8 }}>
            {agents.filter((a) => a.monitor).map((a) => a.name).join(", ")} check the whole workspace automatically every 6 hours.
            {data ? ` Last sweep ${ago(data.at)} (${data.trigger === "schedule" ? "automatic" : "manual"}).` : data === null ? " No sweep yet." : ""}
          </div>
        </div>
        {data && SEVERITIES.map((s) => <span key={s} className="badge plain" style={{ background: SEV[s].bg, color: SEV[s].fg }}>{data.counts[s]} {SEV[s].label.toLowerCase()}</span>)}
        <button className="needs-edit btn btn-lime btn-sm" disabled={busy} onClick={() => sweep(true)}>{busy ? <><Spinner /> Sweeping…</> : <><Icon name="play" size={14} /> Run sweep now</>}</button>
        {data && <button className="btn btn-sm" style={{ color: "#fff", borderColor: "rgba(255,255,255,.3)", background: "transparent" }} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"} findings</button>}
      </div>
      {open && findings.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 14 }}>
          {findings.map((f, i) => (
            <div key={i} style={{ background: "rgba(255,255,255,.07)", borderRadius: 10, padding: "10px 12px" }}>
              <div className="row wrap"><SevBadge s={f.severity} /><b className="grow" style={{ color: "#fff" }}>{f.title}</b><span className="small" style={{ opacity: 0.7 }}>{f.agent}</span></div>
              <div className="small" style={{ marginTop: 4, opacity: 0.85 }}>{f.detail} <b>→ {f.recommendation}</b></div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Agents() {
  const [params, setParams] = useSearchParams();
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [recent, setRecent] = useState<AgentRunListItem[]>([]);
  const loadRecent = () => api.get<AgentRunListItem[]>("/agents/runs?limit=6").then(setRecent).catch(() => {});
  useEffect(() => {
    void api.get<{ agents: Agent[] }>("/agents").then((d) => setAgents(d.agents));
    void loadRecent();
  }, []);
  if (!agents) return <Loading />;
  const selected = agents.find((a) => a.id === params.get("agent"));
  const groups = [...new Set(agents.map((a) => a.role))];

  return (
    <div className="page">
      <PageHead
        title={selected ? selected.name : "AI Agent Team"}
        crumb={selected ? <a href="#" onClick={(e) => { e.preventDefault(); setParams({}); }}>AI Agent Team</a> : null}
        sub={selected ? selected.role : `${agents.length} specialist agents that read your workspace, find problems and opportunities, and prepare drafts for you to approve.`}
      />
      {selected ? (
        <Workspace agent={selected} agents={agents} onRan={() => void loadRecent()} />
      ) : (
        <>
          <Sweep agents={agents} />
          <div className="grid g3 mt16">
            {agents.map((a) => (
              <button key={a.id} className={`card ${a.id === "copilot" ? "agent-lead" : ""}`} onClick={() => setParams({ agent: a.id })} style={{ textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit", display: "flex", flexDirection: "column", gap: 10, ...(a.id === "copilot" ? { gridColumn: "1 / -1", flexDirection: "row", flexWrap: "wrap", alignItems: "center", borderColor: "#b9e88f", background: "#f6fff0" } : {}) }}>
                <div className="row" style={{ gap: 12 }}>
                  <AgentIcon a={a} />
                  <div>
                    <h3 style={{ margin: 0 }}>{a.name}</h3>
                    <div className="row wrap" style={{ gap: 6, marginTop: 4 }}>
                      <span className="badge plain">{a.role}</span>
                      {a.monitor && <span className="badge plain" style={{ background: "#fff1d6", color: "#8a5a00" }}>auto-monitor</span>}
                      {a.tools.some((t) => t.startsWith("create_")) && <span className="badge plain" style={{ background: "#dcfbc0", color: "#1d6b12" }}>creates drafts</span>}
                    </div>
                  </div>
                </div>
                <p className="small" style={{ margin: 0, flex: 1 }}>{a.description}</p>
                <span className="small" style={{ color: "var(--forest-2)", fontWeight: 600, whiteSpace: "nowrap" }}>Open <Icon name="arrow" size={13} /></span>
              </button>
            ))}
          </div>
          {recent.length > 0 && (
            <div className="card mt16">
              <h3>Latest agent activity</h3>
              <table className="table">
                <thead><tr><th>Agent</th><th>Task</th><th>Findings</th><th>Engine</th><th>When</th></tr></thead>
                <tbody>
                  {recent.map((r) => {
                    const a = agents.find((x) => x.id === r.agent_id);
                    return (
                      <tr key={r.id} className="click" onClick={() => setParams({ agent: r.agent_id })}>
                        <td><b>{a?.name}</b></td>
                        <td className="small">{r.task.slice(0, 80)}</td>
                        <td>{(r.report.findings || []).length}{r.actions.length ? ` · ${r.actions.length} draft(s)` : ""}</td>
                        <td>{r.source === "claude" ? <span className="badge ai">Claude</span> : <span className="badge plain">offline</span>}</td>
                        <td className="muted small">{r.trigger === "schedule" ? "auto · " : ""}{ago(r.created_at)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
