// Social posts: write for several channels at once, plan them, and post them yourself on time.
import { useState } from "react";
import { api } from "../../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, Spinner, useFetch, useSave, useToast } from "../../ui.tsx";
import type { SocialPostRow } from "@vireo/db/types";
import { ImagePicker } from "../Assets.tsx";
import { WhoWrote, dayTime } from "./shared.tsx";

interface Channel { id: string; label: string; limit: number; tip: string }
type Post = SocialPostRow & { length: number; image: string | null };
interface Data { channels: Channel[]; posts: Post[] }
interface Draft { id?: number; channel: string; text: string; link: string; asset_id: number | null; image: string | null; when: string; status: Post["status"]; posted_url: string }
const DOT: Record<string, string> = { instagram: "#e1306c", facebook: "#1877f2", linkedin: "#0a66c2", x: "#111", tiktok: "#00a8a0", pinterest: "#bd081c", threads: "#666", google_business: "#188038" };
/** The value a date-and-time box needs, in the person's own time zone. */
const local = (iso: string | null): string => { if (!iso) return ""; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const iso = (v: string): string | null => (v ? new Date(v).toISOString() : null);
const size = (channel: string, text: string, link: string): number => { const all = link ? `${text}\n${link}` : text; return [...(channel === "x" ? all.replace(/https?:\/\/\S+/g, "x".repeat(23)) : all)].length; };
/** Where to paste the post. X and LinkedIn can open with the text or the link filled in. */
const openAt = (p: Post): string => ({ x: `https://x.com/intent/post?text=${encodeURIComponent(p.link ? `${p.text}\n${p.link}` : p.text)}`, linkedin: p.link ? `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(p.link)}` : "https://www.linkedin.com/feed/", facebook: p.link ? `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(p.link)}` : "https://www.facebook.com/", instagram: "https://www.instagram.com/", tiktok: "https://www.tiktok.com/upload", pinterest: "https://www.pinterest.com/pin-builder/", threads: "https://www.threads.net/", google_business: "https://business.google.com/" })[p.channel] ?? "https://www.google.com/";

function Editor({ initial, channels, onClose, onSaved }: { initial: Draft; channels: Channel[]; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [d, setD] = useState(initial);
  const [picking, setPicking] = useState(false);
  const ch = channels.find((c) => c.id === d.channel)!;
  const n = size(d.channel, d.text, d.link.trim());
  const put = async (status: Post["status"], done: string) => { const body = { channel: d.channel, text: d.text, link: d.link, asset_id: d.asset_id, post_at: iso(d.when), status, posted_url: d.posted_url }; if (await save(() => (d.id ? api.put(`/social/${d.id}`, body) : api.post("/social", body)), done)) onSaved(); };
  return (
    <>
      <Modal wide title={d.id ? "Edit post" : "New post"} onClose={onClose} footer={<>{d.id && <button className="btn btn-ghost" onClick={async () => { if (confirm("Delete this post?") && (await save(() => api.del(`/social/${d.id}`), "Deleted"))) onSaved(); }}>Delete</button>}<span className="grow" />{d.status === "posted" ? <button className="btn btn-dark" disabled={busy} onClick={() => put("posted", "Saved")}>Save</button> : <><button className="btn btn-ghost" disabled={busy || !d.text.trim()} onClick={() => put("draft", "Draft saved")}>Save as draft</button><button className="btn btn-dark" disabled={busy || !d.text.trim() || !d.when || n > ch.limit} onClick={() => put("planned", "Planned")}>Plan it</button></>}</>}>
        <div className="grid g2"><Field label="Channel" hint={ch.tip}><select className="input" aria-label="Channel" value={d.channel} onChange={(e) => setD({ ...d, channel: e.target.value })}>{channels.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field><Field label="When" hint="You get a reminder at this time."><input className="input" type="datetime-local" aria-label="When" value={d.when} onChange={(e) => setD({ ...d, when: e.target.value })} /></Field></div>
        <Field label="Text" hint={<span style={{ color: n > ch.limit ? "#a1262a" : undefined }}>{n} of {ch.limit} characters{n > ch.limit ? ": too long" : ""}</span>}><textarea className="input" rows={7} aria-label="Text" value={d.text} onChange={(e) => setD({ ...d, text: e.target.value })} /></Field>
        <Field label="Link" hint="Use a campaign link to see what this post brings."><input className="input" aria-label="Link" placeholder="https://" value={d.link} onChange={(e) => setD({ ...d, link: e.target.value })} /></Field>
        <Field label="Picture"><div className="row">{d.image && <img className="product-thumb" style={{ width: 64, height: 64 }} src={d.image} alt="" />}<button type="button" className="btn btn-ghost btn-sm" onClick={() => setPicking(true)}>{d.image ? "Change" : "Pick from Assets"}</button>{d.image && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setD({ ...d, asset_id: null, image: null })}>Remove</button>}</div></Field>
        {d.status === "posted" && <Field label="Address of the post"><input className="input" aria-label="Address of the post" placeholder="https://" value={d.posted_url} onChange={(e) => setD({ ...d, posted_url: e.target.value })} /></Field>}
      </Modal>
      {picking && <ImagePicker onClose={() => setPicking(false)} onPick={(a) => { setD({ ...d, asset_id: a.id, image: a.url }); setPicking(false); }} />}
    </>
  );
}

function Writer({ channels, onClose, onSaved }: { channels: Channel[]; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [topic, setTopic] = useState("");
  const [link, setLink] = useState("");
  const [tone, setTone] = useState("friendly");
  const [on, setOn] = useState(["instagram", "facebook"]);
  const [out, setOut] = useState<{ source: "claude" | "offline"; note?: string; posts: { channel: string; text: string; link: string }[] } | null>(null);
  const write = () => save(async () => setOut(await api.post("/ai/social/write", { topic, link, tone, channels: on })));
  return (
    <Modal wide title="Write posts with the agent" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className={`btn ${out ? "btn-ghost" : "btn-dark"}`} disabled={busy || topic.trim().length < 3 || !on.length} onClick={write}>{busy ? <Spinner /> : <Icon name="sparkle" />} {out ? "Write again" : "Write"}</button>{out && <button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.post("/social", { posts: out.posts }), "Saved as drafts")) onSaved(); }}>Save as drafts</button>}</>}>
      <Field label="What is it about?" hint="Give the facts: what is new, for whom, the price, the date. The agent won't make them up."><textarea className="input" rows={3} aria-label="What is it about?" value={topic} onChange={(e) => setTopic(e.target.value)} /></Field>
      <div className="grid g2"><Field label="Link"><input className="input" aria-label="Link" placeholder="https://" value={link} onChange={(e) => setLink(e.target.value)} /></Field><Field label="Tone"><select className="input" aria-label="Tone" value={tone} onChange={(e) => setTone(e.target.value)}>{["friendly", "professional", "playful", "calm and elegant", "direct"].map((t) => <option key={t}>{t}</option>)}</select></Field></div>
      <Field label="Channels"><div className="chips">{channels.map((c) => <button key={c.id} type="button" className={`chip ${on.includes(c.id) ? "on" : ""}`} aria-pressed={on.includes(c.id)} onClick={() => setOn(on.includes(c.id) ? on.filter((x) => x !== c.id) : [...on, c.id])}>{c.label}</button>)}</div></Field>
      {out && <>{out.posts.map((p, i) => { const c = channels.find((x) => x.id === p.channel)!; const n = size(p.channel, p.text, p.link); return <Field key={p.channel} label={c.label} hint={<span style={{ color: n > c.limit ? "#a1262a" : undefined }}>{n} of {c.limit} characters</span>}><textarea className="input" rows={4} aria-label={`Post for ${c.label}`} value={p.text} onChange={(e) => setOut({ ...out, posts: out.posts.with(i, { ...p, text: e.target.value }) })} /></Field>; })}<WhoWrote source={out.source} note={out.note} /></>}
    </Modal>
  );
}

function Month({ posts, label, onOpen, onAdd }: { posts: Post[]; label: (id: string) => string; onOpen: (p: Post) => void; onAdd: (when: string) => void }) {
  const [first, setFirst] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const shown = days.slice(0, days[35]!.getMonth() === first.getMonth() ? 42 : 35);
  const move = (n: number) => setFirst(new Date(first.getFullYear(), first.getMonth() + n, 1));
  const today = new Date().toDateString();
  return (
    <div className="card mb16">
      <div className="card-head"><button className="btn btn-ghost btn-sm" aria-label="Month before" onClick={() => move(-1)}>‹</button><h3 style={{ minWidth: 150, textAlign: "center" }}>{first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h3><button className="btn btn-ghost btn-sm" aria-label="Next month" onClick={() => move(1)}>›</button></div>
      <div className="table-scroll"><div className="month">
        {shown.slice(0, 7).map((d) => <div key={d.getDay()} className="month-head">{d.toLocaleDateString(undefined, { weekday: "short" })}</div>)}
        {shown.map((d) => (
          <div key={d.toISOString()} className={`month-day ${d.getMonth() !== first.getMonth() ? "out" : ""} ${d.toDateString() === today ? "today" : ""}`}>
            <div className="row"><span className="small grow">{d.getDate()}</span><button className="needs-edit month-add" aria-label={`New post on ${d.toLocaleDateString()}`} onClick={() => onAdd(local(new Date(d.getFullYear(), d.getMonth(), d.getDate(), 10).toISOString()))}>+</button></div>
            {posts.filter((p) => p.post_at && new Date(p.post_at).toDateString() === d.toDateString()).map((p) => <button key={p.id} className={`month-post ${p.status}`} style={{ borderLeftColor: DOT[p.channel] }} title={p.text} onClick={() => onOpen(p)}><b>{label(p.channel)}</b> {p.text.split("\n")[0]}</button>)}
          </div>
        ))}
      </div></div>
    </div>
  );
}

export default function Social() {
  const { data, error, reload } = useFetch<Data>("/social");
  const { save } = useSave();
  const toast = useToast();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [writing, setWriting] = useState(false);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const label = (id: string) => data.channels.find((c) => c.id === id)?.label ?? id;
  const fresh = (when = ""): Draft => ({ channel: "instagram", text: "", link: "", asset_id: null, image: null, when, status: "draft", posted_url: "" });
  const open = (p: Post) => setEditing({ ...p, when: local(p.post_at) });
  const now = new Date().toISOString();
  const groups: [title: string, posts: Post[]][] = [["Post these now", data.posts.filter((p) => p.status === "planned" && p.post_at! <= now)], ["Coming up", data.posts.filter((p) => p.status === "planned" && p.post_at! > now)], ["Drafts", data.posts.filter((p) => p.status === "draft")], ["Posted", data.posts.filter((p) => p.status === "posted").reverse().slice(0, 20)]];
  const saved = () => { setEditing(null); setWriting(false); void reload(); };
  return (
    <div className="page">
      <PageHead title="Social posts" sub="Write for every channel, plan ahead, and never forget to post."><button className="needs-edit btn btn-lime" onClick={() => setWriting(true)}><Icon name="sparkle" /> Write with the agent</button><button className="needs-edit btn btn-dark" onClick={() => setEditing(fresh())}><Icon name="plus" /> New post</button></PageHead>
      <Month posts={data.posts} label={label} onOpen={open} onAdd={(when) => setEditing(fresh(when))} />
      {!data.posts.length && <div className="card"><Empty title="No posts yet">Write the first one, or let the agent do it.</Empty></div>}
      {groups.filter(([, list]) => list.length).map(([title, list]) => (
        <div key={title}><h2 className="sec-title">{title}</h2>{list.map((p) => (
          <div key={p.id} className="card mb8 post-row">
            {p.image && <img src={p.image} alt="" />}
            <div className="grow" style={{ minWidth: 0 }}><div className="row wrap small"><i className="dot" style={{ background: DOT[p.channel] }} /><b>{label(p.channel)}</b>{p.post_at && <span className="muted">{dayTime(p.post_at)}</span>}{/\[[^\]]+\]/.test(p.text) && <Badge status="paused">Fill in the [brackets]</Badge>}</div><p className="post-text">{p.text}</p>{p.link && <div className="small muted address">{p.link}</div>}</div>
            <div className="row wrap">
              {p.status !== "posted" && <button className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard.writeText(p.link ? `${p.text}\n${p.link}` : p.text).then(() => toast(`Text copied. Paste it in ${label(p.channel)}.`), () => toast("Your browser did not allow copying", "error")); window.open(openAt(p), "_blank", "noopener"); }}>Copy and open {label(p.channel)}</button>}
              {p.status === "planned" && <button className="needs-edit btn btn-dark btn-sm" onClick={async () => { if (await save(() => api.put(`/social/${p.id}`, { status: "posted" }), "Marked as posted")) void reload(); }}>Mark as posted</button>}
              {p.posted_url && <a className="btn btn-ghost btn-sm" href={p.posted_url} target="_blank" rel="noreferrer">See post</a>}
              <button className="needs-edit btn btn-ghost btn-sm" onClick={() => open(p)}>Edit</button>
            </div>
          </div>
        ))}</div>
      ))}
      <p className="small muted">Vireo has no access to your social accounts, so you place each post yourself. For a reminder in Slack, add a webhook for “A social post is due” in Settings.</p>
      {editing && <Editor initial={editing} channels={data.channels} onClose={() => setEditing(null)} onSaved={saved} />}
      {writing && <Writer channels={data.channels} onClose={() => setWriting(false)} onSaved={saved} />}
    </div>
  );
}
