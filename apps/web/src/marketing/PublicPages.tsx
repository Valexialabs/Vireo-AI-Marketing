// Pages customers open: a form or survey, the reviews, and an invitation from a friend.
import { useEffect, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { api, errMsg } from "../api.ts";
import { Loading } from "../ui.tsx";
import type { FormField } from "@vireo/db/types";
import { Stars } from "../app/hub/shared.tsx";

export interface Look { workspace: string; brand: string; onBrand: string }
export function Frame({ look, children, wide }: { look: Look; children: ReactNode; wide?: boolean }) {
  return <div className="pub" style={{ "--brand": look.brand, "--on-brand": look.onBrand } as CSSProperties}><div className={`pub-box ${wide ? "wide" : ""}`}><div className="pub-name">{look.workspace}</div>{children}</div></div>;
}
export function useLoad<T>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = () => api.get<T>(url).then(setData, (e: unknown) => setError(errMsg(e)));
  useEffect(() => { setData(null); setError(""); void load(); }, [url]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, load };
}
export const Closed = ({ text }: { text: string }) => <div className="pub"><div className="pub-box"><h1>This page isn't available</h1><p>{text}</p></div></div>;
/** People don't see this box and robots fill it in. */
export const Trap = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <div className="trap" aria-hidden="true"><label>Website<input tabIndex={-1} autoComplete="off" value={value} onChange={(e) => onChange(e.target.value)} /></label></div>;
const Code = ({ code }: { code: string }) => <div className="pub-code"><span>Your code</span><b>{code}</b></div>;

export function useSend() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const send = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); } };
  return { busy, error, send };
}
export const Problem = ({ text }: { text: string }) => (text ? <p className="notice error" role="alert">{text}</p> : null);

export function PublicForm() {
  const { slug = "" } = useParams();
  const [query] = useSearchParams();
  const { data, error } = useLoad<{ look: Look; kind: "lead" | "survey"; title: string; intro: string; fields: FormField[]; button: string }>(`/public/forms/${encodeURIComponent(slug)}`);
  const { busy, error: problem, send } = useSend();
  const [d, setD] = useState({ name: "", email: "", consent: false, website: "" });
  const [score, setScore] = useState<number | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [done, setDone] = useState<{ thanks: string; code: string | null } | null>(null);
  useEffect(() => { if (data) document.title = `${data.title} · ${data.look.workspace}`; }, [data]);
  if (error) return <Closed text={error} />;
  if (!data) return <Loading />;
  if (done) return <Frame look={data.look}><h1>{done.thanks}</h1>{done.code && <Code code={done.code} />}</Frame>;
  const lead = data.kind === "lead";
  const tags = Object.fromEntries(["utm_source", "utm_medium", "utm_campaign"].flatMap((k) => (query.get(k) ? [[k, query.get(k)]] : [])));
  return (
    <Frame look={data.look}>
      <h1>{data.title}</h1>{data.intro && <p>{data.intro}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void send(async () => setDone(await api.post(`/public/forms/${encodeURIComponent(slug)}`, { ...d, score: score ?? undefined, answers, tags }))); }}>
        {!lead && <fieldset className="pub-score"><legend className="sr-only">Score from 0 to 10</legend>{Array.from({ length: 11 }, (_, i) => <button key={i} type="button" className={score === i ? "on" : ""} aria-pressed={score === i} onClick={() => setScore(i)}>{i}</button>)}<span>Not likely</span><span>Very likely</span></fieldset>}
        {data.fields.map((f) => (
          <label key={f.key} className="pub-field">{f.label}{!f.required && <small> (optional)</small>}
            {f.type === "long_text" ? <textarea rows={4} required={f.required} value={answers[f.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })} /> : f.type === "choice" ? <select required={f.required} value={answers[f.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })}><option value="">Pick one</option>{f.options?.map((o) => <option key={o}>{o}</option>)}</select> : <input type={f.type === "phone" ? "tel" : "text"} autoComplete={f.type === "phone" ? "tel" : undefined} required={f.required} value={answers[f.key] ?? ""} onChange={(e) => setAnswers({ ...answers, [f.key]: e.target.value })} />}
          </label>
        ))}
        <label className="pub-field">Name{!lead && <small> (optional)</small>}<input autoComplete="name" required={lead} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label className="pub-field">Email{!lead && <small> (optional)</small>}<input type="email" autoComplete="email" required={lead} value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></label>
        {(lead || d.email) && <label className="pub-check"><input type="checkbox" checked={d.consent} onChange={(e) => setD({ ...d, consent: e.target.checked })} /> <span>Send me news and offers by email. I can stop at any time.</span></label>}
        <Trap value={d.website} onChange={(website) => setD({ ...d, website })} />
        <Problem text={problem} />
        <button className="pub-btn" disabled={busy || (!lead && score === null)}>{busy ? "Sending…" : data.button}</button>
      </form>
    </Frame>
  );
}

interface ReviewsData { look: Look; product: { sku: string; name: string } | null; summary: { count: number; average: number | null; stars: number[] }; products: { sku: string; name: string }[]; reviews: { name: string; rating: number; title: string; body: string; reply: string; product: string | null; date: string }[] }
export function PublicReviews() {
  const [query] = useSearchParams();
  const product = query.get("product") ?? "";
  const { data, error } = useLoad<ReviewsData>(`/public/reviews${product ? `?product=${encodeURIComponent(product)}` : ""}`);
  const { busy, error: problem, send } = useSend();
  const [d, setD] = useState({ rating: 0, name: "", email: "", title: "", body: "", sku: product.toUpperCase(), website: "" });
  const [open, setOpen] = useState(query.has("write"));
  const [done, setDone] = useState(false);
  useEffect(() => { if (data) document.title = `Reviews · ${data.product?.name ?? data.look.workspace}`; }, [data]);
  if (error) return <Closed text={error} />;
  if (!data) return <Loading />;
  const s = data.summary;
  return (
    <Frame look={data.look} wide>
      <h1>{data.product ? `Reviews of ${data.product.name}` : "What our customers say"}</h1>
      {s.average !== null && <div className="pub-average"><b>{s.average}</b><div><Stars value={s.average} size={22} /><div>{s.count} {s.count === 1 ? "review" : "reviews"}</div></div></div>}
      {done ? <p className="notice info">Thank you! Your review appears here after we have checked it.</p> : !open ? <button className="pub-btn" onClick={() => setOpen(true)}>Write a review</button> : (
        <form className="pub-form" onSubmit={(e) => { e.preventDefault(); void send(async () => { await api.post("/public/reviews", d); setDone(true); }); }}>
          <fieldset className="pub-stars"><legend>Your rating</legend>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" aria-label={`${n} star${n > 1 ? "s" : ""}`} aria-pressed={d.rating === n} className={d.rating >= n ? "on" : ""} onClick={() => setD({ ...d, rating: n })}>★</button>)}</fieldset>
          {!data.product && data.products.length > 0 && <label className="pub-field">Which product?<select value={d.sku} onChange={(e) => setD({ ...d, sku: e.target.value })}><option value="">The shop in general</option>{data.products.map((p) => <option key={p.sku} value={p.sku}>{p.name}</option>)}</select></label>}
          <label className="pub-field">Title <small>(optional)</small><input maxLength={160} value={d.title} onChange={(e) => setD({ ...d, title: e.target.value })} /></label>
          <label className="pub-field">Your review<textarea rows={5} required maxLength={4000} value={d.body} onChange={(e) => setD({ ...d, body: e.target.value })} /></label>
          <label className="pub-field">Your name <small>(everyone can see it)</small><input required maxLength={80} autoComplete="given-name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
          <label className="pub-field">Email <small>(optional, never shown)</small><input type="email" autoComplete="email" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></label>
          <Trap value={d.website} onChange={(website) => setD({ ...d, website })} />
          <Problem text={problem} />
          <button className="pub-btn" disabled={busy || !d.rating}>{busy ? "Sending…" : "Send review"}</button>
        </form>
      )}
      {data.reviews.map((r, i) => <article key={i} className="pub-review"><Stars value={r.rating} />{r.title && <h2>{r.title}</h2>}<p>{r.body}</p><small>{r.name} · {r.date}{!data.product && r.product && ` · ${r.product}`}</small>{r.reply && <blockquote><b>Answer from {data.look.workspace}</b><br />{r.reply}</blockquote>}</article>)}
      {!data.reviews.length && <p>No reviews yet. Be the first.</p>}
    </Frame>
  );
}

export function Invitation() {
  const { code = "" } = useParams();
  const { data, error } = useLoad<{ look: Look; from: string; offer: string | null }>(`/public/invite/${encodeURIComponent(code)}`);
  const { busy, error: problem, send } = useSend();
  const [d, setD] = useState({ name: "", email: "", consent: false, website: "" });
  const [done, setDone] = useState<{ code: string | null } | null>(null);
  if (error) return <Closed text={error} />;
  if (!data) return <Loading />;
  if (done) return <Frame look={data.look}><h1>Welcome!</h1><p>{done.code ? "Use this code when you check out." : "Good to have you here."}</p>{done.code && <Code code={done.code} />}</Frame>;
  return (
    <Frame look={data.look}>
      <h1>{data.from} invited you{data.offer ? ` and you get ${data.offer}` : ""}</h1><p>Leave your name and email address to join {data.look.workspace}.</p>
      <form onSubmit={(e) => { e.preventDefault(); void send(async () => setDone(await api.post(`/public/invite/${encodeURIComponent(code)}`, d))); }}>
        <label className="pub-field">Name<input required autoComplete="name" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /></label>
        <label className="pub-field">Email<input type="email" required autoComplete="email" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} /></label>
        <label className="pub-check"><input type="checkbox" checked={d.consent} onChange={(e) => setD({ ...d, consent: e.target.checked })} /> <span>Send me news and offers by email. I can stop at any time.</span></label>
        <Trap value={d.website} onChange={(website) => setD({ ...d, website })} />
        <Problem text={problem} />
        <button className="pub-btn" disabled={busy}>{busy ? "Sending…" : data.offer ? "Show my code" : "Join"}</button>
      </form>
    </Frame>
  );
}
