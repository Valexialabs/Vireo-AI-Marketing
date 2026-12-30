import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ago, errMsg } from "../api.ts";
import { useFetch, Field, Badge, Loading, Icon, PageHead, Modal, Spinner, useToast } from "../ui.tsx";
import { ImagePicker } from "./Assets.tsx";
import { NewPage } from "./editor/NewPage.tsx";
import { BrandCheckButton, Languages, ModelInput, ModelsDialog } from "./ContentTools.tsx";
import type { Translation } from "./ContentTools.tsx";
import type { Ai, ContentModelRow, ContentRow, ContentVersionRow, CopyVariation, Json } from "../types.ts";

type CopyReply = Ai & { variations: CopyVariation[] };

type ContentDetail = ContentRow & { translations: Translation[]; versions: Pick<ContentVersionRow, "id" | "version" | "title" | "created_at">[] };
type Draft = Pick<ContentRow, "title" | "slug" | "type" | "fields">;

const STD_FIELDS = ["headline", "body", "cta_label", "cta_url", "blocks"];
const BUILT_IN = ["page", "banner", "article", "product", "email"];
/** All words of an item, for the brand check. */
const wordsOf = (v: unknown): string => (typeof v === "string" ? (/^(https?:|\/)/.test(v) ? "" : v) : Array.isArray(v) ? v.map(wordsOf).join("\n") : v && typeof v === "object" ? Object.entries(v).filter(([k]) => k !== "kind" && k !== "algorithm").map(([, x]) => wordsOf(x)).join("\n") : "");

/** A content field as editable text (fields are JSON; the editor works with strings). */
const text = (v: Json | undefined): string => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));

function Preview({ item }: { item: Draft }) {
  const f = item.fields || {};
  return (
    <div className="preview-hero">
      {f.image_url ? <img src={text(f.image_url)} alt={text(f.image_alt)} style={{ display: "block", width: "100%", maxHeight: 220, objectFit: "cover", borderRadius: 10, marginBottom: 16 }} /> : null}
      <span className="badge plain" style={{ background: "var(--lime)", color: "var(--forest)", marginBottom: 12 }}>{item.type}</span>
      <h2>{text(f.headline) || item.title}</h2>
      {f.body ? <p style={{ color: "#bcd6c6", margin: "0 0 18px", whiteSpace: "pre-wrap" }}>{text(f.body)}</p> : null}
      {f.cta_label ? <span className="btn btn-lime">{text(f.cta_label)}</span> : null}
    </div>
  );
}

function Editor({ id, onChanged, onDeleted, onOpen }: { id: number; onChanged: () => void; onDeleted: () => void; onOpen: (id: number) => void }) {
  const { data: models } = useFetch<ContentModelRow[]>("/content/models");
  const toast = useToast();
  const { data, reload } = useFetch<ContentDetail>(`/content/${id}`, [id]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [when, setWhen] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [suggestions, setSuggestions] = useState<CopyReply | null>(null);
  useEffect(() => {
    if (data) setDraft({ title: data.title, slug: data.slug, type: data.type, fields: { ...data.fields } });
  }, [data]);
  if (!data || !draft) return <div className="card"><Loading /></div>;
  const dirty = JSON.stringify(draft) !== JSON.stringify({ title: data.title, slug: data.slug, type: data.type, fields: data.fields });
  const setField = (k: string, v: Json) => setDraft((d) => (d ? { ...d, fields: { ...d.fields, [k]: v } } : d));
  const model = models?.find((m) => m.key === draft.type);
  const extra = Object.keys(draft.fields).filter((k) => !STD_FIELDS.includes(k) && !model?.fields.some((x) => x.key === k));
  const isPage = data.type !== "banner" && data.type !== "email";
  const live = data.status === "published";
  const waiting = live && data.live_version !== null && data.live_version !== data.version;

  const act = async (fn: () => Promise<unknown>, msg: string) => {
    try {
      await fn();
      toast(msg);
      await reload();
      onChanged();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };
  async function suggest() {
    if (!draft) return;
    setAiBusy(true);
    try {
      setSuggestions(await api.post<CopyReply>("/ai/copy", { text: text(draft.fields.headline) || draft.title, count: 4, tone: "confident" }));
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setAiBusy(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div className="card">
        <div className="card-head">
          <h3>{data.title}</h3>
          <Badge status={waiting ? "paused" : data.status}>{waiting ? "Changes to publish" : undefined}</Badge>
          <span className="muted small">v{data.version} · updated {ago(data.updated_at)}{data.publish_at ? ` · publishes ${new Date(data.publish_at).toLocaleString()}` : ""}</span>
          <div className="row right">
            <button className="needs-edit btn btn-dark btn-sm" disabled={!dirty} onClick={() => act(() => api.put(`/content/${id}`, draft), live ? "Saved. Publish when visitors may see it." : "Saved as new version")}>Save</button>
            {(!live || waiting) && (
              <>
                <button className="needs-edit btn btn-lime btn-sm" disabled={dirty} title={dirty ? "Save first" : ""} onClick={() => act(() => api.post(`/content/${id}/publish`), "Published")}>Publish</button>
                <button className="needs-edit btn btn-ghost btn-sm" disabled={dirty} onClick={() => setScheduleOpen(true)}>Schedule</button>
              </>
            )}
            {live && <button className="needs-edit btn btn-ghost btn-sm" onClick={() => act(() => api.post(`/content/${id}/unpublish`), "Unpublished")}>Unpublish</button>}
            {live && isPage && data.type !== "block" && <a className="btn btn-ghost btn-sm" href={`/p/${data.slug}`} target="_blank" rel="noreferrer"><Icon name="ext" size={14} /> Open page</a>}
            <button className="needs-edit btn btn-ghost btn-sm" onClick={() => act(async () => onOpen((await api.post<ContentRow>(`/content/${id}/duplicate`)).id), "Copied")}>Copy</button>
            <button className="needs-edit btn btn-ghost btn-sm" onClick={async () => { if (!confirm(`Delete "${data.title}"?`)) return; try { await api.del(`/content/${id}`); toast("Deleted"); onDeleted(); } catch (e) { toast(errMsg(e), "error"); } }}><Icon name="trash" size={15} /></button>
          </div>
        </div>
        {isPage && <div className="inset row wrap"><div className="grow"><b>Edit it on the page</b><div className="small muted">Click a text to change it, drag blocks and images into place, and see it as visitors do.</div></div>{dirty ? <span className="small muted">Save your changes here first.</span> : <Link className="btn btn-lime btn-sm" to={`/app/content/${id}/edit`}><Icon name="eye" size={15} /> Open the page editor</Link>}</div>}
        <div className="grid g3">
          <Field label="Title"><input className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
          <Field label="Slug"><input className="input mono" value={draft.slug} onChange={(e) => setDraft({ ...draft, slug: e.target.value })} /></Field>
          <Field label="Type">
            <select className="input" value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
              {[...BUILT_IN, ...(data.type === "block" ? ["block"] : [])].map((t) => <option key={t}>{t}</option>)}
              {models?.map((m) => <option key={m.key} value={m.key}>{m.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label={<span className="row">Headline <button className="needs-edit btn btn-ghost btn-sm right" onClick={suggest} disabled={aiBusy}>{aiBusy ? <Spinner /> : <Icon name="sparkle" size={14} />} Suggest with AI</button></span>}>
          <input className="input" value={text(draft.fields.headline)} onChange={(e) => setField("headline", e.target.value)} />
        </Field>
        {suggestions && (
          <div className="chips mb16">
            {suggestions.variations.map((s, i) => <button key={i} className="chip" title={s.angle} onClick={() => setField("headline", s.text)}>{s.text} <span className="muted small">· {s.angle}</span></button>)}
            {suggestions.source === "offline" && <span className="small muted">{suggestions.note}</span>}
          </div>
        )}
        <Field label="Body"><textarea className="input" rows={4} value={text(draft.fields.body)} onChange={(e) => setField("body", e.target.value)} /></Field>
        <div className="grid g2">
          <Field label="CTA label"><input className="input" value={text(draft.fields.cta_label)} onChange={(e) => setField("cta_label", e.target.value)} /></Field>
          <Field label="CTA URL"><input className="input" value={text(draft.fields.cta_url)} onChange={(e) => setField("cta_url", e.target.value)} /></Field>
        </div>
        {model?.fields.map((x) => <ModelInput key={x.key} field={x} value={text(draft.fields[x.key])} onChange={(v) => setField(x.key, v)} />)}
        {extra.map((k) => <Field key={k} label={k}><input className="input" value={text(draft.fields[k])} onChange={(e) => setField(k, e.target.value)} /></Field>)}
        <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setPicking(true)}><Icon name="image" size={15} /> {draft.fields.image_url ? "Change image" : "Add an image"}</button>{" "}
        <button className="needs-edit btn btn-ghost btn-sm" onClick={() => { const k = prompt("Field name (e.g. image_url)"); if (k) setField(k.trim().toLowerCase().replace(/\s+/g, "_"), ""); }}><Icon name="plus" size={15} /> Custom field</button>
        <BrandCheckButton text={wordsOf([draft.title, draft.fields])} />
      </div>
      <div className="grid g2">
        <div className="card">
          <h3 className="mb8">Live preview</h3>
          {isPage && !dirty ? <iframe key={data.rev} title="Preview" src={`/api/content/${id}/canvas`} style={{ width: "100%", height: 380, border: "1px solid var(--line)", borderRadius: 10 }} /> : <Preview item={{ ...draft }} />}
        </div>
        <div className="card">
          <h3 className="mb8">Versions</h3>
          <div style={{ maxHeight: 220, overflow: "auto" }}>
            {data.versions.map((v) => (
              <div key={v.id} className="row small" style={{ padding: "7px 0", borderBottom: "1px solid #eaf1e5" }}>
                <b>v{v.version}</b><span className="grow">{v.title}</span><span className="muted">{ago(v.created_at)}</span>
                {v.version !== data.version ? <button className="needs-edit btn btn-ghost btn-sm" onClick={() => act(() => api.post(`/content/${id}/restore/${v.version}`), `Restored v${v.version}`)}>Restore</button> : <span className="badge plain">current</span>}
              </div>
            ))}
          </div>
          <h3 className="mt16 mb8">Delivery API</h3>
          <pre className="code">{`GET /api/content/delivery/${data.slug}`}</pre>
          {data.status === "published" && <a className="small" href={`/api/content/delivery/${data.slug}`} target="_blank" rel="noreferrer">Open JSON ↗</a>}
        </div>
        <Languages item={data} onOpen={onOpen} onMade={(made) => { onChanged(); onOpen(made); }} />
      </div>

      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { setDraft({ ...draft, fields: { ...draft.fields, image_url: a.url, image_alt: a.alt } }); setPicking(false); }} />}
      {scheduleOpen && (
        <Modal title="Schedule publish" onClose={() => setScheduleOpen(false)} footer={<><button className="btn btn-ghost" onClick={() => setScheduleOpen(false)}>Cancel</button><button className="btn btn-dark" disabled={!when} onClick={() => { setScheduleOpen(false); act(() => api.post(`/content/${id}/publish`, { publish_at: new Date(when).toISOString() }), "Scheduled"); }}>Schedule</button></>}>
          <Field label="Publish at" hint="Vireo checks every 30 seconds and publishes when the time comes."><input className="input" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
        </Modal>
      )}
    </div>
  );
}

export default function Content() {
  const toast = useToast();
  const [q, setQ] = useState("");
  const [models, setModels] = useState(false);
  const [newPage, setNewPage] = useState(false);
  const { data, reload } = useFetch<ContentRow[]>(`/content${q ? `?q=${encodeURIComponent(q)}` : ""}`, [q]);
  const [selected, setSelected] = useState<number | null>(null);
  const [filter, setFilter] = useState("all");
  useEffect(() => {
    if (data && !selected && data.length) setSelected(data[0].id);
  }, [data, selected]);
  async function create() {
    const title = prompt("Title for the new item");
    if (!title) return;
    try {
      const c = await api.post<ContentRow>("/content", { title, type: "banner", fields: { headline: title, body: "", cta_label: "", cta_url: "" } });
      await reload();
      setSelected(c.id);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  const rows = (data || []).filter((c) => filter === "all" || c.status === filter);
  return (
    <div className="page">
      <PageHead title="Content" sub="Build and change your pages without a developer. Banners and texts can also go to any other channel.">
        <button className="btn btn-ghost" onClick={() => setModels(true)}>Content types</button>
        <button className="needs-edit btn btn-ghost" onClick={create}>New banner or text</button>
        <button className="needs-edit btn btn-dark" onClick={() => setNewPage(true)}><Icon name="plus" /> New page</button>
      </PageHead>
      <div className="grid" style={{ gridTemplateColumns: "320px minmax(0,1fr)", alignItems: "start" }}>
        <div className="card" style={{ padding: 12 }}>
          <input className="input mb8" aria-label="Search content" placeholder="Search all text…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="tabs" style={{ marginBottom: 10 }}>
            {["all", "published", "draft", "scheduled"].map((s) => <button key={s} className={`tab ${filter === s ? "active" : ""}`} onClick={() => setFilter(s)} style={{ textTransform: "capitalize", padding: "6px 10px" }}>{s}</button>)}
          </div>
          {!data ? <Loading /> : rows.map((c) => (
            <button key={c.id} onClick={() => setSelected(c.id)} style={{ display: "block", width: "100%", textAlign: "left", border: 0, background: selected === c.id ? "var(--mint-2)" : "transparent", borderRadius: 10, padding: "10px 12px", cursor: "pointer", marginBottom: 2 }}>
              <div className="row"><b className="grow" style={{ fontSize: 13.5 }}>{c.title}</b><Badge status={c.status} /></div>
              <div className="small muted">{c.type} · /{c.slug} · v{c.version}{c.language !== "en" && ` · ${c.language}`}</div>
            </button>
          ))}
          {data && rows.length === 0 && <p className="muted small" style={{ padding: 10 }}>Nothing here.</p>}
        </div>
        {selected ? <Editor key={selected} id={selected} onChanged={reload} onDeleted={() => { setSelected(null); reload(); }} onOpen={(n) => { void reload(); setSelected(n); }} /> : <div className="card"><p className="muted">Select or create a content item.</p></div>}
      </div>
      {newPage && <NewPage onClose={() => setNewPage(false)} />}
      {models && <ModelsDialog onClose={() => setModels(false)} />}
    </div>
  );
}
