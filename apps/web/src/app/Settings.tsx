import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ago, errMsg } from "../api.ts";
import { Icon, PageHead, Spinner, Loading, Empty, Modal, Field, Switch, useToast } from "../ui.tsx";
import type { AuditLog, DeliveryResult, PublicWebhook, SecurityStatus, WebhookList } from "../types.ts";

type HookDraft = Pick<PublicWebhook, "name" | "url" | "format" | "events" | "enabled"> & { id?: number };

function Security() {
  const [d, setD] = useState<SecurityStatus | null>(null);
  useEffect(() => {
    void api.get<SecurityStatus>("/settings/security").then(setD);
  }, []);
  if (!d) return <Loading />;
  const passed = d.checks.filter((c) => c.ok).length;
  const u = d.agentUsage;
  return (
    <div className="grid g2" style={{ alignItems: "start" }}>
      <div className="card">
        <div className="card-head"><h3>Security checks</h3><span className={`badge ${passed === d.checks.length ? "running" : "paused"}`} style={{ textTransform: "none" }}>{passed}/{d.checks.length} passing · {d.environment}</span></div>
        <table className="table">
          <tbody>
            {d.checks.map((c) => (
              <tr key={c.id}>
                <td style={{ width: 28 }}><span className={`check-icon ${c.ok ? "pass" : "warn"}`} role="img" aria-label={c.ok ? "Passing" : "To do"}>{c.ok ? <Icon name="check" size={13} stroke={3} /> : "!"}</span></td>
                <td><b>{c.label}</b>{!c.ok && c.fix && <div className="small muted">{c.fix}</div>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="card">
        <h3>Claude agent budget</h3>
        <p className="small muted">Limits that stop runaway AI spend. When a limit is hit, agents switch to the free offline playbooks.</p>
        <table className="table">
          <tbody>
            <tr><td>Claude runs today</td><td className="right"><b>{u.claudeRunsToday}</b> / {u.dailyLimit}</td></tr>
            <tr><td>Running now</td><td className="right"><b>{u.activeClaudeRuns}</b> / {u.maxConcurrent}</td></tr>
          </tbody>
        </table>
        <div className="bar-track mt16"><div className="bar-fill" style={{ width: `${Math.min(100, (u.claudeRunsToday / u.dailyLimit) * 100)}%` }} /></div>
        <p className="small muted" style={{ marginBottom: 0 }}><Link to="/app/admin?tab=workspace">Change these limits</Link></p>
      </div>
    </div>
  );
}

const blankHook: HookDraft = { name: "", url: "", format: "slack", events: ["agent.critical"], enabled: true };

type SavedHook = PublicWebhook & { signingSecret?: string };

function HookEditor({ value, events, onClose, onSaved }: { value: HookDraft; events: WebhookList["events"]; onClose: () => void; onSaved: (h: SavedHook) => void }) {
  const toast = useToast();
  const [f, setF] = useState<HookDraft>(value);
  const [busy, setBusy] = useState(false);
  const toggleEvent = (id: string) => setF((x) => ({ ...x, events: x.events.includes(id) ? x.events.filter((e) => e !== id) : [...x.events, id] }));
  async function save() {
    setBusy(true);
    try {
      onSaved(f.id ? await api.put<SavedHook>(`/webhooks/${f.id}`, f) : await api.post<SavedHook>("/webhooks", f));
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={f.id ? "Edit webhook" : "Add webhook"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={save}>{busy ? <Spinner /> : "Save"}</button></>}>
      <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="#growth-alerts" /></Field>
      <Field label="URL" hint="Public https address. Slack: create an Incoming Webhook and paste its URL."><input className="input mono" value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://hooks.slack.com/services/…" /></Field>
      <Field label="Format">
        <div className="tabs">
          {([["slack", "Slack message"], ["json", "Signed JSON"]] as const).map(([id, l]) => <button key={id} type="button" className={`tab ${f.format === id ? "active" : ""}`} onClick={() => setF({ ...f, format: id })}>{l}</button>)}
        </div>
      </Field>
      <Field label="Send these events">
        <div className="chips">{events.map((e) => <button key={e.id} type="button" className={`chip ${f.events.includes(e.id) ? "active" : ""}`} onClick={() => toggleEvent(e.id)}>{f.events.includes(e.id) && "✓ "}{e.label}</button>)}</div>
      </Field>
      <div className="row small"><Switch on={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} label="Enabled" /> Enabled</div>
    </Modal>
  );
}

function Webhooks() {
  const toast = useToast();
  const [d, setD] = useState<WebhookList | null>(null);
  const [edit, setEdit] = useState<HookDraft | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [testing, setTesting] = useState<number | null>(null);
  const load = () => api.get<WebhookList>("/webhooks").then(setD);
  useEffect(() => {
    void load();
  }, []);
  async function test(h: PublicWebhook) {
    setTesting(h.id);
    try {
      const r = await api.post<DeliveryResult>(`/webhooks/${h.id}/test`, {});
      toast(r.ok ? `Delivered (HTTP ${r.status})` : `Failed: ${r.error || `HTTP ${r.status}`}`, r.ok ? undefined : "error");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setTesting(null);
    }
  }
  async function remove(h: PublicWebhook) {
    if (!confirm(`Delete webhook "${h.name}"?`)) return;
    await api.del(`/webhooks/${h.id}`);
    load();
  }
  if (!d) return <Loading />;
  const label = (id: string) => d.events.find((e) => e.id === id)?.label || id;
  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <p className="small muted" style={{ margin: 0, maxWidth: 640 }}>Send alerts to Slack or your own systems. JSON webhooks are signed: check the <span className="mono">x-vireo-signature</span> header, an HMAC-SHA256 of <span className="mono">timestamp.body</span> with your signing secret.</p>
        <button className="btn btn-dark" onClick={() => setEdit(blankHook)}><Icon name="plus" /> Add webhook</button>
      </div>
      {d.webhooks.length === 0 ? (
        <div className="card"><Empty title="No webhooks yet">Add a Slack webhook so critical agent findings reach your team.</Empty></div>
      ) : (
        d.webhooks.map((h) => (
          <div key={h.id} className="card" style={{ marginBottom: 12 }}>
            <div className="row top">
              <div className="grow">
                <div className="row" style={{ gap: 8 }}><b>{h.name}</b><span className="badge plain">{h.format === "slack" ? "Slack" : "JSON"}</span>{!h.enabled && <span className="badge paused">off</span>}</div>
                <div className="small muted mono" style={{ marginTop: 4, wordBreak: "break-all" }}>{h.url}</div>
                <div className="chips" style={{ marginTop: 8 }}>{h.events.map((e) => <span key={e} className="chip">{label(e)}</span>)}</div>
              </div>
              <div className="row" style={{ gap: 6 }}>
                <button className="btn btn-ghost btn-sm" disabled={testing === h.id} onClick={() => test(h)}>{testing === h.id ? <Spinner /> : <Icon name="zap" size={13} />} Send test</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setEdit({ ...h })}>Edit</button>
                <button className="btn btn-ghost btn-sm" onClick={() => remove(h)} aria-label="Delete"><Icon name="trash" size={14} /></button>
              </div>
            </div>
            {h.deliveries.length > 0 && (
              <table className="table mt16">
                <thead><tr><th>Event</th><th>Result</th><th>Tries</th><th>Time</th><th>When</th></tr></thead>
                <tbody>
                  {h.deliveries.map((x) => (
                    <tr key={x.id}><td className="mono small">{x.event}</td><td><span className={`badge ${x.ok ? "running" : "lost"}`}>{x.ok ? `OK ${x.status}` : x.error || `HTTP ${x.status}`}</span></td><td>{x.attempts}</td><td className="small">{x.duration_ms != null ? `${x.duration_ms} ms` : "—"}</td><td className="small muted">{ago(x.created_at)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        ))
      )}
      {edit && <HookEditor value={edit} events={d.events} onClose={() => setEdit(null)} onSaved={(h) => { setEdit(null); if (h.signingSecret) setSecret(h.signingSecret); load(); }} />}
      {secret && (
        <Modal title="Save your signing secret" onClose={() => setSecret(null)} footer={<button className="btn btn-dark" onClick={() => setSecret(null)}>I've saved it</button>}>
          <p>This is the only time the full secret is shown. Use it to verify that requests come from Vireo.</p>
          <div className="code mono" style={{ wordBreak: "break-all" }}>{secret}</div>
          <button className="btn btn-ghost btn-sm mt16" onClick={() => void navigator.clipboard?.writeText(secret)}>Copy</button>
        </Modal>
      )}
    </>
  );
}

function Audit() {
  const [kind, setKind] = useState("");
  const [q, setQ] = useState("");
  const [d, setD] = useState<AuditLog | null>(null);
  const qs = new URLSearchParams({ ...(kind && { kind }), ...(q && { q }) }).toString();
  useEffect(() => {
    const t = setTimeout(() => void api.get<AuditLog>(`/audit?limit=200${qs ? `&${qs}` : ""}`).then(setD), 200);
    return () => clearTimeout(t);
  }, [qs]);
  return (
    <div className="card">
      <div className="row wrap" style={{ marginBottom: 12 }}>
        <select className="input" style={{ width: 200 }} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="">All kinds</option>
          {d?.kinds.map((k) => <option key={k.kind} value={k.kind}>{k.kind} ({k.n})</option>)}
        </select>
        <input className="input grow" placeholder="Search messages or people…" value={q} onChange={(e) => setQ(e.target.value)} />
        <a className="btn btn-ghost" href={`/api/audit/export.csv${qs ? `?${qs}` : ""}`}><Icon name="download" size={15} /> Export CSV</a>
      </div>
      {!d ? <Loading /> : d.entries.length === 0 ? <Empty title="Nothing found">No log entries match.</Empty> : (
        <table className="table">
          <thead><tr><th style={{ width: 170 }}>When</th><th style={{ width: 130 }}>Kind</th><th>What happened</th><th>Who</th></tr></thead>
          <tbody>
            {d.entries.map((e) => (
              <tr key={e.id}><td className="small muted" title={e.ts}>{new Date(e.ts.includes("T") ? e.ts : e.ts.replace(" ", "T") + "Z").toLocaleString()}</td><td><span className="badge plain">{e.kind}</span></td><td>{e.message}</td><td className="small muted">{e.actor ?? "System"}</td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

const TABS = [["security", "Security"], ["webhooks", "Webhooks & Slack"], ["audit", "Audit log"]] as const;

export default function Settings() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([id]) => id === params.get("tab")) ? params.get("tab") : "security";
  return (
    <div className="page">
      <PageHead title="Settings" sub="Security status, AI budget, alerts and a full audit trail of every change." />
      <div className="tabs" style={{ marginBottom: 16 }}>
        {TABS.map(([id, l]) => <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setParams({ tab: id })}>{l}</button>)}
      </div>
      {tab === "security" && <Security />}
      {tab === "webhooks" && <Webhooks />}
      {tab === "audit" && <Audit />}
    </div>
  );
}
