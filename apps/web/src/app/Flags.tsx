import { useState } from "react";
import { api, ago, errMsg } from "../api.ts";
import { useFetch, Modal, Field, Switch, Badge, Loading, Empty, Icon, PageHead, useToast } from "../ui.tsx";
import type { AudienceRow, Env, FlagEnvironment, FlagRow, FlagRule, FlagVariable } from "../types.ts";
import Impact from "./Impact.tsx";

// The editor keeps form text as typed (rollout "5", overrides JSON); the API validates and converts.
type RuleDraft = Omit<FlagRule, "rollout"> & { rollout?: number | string; variablesText?: string };
type EnvDraft = Omit<FlagEnvironment, "rules"> & { rules: RuleDraft[] };
type FlagListItem = FlagRow & { stale: string | null };
type FlagDraft = Pick<FlagRow, "name" | "key" | "description" | "owner" | "schedule" | "guardrail"> & { id?: number; variables: FlagVariable[]; environments: Partial<Record<Env, EnvDraft>> };

const ENVS: readonly Env[] = ["development", "production"];
/** An ISO time as the value of a datetime-local input, in local time. */
const localTime = (iso: string): string => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};
/** 5%, 25%, 50% and 100%, starting tomorrow at 9:00, two days apart. */
const gradualPlan = () => [5, 25, 50, 100].map((rollout, i) => {
  const at = new Date();
  at.setDate(at.getDate() + 1 + i * 2);
  at.setHours(9, 0, 0, 0);
  return { at: at.toISOString(), rollout };
});
const emptyEnv = (): EnvDraft => ({ enabled: false, rollout: 100, rules: [] });

function FlagEditor({ initial, audiences, onClose, onSaved }: { initial: FlagRow | null; audiences: AudienceRow[]; onClose: () => void; onSaved: (f: FlagRow) => void }) {
  const toast = useToast();
  const editing = !!initial?.id;
  const [f, setF] = useState<FlagDraft>(() => initial ? structuredClone(initial) : { name: "", key: "", description: "", owner: "", schedule: [], guardrail: null, variables: [], environments: { development: emptyEnv(), production: emptyEnv() } });
  const [env, setEnv] = useState<Env>("production");
  const [test, setTest] = useState({ userId: "user_123", attributes: '{"country":"DE","plan":"enterprise"}' });
  const [testResult, setTestResult] = useState<unknown>(null);
  const set = <K extends keyof FlagDraft>(k: K, v: FlagDraft[K]) => setF((x) => ({ ...x, [k]: v }));
  const cfg = f.environments[env] || emptyEnv();
  const setCfg = (patch: Partial<EnvDraft>) => set("environments", { ...f.environments, [env]: { ...cfg, ...patch } });
  const setRule = (i: number, patch: Partial<RuleDraft>) => setCfg({ rules: cfg.rules.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  async function save() {
    try {
      const body = { ...f, environments: Object.fromEntries(ENVS.map((e) => [e, { ...(f.environments[e] || emptyEnv()), rules: (f.environments[e]?.rules || []).map((r) => ({ ...r, variables: typeof r.variablesText === "string" ? JSON.parse(r.variablesText || "{}") : r.variables })) }])) };
      const saved = initial ? await api.put<FlagRow>(`/flags/${initial.id}`, body) : await api.post<FlagRow>("/flags", body);
      toast(editing ? "Flag saved" : "Flag created");
      onSaved(saved);
    } catch (e) {
      toast(e instanceof SyntaxError ? "A rule's variable overrides are not valid JSON" : errMsg(e), "error");
    }
  }
  async function runTest() {
    if (!initial) return;
    try {
      const attributes = JSON.parse(test.attributes || "{}");
      setTestResult(await api.post(`/flags/${initial.id}/evaluate`, { userId: test.userId, attributes, env }));
    } catch (e) {
      toast(e instanceof SyntaxError ? "Attributes must be valid JSON" : errMsg(e), "error");
    }
  }

  return (
    <Modal wide title={editing ? f.name : "New feature flag"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark needs-edit" onClick={save}>{editing ? "Save flag" : "Create flag"}</button></>}>
      <div className="grid g2">
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
        <Field label="Key" hint={editing ? undefined : "Leave blank to generate"}><input className="input mono" value={f.key} disabled={editing} onChange={(e) => set("key", e.target.value)} placeholder="new_checkout" /></Field>
      </div>
      <div className="grid g2">
        <Field label="Description"><input className="input" value={f.description} onChange={(e) => set("description", e.target.value)} /></Field>
        <Field label="Owner" hint="Who decides when it goes and when it can be removed."><input className="input" value={f.owner} onChange={(e) => set("owner", e.target.value)} /></Field>
      </div>

      <h3 className="mb8">Variables</h3>
      {f.variables.map((v, i) => (
        <div key={i} className="row mb8">
          <input className="input mono" placeholder="key" value={v.key} onChange={(e) => set("variables", f.variables.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} />
          <select className="input" style={{ width: 140 }} value={v.type} onChange={(e) => set("variables", f.variables.map((x, j) => (j === i ? { ...x, type: e.target.value as FlagVariable["type"] } : x)))}>
            {["string", "number", "boolean", "json"].map((t) => <option key={t}>{t}</option>)}
          </select>
          <input className="input" placeholder="default" value={String(v.default ?? "")} onChange={(e) => set("variables", f.variables.map((x, j) => (j === i ? { ...x, default: e.target.value } : x)))} />
          <button className="btn btn-ghost btn-sm" onClick={() => set("variables", f.variables.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={() => set("variables", [...f.variables, { key: "", type: "string", default: "" }])}><Icon name="plus" size={15} /> Add variable</button>

      <div className="row mt24 mb8">
        <h3>Delivery</h3>
        <div className="tabs right" style={{ marginBottom: 0 }}>
          {ENVS.map((e) => <button key={e} className={`tab ${env === e ? "active" : ""}`} onClick={() => setEnv(e)} style={{ textTransform: "capitalize" }}>{e}</button>)}
        </div>
      </div>
      <div className="card" style={{ boxShadow: "none", background: "#f7fbf4" }}>
        <div className="row"><Switch on={cfg.enabled} onChange={(v) => setCfg({ enabled: v })} label="Enabled" /><b>{cfg.enabled ? "Flag is ON" : "Flag is OFF"}</b><span className="muted small">in {env}</span></div>
        <p className="small muted">Targeting rules run in order; the first matching rule wins. Everyone else gets the default rollout.</p>
        {cfg.rules.map((r, i) => (
          <div key={r.id || i} className="card mb8" style={{ boxShadow: "none", padding: 14 }}>
            <div className="row wrap">
              <b className="small">Rule {i + 1}: if visitor is in</b>
              <select className="input" style={{ width: 220 }} value={r.audience_id || ""} onChange={(e) => setRule(i, { audience_id: e.target.value })}>
                <option value="">Everyone</option>
                {audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
              <span className="small">serve</span>
              <select className="input" style={{ width: 90 }} value={r.enabled === false ? "off" : "on"} onChange={(e) => setRule(i, { enabled: e.target.value === "on" })}><option value="on">ON</option><option value="off">OFF</option></select>
              <span className="small">to</span>
              <input className="input" style={{ width: 80 }} type="number" min="0" max="100" value={r.rollout} onChange={(e) => setRule(i, { rollout: e.target.value })} />
              <span className="small">%</span>
              <button className="btn btn-ghost btn-sm right" onClick={() => setCfg({ rules: cfg.rules.filter((_, j) => j !== i) })}><Icon name="trash" size={15} /></button>
            </div>
            {f.variables.length > 0 && (
              <Field label="Variable overrides (JSON)">
                <input className="input mono" value={r.variablesText ?? JSON.stringify(r.variables || {})} onChange={(e) => setRule(i, { variablesText: e.target.value })} />
              </Field>
            )}
          </div>
        ))}
        <button className="btn btn-ghost btn-sm" onClick={() => setCfg({ rules: [...cfg.rules, { id: `r${Date.now().toString(36)}`, audience_id: "", rollout: 100, enabled: true, variables: {} }] })}><Icon name="plus" size={15} /> Add targeting rule</button>
        <Field label={`Everyone else: roll out to ${cfg.rollout}%`}>
          <input type="range" min="0" max="100" value={cfg.rollout} onChange={(e) => setCfg({ rollout: Number(e.target.value) })} />
        </Field>
      </div>

      <h3 className="mt24 mb8">Rollout plan for production</h3>
      {f.schedule.map((x, i) => (
        <div key={i} className="row mb8">
          <span className="small">On</span><input className="input" style={{ width: 220 }} type="datetime-local" aria-label={`Time of step ${i + 1}`} value={localTime(x.at)} onChange={(e) => e.target.value && set("schedule", f.schedule.map((y, j) => (j === i ? { ...y, at: new Date(e.target.value).toISOString() } : y)))} />
          <span className="small">go to</span><input className="input input-xs" type="number" min="0" max="100" aria-label={`Percent of step ${i + 1}`} value={x.rollout} onChange={(e) => set("schedule", f.schedule.map((y, j) => (j === i ? { ...y, rollout: Number(e.target.value) } : y)))} /><span className="small">% of visitors</span>
          <button className="btn btn-ghost btn-sm" aria-label="Remove step" onClick={() => set("schedule", f.schedule.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button>
        </div>
      ))}
      <div className="row wrap">
        <button className="btn btn-ghost btn-sm" onClick={() => set("schedule", [...f.schedule, { at: new Date(Date.now() + 86400000).toISOString(), rollout: 100 }])}><Icon name="plus" size={15} /> Add step</button>
        {!f.schedule.length && <button className="btn btn-ghost btn-sm" onClick={() => set("schedule", gradualPlan())}><Icon name="calendar" size={15} /> Use 5 → 25 → 50 → 100%</button>}
      </div>

      <h3 className="mt24 mb8">Safety switch</h3>
      <div className="row wrap">
        <Switch on={!!f.guardrail} label="Safety switch" onChange={(on) => set("guardrail", on ? { event: "purchase", max_drop: 10 } : null)} />
        {f.guardrail ? <><span className="small">Turn production off when</span><input className="input mono" style={{ width: 170 }} aria-label="Event to protect" value={f.guardrail.event} onChange={(e) => set("guardrail", { event: e.target.value, max_drop: f.guardrail!.max_drop })} /><span className="small">clearly falls by</span><input className="input input-xs" type="number" min="1" max="100" aria-label="Largest drop" value={f.guardrail.max_drop} onChange={(e) => set("guardrail", { event: f.guardrail!.event, max_drop: Number(e.target.value) })} /><span className="small">% or more</span></> : <span className="small muted">Off. Turn it on to switch the feature off by itself when it hurts a number you care about.</span>}
      </div>

      {editing && initial && (
        <>
          <h3 className="mt24 mb8">Measured effect</h3>
          <Impact url={`/flags/${initial.id}/impact`} on="had it on" off="had it off" empty="Nothing to compare yet. Set the production rollout between 1 and 99%, so some visitors get the feature and others don't." note="Counts what visitors did after they first met the flag. Visitors matched by a targeting rule, and visitors who saw it both on and off, are left out." />
        </>
      )}
      {editing && (
        <>
          <h3 className="mt24 mb8">Test a user</h3>
          <div className="row top">
            <input className="input" style={{ width: 180 }} value={test.userId} onChange={(e) => setTest({ ...test, userId: e.target.value })} />
            <input className="input mono grow" value={test.attributes} onChange={(e) => setTest({ ...test, attributes: e.target.value })} />
            <button className="btn btn-ghost" onClick={runTest}>Evaluate (saved config)</button>
          </div>
          {testResult != null && <pre className="code mt8">{JSON.stringify(testResult, null, 2)}</pre>}
        </>
      )}
    </Modal>
  );
}

export default function Flags() {
  const toast = useToast();
  const { data, reload } = useFetch<FlagListItem[]>("/flags");
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  // "new" opens an empty editor; a row opens it for editing.
  const [editing, setEditing] = useState<FlagRow | "new" | null>(null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"active" | "stale" | "archived">("active");
  async function archive(flag: FlagRow, archived: boolean) {
    try {
      await api.post(`/flags/${flag.id}/archive`, { archived });
      toast(archived ? "Archived. It is off everywhere." : "Back in the list");
      reload();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }

  async function toggle(flag: FlagRow, env: Env) {
    try {
      await api.post(`/flags/${flag.id}/toggle`, { env });
      toast(`${flag.name} ${flag.environments[env]?.enabled ? "OFF" : "ON"} in ${env}`);
      reload();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  const inTab = (f: FlagListItem, t: typeof tab) => (t === "archived" ? !!f.archived : !f.archived && (t === "active" || !!f.stale));
  const rows = (data || []).filter((f) => inTab(f, tab)).filter((f) => !q || `${f.name} ${f.key}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <div className="page">
      <PageHead title="Feature Flags" sub="Release safely with environments, gradual rollouts and targeting rules.">
        <input className="input" style={{ width: 220 }} placeholder="Search flags…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="needs-edit btn btn-dark" onClick={() => setEditing("new")}><Icon name="plus" /> New flag</button>
      </PageHead>
      <div className="tabs">{([["active", "In use"], ["stale", "Ready to remove"], ["archived", "Archived"]] as const).map(([id, l]) => <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{l} {data && <span className="muted">({data.filter((f) => inTab(f, id)).length})</span>}</button>)}</div>
      <div className="card" style={{ padding: 0 }}>
        {!data ? <Loading /> : rows.length === 0 && (tab !== "active" || q) ? <Empty title="Nothing here">{tab === "stale" ? "Flags that have been fully on, or off, for a month show up here so you can take them out of the code." : "No flag matches."}</Empty> : rows.length === 0 ? <Empty title="No flags yet" action={<button className="needs-edit btn btn-dark" onClick={() => setEditing("new")}>Create a flag</button>}>Wrap new code in a flag so you can turn it off instantly.</Empty> : (
          <table className="table">
            <thead><tr><th style={{ paddingLeft: 20 }}>Flag</th><th>Development</th><th>Production</th><th>Production rollout</th><th>Rules</th><th>Updated</th><th /></tr></thead>
            <tbody>
              {rows.map((f) => {
                const prod: FlagEnvironment = f.environments.production ?? { enabled: false, rollout: 0, rules: [] };
                return (
                  <tr key={f.id}>
                    <td style={{ paddingLeft: 20 }}><b>{f.name}</b><div className="mono muted">{f.key}</div>{f.description && <div className="small muted">{f.description}</div>}{f.owner && <div className="small muted">Owner: {f.owner}</div>}{f.stale && !f.archived && <div className="small" style={{ color: "#8a5a00" }}>{f.stale}</div>}</td>
                    {ENVS.map((env) => (
                      <td key={env}><div className="row"><span className="needs-edit"><Switch on={!!f.environments[env]?.enabled} onChange={() => toggle(f, env)} label={`${f.key} ${env}`} /></span><Badge status={f.environments[env]?.enabled ? "on" : "off"}>{f.environments[env]?.enabled ? "On" : "Off"}</Badge></div></td>
                    ))}
                    <td style={{ minWidth: 150 }}>
                      <div className="bar-track"><div className="bar-fill" style={{ width: `${prod.enabled ? prod.rollout : 0}%`, background: "var(--forest-3)" }} /></div>
                      <span className="small muted">{prod.enabled ? `${prod.rollout}% of everyone else` : "off"}</span>
                      {f.schedule[0] && <div className="small muted">Next: {f.schedule[0].rollout}% on {new Date(f.schedule[0].at).toLocaleDateString()}</div>}
                      {f.guardrail && <div className="small muted">Safety switch: {f.guardrail.event}</div>}
                    </td>
                    <td>{(prod.rules || []).length ? <span className="badge plain">{prod.rules.length} rule{prod.rules.length > 1 ? "s" : ""}</span> : <span className="muted">—</span>}</td>
                    <td className="muted">{ago(f.updated_at)}</td>
                    <td className="num" style={{ paddingRight: 20, whiteSpace: "nowrap" }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(f)}>Configure</button>{" "}
                      <button className="needs-edit btn btn-ghost btn-sm" onClick={() => void archive(f, !f.archived)}>{f.archived ? "Restore" : "Archive"}</button>{" "}
                      <button className="needs-edit btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Delete flag "${f.name}"?`)) { await api.del(`/flags/${f.id}`); reload(); } }}><Icon name="trash" size={15} /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {editing && audiences && (
        <FlagEditor initial={editing === "new" ? null : editing} audiences={audiences} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </div>
  );
}
