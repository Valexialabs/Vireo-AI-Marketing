import { useState } from "react";
import { Link } from "react-router-dom";
import { api, ago, errMsg } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, useFetch, useToast } from "../ui.tsx";
import type { PlanDetail, PlanItem, PlanNoteRow, PlanStage } from "../types.ts";
import { ImagePicker } from "./Assets.tsx";
import { BrandCheckButton } from "./ContentTools.tsx";
import { useAuth } from "./AuthGate.tsx";

const STAGES: [PlanStage, string][] = [["idea", "Ideas"], ["writing", "Writing"], ["review", "In review"], ["approved", "Approved"], ["published", "Published"]];
const NOTE: Record<PlanNoteRow["kind"], string> = { comment: "commented", submitted: "asked for a review", approved: "approved it", changes: "asked for changes", sent: "sent it to the CMS" };
const today = (): string => new Date().toLocaleDateString("sv");
const niceDate = (d: string): string => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
const isLate = (i: PlanItem): boolean => !!i.due_date && i.due_date < today() && i.stage !== "published";

type Draft = Pick<PlanItem, "title" | "campaign" | "type" | "channel" | "owner" | "brief" | "headline" | "body" | "asset_id" | "image"> & { due_date: string };
const draftOf = (i: PlanDetail | null): Draft => ({ title: i?.title ?? "", campaign: i?.campaign ?? "", type: i?.type ?? "page", channel: i?.channel ?? "Website", owner: i?.owner ?? "", due_date: i?.due_date ?? "", brief: i?.brief ?? "", headline: i?.headline ?? "", body: i?.body ?? "", asset_id: i?.asset_id ?? null, image: i?.image ?? null });

function Editor({ item, campaigns, onClose, onChanged }: { item: PlanDetail | null; campaigns: string[]; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { can } = useAuth();
  const [saved, setSaved] = useState(item);
  const [d, setD] = useState(() => draftOf(item));
  const [note, setNote] = useState("");
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const dirty = JSON.stringify(d) !== JSON.stringify(draftOf(saved));
  const locked = !!saved?.content_id;
  const stage = saved?.stage ?? "idea";

  const act = async (fn: () => Promise<PlanDetail>, done: string) => {
    setBusy(true);
    try {
      const next = await fn();
      setSaved(next);
      setD(draftOf(next));
      setNote("");
      toast(done);
      onChanged();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const store = (): Promise<PlanDetail> => {
    const { image, ...body } = d;
    return saved ? api.put<PlanDetail>(`/plan/${saved.id}`, body) : api.post<PlanDetail>("/plan", body);
  };
  /** Save open edits first, so a review always covers what is on screen. */
  const step = (path: string, body: unknown, done: string) => act(async () => {
    let id = saved?.id;
    if (dirty || !id) {
      // Keep the saved item even if the next call fails, so a retry never makes a second one.
      const kept = await store();
      setSaved(kept);
      setD(draftOf(kept));
      id = kept.id;
    }
    return api.post<PlanDetail>(`/plan/${id}/${path}`, body);
  }, done);

  return (
    <Modal wide title={saved ? saved.title : "New plan item"} onClose={() => { if (picking) return; if (!dirty || confirm("Close without saving your changes?")) onClose(); }} footer={
      <>
        {saved && <button className="needs-edit btn btn-danger" style={{ marginRight: "auto" }} disabled={busy} onClick={async () => { if (confirm(`Remove "${saved.title}" from the plan?${locked ? " The CMS item stays." : ""}`)) { try { await api.del(`/plan/${saved.id}`); onChanged(); onClose(); } catch (e) { toast(errMsg(e), "error"); } } }}>Remove</button>}
        <button className="needs-edit btn btn-ghost" disabled={busy || !dirty || !d.title.trim()} onClick={() => void act(store, "Saved")}>Save</button>
        {(stage === "idea" || stage === "writing") && <button className="needs-edit btn btn-dark" disabled={busy || !d.title.trim()} onClick={() => void step("submit", {}, "Sent for review")}>Ask for review</button>}
        {stage === "approved" && !locked && can("content", "edit") && <button className="needs-edit btn btn-dark" disabled={busy || dirty} title={dirty ? "Save first" : undefined} onClick={() => void step("send", {}, "Draft created in the CMS")}>Send to CMS</button>}
        {locked && <Link className="btn btn-dark" to="/app/content">Open in Content</Link>}
      </>
    }>
      {saved && <div className="row mb16"><Badge status={stage === "approved" || stage === "published" ? "on" : stage === "review" ? "paused" : "draft"}>{STAGES.find(([s]) => s === stage)?.[1]}</Badge>{locked && stage !== "published" && <span className="small muted">In the CMS as a draft. It moves to Published when you publish it there.</span>}{stage === "approved" && !locked && <span className="small muted">Changing the text means it needs approval again.</span>}</div>}
      <div className="grid g2">
        <Field label="Title"><input className="input" aria-label="Title" autoFocus={!saved} value={d.title} onChange={(e) => set("title", e.target.value)} /></Field>
        <Field label="Campaign"><input className="input" aria-label="Campaign" list="campaigns" value={d.campaign} onChange={(e) => set("campaign", e.target.value)} /><datalist id="campaigns">{campaigns.map((c) => <option key={c} value={c} />)}</datalist></Field>
      </div>
      <div className="grid g4">
        <Field label="Type"><select className="input" aria-label="Type" disabled={locked} value={d.type} onChange={(e) => set("type", e.target.value)}>{["page", "banner", "article", "product", "email"].map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Channel"><input className="input" aria-label="Channel" value={d.channel} onChange={(e) => set("channel", e.target.value)} /></Field>
        <Field label="Owner"><input className="input" aria-label="Owner" value={d.owner} onChange={(e) => set("owner", e.target.value)} /></Field>
        <Field label="Due date"><input className="input" aria-label="Due date" type="date" value={d.due_date} onChange={(e) => set("due_date", e.target.value)} /></Field>
      </div>
      <Field label="Brief" hint="Who it is for, what it should say, and the one action it asks for."><textarea className="input" aria-label="Brief" rows={2} value={d.brief} onChange={(e) => set("brief", e.target.value)} /></Field>
      <Field label="Headline"><input className="input" aria-label="Headline" disabled={locked} value={d.headline} onChange={(e) => set("headline", e.target.value)} /></Field>
      <Field label="Text"><textarea className="input" aria-label="Text" rows={5} disabled={locked} value={d.body} onChange={(e) => set("body", e.target.value)} /></Field>
      {can("content", "edit") && <div className="mb16"><BrandCheckButton text={`${d.headline}\n${d.body}`} /></div>}
      <div className="row">
        {d.image && <img src={d.image.url} alt={d.image.alt} style={{ width: 120, borderRadius: 10 }} />}
        {!locked && <button type="button" className="needs-edit btn btn-ghost btn-sm" onClick={() => setPicking(true)}><Icon name="image" size={15} /> {d.image ? "Change image" : "Add an image"}</button>}
        {!locked && d.image && <button type="button" className="needs-edit btn btn-ghost btn-sm" onClick={() => setD({ ...d, image: null, asset_id: null })}>Remove image</button>}
      </div>

      {saved && (
        <div className="mt24">
          <h3 className="mb8">{stage === "review" ? "Your decision" : "Comments"}</h3>
          <textarea className="input needs-edit" aria-label="Comment" rows={2} placeholder={stage === "review" ? "What should change? (optional when you approve)" : "Write a comment"} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="needs-edit row mt8">
            {stage === "review" && <button className="btn btn-lime btn-sm" disabled={busy || dirty} title={dirty ? "Save first" : undefined} onClick={() => void step("decision", { decision: "approve", note }, "Approved")}><Icon name="check" size={15} /> Approve</button>}
            {stage === "review" && <button className="btn btn-ghost btn-sm" disabled={busy || dirty || !note.trim()} onClick={() => void step("decision", { decision: "changes", note }, "Sent back to writing")}>Ask for changes</button>}
            <button className="btn btn-ghost btn-sm" disabled={busy || dirty || !note.trim()} onClick={() => void step("notes", { text: note }, "Comment added")}>Comment</button>
          </div>
          {saved.notes.map((n) => <div key={n.id} className="plan-note"><b>{n.actor ?? "Someone"}</b> {NOTE[n.kind]} <span className="small muted">{ago(n.created_at)}</span>{n.text && <div>{n.text}</div>}</div>)}
        </div>
      )}
      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { setD({ ...d, asset_id: a.id, image: { url: a.url, alt: a.alt } }); setPicking(false); }} />}
    </Modal>
  );
}

function Calendar({ items, onOpen }: { items: PlanItem[]; onOpen: (i: PlanItem) => void }) {
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const move = (n: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const lead = (month.getDay() + 6) % 7; // weeks start on Monday
  const total = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const undated = items.filter((i) => !i.due_date).length;
  return (
    <div className="card">
      <div className="card-head">
        <h3>{month.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3>
        <div className="row right"><button className="btn btn-ghost btn-sm" onClick={() => move(-1)}>Previous</button><button className="btn btn-ghost btn-sm" onClick={() => move(1)}>Next</button></div>
      </div>
      <div className="map-scroll">
        <div className="cal">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => <b key={x} className="small muted">{x}</b>)}
          {Array.from({ length: total }, (_, i) => {
            const date = new Date(month.getFullYear(), month.getMonth(), i + 1).toLocaleDateString("sv");
            return (
              <div key={date} className={`cal-day ${date === today() ? "now" : ""}`} style={i === 0 ? { gridColumnStart: lead + 1 } : undefined}>
                <span className="small muted">{i + 1}</span>
                {items.filter((x) => x.due_date === date).map((x) => <button key={x.id} className={`cal-item ${isLate(x) ? "late" : ""}`} onClick={() => onOpen(x)}>{x.title}</button>)}
              </div>
            );
          })}
        </div>
      </div>
      {undated > 0 && <p className="small muted" style={{ marginBottom: 0 }}>{undated} item{undated === 1 ? " has" : "s have"} no due date. See the board.</p>}
    </div>
  );
}

export default function Planner() {
  const toast = useToast();
  const { data, error, reload } = useFetch<PlanItem[]>("/plan");
  const [view, setView] = useState<"board" | "calendar">("board");
  const [campaign, setCampaign] = useState("");
  const [open, setOpen] = useState<PlanDetail | "new" | null>(null);
  const campaigns = [...new Set((data ?? []).map((i) => i.campaign).filter(Boolean))].sort();
  const items = (data ?? []).filter((i) => !campaign || i.campaign === campaign);
  const show = (i: PlanItem) => void api.get<PlanDetail>(`/plan/${i.id}`).then(setOpen).catch((e: unknown) => toast(errMsg(e), "error"));
  return (
    <div className="page">
      <PageHead title="Content planner" sub="Plan, write and approve campaigns in one place, then send them to the CMS.">
        <select className="input" style={{ width: 190 }} aria-label="Campaign" value={campaign} onChange={(e) => setCampaign(e.target.value)}><option value="">All campaigns</option>{campaigns.map((c) => <option key={c}>{c}</option>)}</select>
        <button className="needs-edit btn btn-dark" onClick={() => setOpen("new")}><Icon name="plus" /> New item</button>
      </PageHead>
      <div className="tabs"><button className={`tab ${view === "board" ? "active" : ""}`} onClick={() => setView("board")}>Board</button><button className={`tab ${view === "calendar" ? "active" : ""}`} onClick={() => setView("calendar")}>Calendar</button></div>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : data.length === 0 ? <div className="card"><Empty title="Nothing planned yet" action={<button className="needs-edit btn btn-dark" onClick={() => setOpen("new")}>Add the first item</button>}>Start with an idea and a short brief.</Empty></div> : view === "calendar" ? <Calendar items={items} onOpen={show} /> : (
        <div className="map-scroll">
          <div className="board">
            {STAGES.map(([stage, label]) => {
              const list = items.filter((i) => i.stage === stage);
              return (
                <section key={stage} aria-label={label}>
                  <div className="row mb8"><b>{label}</b><span className="muted">{list.length}</span></div>
                  {list.map((i) => (
                    <button key={i.id} className="board-card" onClick={() => show(i)}>
                      {i.image && <img src={i.image.url} alt="" />}
                      <b>{i.title}</b>
                      <span className="small muted">{[i.campaign, i.type].filter(Boolean).join(" · ")}</span>
                      <span className="row small"><span className="muted">{i.owner || "No owner"}</span>{i.due_date && <span className={`right ${isLate(i) ? "neg" : "muted"}`}>{isLate(i) ? "Late: " : ""}{niceDate(i.due_date)}</span>}</span>
                    </button>
                  ))}
                </section>
              );
            })}
          </div>
        </div>
      )}
      {open && <Editor key={open === "new" ? "new" : open.id} item={open === "new" ? null : open} campaigns={campaigns} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    </div>
  );
}
