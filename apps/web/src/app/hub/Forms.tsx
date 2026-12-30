// Forms and surveys: build one, share its page, and read the answers.
import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ago, num } from "../../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave } from "../../ui.tsx";
import type { FormField, FormRow } from "@vireo/db/types";
import { download, fileName, toCsv } from "../growth/files.ts";
import { CopyButton } from "./shared.tsx";

type Nps = { answers: number; promoters: number; passives: number; detractors: number; score: number | null };
type Form = Omit<FormRow, "active"> & { active: boolean; address: string; entries: number; nps: Nps | null };
type Question = { key?: string; label: string; type: FormField["type"]; required: boolean; options: string };
interface Entry { id: number; name: string | null; email: string | null; profile_id: number | null; answers: Record<string, string>; score: number | null; consent: boolean; source: string; created_at: string }
const TYPES: Record<FormField["type"], string> = { text: "Short text", long_text: "Long text", phone: "Phone number", choice: "Pick one" };

function Editor({ form, kind, onClose, onSaved }: { form: Form | null; kind: "lead" | "survey"; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [d, setD] = useState({ name: form?.name ?? "", title: form?.title ?? (kind === "survey" ? "How likely are you to recommend us to a friend?" : ""), intro: form?.intro ?? "", button: form?.button ?? "Send", thanks: form?.thanks ?? "Thank you!", reward_code: form?.reward_code ?? "", slug: form?.slug ?? "" });
  const [fields, setFields] = useState<Question[]>(form ? form.fields.map((f) => ({ ...f, options: f.options?.join("\n") ?? "" })) : kind === "survey" ? [{ label: "What is the main reason for your score?", type: "long_text", required: false, options: "" }] : []);
  const set = (i: number, change: Partial<Question>) => setFields(fields.map((f, k) => (k === i ? { ...f, ...change } : f)));
  const go = async () => {
    const body = { ...d, kind, fields: fields.map((f) => ({ ...f, options: f.options.split("\n") })) };
    if (await save(() => (form ? api.put(`/forms/${form.id}`, body) : api.post("/forms", body)), "Form saved")) onSaved();
  };
  const input = (k: keyof typeof d, label: string, hint?: string) => <Field label={label} hint={hint}><input className="input" aria-label={label} value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} /></Field>;
  return (
    <Modal wide title={form ? form.name : kind === "survey" ? "New survey" : "New form"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !d.name.trim() || !d.title.trim()} onClick={go}>Save</button></>}>
      <div className="grid g2">{input("name", "Name", "Only your team sees this.")}{input("title", kind === "survey" ? "The question" : "Title on the page")}</div>
      <Field label="Text under the title"><textarea className="input" rows={2} aria-label="Text under the title" value={d.intro} onChange={(e) => setD({ ...d, intro: e.target.value })} /></Field>
      <Field label="Questions" hint={kind === "survey" ? "The score from 0 to 10 is always the first question. Name and email are optional for the customer." : "Name and email are always on the form."}>
        {fields.map((f, i) => (
          <div key={i} className="question">
            <div className="row wrap"><input className="input grow" style={{ minWidth: 180 }} aria-label={`Question ${i + 1}`} placeholder="Your question" value={f.label} onChange={(e) => set(i, { label: e.target.value })} /><select className="input" style={{ width: "auto" }} aria-label={`Kind of answer ${i + 1}`} value={f.type} onChange={(e) => set(i, { type: e.target.value as FormField["type"] })}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><label className="row small"><input type="checkbox" checked={f.required} onChange={(e) => set(i, { required: e.target.checked })} /> Must answer</label><button type="button" className="btn btn-ghost btn-sm" aria-label={`Remove question ${i + 1}`} onClick={() => setFields(fields.filter((_, k) => k !== i))}><Icon name="trash" size={15} /></button></div>
            {f.type === "choice" && <textarea className="input mt8" rows={3} aria-label={`Answers for question ${i + 1}`} placeholder="One answer per line" value={f.options} onChange={(e) => set(i, { options: e.target.value })} />}
          </div>
        ))}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFields([...fields, { label: "", type: "text", required: false, options: "" }])}><Icon name="plus" size={15} /> Add a question</button>
      </Field>
      <div className="grid g2">{input("button", "Text on the button")}{input("thanks", "Text after sending")}{input("reward_code", "Promotion code as a thank-you", "Optional. Shown after sending, while the code is active in Commerce.")}{input("slug", "End of the address", "Optional, such as spring-offer. Old links stop working if you change it.")}</div>
    </Modal>
  );
}

function Answers({ form, onClose, onChanged }: { form: Form; onClose: () => void; onChanged: () => void }) {
  const { data, reload, error } = useFetch<{ entries: Entry[] }>(`/forms/${form.id}/entries`);
  const { save } = useSave();
  const label = (k: string) => form.fields.find((f) => f.key === k)?.label ?? k;
  const csv = () => {
    const keys = [...new Set([...form.fields.map((f) => f.key), ...(data?.entries ?? []).flatMap((e) => Object.keys(e.answers))])];
    download(`${fileName(form.name)}.csv`, toCsv([{ key: "_date", label: "Date" }, { key: "_name", label: "Name" }, { key: "_email", label: "Email" }, ...(form.kind === "survey" ? [{ key: "_score", label: "Score" }] : []), ...keys.map((k) => ({ key: k, label: label(k) })), { key: "_consent", label: "Marketing emails" }, { key: "_source", label: "Came from" }], (data?.entries ?? []).map((e) => ({ ...e.answers, _date: e.created_at.slice(0, 16).replace("T", " "), _name: e.name ?? "", _email: e.email ?? "", _score: e.score ?? "", _consent: e.consent ? "yes" : "no", _source: e.source }))), "text/csv");
  };
  return (
    <Modal wide title={`Answers: ${form.name}`} onClose={onClose} footer={<button className="btn btn-ghost" disabled={!data?.entries.length} onClick={csv}><Icon name="download" size={15} /> Download as CSV</button>}>
      {error ? <p>{error}</p> : !data ? <Loading /> : !data.entries.length ? <Empty title="No answers yet">Share the address of the form.</Empty> : <div className="table-scroll"><table className="table">
        <thead><tr><th>Who</th>{form.kind === "survey" && <th className="num">Score</th>}<th>Answers</th><th>When</th><th /></tr></thead>
        <tbody>{data.entries.map((e) => <tr key={e.id}><td>{e.profile_id ? <><Link to="/app/customers"><b>{e.name}</b></Link><div className="small muted">{e.email}</div></> : <span className="muted">Anonymous</span>}{e.consent && <div className="small muted">Wants marketing emails</div>}</td>{form.kind === "survey" && <td className="num"><b>{e.score}</b></td>}<td className="long">{Object.entries(e.answers).map(([k, v]) => <div key={k}><span className="small muted">{label(k)}</span><br />{v}</div>)}{!Object.keys(e.answers).length && <span className="muted">—</span>}</td><td className="small">{ago(e.created_at)}{e.source && <div className="muted">from {e.source}</div>}</td><td><button className="needs-edit btn btn-ghost btn-sm" aria-label="Delete this answer" onClick={async () => { if (confirm("Delete this answer? The customer stays in Customer Data.") && (await save(() => api.del(`/forms/${form.id}/entries/${e.id}`), "Deleted"))) { void reload(); onChanged(); } }}><Icon name="trash" size={15} /></button></td></tr>)}</tbody>
      </table></div>}
    </Modal>
  );
}
function Score({ n }: { n: Nps }) {
  const share = (v: number) => `${(v / Math.max(1, n.answers)) * 100}%`;
  return <div><div className="nps-bar" role="img" aria-label={`${n.promoters} happy, ${n.passives} neutral, ${n.detractors} unhappy`}><i style={{ width: share(n.promoters), background: "#1baf7a" }} /><i style={{ width: share(n.passives), background: "#c9d3c5" }} /><i style={{ width: share(n.detractors), background: "#e34948" }} /></div><div className="small muted mt8">{n.promoters} happy (9-10) · {n.passives} neutral (7-8) · {n.detractors} unhappy (0-6)</div></div>;
}

export default function Forms() {
  const { data, error, reload } = useFetch<Form[]>("/forms");
  const { save } = useSave();
  const [editing, setEditing] = useState<{ form: Form | null; kind: "lead" | "survey" } | null>(null);
  const [reading, setReading] = useState<Form | null>(null);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  const done = () => { setEditing(null); void reload(); };
  return (
    <div className="page">
      <PageHead title="Forms and surveys" sub="Collect leads, bookings and customer scores on a page of your own."><button className="needs-edit btn btn-ghost" onClick={() => setEditing({ form: null, kind: "survey" })}><Icon name="plus" /> New survey</button><button className="needs-edit btn btn-dark" onClick={() => setEditing({ form: null, kind: "lead" })}><Icon name="plus" /> New form</button></PageHead>
      {!data ? <Loading /> : !data.length ? <div className="card"><Empty title="No forms yet">Make a form to collect email addresses, or a survey to hear what customers think.</Empty></div> : data.map((f) => (
        <div key={f.id} className="card mb16">
          <div className="card-head wrap"><div className="grow"><h3>{f.name}</h3><div className="small muted">{f.kind === "survey" ? "Survey" : "Form"} · {f.title} · <b>{num(f.entries)} {f.entries === 1 ? "answer" : "answers"}</b></div></div><label className="row small needs-edit">{f.active ? "Open" : "Closed"} <Switch on={f.active} label={`${f.name} open`} onChange={async (on) => { if (await save(() => api.put(`/forms/${f.id}`, { active: on }), on ? "Everyone with the link can fill it in now" : "Closed")) void reload(); }} /></label></div>
          {f.nps?.answers ? <div className="stat-row" style={{ alignItems: "center" }}><Stat label="Net promoter score" value={f.nps.score! > 0 ? `+${f.nps.score}` : f.nps.score} sub="from -100 to +100" /><div style={{ minWidth: 220 }}><Score n={f.nps} /></div></div> : null}
          <div className="row wrap mt16"><button className="btn btn-dark btn-sm" onClick={() => setReading(f)}>Read answers</button><CopyButton text={f.address} label="Copy address" />{f.active ? <a className="btn btn-ghost btn-sm" href={`/f/${f.slug}`} target="_blank" rel="noreferrer">Open page</a> : <Badge status="off">Customers can't open it yet</Badge>}<button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing({ form: f, kind: f.kind })}>Edit</button><button className="needs-edit btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Delete "${f.name}" and its ${f.entries} answers?`) && (await save(() => api.del(`/forms/${f.id}`), "Deleted"))) void reload(); }}>Delete</button></div>
        </div>
      ))}
      {editing && <Editor form={editing.form} kind={editing.kind} onClose={() => setEditing(null)} onSaved={done} />}
      {reading && <Answers form={reading} onClose={() => setReading(null)} onChanged={() => void reload()} />}
    </div>
  );
}
