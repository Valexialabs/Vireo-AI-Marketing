// The panels beside the page: settings of a block, and the design of the whole site.
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, errMsg } from "../../api.ts";
import { Field, Icon, Spinner, useFetch, useToast } from "../../ui.tsx";
import type { Ai, AudienceRow, Block, CollectionRow, CopyVariation, Design } from "../../types.ts";
import { ImagePicker } from "../Assets.tsx";
import { KINDS, swatches } from "./model.ts";
import type { FieldKind } from "./model.ts";

/** An address: saved when you leave the box, so a half-typed one is never used. */
export function LinkInput({ value, label, onChange, hint = "https://… or /page", list }: { value: string; label: string; onChange: (v: string) => void; hint?: string; list?: string }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const wrong = !!v && !/^(https?:\/\/\S+|\/(?![/\\])\S*|#[\w-]*)$/i.test(v);
  const commit = () => { if (!wrong && v !== value) onChange(v); };
  return (
    <>
      <input className="input" aria-label={label} aria-invalid={wrong} list={list} placeholder={hint} value={v} onChange={(e) => setV(e.target.value.trim())} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
      {wrong && <span className="hint neg">Start with https:// or /</span>}
    </>
  );
}

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, ReactNode][]; onChange: (v: string) => void }) {
  return (
    <div className="field"><label>{label}</label>
      <div className="seg" role="group" aria-label={label}>{options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} className={value === id ? "on" : ""} onClick={() => onChange(id)}>{text}</button>)}</div>
    </div>
  );
}

function ImageField({ src, alt, onChange }: { src: string; alt: string; onChange: (image: string, alt: string) => void }) {
  const [picking, setPicking] = useState(false);
  return (
    <>
      <Field label="Image">
        <div className="row wrap" style={{ gap: 8 }}>{src && <img className="product-thumb" src={src} alt="" />}<button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(true)}><Icon name="image" size={15} /> {src ? "Change" : "Pick an image"}</button>{src && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange("", "")}>Remove</button>}</div>
      </Field>
      {src && <Field label="What the image shows" hint="For people who can't see it, and for search engines."><input className="input" aria-label="What the image shows" value={alt} onChange={(e) => onChange(src, e.target.value)} /></Field>}
      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { onChange(a.url, a.alt); setPicking(false); }} />}
    </>
  );
}

function TextField({ kind, label, value, onChange }: { kind: FieldKind; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      {kind === "text" ? <textarea className="input" aria-label={label} rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
        : kind === "line" ? <input className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} />
        : <LinkInput label={label} value={value} onChange={onChange} list={kind === "link" ? "site-pages" : undefined} hint={kind === "video" ? "YouTube or Vimeo address" : undefined} />}
    </Field>
  );
}

/** Other ways to say a headline. */
function Ideas({ text, onPick }: { text: string; onPick: (t: string) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [list, setList] = useState<CopyVariation[]>([]);
  async function ask() {
    setBusy(true);
    try {
      setList((await api.post<Ai & { variations: CopyVariation[] }>("/ai/copy", { text, count: 4, tone: "confident" })).variations);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mb16">
      <button type="button" className="btn btn-ghost btn-sm" disabled={busy || !text.trim()} onClick={() => void ask()}>{busy ? <Spinner /> : <Icon name="sparkle" size={14} />} Suggest headlines</button>
      {list.length > 0 && <div className="chips mt8">{list.map((s, i) => <button key={i} type="button" className="chip" title={s.angle} onClick={() => onPick(s.text)}>{s.text}</button>)}</div>}
    </div>
  );
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");
export function BlockPanel({ block: b, audiences, onChange }: { block: Block; audiences: AudienceRow[]; onChange: (b: Block) => void }) {
  const kind = KINDS[b.kind];
  const style = b.style ?? {};
  const look = (k: keyof NonNullable<Block["style"]>, v: string) => onChange({ ...b, style: { ...style, [k]: v } });
  const items = b.items ?? [];
  const setItem = (n: number, patch: Record<string, string>) => onChange({ ...b, items: items.map((x, i) => (i === n ? { ...x, ...patch } : x)) });
  const moveItem = (n: number) => { const next = [...items]; next.splice(n - 1, 0, ...next.splice(n, 1)); onChange({ ...b, items: next }); };
  return (
    <>
      {kind.fields.map(([key, label, type]) => <TextField key={key} kind={type} label={label} value={str(b[key])} onChange={(v) => onChange({ ...b, [key]: v })} />)}
      {kind.fields.some(([k]) => k === "headline") && <Ideas text={str(b.headline)} onPick={(v) => onChange({ ...b, headline: v })} />}
      {kind.image && <ImageField src={str(b.image)} alt={str(b.alt)} onChange={(image, alt) => onChange({ ...b, image, alt })} />}
      {b.kind === "products" && <Field label="Show"><select className="input" aria-label="Show" value={str(b.algorithm) || "popular"} onChange={(e) => onChange({ ...b, algorithm: e.target.value })}><option value="popular">Best sellers</option><option value="trending">Rising now</option><Collections /></select></Field>}
      {kind.items && (
        <>
          {items.map((x, n) => (
            <details key={n} className="inset"><summary><b className="small">{x.headline || x.question || `${kind.items!.one} ${n + 1}`}</b></summary>
              <div className="mt8">
                {kind.items!.fields.map(([key, label, type]) => <TextField key={key} kind={type} label={label} value={x[key] ?? ""} onChange={(v) => setItem(n, { [key]: v })} />)}
                {kind.items!.image && <ImageField src={x.image ?? ""} alt={x.alt ?? ""} onChange={(image, alt) => setItem(n, { image, alt })} />}
                <div className="row"><button type="button" className="btn btn-ghost btn-sm" disabled={n === 0} onClick={() => moveItem(n)}>Move up</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ ...b, items: items.filter((_, i) => i !== n) })}>Remove</button></div>
              </div>
            </details>
          ))}
          <button type="button" className="btn btn-ghost btn-sm mb16" onClick={() => onChange({ ...b, items: [...items, { ...kind.items!.blank }] })}><Icon name="plus" size={14} /> {kind.items.one}</button>
        </>
      )}
      <h4 className="panel-sec">Look</h4>
      {b.kind === "hero" && <Choice label="Layout" value={style.layout ?? "side"} onChange={(v) => look("layout", v)} options={[["side", "Image right"], ["side-left", "Image left"], ["cover", "Behind text"], ["stacked", "Below"]]} />}
      {b.kind === "cards" && <Choice label="Columns" value={style.cols ?? "3"} onChange={(v) => look("cols", v)} options={[["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]]} />}
      <Choice label="Background" value={style.bg ?? "none"} onChange={(v) => look("bg", v)} options={swatches} />
      {style.bg === "custom" && <Field label="Background colour"><input type="color" className="color" aria-label="Background colour" value={style.color ?? "#ffffff"} onChange={(e) => look("color", e.target.value)} /></Field>}
      <Choice label="Text position" value={style.align ?? "left"} onChange={(v) => look("align", v)} options={[["left", "Left"], ["center", "Middle"], ["right", "Right"]]} />
      <Choice label="Space around" value={style.space ?? "normal"} onChange={(v) => look("space", v)} options={[["small", "Less"], ["normal", "Normal"], ["large", "More"]]} />
      <Choice label="Width" value={style.width ?? "normal"} onChange={(v) => look("width", v)} options={[["narrow", "Narrow"], ["normal", "Normal"], ["full", "Full"]]} />
      <h4 className="panel-sec">Who sees it</h4>
      <Field label="Visitors" hint="Only visitors in this audience get the block."><select className="input" aria-label="Visitors" value={b.audience_id ?? ""} onChange={(e) => onChange({ ...b, audience_id: Number(e.target.value) || undefined })}><option value="">Everyone</option>{audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <Choice label="Screens" value={style.hide ?? ""} onChange={(v) => look("hide", v)} options={[["", "All"], ["phone", "Not on phones"], ["computer", "Phones only"]]} />
    </>
  );
}

export function DesignPanel({ design: d, onChange, onSave, onReset, dirty, busy }: { design: Design; onChange: (d: Design) => void; onSave: () => void; onReset: () => void; dirty: boolean; busy: boolean }) {
  const [logo, setLogo] = useState(false);
  const color = (key: "brand" | "background" | "text", label: string) => <label className="color-row"><input type="color" className="color" value={d[key]} onChange={(e) => onChange({ ...d, [key]: e.target.value })} /> {label}</label>;
  const setMenu = (i: number, patch: Partial<Design["menu"][number]>) => onChange({ ...d, menu: d.menu.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  return (
    <>
      <p className="small muted mt0">This changes every page on your site. You see it here first; visitors see it after you save.</p>
      <div className="field"><label>Colours</label>{color("brand", "Brand (buttons)")}{color("background", "Page background")}{color("text", "Text")}</div>
      <Field label="Font"><select className="input" aria-label="Font" value={d.font} onChange={(e) => onChange({ ...d, font: e.target.value as Design["font"] })}><option value="modern">Modern</option><option value="classic">Classic</option><option value="friendly">Friendly</option><option value="technical">Technical</option></select></Field>
      <Choice label="Corners" value={d.corners === 0 ? "0" : d.corners > 16 ? "28" : "12"} onChange={(v) => onChange({ ...d, corners: Number(v) })} options={[["0", "Square"], ["12", "Soft"], ["28", "Round"]]} />
      <h4 className="panel-sec">Top of the page</h4>
      <Field label="Site name"><input className="input" aria-label="Site name" value={d.name} onChange={(e) => onChange({ ...d, name: e.target.value })} /></Field>
      <Field label="Logo"><div className="row wrap" style={{ gap: 8 }}>{d.logo && <img src={d.logo} alt="" style={{ height: 32 }} />}<button type="button" className="btn btn-ghost btn-sm" onClick={() => setLogo(true)}>{d.logo ? "Change" : "Pick a logo"}</button>{d.logo && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange({ ...d, logo: "" })}>Remove</button>}</div></Field>
      <div className="field"><label>Menu</label>
        {d.menu.map((m, i) => <div key={i} className="inset"><input className="input mb8" aria-label={`Menu item ${i + 1}`} placeholder="Name" value={m.label} onChange={(e) => setMenu(i, { label: e.target.value })} /><LinkInput label={`Menu item ${i + 1} opens`} list="site-pages" value={m.url} onChange={(url) => setMenu(i, { url })} /><button type="button" className="btn btn-ghost btn-sm mt8" onClick={() => onChange({ ...d, menu: d.menu.filter((_, j) => j !== i) })}>Remove</button></div>)}
        <button type="button" className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} onClick={() => onChange({ ...d, menu: [...d.menu, { label: "New link", url: "/" }] })}><Icon name="plus" size={14} /> Menu item</button>
      </div>
      <Field label="Text at the bottom"><textarea className="input" aria-label="Text at the bottom" rows={2} value={d.footer} onChange={(e) => onChange({ ...d, footer: e.target.value })} /></Field>
      <div className="row needs-edit"><button type="button" className="btn btn-dark btn-sm" disabled={!dirty || busy} onClick={onSave}>Save for all pages</button>{dirty && <button type="button" className="btn btn-ghost btn-sm" onClick={onReset}>Cancel</button>}</div>
      {logo && <ImagePicker onClose={() => setLogo(false)} onPick={(a) => { onChange({ ...d, logo: a.url }); setLogo(false); }} />}
    </>
  );
}

/** Products picked by hand under Product Opportunities. */
function Collections() {
  const { data } = useFetch<CollectionRow[]>("/collections");
  return <>{data?.map((c) => <option key={c.id} value={`collection:${c.id}`}>Collection: {c.name}</option>)}</>;
}
