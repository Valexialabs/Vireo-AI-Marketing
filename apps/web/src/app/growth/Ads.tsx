// Image ads: pictures of every ad, and an editor where each part can be moved and changed.
import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import type { Ad, Layer } from "@vireo/ai/apps/types";
import { Field, Icon, Modal, useSave } from "../../ui.tsx";
import { useAuth } from "../AuthGate.tsx";
import { ImagePicker } from "../Assets.tsx";
import { SIZES, drawAd } from "./draw.ts";
import { download, fileName, loadImage, saveToAssets } from "./files.ts";

const cache = new Map<string, HTMLImageElement>();
/** The pictures an ad needs. The number changes when one has loaded. */
function useImages(ads: Ad[]): number {
  const [n, setN] = useState(0);
  const srcs = [...new Set(ads.flatMap((a) => a.layers.map((l) => l.src).filter(Boolean)))].join("\n");
  useEffect(() => {
    let live = true;
    void Promise.all([document.fonts.load('700 40px "Space Grotesk"').catch(() => []), ...srcs.split("\n").filter((s) => s && !cache.has(s)).map(async (s) => { const i = await loadImage(s); if (i) cache.set(s, i); })]).then(() => { if (live) setN((x) => x + 1); });
    return () => { live = false; };
  }, [srcs]);
  return n;
}
function AdCanvas({ ad, scale, ready }: { ad: Ad; scale: number; ready: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) drawAd(ref.current, ad, cache, scale); }, [ad, scale, ready]);
  return <canvas ref={ref} role="img" aria-label={`${ad.name}: ${ad.layers.filter((l) => l.kind === "text").map((l) => l.text).join(". ")}`} />;
}
const png = (ad: Ad): Promise<Blob> => new Promise((resolve, reject) => {
  const c = document.createElement("canvas");
  drawAd(c, ad, cache);
  c.toBlob((b) => (b ? resolve(b) : reject(new Error("The picture could not be made"))), "image/png");
});
const WHAT: Record<Layer["kind"], string> = { text: "Text", image: "Picture", shape: "Shape" };

export function Ads({ items, onSave }: { items: Ad[]; onSave: (items: Ad[]) => Promise<boolean> }) {
  const [open, setOpen] = useState<number | null>(null);
  const ready = useImages(items);
  return (
    <>
      <div className="ad-grid">
        {items.map((a, i) => (
          <div key={a.id} className="ad-card">
            <button type="button" className="ad-pic" onClick={() => setOpen(i)} aria-label={`Open ${a.name}`}><AdCanvas ad={a} scale={0.4} ready={ready} /></button>
            <b>{a.name}</b>
            <p className="small muted">{a.angle}</p>
            <div className="row"><button className="btn btn-ghost btn-sm" onClick={() => setOpen(i)}><span className="edit-word">Edit</span></button><button className="btn btn-ghost btn-sm" onClick={() => void png(a).then((b) => download(`${fileName(a.name)}.png`, b))}><Icon name="download" size={15} /> PNG</button></div>
          </div>
        ))}
      </div>
      {open !== null && items[open] && <Editor ad={items[open]} onClose={() => setOpen(null)} onSave={(ad) => onSave(items.map((x, i) => (i === open ? ad : x)))} />}
    </>
  );
}

function Editor({ ad: start, onClose, onSave }: { ad: Ad; onClose: () => void; onSave: (ad: Ad) => Promise<boolean> }) {
  const { can } = useAuth();
  const { save, busy } = useSave();
  const [ad, setAd] = useState(start);
  const [sel, setSel] = useState<string | null>("headline");
  const [picking, setPicking] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: string; mode: "move" | "size"; x: number; y: number; from: Layer } | null>(null);
  const ready = useImages([ad]);
  const [W, H] = SIZES[ad.format];
  const layer = ad.layers.find((l) => l.id === sel);
  const change = (id: string, c: Partial<Layer>) => setAd((a) => ({ ...a, layers: a.layers.map((l) => (l.id === id ? { ...l, ...c } : l)) }));
  const add = (l: Partial<Layer>) => {
    const id = `l${Date.now()}`;
    setAd((a) => ({ ...a, layers: [...a.layers, { id, kind: "text", x: 10, y: 40, w: 50, h: 12, text: "", size: 5, bold: true, color: "#ffffff", src: "", ...l }] }));
    setSel(id);
  };
  const down = (e: PointerEvent, l: Layer, mode: "move" | "size") => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setSel(l.id);
    drag.current = { id: l.id, mode, x: e.clientX, y: e.clientY, from: l };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    const r = stage.current?.getBoundingClientRect();
    if (!d || !r) return;
    const [dx, dy] = [((e.clientX - d.x) / r.width) * 100, ((e.clientY - d.y) / r.height) * 100];
    const near = (v: number): number => Math.round(v * 2) / 2;
    change(d.id, d.mode === "move" ? { x: near(d.from.x + dx), y: near(d.from.y + dy) } : { w: Math.max(3, near(d.from.w + dx)), h: Math.max(2, near(d.from.h + dy)) });
  };
  const order = (by: 1 | -1) => setAd((a) => {
    const i = a.layers.findIndex((l) => l.id === sel);
    const to = i + by;
    if (i < 0 || to < 0 || to >= a.layers.length) return a;
    const layers = [...a.layers];
    [layers[i], layers[to]] = [layers[to]!, layers[i]!];
    return { ...a, layers };
  });
  const dirty = JSON.stringify(ad) !== JSON.stringify(start);
  const close = () => { if (!dirty || confirm("Close without saving your changes?")) onClose(); };
  return (
    <Modal wide title={ad.name} onClose={close} footer={
      <>
        <button className="btn btn-ghost" onClick={() => void png(ad).then((b) => download(`${fileName(ad.name)}.png`, b))}><Icon name="download" /> Download PNG</button>
        {can("assets", "edit") && <button className="btn btn-ghost" disabled={busy} onClick={() => void save(async () => saveToAssets(`${ad.name}.png`, await png(ad)), "Saved to Assets")}>Save to Assets</button>}
        <button className="needs-edit btn btn-dark" disabled={!dirty} onClick={() => void onSave(ad).then((ok) => ok && onClose())}>Save changes</button>
      </>
    }>
      <div className="ad-editor">
        <div ref={stage} className="ad-stage" style={{ aspectRatio: `${W} / ${H}`, maxWidth: ad.format === "story" ? 300 : ad.format === "portrait" ? 420 : 520 }} onPointerMove={move} onPointerUp={() => { drag.current = null; }} onPointerDown={() => setSel(null)}>
          <AdCanvas ad={ad} scale={0.6} ready={ready} />
          {ad.layers.map((l) => (
            <div key={l.id} className={`ad-layer ${sel === l.id ? "on" : ""}`} style={{ left: `${l.x}%`, top: `${l.y}%`, width: `${l.w}%`, height: `${l.h}%` }} onPointerDown={(e) => down(e, l, "move")}>
              {sel === l.id && <span className="ad-size" onPointerDown={(e) => down(e, l, "size")} />}
            </div>
          ))}
        </div>
        <div className="needs-edit">
          <div className="row wrap mb16">
            <button className="btn btn-ghost btn-sm" onClick={() => add({ text: "New text" })}><Icon name="plus" size={15} /> Text</button>
            {can("assets") && <button className="btn btn-ghost btn-sm" onClick={() => setPicking(true)}><Icon name="image" size={15} /> Picture</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => add({ kind: "shape", color: "#abff44" })}>Shape</button>
            <label className="row small">Background <input type="color" aria-label="Background colour" value={ad.bg} onChange={(e) => setAd({ ...ad, bg: e.target.value })} /></label>
          </div>
          <div className="layer-list">{[...ad.layers].reverse().map((l) => <button key={l.id} type="button" className={sel === l.id ? "on" : ""} onClick={() => setSel(l.id)}>{l.kind === "text" ? l.text || "Empty text" : WHAT[l.kind]}</button>)}</div>
          {layer ? (
            <div className="mt16">
              {layer.kind === "text" && <>
                <Field label="Text"><textarea className="input" aria-label="Text" value={layer.text} onChange={(e) => change(layer.id, { text: e.target.value })} /></Field>
                <Field label="Size" hint="Long text shrinks to fit its box."><input type="range" aria-label="Text size" min={2} max={16} step={0.2} value={layer.size} onChange={(e) => change(layer.id, { size: Number(e.target.value) })} /></Field>
              </>}
              <div className="row wrap">
                {layer.kind !== "image" && <label className="row small">Colour <input type="color" aria-label="Colour" value={layer.color} onChange={(e) => change(layer.id, { color: e.target.value })} /></label>}
                {layer.kind === "text" && <label className="row small"><input type="checkbox" checked={layer.bold} onChange={(e) => change(layer.id, { bold: e.target.checked })} /> Bold</label>}
                <button className="btn btn-ghost btn-sm" onClick={() => order(1)}>Forward</button>
                <button className="btn btn-ghost btn-sm" onClick={() => order(-1)}>Back</button>
                <button className="btn btn-danger btn-sm" onClick={() => { setAd({ ...ad, layers: ad.layers.filter((l) => l.id !== sel) }); setSel(null); }}>Remove</button>
              </div>
            </div>
          ) : <p className="muted small mt16">Click a part of the ad to change it. Drag to move it, or drag its corner to resize.</p>}
        </div>
      </div>
      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { add({ kind: "image", src: a.url, w: 40, h: 40, y: 10 }); setPicking(false); }} />}
    </Modal>
  );
}
