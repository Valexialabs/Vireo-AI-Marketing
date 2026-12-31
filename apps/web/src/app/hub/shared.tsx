// Small parts the marketing tools share.
import { useState } from "react";
import type { ReactNode } from "react";
import { Field, Icon, Modal, useSave, useToast } from "../../ui.tsx";

export function CopyButton({ text, label = "Copy", small = true }: { text: string; label?: string; small?: boolean }) {
  const toast = useToast();
  return <button type="button" className={`btn btn-ghost ${small ? "btn-sm" : ""}`} onClick={() => navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Your browser did not allow copying. Select the text instead.", "error"))}>{label}</button>;
}
export function Stars({ value, size = 15 }: { value: number; size?: number }) {
  return <span className="stars" role="img" aria-label={`${value} out of 5 stars`} style={{ fontSize: size }}>{[1, 2, 3, 4, 5].map((i) => <span key={i} className={value >= i - 0.25 ? "on" : ""}>★</span>)}</span>;
}
/** A file from the computer, or a table pasted from a spreadsheet. */
export function FileText({ value, onChange, hint }: { value: string; onChange: (text: string) => void; hint?: ReactNode }) {
  const toast = useToast();
  const [name, setName] = useState("");
  return (
    <Field label="File" hint={hint}>
      <input className="input" type="file" accept=".csv,.tsv,.txt,text/csv" aria-label="Choose a CSV file" onChange={async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        if (f.size > 5 * 1024 * 1024) { toast("This file is larger than 5 MB. Split it and load the parts one by one.", "error"); e.target.value = ""; return; }
        setName(f.name);
        onChange(await f.text());
      }} />
      <textarea className="input mono-input mt8" rows={5} aria-label="Or paste a table" placeholder="Or paste a table from a spreadsheet, with its headings" value={value.length > 20_000 ? `${name || "File"} is ready (${Math.round(value.length / 1024)} KB)` : value} readOnly={value.length > 20_000} onChange={(e) => onChange(e.target.value)} />
    </Field>
  );
}
export function ImportModal({ title, hint, extra, ready = true, onLoad, onClose }: { title: string; hint: ReactNode; extra?: ReactNode; ready?: boolean; onLoad: (text: string) => Promise<unknown>; onClose: () => void }) {
  const { save, busy } = useSave();
  const [text, setText] = useState("");
  return (
    <Modal title={title} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !text.trim() || !ready} onClick={async () => { if (await save(() => onLoad(text))) onClose(); }}>{busy ? "Loading…" : "Load"}</button></>}>
      {extra}
      <FileText value={text} onChange={setText} hint={hint} />
    </Modal>
  );
}
export const WhoWrote = ({ source, note }: { source: "claude" | "offline"; note?: string }) => <p className="small muted" style={{ margin: "8px 0 0" }}><Icon name="sparkle" size={13} /> {source === "claude" ? "Written by Claude. Check it before you use it." : `Made with simple rules, not by Claude. ${note ?? ""}`}</p>;
export const dayTime = (iso: string): string => new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** What to do first on a page that needs a little preparation. It disappears once everything is done. */
export function FirstSteps({ steps }: { steps: { title: string; text: ReactNode; done: boolean; action?: ReactNode }[] }) {
  const now = steps.findIndex((s) => !s.done);
  if (now < 0) return null;
  return (
    <div className="card mb16">
      <div className="card-head"><h3>Get started</h3><span className="muted small right">{steps.filter((s) => s.done).length} of {steps.length} done</span></div>
      <ol className="first-steps">{steps.map((s, i) => <li key={s.title} className={s.done ? "done" : i === now ? "now" : ""}><i aria-hidden="true">{s.done ? <Icon name="check" size={14} /> : i + 1}</i><div className="grow"><b>{s.title}</b>{s.done && <span className="sr-only"> (done)</span>}<div className="small muted">{s.text}</div></div>{!s.done && s.action}</li>)}</ol>
    </div>
  );
}
/** Buttons that show a part of a list, with how many are in it. */
export function Filters<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [value: T, label: string, count: number][]; label: string }) {
  return <div className="chips" role="group" aria-label={label}>{options.map(([v, text, count]) => <button key={v} type="button" className={`chip ${v === value ? "on" : ""}`} aria-pressed={v === value} onClick={() => onChange(v)}>{text} {count.toLocaleString()}</button>)}</div>;
}
