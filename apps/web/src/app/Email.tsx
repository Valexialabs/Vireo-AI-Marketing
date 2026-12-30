import { useState } from "react";
import { api, ago, num, pct, signedPct } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, useFetch, useSave } from "../ui.tsx";
import type { AudienceRow, EmailCampaign } from "../types.ts";
import { BrandCheckButton } from "./ContentTools.tsx";
import { useAuth } from "./AuthGate.tsx";

type Draft = Pick<EmailCampaign, "name" | "subject_a" | "subject_b" | "body" | "link"> & { id?: number; audience_id: number | string | null };
const blank: Draft = { name: "", subject_a: "", subject_b: "", body: "Hi {name},\n\n", link: "", audience_id: null };

function Editor({ initial, audiences, onClose, onSaved }: { initial: Draft; audiences: AudienceRow[]; onClose: () => void; onSaved: () => void }) {
  const { can } = useAuth();
  const { save, busy } = useSave();
  const [d, setD] = useState(initial);
  return (
    <Modal wide title={d.id ? initial.name : "New email"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !d.name.trim() || !d.subject_a.trim()} onClick={async () => { if (await save(() => (d.id ? api.put(`/email/${d.id}`, d) : api.post("/email", d)), "Email saved")) onSaved(); }}>Save</button></>}>
      <div className="grid g2">
        <Field label="Name" hint="Only your team sees this."><input className="input" aria-label="Name" autoFocus value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></Field>
        <Field label="Send to"><select className="input" aria-label="Send to" value={d.audience_id ?? ""} onChange={(e) => setD({ ...d, audience_id: e.target.value || null })}><option value="">All customers</option>{audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
        <Field label="Subject line A"><input className="input" aria-label="Subject line A" value={d.subject_a} onChange={(e) => setD({ ...d, subject_a: e.target.value })} /></Field>
        <Field label="Subject line B" hint="Optional. Half the people get this one, so you can see which works better."><input className="input" aria-label="Subject line B" value={d.subject_b} onChange={(e) => setD({ ...d, subject_b: e.target.value })} /></Field>
      </div>
      <Field label="Text" hint="{name} becomes the customer's name."><textarea className="input" aria-label="Text" rows={7} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} /></Field>
      <Field label="Link" hint="Each person gets their own link to this page, so clicks are counted."><input className="input" aria-label="Link" placeholder="https://www.example.com/spring" value={d.link} onChange={(e) => setD({ ...d, link: e.target.value })} /></Field>
      {can("content", "edit") && <BrandCheckButton text={`${d.subject_a}\n${d.subject_b}\n${d.body}`} />}
    </Modal>
  );
}

export default function Email() {
  const { data, error, reload } = useFetch<EmailCampaign[]>("/email");
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  const { save, busy } = useSave();
  const [editing, setEditing] = useState<Draft | null>(null);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  return (
    <div className="page">
      <PageHead title="Email campaigns" sub="Pick who gets it, test two subject lines, and see who clicked.">
        <button className="needs-edit btn btn-dark" onClick={() => setEditing(blank)}><Icon name="plus" /> New email</button>
      </PageHead>
      <p className="notice info">Vireo makes the list with personal links and measures the clicks. Your own email service sends it: download the list and load it there.</p>
      {!data ? <Loading /> : data.length === 0 ? <div className="card"><Empty title="No emails yet">Write the first one.</Empty></div> : data.map((e) => (
        <div key={e.id} className="card mb16">
          <div className="card-head">
            <div className="grow"><h3>{e.name}</h3><div className="small muted">{audiences?.find((a) => a.id === e.audience_id)?.name ?? "All customers"} · {e.status === "draft" ? `${num(e.reach)} people right now` : `list made ${ago(e.ready_at ?? e.created_at)}`}</div></div>
            <Badge status={e.status === "ready" ? "on" : "draft"}>{e.status === "ready" ? "List ready" : "Draft"}</Badge>
          </div>
          <table className="table">
            <thead><tr><th>Subject line</th><th className="num">On the list</th><th className="num">Clicked</th><th className="num">Click rate</th><th>Verdict</th></tr></thead>
            <tbody>{e.results.map((r) => <tr key={r.version}><td><span className="badge plain">{r.version.toUpperCase()}</span> {r.subject}</td><td className="num">{num(r.sent)}</td><td className="num">{num(r.clicks)}</td><td className="num">{r.sent ? pct(r.clicks / r.sent) : "—"}</td><td>{!r.test || !r.sent ? <span className="muted">—</span> : r.test.significant ? <span className={(r.test.uplift ?? 0) > 0 ? "pos" : "neg"}>{signedPct(r.test.uplift)} against A</span> : <span className="muted">No clear difference yet</span>}</td></tr>)}</tbody>
          </table>
          <div className="row wrap mt16">
            {e.status === "draft" ? <><button className="needs-edit btn btn-dark btn-sm" disabled={busy || !e.reach} onClick={async () => { if (confirm(`Make the list for ${e.reach} people? After that the email can't change.`) && (await save(() => api.post(`/email/${e.id}/ready`), "The list is ready to download"))) void reload(); }}>Make the list</button><button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(e)}>Edit</button></> : <a className="btn btn-dark btn-sm" href={`/api/email/${e.id}/export.csv`}><Icon name="download" size={15} /> Download list</a>}
            <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing({ ...blank, name: `${e.name} (copy)`, subject_a: e.subject_a, subject_b: e.subject_b, body: e.body, link: e.link, audience_id: e.audience_id })}>Copy</button>
            <button className="needs-edit btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Delete "${e.name}"? Links in emails already sent stop working.`) && (await save(() => api.del(`/email/${e.id}`), "Deleted"))) void reload(); }}>Delete</button>
          </div>
        </div>
      ))}
      {editing && <Editor initial={editing} audiences={audiences ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
    </div>
  );
}
