// One growth app: the form, the agent at work, and the result.
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import type { AppResult, Field as AppField } from "@vireo/ai/apps/types";
import { ago, api, errMsg } from "../api.ts";
import { Badge, Empty, Field, Icon, LineChart, Loading, PageHead, Spinner, Switch, useFetch, useSave, useToast } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import { ImagePicker } from "./Assets.tsx";
import { useAuth } from "./AuthGate.tsx";
import { BlockCard } from "./growth/Blocks.tsx";
import type { Block } from "./growth/Blocks.tsx";
import SlackCard from "./growth/SlackCard.tsx";
import { ProjectList } from "./GrowthApps.tsx";
import type { AppCard, Gallery, ProjectRow } from "./GrowthApps.tsx";

type Values = Record<string, string | boolean>;
interface Project extends ProjectRow { input: Values; steps: string[]; note: string | null; next_run_at: string | null; result: (Omit<AppResult, "blocks"> & { blocks: Block[] }) | null; history: { at: string; value: number }[] }

function Input({ f, value, onChange }: { f: AppField; value: string | boolean; onChange: (v: string | boolean) => void }) {
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const v = String(value ?? "");
  if (f.kind === "toggle") return <div className="row mb16"><Switch label={f.label} on={value === true} onChange={onChange} /> {f.label}</div>;
  const label = <>{f.label}{!f.required && <span className="muted" style={{ fontWeight: 400 }}> (optional)</span>}</>;
  const read = async (file?: File) => {
    if (!file) return;
    if (file.size > 1_400_000) return toast("This file is too large. Use one below 1.4 MB, or fewer rows.", "error");
    if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) return toast("Save the spreadsheet as CSV first, then choose that file.", "error");
    onChange(await file.text());
  };
  const rows = f.kind === "csv" && v ? Math.max(0, v.split(/\r?\n/).filter((l) => l.trim()).length - 1) : 0;
  return (
    <Field label={label} hint={f.hint}>
      {f.kind === "select" ? <select className="input" aria-label={f.label} value={v || f.options?.[0]?.value} onChange={(e) => onChange(e.target.value)}>{f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
        : f.kind === "image" ? <div className="row">{v ? <img src={v} alt="Chosen picture" className="picked" /> : null}<button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(true)}><Icon name="image" size={15} /> {v ? "Choose another" : "Choose a picture"}</button>{v && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange("")}>Remove</button>}</div>
        : f.kind === "csv" || f.kind === "area" || f.kind === "list" ? <textarea className={`input ${f.kind === "csv" ? "mono" : ""}`} rows={f.kind === "area" ? 5 : 4} wrap={f.kind === "csv" ? "off" : undefined} aria-label={f.label} placeholder={f.placeholder ?? (f.kind === "csv" ? "Paste a table here, or choose a CSV file" : "One per line")} value={v} onChange={(e) => onChange(e.target.value)} onDragOver={(e) => f.kind === "csv" && e.preventDefault()} onDrop={(e) => { if (f.kind === "csv" && e.dataTransfer.files[0]) { e.preventDefault(); void read(e.dataTransfer.files[0]); } }} />
        : <input className="input" aria-label={f.label} inputMode={f.kind === "url" ? "url" : undefined} placeholder={f.placeholder} value={v} onChange={(e) => onChange(e.target.value)} />}
      {(f.kind === "csv" || f.key === "transcript") && <div className="row small"><label className="btn btn-ghost btn-sm">Choose file<input type="file" hidden accept={f.kind === "csv" ? ".csv,.tsv,.txt,text/csv" : ".srt,.vtt,.txt"} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; void read(file); }} /></label>{rows > 0 && <span className="muted">{rows} {rows === 1 ? "row" : "rows"}</span>}</div>}
      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { onChange(a.url); setPicking(false); }} />}
    </Field>
  );
}
const empty = (app: AppCard): Values => Object.fromEntries(app.inputs.map((f) => [f.key, f.kind === "toggle" ? false : f.kind === "select" ? (f.options?.[0]?.value ?? "") : ""]));

function Start({ app, initial, usage }: { app: AppCard; initial?: Values; usage: Gallery["usage"] }) {
  const go = useNavigate();
  const { save, busy } = useSave();
  const [v, setV] = useState<Values>({ ...empty(app), ...initial });
  const [useAI, setAI] = useState(true);
  const missing = app.inputs.filter((f) => f.required && !String(v[f.key] ?? "").trim());
  const send = () => save(async () => { const p = await api.post<Project>(`/apps/${app.id}/projects`, { input: v, useAI }); go(`/app/apps/${app.id}/${p.id}`); });
  return (
    <form className="card needs-edit" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <div className="card-head"><div className="grow"><h3>What the agent needs</h3></div>{app.inputs.some((f) => f.sample) && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setV({ ...empty(app), ...Object.fromEntries(app.inputs.filter((f) => f.sample).map((f) => [f.key, f.sample!])) })}>Try an example</button>}</div>
      {app.inputs.map((f) => <Input key={f.key} f={f} value={v[f.key] ?? ""} onChange={(x) => setV((o) => ({ ...o, [f.key]: x }))} />)}
      <div className="row wrap">
        <button className="btn btn-dark btn-lg" disabled={busy || missing.length > 0}>{busy ? <Spinner /> : <Icon name="sparkle" />} {app.button}</button>
        <span className="row small"><Switch label="Use Claude" on={useAI} onChange={setAI} /> Use Claude</span>
        {missing.length > 0 && <span className="small muted">Still needed: {missing.map((f) => f.label.replace(/\?$/, "")).join(", ")}</span>}
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>{useAI ? `Billed to your Claude account. ${usage.claudeRunsToday} of ${usage.dailyLimit} tasks used today.` : "Free. Vireo's own rules do the work, with simpler texts."} {app.bestWithClaude}</p>
    </form>
  );
}

export default function GrowthApp() {
  const { appId, projectId } = useParams();
  const { data, error } = useFetch<Gallery>("/apps");
  if (error) return <div className="page"><p className="notice error">{error}</p></div>;
  if (!data) return <Loading />;
  const app = data.apps.find((a) => a.id === appId);
  if (!app || app.locked) return <div className="page"><div className="card"><Empty title={app ? "You don't have access to this app" : "This app does not exist"} action={<Link className="btn btn-dark" to="/app/apps">See all apps</Link>}>{app ? "It shows data from an area you can't open. Ask an admin." : ""}</Empty></div></div>;
  return projectId ? <Result key={projectId} app={app} id={projectId} usage={data.usage} /> : <AppHome key={app.id} app={app} usage={data.usage} />;
}
function AppHome({ app, usage }: { app: AppCard; usage: Gallery["usage"] }) {
  const { isAdmin } = useAuth();
  const { data } = useFetch<ProjectRow[]>(`/apps/projects?app=${app.id}`);
  return (
    <div className="page">
      <PageHead crumb={<Link className="crumb" to="/app/apps">← Growth Apps</Link>} title={app.name} sub={app.description} />
      <div className="app-two">
        <Start app={app} usage={usage} />
        <aside>
          <div className="ai-panel"><Icon name={app.icon as IconName} size={24} /><h3 className="mt8">{app.agent}</h3><p className="muted" style={{ margin: "6px 0 0" }}>Your agent for this job. You see each step, and nothing is sent or published for you.</p></div>
          {app.repeat && <p className="small muted mt16"><Icon name="clock" size={14} style={{ verticalAlign: -2 }} /> After the first result you can let it run every day or week.</p>}
        </aside>
      </div>
      {app.id === "ai-marketing-agent" && isAdmin && <SlackCard />}
      {!!data?.length && <><h2 className="mt24 mb16">Your projects</h2><ProjectList projects={data} /></>}
    </div>
  );
}

function Result({ app, id, usage }: { app: AppCard; id: string; usage: Gallery["usage"] }) {
  const go = useNavigate();
  const toast = useToast();
  const { save, busy } = useSave();
  const [p, setP] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const url = `/apps/projects/${id}`;
  const status = p?.status;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const load = () => void api.get<Project>(url).then((d) => {
      if (stopped) return;
      setP(d);
      setError(null);
      if (d.status === "running") timer = setTimeout(load, 1200);
    }).catch((e: unknown) => {
      if (stopped) return;
      setError(errMsg(e));
      timer = setTimeout(load, 5000);
    });
    if (status === undefined || status === "running") load();
    return () => { stopped = true; clearTimeout(timer); };
  }, [url, status]);
  if (!p) return error ? <div className="page"><p className="notice error">{error}</p></div> : <Loading />;
  const put = (body: object, done = "Saved") => save(async () => { const d = await api.put<Project>(url, body); if (alive.current) setP(d); }, done);
  const running = p.status === "running";
  const r = p.result;
  return (
    <div className="page">
      <PageHead crumb={<Link className="crumb" to={`/app/apps/${app.id}`}>← {app.name}</Link>} title={p.name} sub={<>{running ? `${app.agent} is working on it` : `Updated ${ago(p.updated_at)}`}{p.created_by && p.created_by !== "Workspace" ? ` · by ${p.created_by}` : ""}</>}>
        {!running && <div className="needs-edit row wrap">
          {app.repeat && <select className="input" style={{ width: "auto" }} aria-label="Repeat" value={p.repeat} onChange={(e) => void put({ repeat: e.target.value }, e.target.value === "off" ? "It no longer repeats" : "It now runs by itself")}><option value="off">Does not repeat</option><option value="daily">Every day</option><option value="weekly">Every week</option></select>}
          <button className="btn btn-ghost" onClick={() => { const name = prompt("New name", p.name)?.trim(); if (name) void put({ name }); }}>Rename</button>
          <button className="btn btn-ghost" onClick={() => setAgain(!again)}>{again ? "Hide the form" : "Change the input"}</button>
          <button className="btn btn-dark" disabled={busy} onClick={() => { if (!r || confirm("Run again? The new result replaces this one. Your decisions stay.")) void save(async () => setP(await api.post<Project>(`${url}/run`, { useAI: p.source !== "offline" || !!p.note }))); }}>Run again</button>
          <button className="btn btn-danger" aria-label="Delete project" onClick={() => { if (confirm(`Delete "${p.name}"?`)) void save(async () => { await api.del(url); go(`/app/apps/${app.id}`); }, "Deleted"); }}><Icon name="trash" size={16} /></button>
        </div>}
      </PageHead>
      {again && <div className="mb16"><Start app={app} initial={p.input} usage={usage} /></div>}
      {running ? (
        <div className="ai-panel" role="status">
          <h3>{app.agent}</h3>
          <ul className="work-steps">{(p.steps.length ? p.steps : ["Getting started"]).map((s, i, all) => <li key={i}>{i === all.length - 1 ? <Spinner /> : <Icon name="check" size={16} />} {s}</li>)}</ul>
          <p className="muted small" style={{ marginBottom: 0 }}>You can leave this page. The result is saved.</p>
        </div>
      ) : p.status === "failed" ? <p className="notice error">{p.note ?? "The agent could not finish."}{r ? " Below is the result of the run before." : ""}</p> : null}
      {error && <p className="notice error">{error}</p>}
      {r && !running && (
        <div className="result">
          <div className="ai-panel">
            <div className="row"><h3 className="grow">{app.agent}</h3>{p.source && <Badge status={p.source === "claude" ? "ai" : "plain"}>{p.source === "claude" ? "Made with Claude" : "Made with Vireo's rules"}</Badge>}</div>
            <p style={{ margin: "8px 0 0", fontSize: 16 }}>{r.summary}</p>
            {p.note && p.status === "done" && <p className="muted small" style={{ margin: "8px 0 0" }}>{p.note}</p>}
          </div>
          {p.history.length > 1 && r.metric && <section className="card"><h3>{r.metric.label} over time</h3><LineChart height={160} data={p.history.map((h) => ({ x: h.at.slice(5, 10), v: h.value }))} series={[{ key: "v", label: r.metric.label }]} /></section>}
          {r.blocks.map((b) => <BlockCard key={b.id} block={b} projectId={p.id} name={p.name} useAI onSave={(block) => put({ block })} onRefined={(x) => { setP(x as Project); toast("The agent changed the text"); }} />)}
        </div>
      )}
    </div>
  );
}
