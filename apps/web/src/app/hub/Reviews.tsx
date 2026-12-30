// Customer reviews: check, answer, and learn from them.
import { useState } from "react";
import { api, num } from "../../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Spinner, Stat, useFetch, useSave, useToast } from "../../ui.tsx";
import type { ReviewRow } from "@vireo/db/types";
import { CopyButton, ImportModal, Stars, WhoWrote } from "./shared.tsx";

type Review = ReviewRow & { product: string | null; known_buyer: boolean };
type Status = ReviewRow["status"];
interface Data { reviews: Review[]; counts: Record<Status, number>; unanswered: number; summary: { count: number; average: number | null; stars: number[] }; products: { id: number; name: string; reviews: number; average: number | null }[] }
interface Themes { source: "claude" | "offline"; note?: string; reviews: number; advice: string; themes: { theme: string; feeling: "good" | "bad" | "mixed"; mentions: number; example: string }[] }
const TABS: [Status | "", string][] = [["", "All"], ["pending", "Waiting"], ["published", "Published"], ["hidden", "Hidden"]];

function Reply({ review, onClose, onSaved }: { review: Review; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [text, setText] = useState(review.reply);
  const [by, setBy] = useState<{ source: "claude" | "offline"; note?: string } | null>(null);
  return (
    <Modal title={`Answer ${review.name}`} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put(`/reviews/${review.id}`, { reply: text }), "Answer saved")) onSaved(); }}>Save answer</button></>}>
      <blockquote className="quote"><Stars value={review.rating} /><br />{review.title && <b>{review.title}<br /></b>}{review.body}</blockquote>
      <Field label="Your answer" hint="Everyone who reads the review sees this."><textarea className="input" rows={6} aria-label="Your answer" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <button className="btn btn-lime btn-sm" disabled={busy} onClick={() => save(async () => { const r = await api.post<{ reply: string; source: "claude" | "offline"; note?: string }>(`/ai/reviews/${review.id}/reply`); setText(r.reply); setBy(r); })}>{busy ? <Spinner /> : <Icon name="sparkle" size={15} />} Write it for me</button>
      {by && <WhoWrote {...by} />}
    </Modal>
  );
}

export default function Reviews() {
  const [tab, setTab] = useState<Status | "">("");
  const { data, error, reload } = useFetch<Data>(`/reviews${tab ? `?status=${tab}` : ""}`, [tab]);
  const toast = useToast();
  const { save, busy } = useSave();
  const [answering, setAnswering] = useState<Review | null>(null);
  const [loading, setLoading] = useState(false);
  const [publish, setPublish] = useState(false);
  const [themes, setThemes] = useState<Themes | null>(null);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const move = async (r: Review, status: Status) => { if (await save(() => api.put(`/reviews/${r.id}`, { status }), status === "published" ? "Published" : status === "hidden" ? "Hidden" : "Moved")) void reload(); };
  const s = data.summary;
  return (
    <div className="page">
      <PageHead title="Reviews" sub="Collect what customers say, answer them, and show it on your website."><CopyButton small={false} text={`${window.location.origin}/reviews`} label="Copy review page" /><a className="btn btn-ghost" href="/reviews" target="_blank" rel="noreferrer">Open page</a><button className="needs-edit btn btn-dark" onClick={() => setLoading(true)}><Icon name="download" /> Load from a file</button></PageHead>
      <div className="review-top mb16">
        <Stat dark label="Average" value={s.average ?? "—"} sub={`${num(s.count)} published reviews`} />
        <div className="card">{[5, 4, 3, 2, 1].map((n) => <div key={n} className="row small star-row"><span style={{ width: 46 }}>{n} star{n > 1 ? "s" : ""}</span><div className="bar-track grow"><div className="bar-fill" style={{ width: `${(s.stars[n - 1]! / Math.max(1, s.count)) * 100}%` }} /></div><span style={{ width: 28, textAlign: "right" }}>{s.stars[n - 1]}</span></div>)}</div>
        <Stat label="Unhappy, not answered" value={data.unanswered} sub="3 stars or less" />
      </div>
      <div className="card mb16">
        <div className="card-head wrap"><h3 className="grow">What customers talk about</h3><button className="needs-edit btn btn-lime btn-sm" disabled={busy} onClick={() => save(async () => setThemes(await api.post<Themes>("/ai/reviews/themes")))}>{busy ? <Spinner /> : <Icon name="sparkle" size={15} />} Find themes</button></div>
        {themes ? <><p style={{ marginTop: 0 }}><b>{themes.advice}</b></p>{themes.themes.length > 0 && <div className="table-scroll"><table className="table"><thead><tr><th>Theme</th><th>Feeling</th><th className="num">Reviews</th><th>In their words</th></tr></thead><tbody>{themes.themes.map((t) => <tr key={t.theme}><td><b>{t.theme}</b></td><td><Badge status={t.feeling === "good" ? "on" : t.feeling === "bad" ? "lost" : "paused"}>{t.feeling}</Badge></td><td className="num">{t.mentions}</td><td className="long">“{t.example}”</td></tr>)}</tbody></table></div>}<WhoWrote source={themes.source} note={themes.note} /></> : <p className="muted" style={{ margin: 0 }}>Reads your latest reviews and groups what people mention.</p>}
      </div>
      <div className="tabs">{TABS.map(([id, label]) => <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setTab(id)}>{label}{id && ` (${data.counts[id]})`}</button>)}</div>
      {!data.reviews.length ? <div className="card"><Empty title="Nothing here">Send customers the address of your review page after they bought.</Empty></div> : data.reviews.map((r) => (
        <div key={r.id} className="card mb16">
          <div className="card-head wrap"><Stars value={r.rating} size={18} /><div className="grow"><b>{r.name}</b> <span className="small muted">{[r.product, r.created_at.slice(0, 10), r.email].filter(Boolean).join(" · ")}</span></div>{r.known_buyer && <Badge status="plain">Email belongs to a buyer</Badge>}<Badge status={r.status === "published" ? "on" : r.status === "hidden" ? "off" : "paused"}>{r.status === "pending" ? "Waiting" : r.status}</Badge></div>
          {r.title && <b>{r.title}</b>}<p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap" }}>{r.body}</p>
          {r.reply && <blockquote className="quote">{r.reply}</blockquote>}
          <div className="row wrap mt16 needs-edit">{r.status !== "published" && <button className="btn btn-dark btn-sm" onClick={() => move(r, "published")}>Publish</button>}<button className="btn btn-ghost btn-sm" onClick={() => setAnswering(r)}>{r.reply ? "Change answer" : "Answer"}</button>{r.status !== "hidden" && <button className="btn btn-ghost btn-sm" onClick={() => move(r, "hidden")}>Hide</button>}<button className="btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Delete the review by ${r.name}?`) && (await save(() => api.del(`/reviews/${r.id}`), "Deleted"))) void reload(); }}>Delete</button></div>
        </div>
      ))}
      <p className="small muted">Hide spam, insults and private details. Hiding honest reviews because they are negative is against the law in many countries; answer them instead.</p>
      {answering && <Reply review={answering} onClose={() => setAnswering(null)} onSaved={() => { setAnswering(null); void reload(); }} />}
      {loading && <ImportModal title="Load reviews" hint="A CSV file with a column called rating. Also read: name, email, title, review, SKU and date." onClose={() => setLoading(false)} extra={<label className="row mb16"><input type="checkbox" checked={publish} onChange={(e) => setPublish(e.target.checked)} /> These reviews were already checked, publish them now</label>} onLoad={async (text) => { const r = await api.post<{ added: number; skipped: number }>("/reviews/import", { text, publish }); toast(`${r.added} reviews loaded${r.skipped ? `, ${r.skipped} left out (no rating, or already here)` : ""}`); void reload(); }} />}
    </div>
  );
}
