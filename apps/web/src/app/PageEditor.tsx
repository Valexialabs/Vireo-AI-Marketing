// Edit a page on the page itself: click a text and type, drag blocks into place, see it as any
// visitor, language or screen. Everything is saved as a draft; visitors see it after Publish.
import { useCallback, useEffect, useRef, useState } from "react";
import type { DragEvent as ReactDragEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ApiError, api, ago, errMsg } from "../api.ts";
import { Badge, Field, Icon, Loading, Modal, useFetch, useSave, useToast } from "../ui.tsx";
import type { Asset, AudienceRow, Block, ContentRow, ContentVersionRow, Design } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";
import { ImagePicker, Upload } from "./Assets.tsx";
import { BrandCheckButton } from "./ContentTools.tsx";
import type { Translation } from "./ContentTools.tsx";
import { blockAt, make, placeAt, richBar, showLine, toText } from "./editor/canvas.ts";
import { KINDS, PALETTE, setAt, titleOf } from "./editor/model.ts";
import { BlockPanel, DesignPanel, LinkInput } from "./editor/Panels.tsx";
import { NewPage } from "./editor/NewPage.tsx";

type Detail = ContentRow & { translations: Translation[]; versions: Pick<ContentVersionRow, "id" | "version" | "title" | "created_at">[] };
/** What undo and redo go back to. */
interface Doc { title: string; body: string; blocks: Block[] }
type Dragged = { block: Block } | { from: number } | { asset: Asset };
type Tab = "blocks" | "images" | "pages" | "design";
const SCREENS = { computer: ["100%", "Computer"], tablet: ["820px", "Tablet"], phone: ["390px", "Phone"] } as const;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

const docOf = (c: ContentRow): Doc => {
  const f = c.fields;
  const blocks = Array.isArray(f.blocks) ? (f.blocks as unknown as Block[]) : [];
  // An item written in the form gets its fields as a first block.
  const first: Block = { kind: "hero", headline: str(f.headline) || c.title, body: str(f.body), cta_label: str(f.cta_label), cta_url: str(f.cta_url), image: str(f.image_url), alt: str(f.image_alt) };
  return { title: c.title, body: str(f.body), blocks: blocks.length || f.blocks || c.type === "block" ? blocks : [first] };
};

export default function PageEditor() {
  const { id } = useParams();
  const { data, error } = useFetch<Detail>(`/content/${id}`, [id]);
  if (error) return <div className="page"><p className="notice error">{error}</p><Link to="/app/content">Back to Content</Link></div>;
  if (!data || data.id !== Number(id)) return <div className="editor"><Loading /></div>;
  return <Editor key={data.id} initial={data} />;
}

function Editor({ initial }: { initial: Detail }) {
  const id = initial.id;
  const go = useNavigate();
  const toast = useToast();
  const canEdit = useAuth().can("content", "edit");
  const { save: act, busy } = useSave();
  const [item, setItem] = useState<Detail>(initial);
  const [doc, setDoc] = useState<Doc>(() => docOf(initial));
  const [selected, setSelected] = useState<number | null>(null);
  const [preview, setPreview] = useState(!canEdit);
  const [screen, setScreen] = useState<keyof typeof SCREENS>("computer");
  const [as, setAs] = useState("");
  const [tab, setTab] = useState<Tab>("blocks");
  const [saved, setSaved] = useState<{ at?: Date; error?: string; conflict?: boolean; pending: boolean }>({ pending: false });
  const [dialog, setDialog] = useState<"schedule" | "compare" | "history" | "new" | null>(null);
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState<{ i: number; at: string } | null>(null);
  const [when, setWhen] = useState("");
  const [frameNo, setFrameNo] = useState(0);
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  const { data: all, reload: reloadAll } = useFetch<ContentRow[]>("/content");
  const { data: names } = useFetch<Record<string, string>>("/content/languages");
  const { data: savedDesign, setData: setSavedDesign } = useFetch<Design>("/content/design");
  const [design, setDesign] = useState<Design | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const page = () => frame.current?.contentDocument ?? null;

  // ------------------------------------------------------------------ changes, undo and redo
  const past = useRef<Doc[]>([]);
  const future = useRef<Doc[]>([]);
  const last = useRef({ key: "", at: 0 });
  const now = useRef(doc);
  /** Every change goes through here. Typing in one place counts as one step. */
  const change = useCallback((next: Doc, step = "") => {
    if (!step || step !== last.current.key || Date.now() - last.current.at > 1500) past.current = [...past.current.slice(-99), now.current];
    last.current = { key: step, at: Date.now() };
    future.current = [];
    now.current = next;
    setDoc(next);
  }, []);
  const travel = (from: typeof past, to: typeof past) => {
    const d = from.current.pop();
    if (!d) return;
    to.current.push(now.current);
    last.current.key = "";
    now.current = d;
    setDoc(d);
    setSelected((s) => (s !== null && s >= d.blocks.length ? null : s));
    void draw();
  };
  const undo = () => travel(past, future);
  const redo = () => travel(future, past);
  const setBlocks = (blocks: Block[], select: number | null, step = "") => {
    change({ ...now.current, blocks }, step);
    setSelected(select);
    void draw();
  };
  const insert = (b: Block, at: number) => {
    if (b.kind === "shared" && item.type === "block") return toast("A shared block can't hold another shared block", "error");
    setBlocks(now.current.blocks.toSpliced(at, 0, structuredClone(b)), at);
  };
  const move = (from: number, to: number) => {
    const blocks = [...now.current.blocks];
    const [b] = blocks.splice(from, 1);
    const at = Math.max(0, Math.min(blocks.length, to > from ? to - 1 : to));
    if (!b || at === from) return;
    blocks.splice(at, 0, b);
    setBlocks(blocks, at);
  };
  const setBlock = (i: number, b: Block, step = "") => setBlocks(now.current.blocks.map((x, j) => (j === i ? b : x)), i, step);

  // ------------------------------------------------------------------ saving
  const fields = useRef(initial.fields);
  const rev = useRef(initial.rev);
  const written = useRef(doc);
  const saving = useRef<Promise<boolean> | null>(null);
  const stuck = useRef(false);
  /** Save what changed. Runs one at a time, and again when something changed meanwhile. */
  const flush = useCallback((): Promise<boolean> => {
    if (saving.current) return saving.current;
    const run = async (): Promise<boolean> => {
      while (written.current !== now.current) {
        if (stuck.current) return false;
        const d = now.current;
        try {
          const r = await api.put<ContentRow>(`/content/${id}`, { title: d.title.trim() || "Untitled", fields: { ...fields.current, body: d.body, blocks: d.blocks }, autosave: true, rev: rev.current });
          written.current = d;
          rev.current = r.rev;
          setItem((x) => ({ ...x, ...r }));
          setSaved({ at: new Date(), pending: written.current !== now.current });
        } catch (e) {
          stuck.current = e instanceof ApiError && e.status === 409;
          setSaved({ error: errMsg(e), conflict: stuck.current, pending: true });
          return false;
        }
      }
      return true;
    };
    return (saving.current = run().finally(() => (saving.current = null)));
  }, [id]);
  useEffect(() => {
    if (doc === written.current) return;
    setSaved((s) => ({ ...s, pending: true }));
    const t = setTimeout(() => void flush(), 800);
    return () => clearTimeout(t);
  }, [doc, flush]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (written.current !== now.current) e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); void flush(); };
  }, [flush]);

  /** Do something on the server after the last change is saved, then show the result. */
  const server = async (fn: () => Promise<unknown>, done: string, reset = false) => {
    if (!(await flush())) return toast("Your last change could not be saved, so nothing was done.", "error");
    if (await act(fn, done)) await refresh(reset);
  };
  const refresh = async (reset: boolean) => {
    const d = await api.get<Detail>(`/content/${id}`);
    rev.current = d.rev;
    fields.current = d.fields;
    setItem(d);
    void reloadAll();
    if (!reset) return;
    stuck.current = false;
    past.current = [...past.current, now.current];
    now.current = written.current = docOf(d);
    setDoc(now.current);
    setSelected(null);
    setSaved({ pending: false });
    void draw();
  };

  // ------------------------------------------------------------------ the page in the frame
  const view = useRef({ as, preview, design });
  view.current = { as, preview, design };
  const drawNo = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Ask the server for the page as it is now, so the editor shows exactly what visitors will get. */
  const draw = useCallback((wait = 60): void => {
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const no = ++drawNo.current;
      const v = view.current;
      try {
        const r = await api.post<{ design: string; body: string }>(`/content/${id}/canvas`, { blocks: now.current.blocks, edit: !v.preview, as: v.as, ...(v.design ? { design: v.design } : {}) });
        const d = frame.current?.contentDocument;
        if (no !== drawNo.current || !d?.body) return;
        const scroll = d.scrollingElement?.scrollTop ?? 0;
        d.body.innerHTML = r.body;
        const css = d.getElementById("design");
        if (css) css.textContent = r.design;
        if (d.scrollingElement) d.scrollingElement.scrollTop = scroll;
        decorate.current();
      } catch (e) {
        toast(errMsg(e), "error");
      }
    }, wait);
  }, [id, toast]);
  useEffect(() => { if (design) draw(120); }, [design, draw]);

  const dragged = useRef<Dragged | null>(null);
  const drop = (d: Document, e: DragEvent) => {
    const x = dragged.current;
    const at = placeAt(d, e.clientY);
    showLine(d, null);
    d.querySelectorAll(".pic").forEach((p) => ((p as HTMLElement).style.outline = ""));
    dragged.current = null;
    if (!x) return;
    if ("from" in x) return move(x.from, at);
    if ("block" in x) return insert(x.block, at);
    const pic = (e.target as Element).closest?.<HTMLElement>(".pic");
    const host = blockAt(pic);
    if (pic && host) setImage(Number(host.dataset.i), pic.dataset.img ?? "", x.asset);
    else insert({ kind: "image", image: x.asset.url, alt: x.asset.alt }, at);
  };
  const setImage = (i: number, at: string, a: Asset) => {
    const b = now.current.blocks[i];
    if (b) setBlock(i, setAt(setAt(b, `${at}image`, a.url), `${at}alt`, a.alt));
  };

  /** Editing marks on top of the page: the bar of the chosen block, labels and the place to drop. */
  const decorate = useRef(() => {});
  decorate.current = () => {
    const d = page();
    if (!d?.body || preview) return;
    d.querySelectorAll(".ed-bar,.ed-tag,.ed-end,.ed-rich").forEach((e) => e.remove());
    d.querySelectorAll<HTMLElement>("[data-f]").forEach((f) => {
      f.contentEditable = "rich" in f.dataset ? "true" : "plaintext-only";
      f.setAttribute("role", "textbox");
      f.setAttribute("aria-label", f.dataset.hint ?? "Text");
    });
    d.querySelectorAll<HTMLElement>(".blk[data-i]").forEach((el) => {
      const i = Number(el.dataset.i);
      const b = doc.blocks[i];
      el.classList.toggle("sel", i === selected);
      if (!b) return;
      const notes = [b.kind === "shared" && `Shared: ${all?.find((c) => c.id === b.ref)?.title ?? "block"}`, b.audience_id && `Only for: ${audiences?.find((a) => a.id === b.audience_id)?.name ?? "an audience"}`, b.style?.hide === "phone" && "Not on phones", b.style?.hide === "computer" && "Phones only"].filter(Boolean);
      if (notes.length) el.append(make(d, "div", "ed-tag", notes.join(" · ")));
      if (i !== selected) return;
      const bar = make(d, "div", "ed-bar", "", { role: "toolbar", "aria-label": KINDS[b.kind].label });
      const grip = make(d, "span", "grip", `⠿ ${KINDS[b.kind].label}`, { draggable: "true", title: "Drag to move" });
      grip.addEventListener("dragstart", (e) => { dragged.current = { from: i }; e.dataTransfer?.setData("text/plain", ""); if (e.dataTransfer) e.dataTransfer.effectAllowed = "move"; });
      bar.append(grip);
      const button = (text: string, label: string, fn: () => void) => { const x = make(d, "button", "", text, { type: "button", title: label, "aria-label": label }); x.addEventListener("click", (e) => { e.stopPropagation(); fn(); }); bar.append(x); };
      if (i > 0) button("↑", "Move up", () => move(i, i - 1));
      if (i < doc.blocks.length - 1) button("↓", "Move down", () => move(i, i + 2));
      button("Copy", "Copy this block", () => insert(b, i + 1));
      button("Delete", "Delete this block", () => setBlocks(now.current.blocks.toSpliced(i, 1), null));
      el.append(bar);
    });
    const end = make(d, "div", "ed-end", "Drop a block here, or ");
    const add = make(d, "button", "", "add a text", { type: "button" });
    add.addEventListener("click", (e) => { e.stopPropagation(); insert({ kind: "text", headline: "" }, now.current.blocks.length); });
    end.append(add);
    d.querySelector("main")?.append(end);
  };
  useEffect(() => { decorate.current(); }, [selected, audiences, all]);

  const keys = (e: KeyboardEvent | globalThis.KeyboardEvent) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    // In the boxes beside the page, the browser's own undo works better.
    const box = (e.target as Element | null)?.closest?.("input,textarea,select");
    if (k === "s") { e.preventDefault(); void flush().then((ok) => ok && toast("Draft saved")); }
    else if (box) return;
    else if (k === "z" && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); redo(); }
  };
  const on = useRef({ keys, drop, setBlock });
  on.current = { keys, drop, setBlock };
  useEffect(() => {
    if (!canEdit) return;
    const k = (e: globalThis.KeyboardEvent) => on.current.keys(e);
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [canEdit]);

  /** Listen to the page once it is loaded. */
  function wire() {
    const d = page();
    if (!d) return;
    d.addEventListener("click", (e) => {
      const t = e.target as Element;
      if (t.closest("a")) e.preventDefault(); // stay in the editor
      if (view.current.preview) return;
      if (t.closest("summary")) e.preventDefault();
      const b = blockAt(t);
      setSelected(b ? Number(b.dataset.i) : null);
      const pic = t.closest<HTMLElement>(".pic");
      if (pic && b) setPicking({ i: Number(b.dataset.i), at: pic.dataset.img ?? "" });
    });
    if (preview) return;
    d.execCommand("defaultParagraphSeparator", false, "p");
    d.addEventListener("focusin", (e) => {
      const f = (e.target as Element).closest<HTMLElement>("[data-f]");
      if (!f) return;
      setSelected(Number(blockAt(f)?.dataset.i));
      setTimeout(() => richBar(d, f)); // after the marks are redrawn
    });
    d.addEventListener("focusout", () => setTimeout(() => { if (!d.activeElement?.closest("[data-f]")) d.querySelector(".ed-rich")?.remove(); }));
    d.addEventListener("input", (e) => {
      const f = (e.target as Element).closest<HTMLElement>("[data-f]");
      const i = Number(blockAt(f)?.dataset.i);
      const b = now.current.blocks[i];
      if (!f?.dataset.f || !b) return;
      const text = "rich" in f.dataset ? toText(f) : (f.textContent ?? "").replace(/\s+/g, " ");
      if (!text.trim()) f.replaceChildren(); // shows the hint again
      change({ ...now.current, blocks: now.current.blocks.map((x, j) => (j === i ? setAt(b, f.dataset.f!, text) : x)) }, `${i}.${f.dataset.f}`);
    });
    d.addEventListener("paste", (e) => { e.preventDefault(); d.execCommand("insertText", false, e.clipboardData?.getData("text/plain") ?? ""); });
    d.addEventListener("keydown", (e) => {
      const f = (e.target as Element).closest<HTMLElement>("[data-f]");
      if (f && e.key === "Enter" && !("rich" in f.dataset)) { e.preventDefault(); f.blur(); }
      if (e.key === "Escape") { f?.blur(); setSelected(null); }
      on.current.keys(e);
    });
    d.addEventListener("keyup", (e) => { if (e.key === " " && (e.target as Element).closest("summary")) e.preventDefault(); }); // a space must not fold the question
    d.addEventListener("dragover", (e) => {
      e.preventDefault();
      const x = dragged.current;
      if (!x) { if (e.dataTransfer) e.dataTransfer.dropEffect = "none"; return; }
      const pic = "asset" in x ? (e.target as Element).closest?.<HTMLElement>(".pic") : null;
      d.querySelectorAll<HTMLElement>(".pic").forEach((p) => (p.style.outline = p === pic ? "4px solid #2563eb" : ""));
      showLine(d, pic ? null : placeAt(d, e.clientY));
    });
    d.addEventListener("drop", (e) => { e.preventDefault(); on.current.drop(d, e); });
    draw(0);
  }
  useEffect(() => {
    // Dropped somewhere else, or stopped with Escape.
    const end = () => { dragged.current = null; const d = frame.current?.contentDocument; if (d) showLine(d, null); };
    window.addEventListener("dragend", end);
    return () => window.removeEventListener("dragend", end);
  }, []);
  /** Switch between editing and looking, or see it as someone else. */
  const look = (p: boolean, who: string) => void flush().then(() => { setPreview(p); setAs(who); setSelected(null); setFrameNo((n) => n + 1); });

  // ------------------------------------------------------------------ the screen
  const block = selected === null ? undefined : doc.blocks[selected];
  const live = item.status === "published";
  const waiting = live && ((item.live_version !== null && item.live_version !== item.version) || saved.pending);
  const pages = all?.filter((c) => !["banner", "email", "block"].includes(c.type)) ?? [];
  const shared = all?.filter((c) => c.type === "block") ?? [];
  const drag = (x: Dragged) => ({ draggable: true, onDragStart: (e: ReactDragEvent) => { dragged.current = x; e.dataTransfer.setData("text/plain", ""); e.dataTransfer.effectAllowed = "copyMove"; } });
  const addHere = (b: Block) => insert(b, selected === null ? doc.blocks.length : selected + 1);
  const status = saved.error ? `Not saved: ${saved.error}` : saved.pending ? "Saving…" : saved.at ? `Saved ${saved.at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "All changes saved";
  const share = () => act(async () => {
    const title = prompt("Name for this shared block", titleOf(block!) || KINDS[block!.kind].label);
    if (!title?.trim()) return;
    const at = selected!;
    const c = await api.post<ContentRow>("/content", { title, type: "block", fields: { blocks: [{ ...block!, audience_id: undefined }] } });
    await api.post(`/content/${c.id}/publish`);
    await reloadAll();
    setBlock(at, { kind: "shared", ref: c.id, ...(block!.audience_id ? { audience_id: block!.audience_id } : {}) });
    toast("Shared. You can now use it on any page.");
  });
  const unshare = () => act(async () => {
    const at = selected!;
    const c = await api.get<Detail>(`/content/${block!.ref}`);
    setBlocks(now.current.blocks.toSpliced(at, 1, ...docOf(c).blocks), at);
  }, "This page now has its own copy");

  return (
    <div className="editor">
      <datalist id="site-pages">{pages.map((p) => <option key={p.id} value={`/p/${p.slug}`}>{p.title}</option>)}</datalist>
      <header className="ed-top">
        <Link className="btn btn-ghost btn-sm" to="/app/content" aria-label="Back to Content">←</Link>
        <div className="ed-name"><b>{doc.title || "Untitled"}</b><span className={`small ${saved.error ? "neg" : "muted"}`} role="status">{canEdit ? status : "You can look, but not change it"}</span></div>
        {saved.conflict && <button className="btn btn-dark btn-sm" onClick={() => void refresh(true)}>Load their version</button>}
        {canEdit && !preview && <><button className="btn btn-ghost btn-sm" disabled={!past.current.length} title="Undo (Ctrl+Z)" onClick={undo}>Undo</button><button className="btn btn-ghost btn-sm" disabled={!future.current.length} title="Redo (Ctrl+Y)" onClick={redo}>Redo</button></>}
        <span className="grow" />
        {canEdit && <div className="seg" role="group" aria-label="Mode"><button aria-pressed={!preview} className={preview ? "" : "on"} onClick={() => look(false, as)}>Edit</button><button aria-pressed={preview} className={preview ? "on" : ""} onClick={() => look(true, as)}>Preview</button></div>}
        <select className="input input-xs" aria-label="Language" value={item.id} onChange={(e) => { const v = e.target.value; void flush().then(async (ok) => { if (!ok) return; if (/^\d+$/.test(v)) return go(`/app/content/${v}/edit`); let made = 0; if (await act(async () => { made = (await api.post<ContentRow>(`/content/${id}/translate`, { language: v })).id; }, "Translated into a draft. Read it before you publish.")) go(`/app/content/${made}/edit`); }); }}>
          <option value={item.id}>{names?.[item.language] ?? item.language}</option>
          {item.translations.map((t) => <option key={t.id} value={t.id}>{names?.[t.language] ?? t.language}</option>)}
          {canEdit && names && item.type !== "block" && <optgroup label="Translate into">{Object.entries(names).filter(([k]) => k !== item.language && !item.translations.some((t) => t.language === k)).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</optgroup>}
        </select>
        <select className="input input-xs" aria-label="See it as" value={as} onChange={(e) => look(preview, e.target.value)}><option value="">{preview ? "All blocks" : "See it as…"}</option><option value="0">Any other visitor</option>{audiences?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <div className="seg" role="group" aria-label="Screen">{(Object.keys(SCREENS) as (keyof typeof SCREENS)[]).map((s) => <button key={s} aria-pressed={screen === s} className={screen === s ? "on" : ""} onClick={() => setScreen(s)}>{SCREENS[s][1]}</button>)}</div>
        <Badge status={waiting ? "paused" : item.status}>{waiting ? "Changes to publish" : undefined}</Badge>
        {canEdit && (
          <div className="ed-pub">
            <button className="btn btn-lime btn-sm" disabled={busy || (live && !waiting)} onClick={() => void server(() => api.post(`/content/${id}/publish`), "Published. Visitors see it now.")}>Publish</button>
            <button className="btn btn-ghost btn-sm" aria-label="More" aria-expanded={menu} onClick={() => setMenu(!menu)}>▾</button>
            {menu && (
              <div className="ed-menu" onClick={() => setMenu(false)}>
                <button onClick={() => void flush().then(() => setDialog("compare"))}>Compare with the live page</button>
                <button onClick={() => setDialog("schedule")}>Publish later…</button>
                <button onClick={() => void flush().then(() => refresh(false)).then(() => setDialog("history"))}>Earlier versions</button>
                {live && item.type !== "block" && <a href={`/p/${item.slug}`} target="_blank" rel="noreferrer">Open the live page</a>}
                {waiting && <button onClick={() => { if (confirm("Go back to the page visitors see now? Your draft stays under Earlier versions.")) void server(() => api.post(`/content/${id}/discard`), "Back to the live page", true); }}>Throw away the changes</button>}
                {live && <button onClick={() => { if (confirm("Take this page offline? Visitors can no longer open it.")) void server(() => api.post(`/content/${id}/unpublish`), "Offline"); }}>Take offline</button>}
              </div>
            )}
          </div>
        )}
      </header>
      {item.publish_at && <div className="ed-note">Goes live {new Date(item.publish_at).toLocaleString()}, with everything changed until then.</div>}
      {item.type === "block" && <div className="ed-note">You are editing a shared block. When you publish, it changes on every page that uses it.</div>}
      <div className="ed-main">
        {canEdit && !preview && (
          <aside className="ed-side" aria-label="Add to the page">
            <div className="seg" role="tablist">{(["blocks", "images", "design", "pages"] as Tab[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t[0]!.toUpperCase() + t.slice(1)}</button>)}</div>
            {tab === "blocks" && (
              <>
                <p className="small muted">Drag a block onto the page, or click to add it.</p>
                <div className="ed-palette">{PALETTE.map((p) => <button key={p.name} type="button" {...drag({ block: p.block })} onClick={() => addHere(p.block)}><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={p.icon} /></svg>{p.name}</button>)}</div>
                {item.type !== "block" && <><h4 className="panel-sec">Shared blocks</h4>
                  <p className="small muted">Change one once, and it changes on every page.</p>
                  {shared.map((c) => <div key={c.id} className="ed-item" {...drag({ block: { kind: "shared", ref: c.id } })}><button type="button" className="grow" onClick={() => addHere({ kind: "shared", ref: c.id })}>{c.title}</button><Link className="small" to={`/app/content/${c.id}/edit`}>Edit</Link></div>)}
                  {!shared.length && <p className="small muted">None yet. Select a block and choose “Share this block”.</p>}</>}
              </>
            )}
            {tab === "images" && <Images drag={drag} onPick={(a) => addHere({ kind: "image", image: a.url, alt: a.alt })} />}
            {tab === "pages" && (
              <>
                <button type="button" className="btn btn-dark btn-sm mt8 mb8" onClick={() => setDialog("new")}><Icon name="plus" size={14} /> New page</button>
                {pages.map((p) => <div key={p.id} className={`ed-item ${p.id === id ? "on" : ""}`}><Link className="grow" to={`/app/content/${p.id}/edit`}>{p.title}{p.language !== "en" && ` (${p.language})`}</Link><Badge status={p.status} /></div>)}
              </>
            )}
            {tab === "design" && savedDesign && (
              <div className="mt8"><DesignPanel design={design ?? savedDesign} dirty={!!design} busy={busy} onChange={setDesign} onReset={() => { setDesign(null); view.current.design = null; draw(); }} onSave={() => void act(async () => { setSavedDesign(await api.put<Design>("/content/design", design)); setDesign(null); }, "Saved for all pages")} /></div>
            )}
          </aside>
        )}
        <div className="ed-stage">
          <iframe key={frameNo} ref={frame} title="The page" style={{ width: SCREENS[screen][0] }} src={`/api/content/${id}/canvas?${new URLSearchParams({ ...(preview ? {} : { edit: "1" }), ...(as ? { as } : {}) }).toString()}`} onLoad={wire} />
        </div>
        {canEdit && !preview && (
          <aside className="ed-side" aria-label="Settings">
            {block && selected !== null ? (
              <>
                <div className="row mb8"><h3 className="grow">{KINDS[block.kind].label}</h3><button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(null)}>Done</button></div>
                {block.kind === "shared" ? <div className="row wrap mb16" style={{ gap: 8 }}><Link className="btn btn-dark btn-sm" to={`/app/content/${block.ref}/edit`}>Edit the shared block</Link><button type="button" className="btn btn-ghost btn-sm" onClick={() => void unshare()}>Use a copy here</button></div>
                  : item.type !== "block" && <button type="button" className="btn btn-ghost btn-sm mb16" onClick={() => void share()}>Share this block</button>}
                <BlockPanel key={selected} block={block} audiences={audiences ?? []} onChange={(b) => { change({ ...now.current, blocks: now.current.blocks.map((x, j) => (j === selected ? b : x)) }, `panel.${selected}`); draw(150); }} />
              </>
            ) : (
              <>
                <h3 className="mb8">{item.type === "block" ? "Shared block" : "Page"}</h3>
                <Field label="Name"><input className="input" aria-label="Name" value={doc.title} onChange={(e) => change({ ...doc, title: e.target.value }, "title")} /></Field>
                {item.type !== "block" && <>
                  <Field label="Address" hint={live ? "Changes right away. Old links stop working." : undefined}><div className="row" style={{ gap: 6 }}><span className="muted small">/p/</span><Slug value={item.slug} onChange={(slug) => void server(() => api.put(`/content/${id}`, { slug, autosave: true, rev: rev.current }), "Address changed")} /></div></Field>
                  <Field label="Short description" hint="Search engines and AI assistants show it."><textarea className="input" aria-label="Short description" rows={3} value={doc.body} onChange={(e) => change({ ...doc, body: e.target.value }, "body")} /></Field>
                </>}
                <h4 className="panel-sec">On this page</h4>
                {doc.blocks.map((b, i) => <div key={i} className="ed-item"><button type="button" className="grow" onClick={() => { setSelected(i); page()?.querySelector(`.blk[data-i="${i}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }}><b className="small">{KINDS[b.kind].label}</b> <span className="small muted">{b.kind === "shared" ? shared.find((c) => c.id === b.ref)?.title : titleOf(b)}</span></button></div>)}
                {!doc.blocks.length && <p className="small muted">Empty. Add a block from the left.</p>}
                <BrandCheckButton text={doc.blocks.flatMap((b) => [b.headline, b.body, ...(b.items ?? []).flatMap((x) => [x.headline, x.body, x.question, x.answer])]).filter((v) => typeof v === "string" && v).join("\n")} />
              </>
            )}
          </aside>
        )}
      </div>
      {picking && <ImagePicker onClose={() => setPicking(null)} onPick={(a) => { setImage(picking.i, picking.at, a); setPicking(null); }} />}
      {dialog === "new" && <NewPage onClose={() => setDialog(null)} />}
      {dialog === "schedule" && (
        <Modal title="Publish later" onClose={() => setDialog(null)} footer={<><button className="btn btn-ghost" onClick={() => setDialog(null)}>Cancel</button><button className="btn btn-dark" disabled={!when || new Date(when) <= new Date()} onClick={() => { setDialog(null); void server(() => api.post(`/content/${id}/publish`, { publish_at: new Date(when).toISOString() }), "Scheduled"); }}>Schedule</button></>}>
          <Field label="Goes live at" hint={live ? "Visitors keep seeing the current page until then." : undefined}><input className="input" type="datetime-local" aria-label="Goes live at" value={when} onChange={(e) => setWhen(e.target.value)} /></Field>
        </Modal>
      )}
      {dialog === "history" && (
        <Modal title="Earlier versions" onClose={() => setDialog(null)}>
          {item.versions.map((v) => <div key={v.id} className="row small" style={{ padding: "8px 0", borderBottom: "1px solid var(--line)" }}><b>Version {v.version}</b><span className="grow">{v.title}</span><span className="muted">{ago(v.created_at)}</span>{v.version === item.live_version ? <span className="badge running">Live</span> : null}{v.version === item.version ? <span className="badge plain">Now</span> : <button className="btn btn-ghost btn-sm" onClick={() => { setDialog(null); void server(() => api.post(`/content/${id}/restore/${v.version}`), `Version ${v.version} is back as a draft`, true); }}>Bring back</button>}</div>)}
        </Modal>
      )}
      {dialog === "compare" && (
        <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && setDialog(null)}>
          <div className="modal ed-compare" role="dialog" aria-modal="true" aria-label="Compare"><div className="modal-head"><h2>Compare</h2><button className="x" onClick={() => setDialog(null)} aria-label="Close">×</button></div>
            <div className="ed-two"><div><b>What visitors see now</b><iframe title="Live page" src={`/api/content/${id}/canvas?live=1`} /></div><div><b>Your draft</b><iframe title="Draft" src={`/api/content/${id}/canvas`} /></div></div>
          </div>
        </div>
      )}
    </div>
  );
}

function Slug({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const clean = v.toLowerCase().trim().replace(/[^a-z0-9-_/]+/g, "-").replace(/^[-/]+|[-/]+$/g, "");
  return <input className="input mono" aria-label="Address" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { setV(clean || value); if (clean && clean !== value) onChange(clean); }} />;
}

function Images({ drag, onPick }: { drag: (x: Dragged) => object; onPick: (a: Asset) => void }) {
  const { data, error, reload } = useFetch<Asset[]>("/assets");
  const [q, setQ] = useState("");
  const images = data?.filter((a) => a.kind === "image" && a.usable && `${a.name} ${a.alt} ${a.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <p className="small muted">Drag an image onto the page. Drop it on another image to replace that one.</p>
      <div className="row mb8"><input className="input" aria-label="Search images" placeholder="Search…" value={q} onChange={(e) => setQ(e.target.value)} /><Upload small accept="image/*" onDone={() => void reload()} /></div>
      {error ? <p className="notice error">{error}</p> : !images ? <Loading /> : <div className="ed-images">{images.map((a) => <button key={a.id} type="button" title={a.name} {...drag({ asset: a })} onClick={() => onPick(a)}><img src={a.url} alt={a.alt || a.name} loading="lazy" draggable={false} /></button>)}</div>}
      {images?.length === 0 && <p className="small muted">{q ? "No image found." : "No images yet. Upload your first one."}</p>}
    </>
  );
}
