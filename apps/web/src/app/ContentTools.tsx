// Parts of the content editor: brand check, languages and content types.
import { useState } from "react";
import { api } from "../api.ts";
import { Badge, Field, Icon, Loading, Modal, useFetch, useSave } from "../ui.tsx";
import type { BrandCheck, ContentModelRow, ContentRow, ModelField } from "../types.ts";
import { ImagePicker } from "./Assets.tsx";

/** One field of a content type, drawn for its kind. */
export function ModelInput({ field, value, onChange }: { field: ModelField; value: string; onChange: (v: string) => void }) {
  const [picking, setPicking] = useState(false);
  const label = field.label + (field.required ? " *" : "");
  const common = { className: "input", "aria-label": field.label, value };
  return (
    <Field label={label}>
      {field.type === "long_text" ? <textarea {...common} rows={3} onChange={(e) => onChange(e.target.value)} />
        : field.type === "choice" ? <select {...common} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{field.options?.map((o) => <option key={o}>{o}</option>)}</select>
        : field.type === "image" ? <div className="row">{value && <img className="product-thumb" src={value} alt="" />}<button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(true)}><Icon name="image" size={15} /> {value ? "Change" : "Pick an image"}</button></div>
        : <input {...common} type={field.type === "text" ? "text" : field.type} onChange={(e) => onChange(e.target.value)} />}
      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { onChange(a.url); setPicking(false); }} />}
    </Field>
  );
}

/** Check copy against the brand guidelines. Rules only, so it is free and instant. */
export function BrandCheckButton({ text }: { text: string }) {
  const [result, setResult] = useState<BrandCheck | null>(null);
  const { save, busy } = useSave();
  return (
    <div className="mt8">
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !text.trim()} onClick={() => void save(async () => setResult(await api.post<BrandCheck>("/content/check", { text })))}><Icon name="check" size={15} /> Check against brand guidelines</button>
      {result && (
        <div className="inset mt8">
          <b>{result.score} out of 100</b> <span className="small muted">{result.words} words, {Math.round(result.wordsPerSentence)} per sentence</span>
          {result.issues.length ? <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>{result.issues.map((x, i) => <li key={i} className={x.severity === "warning" ? "neg" : ""}>{x.text}</li>)}</ul> : <p style={{ margin: "6px 0 0" }}>Nothing to fix.</p>}
        </div>
      )}
    </div>
  );
}

export type Translation = Pick<ContentRow, "id" | "language" | "title" | "status" | "slug">;
export function Languages({ item, onOpen, onMade }: { item: ContentRow & { translations: Translation[] }; onOpen: (id: number) => void; onMade: (id: number) => void }) {
  const { data: names } = useFetch<Record<string, string>>("/content/languages");
  const { save, busy } = useSave();
  const [to, setTo] = useState("");
  if (!names) return null;
  const used = new Set([item.language, ...item.translations.map((t) => t.language)]);
  return (
    <div className="card">
      <h3 className="mb8">Languages</h3>
      <div className="row small" style={{ padding: "6px 0" }}><b>{names[item.language] ?? item.language}</b><span className="muted">this one</span></div>
      {item.translations.map((t) => <div key={t.id} className="row small" style={{ padding: "6px 0" }}><button className="link-btn" onClick={() => onOpen(t.id)}><b>{names[t.language] ?? t.language}</b></button><span className="muted grow">{t.title}</span><Badge status={t.status} /></div>)}
      <div className="row wrap mt8 needs-edit">
        <select className="input" aria-label="New language" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Add a language…</option>{Object.entries(names).filter(([k]) => !used.has(k)).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <button className="btn btn-dark btn-sm" disabled={!to || busy} onClick={async () => { let id = 0; if (await save(async () => { const r = await api.post<ContentRow & { source: string }>(`/content/${item.id}/translate`, { language: to }); id = r.id; }, "Draft made. Read it before you publish.")) onMade(id); }}>{busy ? "Translating…" : "Translate"}</button>
      </div>
      <p className="small muted" style={{ marginBottom: 0 }}>Claude translates it into a draft. Without a Claude key the text is copied for you to translate.</p>
    </div>
  );
}

const TYPES: Record<ModelField["type"], string> = { text: "Short text", long_text: "Long text", number: "Number", date: "Date", image: "Image", choice: "List of choices" };
type FieldDraft = Omit<ModelField, "options"> & { options: string };
type Model = ContentModelRow & { items: number };

export function ModelsDialog({ onClose }: { onClose: () => void }) {
  const { data, reload } = useFetch<Model[]>("/content/models");
  const { save, busy } = useSave();
  const [m, setM] = useState<{ id?: number; name: string; fields: FieldDraft[] } | null>(null);
  const set = (i: number, patch: Partial<FieldDraft>) => setM((x) => x && { ...x, fields: x.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) });
  const submit = async () => {
    if (!m) return;
    const body = { name: m.name, fields: m.fields.map((f) => ({ ...f, options: f.type === "choice" ? f.options.split(",").map((o) => o.trim()).filter(Boolean) : undefined })) };
    if (await save(() => (m.id ? api.put(`/content/models/${m.id}`, body) : api.post("/content/models", body)), "Content type saved")) {
      setM(null);
      void reload();
    }
  };
  return (
    <Modal wide title={m ? (m.id ? m.name : "New content type") : "Content types"} onClose={onClose} footer={m ? <><button className="btn btn-ghost" onClick={() => setM(null)}>Back</button><button className="btn btn-dark" disabled={busy || !m.name.trim()} onClick={() => void submit()}>Save</button></> : <button className="btn btn-dark needs-edit" onClick={() => setM({ name: "", fields: [{ key: "", label: "", type: "text", required: false, options: "" }] })}><Icon name="plus" /> New type</button>}>
      {m ? (
        <>
          <Field label="Name"><input className="input" aria-label="Name" autoFocus placeholder="Event" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} /></Field>
          <b className="small">Fields</b>
          {m.fields.map((f, i) => (
            <div key={i} className="row mt8">
              <input className="input" aria-label={`Field ${i + 1}`} placeholder="Start date" value={f.label} onChange={(e) => set(i, { label: e.target.value })} />
              <select className="input" style={{ width: 160 }} aria-label="Kind" value={f.type} onChange={(e) => set(i, { type: e.target.value as ModelField["type"] })}>{Object.entries(TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              {f.type === "choice" && <input className="input" aria-label="Choices" placeholder="Red, Green, Blue" value={f.options} onChange={(e) => set(i, { options: e.target.value })} />}
              <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.required} onChange={(e) => set(i, { required: e.target.checked })} /> Required</label>
              <button className="btn btn-ghost btn-sm" aria-label="Remove field" onClick={() => setM({ ...m, fields: m.fields.filter((_, j) => j !== i) })}><Icon name="trash" size={14} /></button>
            </div>
          ))}
          <button className="btn btn-ghost btn-sm mt8" onClick={() => setM({ ...m, fields: [...m.fields, { key: "", label: "", type: "text", required: false, options: "" }] })}><Icon name="plus" size={14} /> Field</button>
        </>
      ) : !data ? <Loading /> : (
        <>
          <p className="muted mt0">Page, banner, article, product and email are built in. Add your own types with exactly the fields you need, such as Event or Recipe.</p>
          {data.map((x) => (
            <div key={x.id} className="row" style={{ padding: "8px 0", borderBottom: "1px solid #eaf1e5" }}>
              <div className="grow"><b>{x.name}</b><div className="small muted">{x.fields.map((f) => f.label).join(", ")}</div></div><span className="small muted">{x.items} items</span>
              <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setM({ id: x.id, name: x.name, fields: x.fields.map((f) => ({ ...f, options: f.options?.join(", ") ?? "" })) })}>Edit</button>
              <button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${x.name}`} onClick={async () => { if (confirm(`Delete the type "${x.name}"?`) && (await save(() => api.del(`/content/models/${x.id}`), "Deleted"))) void reload(); }}><Icon name="trash" size={14} /></button>
            </div>
          ))}
        </>
      )}
    </Modal>
  );
}
