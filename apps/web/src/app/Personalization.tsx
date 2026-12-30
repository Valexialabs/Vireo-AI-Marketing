import { useState } from "react";
import { api, errMsg, num, pct, signedPct } from "../api.ts";
import { useFetch, Modal, Field, Badge, Loading, Empty, Icon, PageHead, Switch, useToast } from "../ui.tsx";
import type { AudienceRow, CampaignResults, CampaignRow, ContentRow, Json } from "../types.ts";
import Impact from "./Impact.tsx";

// Select values arrive as strings; the API converts ids to numbers.
type Id = number | string | undefined;
type VersionDraft = { key: string; name: string; content_id: Id; weight: number };
type ExperienceDraft = { audience_id: Id; content_id: Id; name?: string; paused?: boolean; variations?: VersionDraft[] };
/** An experience with one version stores only its content. */
const versionsOf = (x: ExperienceDraft): VersionDraft[] => (x.variations?.length ? x.variations : [{ key: "a", name: "Version 1", content_id: x.content_id, weight: 100 }]);
/** Part of the matching visitors that sees a version, after the holdback. */
const shareOf = (v: { weight: number }, all: { weight: number }[], holdback: number): number => { const sum = all.reduce((n, x) => n + x.weight, 0); return sum ? (v.weight / sum) * (1 - holdback / 100) : 0; };
type CampaignDraft = Pick<CampaignRow, "name" | "key" | "holdback"> & { id?: number; experiences: ExperienceDraft[]; fallback_content_id: number | string | null };

interface CampaignEditorProps {
  initial: CampaignRow | null;
  audiences: AudienceRow[];
  content: ContentRow[];
  onClose: () => void;
  onSaved: (c: CampaignRow) => void;
}

function CampaignEditor({ initial, audiences, content, onClose, onSaved }: CampaignEditorProps) {
  const toast = useToast();
  const [c, setC] = useState<CampaignDraft>(() => initial ? structuredClone(initial) : { name: "", key: "", holdback: 10, experiences: [{ audience_id: audiences[0]?.id || "", content_id: content[0]?.id || "" }], fallback_content_id: "" });
  const set = <K extends keyof CampaignDraft>(k: K, v: CampaignDraft[K]) => setC((x) => ({ ...x, [k]: v }));
  const setExp = (i: number, patch: Partial<ExperienceDraft>) => set("experiences", c.experiences.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  const move = (i: number, d: number) => {
    const arr = [...c.experiences];
    const [x] = arr.splice(i, 1);
    arr.splice(i + d, 0, x);
    set("experiences", arr);
  };
  const setVersion = (i: number, k: number, patch: Partial<VersionDraft>) => setExp(i, { variations: versionsOf(c.experiences[i]!).map((v, n) => (n === k ? { ...v, ...patch } : v)) });
  const addVersion = (i: number) => {
    const all = versionsOf(c.experiences[i]!);
    // A key is never used twice, so results of a removed version don't end up with a new one.
    const next = [...all, { key: `v${Date.now().toString(36)}`, name: `Version ${all.length + 1}`, content_id: content[0]?.id, weight: 0 }];
    setExp(i, { variations: next.map((v, n) => ({ ...v, weight: Math.floor(100 / next.length) + (n < 100 % next.length ? 1 : 0) })) });
  };
  async function save() {
    try {
      const saved = initial ? await api.put<CampaignRow>(`/campaigns/${initial.id}`, c) : await api.post<CampaignRow>("/campaigns", c);
      toast("Campaign saved");
      onSaved(saved);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  return (
    <Modal wide title={initial ? `Edit ${initial.name}` : "New personalization campaign"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" onClick={save}>Save campaign</button></>}>
      <div className="grid g2">
        <Field label="Name"><input className="input" value={c.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
        <Field label="Key"><input className="input mono" value={c.key} disabled={!!initial} onChange={(e) => set("key", e.target.value)} placeholder="homepage_personalization" /></Field>
      </div>
      <h3 className="mb8">Experiences <span className="muted small" style={{ fontFamily: "var(--body)", fontWeight: 400 }}>— checked top to bottom; first match wins</span></h3>
      {c.experiences.map((x, i) => (
        <div key={i} className="inset">
        <div className="row wrap mb8">
          <span className="badge plain">{i + 1}</span>
          <span className="small">If visitor is in</span>
          <select className="input" style={{ width: 210 }} aria-label={`Audience ${i + 1}`} value={x.audience_id} onChange={(e) => setExp(i, { audience_id: e.target.value })}>
            {audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
          <input className="input grow" style={{ minWidth: 140 }} aria-label={`Name of experience ${i + 1}`} placeholder="Name (optional)" value={x.name ?? ""} onChange={(e) => setExp(i, { name: e.target.value })} />
          <span className="row small"><Switch on={!x.paused} label={`Experience ${i + 1} on`} onChange={(on) => setExp(i, { paused: !on })} /> {x.paused ? "Paused" : "On"}</span>
          <button className="btn btn-ghost btn-sm" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
          <button className="btn btn-ghost btn-sm" disabled={i === c.experiences.length - 1} onClick={() => move(i, 1)}>↓</button>
          <button className="btn btn-ghost btn-sm" aria-label={`Remove experience ${i + 1}`} onClick={() => set("experiences", c.experiences.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button>
        </div>
        {versionsOf(x).map((v, k, all) => (
          <div key={v.key} className="row wrap mb8">
            {all.length > 1 && <input className="input" style={{ width: 130 }} aria-label={`Version ${k + 1} name`} value={v.name} onChange={(e) => setVersion(i, k, { name: e.target.value })} />}
            <span className="small">shows</span>
            <select className="input grow" style={{ minWidth: 160 }} aria-label={`Version ${k + 1} content`} value={v.content_id} onChange={(e) => (all.length > 1 || v.key !== "a" ? setVersion(i, k, { content_id: e.target.value }) : setExp(i, { content_id: e.target.value }))}>{content.map((ct) => <option key={ct.id} value={ct.id}>{ct.title}{ct.status !== "published" ? " (unpublished)" : ""}</option>)}</select>
            {all.length > 1 && <><span className="small">weight</span><input className="input input-xs" type="number" min="0" max="100" aria-label={`Version ${k + 1} weight`} value={v.weight} onChange={(e) => setVersion(i, k, { weight: Math.max(0, Math.min(100, Math.round(Number(e.target.value)))) })} /></>}
            <span className="small muted" style={{ width: 90 }}>{pct(shareOf(v, all, c.holdback), 0)} see it</span>
            {all.length > 1 && <button className="btn btn-ghost btn-sm" aria-label={`Remove version ${k + 1}`} onClick={() => { const rest = all.filter((_, n) => n !== k); setExp(i, { variations: rest, content_id: rest[0]?.content_id }); }}><Icon name="trash" size={15} /></button>}
          </div>
        ))}
        <div className="row small muted">{versionsOf(x).length < 8 && <button className="btn btn-ghost btn-sm" onClick={() => addVersion(i)}><Icon name="plus" size={15} /> Add a version to compare</button>}{c.holdback > 0 && <span>{c.holdback}% are held back and see the normal page</span>}</div>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={() => set("experiences", [...c.experiences, { audience_id: audiences[0]?.id, content_id: content[0]?.id }])}><Icon name="plus" size={15} /> Add experience</button>
      <Field label="Everyone else sees">
        <select className="input" value={c.fallback_content_id || ""} onChange={(e) => set("fallback_content_id", e.target.value)}>
          <option value="">Nothing (keep the page default)</option>
          {content.map((ct) => <option key={ct.id} value={ct.id}>{ct.title}</option>)}
        </select>
      </Field>
      <Field label={`Held back to measure the effect: ${c.holdback}%`} hint="These visitors keep the normal page, so you can see what the campaign really adds. 10% is a good start; 0% means no measurement.">
        <input type="range" min="0" max="50" step="5" value={c.holdback} onChange={(e) => set("holdback", Number(e.target.value))} />
      </Field>
      <p className="small muted">Only published content is delivered. Use the preview on the campaign card to test any visitor profile.</p>
    </Modal>
  );
}

/** Which version of each experience works best. */
function Versions({ campaign, audience }: { campaign: CampaignRow; audience: (id: Id) => string }) {
  const [goal, setGoal] = useState("purchase");
  const { data, error } = useFetch<CampaignResults>(`/campaigns/${campaign.id}/results?goal=${encodeURIComponent(goal)}`, [goal]);
  if (error) return <p className="notice error">{error}</p>;
  if (!data) return <Loading />;
  return (
    <>
      <div className="row mb16"><b>Judge by</b><select className="input" style={{ width: 200 }} aria-label="Goal" value={goal} onChange={(e) => setGoal(e.target.value)}>{[...new Set([goal, ...data.goals])].map((g) => <option key={g} value={g}>{g.replace(/_/g, " ")}</option>)}</select></div>
      {campaign.experiences.map((x, i) => {
        const rows = data.experiences[i]?.versions ?? [];
        const name = (key: string) => (key === "holdback" ? "Held back" : versionsOf(x).find((v) => v.key === key)?.name ?? key);
        const held = !!rows.find((r) => r.key === "holdback")?.visitors;
        return (
          <div key={i} className="mb16" style={{ overflowX: "auto" }}>
            <h3>{i + 1}. {x.name || audience(x.audience_id)}</h3>
            {!rows.some((r) => r.visitors) ? <p className="muted">No visitors counted yet.</p> : (
              <table className="table"><thead><tr><th>Version</th><th className="num">Visitors</th><th className="num">Reached goal</th><th className="num">Rate</th><th className="num">Against {held ? "held back" : "the first"}</th><th>Verdict</th></tr></thead>
                <tbody>{rows.filter((r) => r.key !== "holdback" || held).map((r) => <tr key={r.key}><td><b>{name(r.key)}</b></td><td className="num">{num(r.visitors)}</td><td className="num">{num(r.reached)}</td><td className="num">{r.visitors ? pct(r.reached / r.visitors) : "—"}</td><td className="num">{r.result ? signedPct(r.result.uplift) : "—"}</td><td>{!r.result ? <span className="muted">{r.visitors ? "Compared with this" : "No visitors yet"}</span> : !r.result.significant ? <span className="muted">No clear difference</span> : (r.result.uplift ?? 0) > 0 ? <span className="pos">Better</span> : <span className="neg">Worse</span>}</td></tr>)}</tbody></table>
            )}
          </div>
        );
      })}
    </>
  );
}

interface Served {
  experience: string;
  content: { fields: Record<string, Json> } | null;
}

function PreviewVisitor({ campaignKey }: { campaignKey: string }) {
  const [attrs, setAttrs] = useState({ device: "mobile", plan: "free", country: "US" });
  const [out, setOut] = useState<Served | null>(null);
  async function run() {
    const { sdkKey } = await api.get<{ sdkKey: string }>("/settings/sdk-key");
    const res = await fetch("/api/sdk/decide", { method: "POST", headers: { "content-type": "application/json", "x-vireo-key": sdkKey }, body: JSON.stringify({ userId: `preview_${Math.random().toString(36).slice(2)}`, attributes: attrs, preview: true }) });
    const d = (await res.json()) as { personalization?: Record<string, Served> };
    setOut(d.personalization?.[campaignKey] || { experience: "none", content: null });
  }
  return (
    <div className="mt16" style={{ background: "#f7fbf4", borderRadius: 12, padding: 14 }}>
      <b className="small">Preview as visitor</b>
      <div className="row wrap mt8">
        <select className="input" style={{ width: 120 }} value={attrs.device} onChange={(e) => setAttrs({ ...attrs, device: e.target.value })}>{["desktop", "mobile", "tablet"].map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input" style={{ width: 130 }} value={attrs.plan} onChange={(e) => setAttrs({ ...attrs, plan: e.target.value })}>{["free", "pro", "enterprise"].map((x) => <option key={x}>{x}</option>)}</select>
        <select className="input" style={{ width: 90 }} value={attrs.country} onChange={(e) => setAttrs({ ...attrs, country: e.target.value })}>{["US", "GB", "DE", "IN", "SE", "BR"].map((x) => <option key={x}>{x}</option>)}</select>
        <button className="btn btn-dark btn-sm" onClick={run}>Preview</button>
      </div>
      {out && (
        <div className="mt8 small">
          Matched: <b>{out.experience}</b>
          {out.content ? <div className="preview-hero mt8" style={{ padding: 18 }}><h2 style={{ fontSize: 18 }}>{String(out.content.fields.headline ?? "")}</h2><span className="small" style={{ color: "#bcd6c6" }}>{String(out.content.fields.body ?? "")}</span></div> : <div className="muted">No content served (campaign not running or no match).</div>}
        </div>
      )}
    </div>
  );
}

export default function Personalization() {
  const toast = useToast();
  const { data, reload } = useFetch<CampaignRow[]>("/campaigns");
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  const { data: content } = useFetch<ContentRow[]>("/content");
  // "new" opens an empty editor; a row opens it for editing.
  const [editing, setEditing] = useState<CampaignRow | "new" | null>(null);
  const [measuring, setMeasuring] = useState<CampaignRow | null>(null);
  const aName = (id: Id) => audiences?.find((a) => a.id === Number(id))?.name || "Unknown audience";
  const cName = (id: Id) => content?.find((c) => c.id === Number(id))?.title || "—";
  return (
    <div className="page">
      <PageHead title="Personalization" sub="Deliver tailored content to each audience. No code changes after the first install.">
        <button className="needs-edit btn btn-dark" onClick={() => setEditing("new")} disabled={!audiences?.length || !content?.length}><Icon name="plus" /> New campaign</button>
      </PageHead>
      {!data || !audiences || !content ? <Loading /> : data.length === 0 ? <div className="card"><Empty title="No campaigns">Create a campaign to show different content to different audiences.</Empty></div> : (
        <div className="grid g2">
          {data.map((c) => (
            <div key={c.id} className="card">
              <div className="card-head">
                <div className="grow"><h3>{c.name}</h3><div className="mono muted">{c.key}</div></div>
                <Badge status={c.status} />
                <span className="needs-edit"><Switch on={c.status === "running"} label="Running" onChange={async (on) => { await api.post(`/campaigns/${c.id}/status`, { status: on ? "running" : "paused" }); toast(on ? "Campaign running" : "Campaign paused"); reload(); }} /></span>
              </div>
              {c.experiences.map((x, i) => (
                <div key={i} className="row small" style={{ padding: "8px 0", borderBottom: "1px solid #eaf1e5" }}>
                  <span className="badge plain">{i + 1}</span><div className="grow"><b>{x.name || aName(x.audience_id)}</b>{x.name && <span className="muted"> for {aName(x.audience_id)}</span>}{x.paused && <> <Badge status="paused" /></>}
                    {versionsOf(x).map((v, _, all) => <div key={v.key} className="row"><span className="grow">{all.length > 1 && <span className="muted">{v.name}: </span>}{cName(v.content_id)}</span><span className="muted">{pct(shareOf(v, all, c.holdback), 0)}</span></div>)}
                    {c.holdback > 0 && <div className="row muted"><span className="grow">Held back</span><span>{c.holdback}%</span></div>}
                  </div>
                </div>
              ))}
              <div className="row small" style={{ padding: "8px 0" }}><span className="badge plain">else</span><b>Everyone else</b><span className="muted">→</span><span>{c.fallback_content_id ? cName(c.fallback_content_id) : "page default"}</span></div>
              <PreviewVisitor campaignKey={c.key} />
              <div className="row wrap mt16">
                <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(c)}>Edit</button>
                <button className="btn btn-ghost btn-sm" onClick={() => setMeasuring(c)}><Icon name="chart" size={15} /> Results</button>
                <button className="needs-edit btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Delete "${c.name}"?`)) { await api.del(`/campaigns/${c.id}`); reload(); } }}><Icon name="trash" size={15} /></button>
                <code className="small muted right">vireo.content("{c.key}")</code>
              </div>
            </div>
          ))}
        </div>
      )}
      {measuring && (
        <Modal wide title={`Results of ${measuring.name}`} onClose={() => setMeasuring(null)}>
          <Versions campaign={measuring} audience={aName} />
          <h3 className="mt24 mb8">The whole campaign</h3>
          <Impact url={`/campaigns/${measuring.id}/impact`} on="saw it" off="were held back" empty={measuring.holdback ? "Nothing to compare yet. Results appear as visitors arrive." : "Nobody is held back, so there is nothing to compare with. Edit the campaign and hold back 10%."} note="Counts what visitors did after they first matched the campaign." />
        </Modal>
      )}
      {editing && audiences && content && <CampaignEditor initial={editing === "new" ? null : editing} audiences={audiences} content={content} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}
