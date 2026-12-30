// Page edits without code: change text, colours, images and links on a live page.
// "Pick on the page" opens the website; the Vireo SDK on it reports what was clicked.
import { useEffect, useRef, useState } from "react";
import { Field, Icon, useToast } from "../ui.tsx";
import type { PageChange } from "../types.ts";

const KINDS: { id: PageChange["kind"]; label: string; hint: string }[] = [
  { id: "text", label: "Change text", hint: "New text" },
  { id: "color", label: "Text colour", hint: "#145238" },
  { id: "background", label: "Background colour", hint: "#abff44" },
  { id: "image", label: "Swap image", hint: "https://… or /…" },
  { id: "link", label: "Change link", hint: "https://… or /…" },
  { id: "hide", label: "Hide", hint: "" },
];
const SITE = "vireo.site";

interface Picked {
  type: string;
  selector?: string;
  tag?: string;
  text?: string;
  simple?: boolean;
  href?: string | null;
  src?: string | null;
}

const CARD = { headline: "Subscribe for more news", body: "", button: "Sign me up", url: "/", side: "right", after: "30", background: "#ffffff", color: "#12241c", button_color: "#145238" };
type Card = typeof CARD;
const cardOf = (c: PageChange): Card => { try { return { ...CARD, ...JSON.parse(c.value) }; } catch { return CARD; } };

/** The settings of a card that slides in over the page. */
function CardEdit({ change, onChange, onRemove }: { change: PageChange; onChange: (value: string) => void; onRemove: () => void }) {
  const c = cardOf(change);
  const field = (k: keyof Card, label: string, type = "text") => <Field label={label}><input className="input" type={type} aria-label={`Card: ${label}`} value={c[k]} onChange={(e) => onChange(JSON.stringify({ ...c, [k]: e.target.value }))} /></Field>;
  return (
    <div className="inset mb8" style={{ padding: 14 }}>
      <div className="row"><b className="grow">Slide-in card</b><button type="button" className="btn btn-ghost btn-sm" aria-label="Remove this card" onClick={onRemove}><Icon name="trash" size={15} /></button></div>
      <div className="grid g2">{field("headline", "Headline")}{field("body", "Text")}{field("button", "Button")}{field("url", "Button opens")}</div>
      <div className="grid g2">
        <Field label="Slides in from"><select className="input" aria-label="Slides in from" value={c.side} onChange={(e) => onChange(JSON.stringify({ ...c, side: e.target.value }))}><option value="right">The right</option><option value="left">The left</option></select></Field>
        {field("after", "After scrolling down (%)", "number")}
      </div>
      <div className="grid g3">{field("background", "Card", "color")}{field("color", "Text colour", "color")}{field("button_color", "Button colour", "color")}</div>
      <p className="small muted" style={{ marginBottom: 0 }}>Clicks on the button count as <code>card_click</code>. Use it as the goal of this test.</p>
    </div>
  );
}

export default function PageEdits({ changes, onChange, page }: { changes: PageChange[]; onChange: (c: PageChange[]) => void; page: string }) {
  const toast = useToast();
  const [site, setSite] = useState(() => localStorage.getItem(SITE) ?? window.location.origin);
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  const popup = useRef<{ win: Window; origin: string } | null>(null);
  // The message listener outlives a render, so it reads the latest values from here.
  const now = useRef({ changes, onChange });
  now.current = { changes, onChange };

  useEffect(() => {
    const listen = (e: MessageEvent<Picked>) => {
      const p = popup.current;
      if (!p || e.source !== p.win || e.origin !== p.origin) return;
      if (e.data?.type === "vireo:ready") {
        setOpen(true);
        p.win.postMessage({ type: "vireo:preview", changes: now.current.changes }, p.origin);
      } else if (e.data?.type === "vireo:picked" && e.data.selector) {
        const d = e.data;
        const edit: PageChange = d.tag === "img" ? { selector: d.selector!, kind: "image", value: d.src ?? "" } : d.simple ? { selector: d.selector!, kind: "text", value: d.text ?? "" } : { selector: d.selector!, kind: "background", value: "" };
        now.current.onChange([...now.current.changes, edit]);
        window.focus();
      }
    };
    window.addEventListener("message", listen);
    return () => {
      window.removeEventListener("message", listen);
      popup.current?.win.close();
    };
  }, []);
  useEffect(() => {
    const p = popup.current;
    if (open && p && !p.win.closed) p.win.postMessage({ type: "vireo:preview", changes: changes.filter((c) => c.kind === "hide" || c.value) }, p.origin);
  }, [changes, open]);

  function start() {
    try {
      const url = new URL(page.replace(/\*$/, "") || "/", site);
      localStorage.setItem(SITE, site);
      url.hash = "vireo-edit";
      const win = window.open(url.toString(), "vireo-edit", "width=1200,height=850");
      if (!win) return toast("Your browser blocked the window. Allow pop-ups for this page.", "error");
      popup.current = { win, origin: url.origin };
      setOpen(false);
      setAsking(false);
    } catch {
      toast("Enter the address of your website, for example https://www.example.com", "error");
    }
  }
  const set = (i: number, patch: Partial<PageChange>) => onChange(changes.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  return (
    <div>
      {changes.map((c, i) => {
        if (c.kind === "card") return <CardEdit key={i} change={c} onChange={(value) => set(i, { value })} onRemove={() => onChange(changes.filter((_, j) => j !== i))} />;
        const kind = KINDS.find((k) => k.id === c.kind)!;
        return (
          <div key={i} className="edit-row">
            <input className="input mono" aria-label="Element" title={c.selector} value={c.selector} placeholder="#hero-title" onChange={(e) => set(i, { selector: e.target.value })} />
            <select className="input" aria-label="What to change" value={c.kind} onChange={(e) => set(i, { kind: e.target.value as PageChange["kind"] })}>{KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</select>
            <input className="input" aria-label="New value" value={c.value} placeholder={kind.hint} disabled={c.kind === "hide"} onChange={(e) => set(i, { value: e.target.value })} />
            <button type="button" className="btn btn-ghost btn-sm" title="Remove this edit" aria-label="Remove this edit" onClick={() => onChange(changes.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button>
          </div>
        );
      })}
      <div className="row wrap">
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAsking(!asking)}><Icon name="target" size={15} /> Pick on the page</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...changes, { selector: "", kind: "text", value: "" }])}><Icon name="plus" size={15} /> Add by hand</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => onChange([...changes, { selector: "body", kind: "card", value: JSON.stringify(CARD) }])}><Icon name="plus" size={15} /> Slide-in card</button>
        {open && <span className="small muted">Click anything in the other window. Your edits show there right away.</span>}
      </div>
      {asking && (
        <div className="mt8">
          <Field label="Your website" hint={`Opens ${page || "/"} on this site. The Vireo SDK must be installed on it. To try it on the sample store, use page address /showcase*.`}>
            <div className="row"><input className="input" aria-label="Your website" value={site} onChange={(e) => setSite(e.target.value)} /><button type="button" className="btn btn-dark btn-sm" onClick={start}>Open</button></div>
          </Field>
        </div>
      )}
    </div>
  );
}
