import { useRef, useState } from "react";
import { api, ago, errMsg } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Spinner, Switch, useFetch, useToast } from "../ui.tsx";
import type { Asset } from "../types.ts";

const MAX = 15 * 1024 * 1024;
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/avif,video/mp4,video/webm,application/pdf";
const size = (n: number): string => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

const base64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
    r.onerror = () => reject(new Error(`Could not read ${file.name}`));
    r.readAsDataURL(file);
  });

function Thumb({ a }: { a: Asset }) {
  if (a.kind === "image") return <img src={a.url} alt={a.alt} loading="lazy" />;
  return <span className="asset-kind"><Icon name={a.kind === "video" ? "play" : "doc"} size={28} />{a.kind}</span>;
}

/** Upload button; calls onDone after the last file. */
export function Upload({ onDone, accept = ACCEPT, small }: { onDone: (last: Asset | null) => void; accept?: string; small?: boolean }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function send(files: File[]) {
    setBusy(true);
    let last: Asset | null = null;
    for (const f of files) {
      try {
        if (f.size > MAX) throw new Error("files can be up to 15 MB");
        last = await api.post<Asset>("/assets", { name: f.name, data: await base64(f) });
      } catch (e) {
        toast(`${f.name}: ${errMsg(e)}`, "error");
      }
    }
    setBusy(false);
    if (last) toast("Uploaded");
    onDone(last);
  }
  return (
    <>
      <input ref={input} type="file" hidden multiple={!small} accept={accept} onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ""; if (files.length) void send(files); }} />
      <button type="button" className={`needs-edit btn btn-dark ${small ? "btn-sm" : ""}`} disabled={busy} onClick={() => input.current?.click()}>{busy ? <Spinner /> : <Icon name="plus" size={small ? 15 : 18} />} Upload</button>
    </>
  );
}

/** Pick an image from the library. Used by the planner, the CMS and products. */
export function ImagePicker({ onPick, onClose }: { onPick: (a: Asset) => void; onClose: () => void }) {
  const { data, error } = useFetch<Asset[]>("/assets");
  const images = data?.filter((a) => a.kind === "image" && a.usable);
  return (
    <Modal wide title="Pick an image" onClose={onClose} footer={<Upload small accept="image/*" onDone={(a) => { if (a?.kind === "image") onPick(a); }} />}>
      {error ? <p className="notice error">{error}</p> : !images ? <Loading /> : images.length === 0 ? <Empty title="No images yet">Upload your first one below.</Empty> : (
        <div className="asset-grid">
          {images.map((a) => <button key={a.id} type="button" className="asset" onClick={() => onPick(a)}><Thumb a={a} /><b>{a.name}</b></button>)}
        </div>
      )}
    </Modal>
  );
}

function Details({ asset, onClose, onChanged }: { asset: Asset; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: asset.name, alt: asset.alt, tags: asset.tags.join(", "), approved: asset.approved, expires_on: asset.expires_on ?? "" });
  const act = async (fn: () => Promise<unknown>, done: string) => {
    try {
      await fn();
      toast(done);
      onChanged();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };
  const link = window.location.origin + asset.url;
  return (
    <Modal title={asset.name} onClose={onClose} footer={
      <>
        <button className="needs-edit btn btn-danger" style={{ marginRight: "auto" }} disabled={asset.uses.length > 0} title={asset.uses.length ? "Remove it from the places below first" : undefined} onClick={() => { if (confirm(`Delete "${asset.name}"? Any website that links to it will show a broken file.`)) void act(() => api.del(`/assets/${asset.id}`), "Deleted"); }}>Delete</button>
        <button className="btn btn-ghost" onClick={onClose}>Close</button>
        <button className="needs-edit btn btn-dark" onClick={() => void act(() => api.put(`/assets/${asset.id}`, { ...f, tags: f.tags.split(",") }), "Saved")}>Save</button>
      </>
    }>
      <div className="asset-full">{asset.kind === "image" ? <img src={asset.url} alt={asset.alt} /> : asset.kind === "video" ? <video src={asset.url} controls /> : <a className="btn btn-ghost" href={asset.url} target="_blank" rel="noreferrer">Open the document</a>}</div>
      <Field label="Name"><input className="input" aria-label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
      <Field label="Description for people who can't see it" hint="Screen readers and search engines read this."><input className="input" aria-label="Description" value={f.alt} onChange={(e) => setF({ ...f, alt: e.target.value })} /></Field>
      <Field label="Tags" hint="Separate with commas."><input className="input" aria-label="Tags" value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} /></Field>
      <div className="grid g2">
        <Field label="Approved for use" hint="When off, nobody can pick it for new pages."><span className="row"><Switch label="Approved for use" on={f.approved} onChange={(approved) => setF({ ...f, approved })} /> {f.approved ? "Yes" : "No"}</span></Field>
        <Field label="Last day it may be used" hint="For licensed photos. Leave empty if it never ends."><input className="input" type="date" aria-label="Last day it may be used" value={f.expires_on} onChange={(e) => setF({ ...f, expires_on: e.target.value })} /></Field>
      </div>
      <Field label="Web address" hint="Anyone with this address can open the file."><div className="row"><input className="input mono" aria-label="Web address" readOnly value={link} onFocus={(e) => e.target.select()} /><button type="button" className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard?.writeText(link).then(() => toast("Copied")); }}>Copy</button></div></Field>
      <b>Used in</b>
      <p className="muted" style={{ margin: "4px 0 0" }}>{asset.uses.length ? asset.uses.map((u) => u.title).join(", ") : "Nothing yet."}</p>
    </Modal>
  );
}

export default function Assets() {
  const { data, error, reload } = useFetch<Asset[]>("/assets");
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("all");
  const [open, setOpen] = useState<Asset | null>(null);
  const needle = q.trim().toLowerCase();
  const rows = (data ?? []).filter((a) => (kind === "all" || a.kind === kind || (kind === "blocked" && !a.usable)) && `${a.name} ${a.alt} ${a.tags.join(" ")}`.toLowerCase().includes(needle));
  return (
    <div className="page">
      <PageHead title="Assets" sub="Images, videos and documents. Upload once, use everywhere.">
        <input className="input" style={{ width: 220 }} aria-label="Search assets" placeholder="Search name or tag" value={q} onChange={(e) => setQ(e.target.value)} />
        <Upload onDone={() => void reload()} />
      </PageHead>
      <div className="tabs">
        {[["all", "All"], ["image", "Images"], ["video", "Videos"], ["document", "Documents"], ["blocked", "Not for use"]].map(([id, l]) => <button key={id} className={`tab ${kind === id ? "active" : ""}`} onClick={() => setKind(id!)}>{l}</button>)}
      </div>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : rows.length === 0 ? <div className="card"><Empty title={data.length ? "Nothing matches" : "No files yet"}>{data.length ? "Try another word or type." : "Upload PNG, JPG, GIF, WebP, AVIF, MP4, WebM or PDF files up to 15 MB."}</Empty></div> : (
        <div className="asset-grid">
          {rows.map((a) => (
            <button key={a.id} className="asset" onClick={() => setOpen(a)}>
              <Thumb a={a} />
              <b>{a.name}</b>
              {!a.usable && <Badge status="paused">{a.approved ? "Licence ended" : "Not approved"}</Badge>}
              <span className="small muted">{size(a.size)} · {ago(a.created_at)}{a.uses.length ? ` · used ${a.uses.length}×` : ""}</span>
            </button>
          ))}
        </div>
      )}
      {open && <Details asset={open} onClose={() => setOpen(null)} onChanged={() => { setOpen(null); void reload(); }} />}
    </div>
  );
}
