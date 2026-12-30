// Where the marketing stands, what to do next, and a ready start for each kind of business.
import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api.ts";
import { Badge, Icon, Loading, Modal, PageHead, Ring, useFetch, useSave } from "../../ui.tsx";

interface Check { id: string; title: string; why: string; to: string; have: number; need: number; done: boolean }
export interface Plan {
  business: string | null; score: number; next: Check[]; missing: string[];
  areas: { name: string; score: number; checks: Check[] }[];
  attention: { level: "now" | "soon"; title: string; text: string; to: string }[];
  playbooks: { id: string; label: string; text: string; startedAt: string | null }[];
}

function Start({ plan, onClose, onDone }: { plan: Plan; onClose: () => void; onDone: () => void }) {
  const { save, busy } = useSave();
  const [id, setId] = useState(plan.business ?? "shop");
  const [made, setMade] = useState<{ what: string; to: string }[] | null>(null);
  const picked = plan.playbooks.find((p) => p.id === id)!;
  const start = async () => {
    if (picked.startedAt && !confirm("You already made these drafts. Make them a second time?")) return;
    await save(async () => setMade((await api.post<{ made: { what: string; to: string }[] }>("/growth-plan/start", { business: id, again: !!picked.startedAt })).made));
  };
  return (
    <Modal wide title={made ? "Your drafts are ready" : "Start with ready drafts"} onClose={made ? onDone : onClose} footer={made ? <button className="btn btn-dark" onClick={onDone}>Done</button> : <><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={start}>{busy ? "Making…" : "Make my drafts"}</button></>}>
      {made ? <>
        <p>Nothing is live yet. Open each one, replace the words in [brackets], and switch it on.</p>
        <ul className="plain-list">{made.map((m) => <li key={m.to + m.what}><Icon name="check" size={16} /> <Link to={m.to}>{m.what}</Link></li>)}</ul>
      </> : <>
        <p className="muted" style={{ marginTop: 0 }}>Pick what fits you best. You get a form, a customer survey, an email, 4 social posts and 3 content plans{["shop", "restaurant", "services", "courses"].includes(id) ? ", and a promotion code" : ""}.</p>
        <div className="cards3">{plan.playbooks.map((p) => (
          <button key={p.id} type="button" className={`pick-card ${p.id === id ? "on" : ""}`} aria-pressed={p.id === id} onClick={() => setId(p.id)}><b>{p.label}</b><span className="small muted">{p.text}</span>{p.startedAt && <span className="small muted">Drafts already made</span>}</button>
        ))}</div>
        {plan.missing.length > 0 && <p className="notice info">You will not get {plan.missing.join(", ")}: you can't edit those areas. Ask an admin if you need them.</p>}
      </>}
    </Modal>
  );
}

export default function GrowthPlan() {
  const { data, error, reload } = useFetch<Plan>("/growth-plan");
  const { save } = useSave();
  const [starting, setStarting] = useState(false);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  return (
    <div className="page">
      <PageHead title="Growth plan" sub="How complete your marketing is, and what to do next.">
        <select className="input needs-edit" style={{ width: "auto" }} aria-label="Kind of business" value={data.business ?? ""} onChange={async (e) => { if (await save(() => api.put("/growth-plan", { business: e.target.value }))) void reload(); }}>
          {!data.business && <option value="">What do you run?</option>}{data.playbooks.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <button className="needs-edit btn btn-dark" onClick={() => setStarting(true)}><Icon name="zap" /> Start with drafts</button>
      </PageHead>
      <div className="plan-top mb16">
        <div className="card stat dark plan-score"><Ring value={data.score} /><div><span className="label">Marketing score</span><p style={{ margin: "4px 0 0" }}>{data.score >= 80 ? "Strong. Keep testing." : data.score >= 50 ? "A good base, with room to grow." : "There is a lot to win here."}</p></div></div>
        <div className="card">
          <div className="card-head"><h3>Do this next</h3></div>
          {data.next.length ? <ol className="next-list">{data.next.map((c) => <li key={c.id}><Link to={c.to}><b>{c.title}</b></Link><div className="small muted">{c.why}</div></li>)}</ol> : <p className="muted">Everything on the list is done.</p>}
        </div>
      </div>
      <div className="card mb16">
        <div className="card-head"><h3>Needs attention</h3></div>
        {data.attention.length ? <table className="table"><tbody>{data.attention.map((a) => <tr key={a.title}><td style={{ width: 90 }}><Badge status={a.level === "now" ? "lost" : "paused"}>{a.level === "now" ? "Now" : "Soon"}</Badge></td><td><b>{a.title}</b><div className="small muted">{a.text}</div></td><td className="num"><Link className="btn btn-ghost btn-sm" to={a.to}>Open</Link></td></tr>)}</tbody></table> : <p className="muted" style={{ margin: 0 }}>Nothing right now.</p>}
      </div>
      <div className="plan-areas">{data.areas.map((a) => (
        <div key={a.name} className="card">
          <div className="card-head"><h3 className="grow">{a.name}</h3><b>{a.score}%</b></div>
          <div className="bar-track mb16"><div className="bar-fill" style={{ width: `${a.score}%` }} /></div>
          <ul className="plain-list">{a.checks.map((c) => <li key={c.id} className={c.done ? "done" : ""}><span className="tick" aria-label={c.done ? "Done" : "Not done"}>{c.done && <Icon name="check" size={12} stroke={3} />}</span><span className="grow"><Link to={c.to}>{c.title}</Link>{!c.done && c.need > 1 && <span className="small muted"> · {c.have} of {c.need}</span>}</span></li>)}</ul>
        </div>
      ))}</div>
      {starting && <Start plan={data} onClose={() => setStarting(false)} onDone={() => { setStarting(false); void reload(); }} />}
    </div>
  );
}
