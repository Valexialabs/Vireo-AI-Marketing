// Loyalty and referrals: the rules, the rewards, and each member's points.
import { useState } from "react";
import { api, ago, num } from "../../api.ts";
import { Badge, BarList, Empty, Field, Icon, Loading, Modal, PageHead, Stat, Switch, useFetch, useSave } from "../../ui.tsx";
import { CopyButton } from "./shared.tsx";

interface Program { on: boolean; perUnit: number; startsOn: string; levels: { name: string; from: number }[]; referralPoints: number; friendCode: string }
interface Reward { id: number; name: string; cost: number; kind: "percent" | "amount"; value: number; active: boolean }
interface Member { id: number; name: string; email: string; points: number; earned: number; level: string; friends: number }
interface Data { program: Program; rewards: Reward[]; members: Member[]; totals: { members: number; open: number; redeemed: number; invited: number; bought: number }; levels: { name: string; from: number; people: number }[]; promotions: { code: string; name: string }[] }
const worth = (r: Pick<Reward, "kind" | "value">) => (r.kind === "percent" ? `${r.value}% off` : `$${r.value} off`);

function Rules({ data, onClose, onSaved }: { data: Data; onClose: () => void; onSaved: () => void }) {
  const { save, busy } = useSave();
  const [p, setP] = useState({ ...data.program, perUnit: String(data.program.perUnit), referralPoints: String(data.program.referralPoints), levels: data.program.levels.map((l) => ({ name: l.name, from: String(l.from) })) });
  return (
    <Modal wide title="Program rules" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={async () => { if (await save(() => api.put("/loyalty", { ...p, perUnit: Number(p.perUnit) }), "Rules saved")) onSaved(); }}>Save</button></>}>
      <label className="row mb16"><Switch on={p.on} label="Program is on" onChange={(on) => setP({ ...p, on })} /> <b>The program is {p.on ? "on" : "off"}</b></label>
      <div className="grid g2">
        <Field label="Points for every $1" hint="A change only counts for new orders."><input className="input" type="number" min="0.1" step="0.1" aria-label="Points for every $1" value={p.perUnit} onChange={(e) => setP({ ...p, perUnit: e.target.value })} /></Field>
        <Field label="Count orders from" hint="Pick a day in the past to reward earlier orders too."><input className="input" type="date" aria-label="Count orders from" value={p.startsOn} onChange={(e) => setP({ ...p, startsOn: e.target.value })} /></Field>
        <Field label="Points for bringing a friend" hint="Given after the friend's first order."><input className="input" type="number" min="0" aria-label="Points for bringing a friend" value={p.referralPoints} onChange={(e) => setP({ ...p, referralPoints: e.target.value })} /></Field>
        <Field label="What the friend gets"><select className="input" aria-label="What the friend gets" value={p.friendCode} onChange={(e) => setP({ ...p, friendCode: e.target.value })}><option value="">No discount</option>{data.promotions.map((x) => <option key={x.code} value={x.code}>{x.code} · {x.name}</option>)}</select></Field>
      </div>
      <Field label="Levels" hint="Levels go by points earned. Spending points never lowers a level.">
        {p.levels.map((l, i) => <div key={i} className="row mb8"><input className="input grow" aria-label={`Level ${i + 1}`} value={l.name} onChange={(e) => setP({ ...p, levels: p.levels.with(i, { ...l, name: e.target.value }) })} /><span className="small muted">from</span><input className="input input-xs" type="number" min="0" disabled={i === 0} aria-label={`Points for level ${i + 1}`} value={l.from} onChange={(e) => setP({ ...p, levels: p.levels.with(i, { ...l, from: e.target.value }) })} /><button type="button" className="btn btn-ghost btn-sm" disabled={i === 0} aria-label={`Remove level ${i + 1}`} onClick={() => setP({ ...p, levels: p.levels.filter((_, k) => k !== i) })}><Icon name="trash" size={15} /></button></div>)}
        {p.levels.length < 8 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setP({ ...p, levels: [...p.levels, { name: "", from: "" }] })}><Icon name="plus" size={15} /> Add a level</button>}
      </Field>
    </Modal>
  );
}

function MemberCard({ member, rewards, onClose, onChanged }: { member: Member; rewards: Reward[]; onClose: () => void; onChanged: () => void }) {
  const { data, reload } = useFetch<{ points: number; history: { id: number; points: number; reason: string; created_at: string }[] }>(`/loyalty/members/${member.id}`);
  const { save, busy } = useSave();
  const [code, setCode] = useState<{ code: string; ends: string; name: string } | null>(null);
  const [invite, setInvite] = useState("");
  const [points, setPoints] = useState("");
  const [reason, setReason] = useState("");
  const changed = () => { void reload(); onChanged(); };
  return (
    <Modal wide title={member.name} onClose={onClose}>
      {!data ? <Loading /> : <>
        <div className="stat-row mb16"><Stat dark label="Points" value={num(data.points)} sub={member.level} /><Stat label="Friends invited" value={member.friends} /></div>
        <div className="needs-edit">
          <h3>Swap points for a reward</h3>
          <div className="chips mt8">{rewards.length ? rewards.map((r) => <button key={r.id} className="chip" disabled={busy || data.points < r.cost} title={data.points < r.cost ? `${num(r.cost - data.points)} points short` : ""} onClick={() => save(async () => { if (!confirm(`Take ${r.cost} points from ${member.name} for "${r.name}"?`)) return; setCode({ ...(await api.post<{ code: string; ends: string }>(`/loyalty/members/${member.id}/redeem`, { reward_id: r.id })), name: r.name }); changed(); })}>{r.name} · {num(r.cost)} points</button>) : <span className="muted">Add a reward first.</span>}</div>
          {code && <p className="notice info"><b>{code.code}</b> gives {code.name}. It works once, until {code.ends}. Send it to {member.name}. <CopyButton text={code.code} /></p>}
          <h3 className="mt16">Invite friends</h3>
          {invite ? <div className="row mt8"><code className="address grow">{invite}</code><CopyButton text={invite} /></div> : <button className="btn btn-ghost btn-sm mt8" disabled={busy} onClick={() => save(async () => setInvite((await api.post<{ address: string }>(`/loyalty/members/${member.id}/invite`)).address))}>Show personal link</button>}
          <h3 className="mt16">Give or take points</h3>
          <div className="row wrap mt8"><input className="input input-xs" type="number" aria-label="Points" placeholder="50" value={points} onChange={(e) => setPoints(e.target.value)} /><input className="input grow" style={{ minWidth: 160 }} aria-label="Reason" placeholder="Reason, such as birthday" value={reason} onChange={(e) => setReason(e.target.value)} /><button className="btn btn-dark btn-sm" disabled={busy || !points || !reason.trim()} onClick={async () => { if (await save(() => api.post(`/loyalty/members/${member.id}/points`, { points: Number(points), reason }), "Points changed")) { setPoints(""); setReason(""); changed(); } }}>Save</button></div>
        </div>
        <h3 className="mt16">History</h3>
        {data.history.length ? <table className="table"><tbody>{data.history.map((h) => <tr key={h.id}><td>{h.reason}</td><td className="num"><b>{h.points > 0 ? "+" : ""}{num(h.points)}</b></td><td className="num small muted">{ago(h.created_at)}</td></tr>)}</tbody></table> : <p className="muted">No points yet.</p>}
      </>}
    </Modal>
  );
}
function RewardForm({ onSaved }: { onSaved: () => void }) {
  const { save, busy } = useSave();
  const blank = { name: "", cost: "", kind: "amount", value: "" };
  const [d, setD] = useState(blank);
  return <div className="row wrap needs-edit mt16"><input className="input grow" style={{ minWidth: 150 }} aria-label="Reward" placeholder="Reward, such as $10 off" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} /><input className="input input-xs" type="number" min="1" aria-label="Price in points" placeholder="Points" value={d.cost} onChange={(e) => setD({ ...d, cost: e.target.value })} /><input className="input" style={{ width: 105 }} type="number" min="1" aria-label="Discount" placeholder="Discount" value={d.value} onChange={(e) => setD({ ...d, value: e.target.value })} /><select className="input" style={{ width: "auto" }} aria-label="Kind of discount" value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value })}><option value="amount">$ off</option><option value="percent">% off</option></select><button className="btn btn-dark btn-sm" disabled={busy || !d.name.trim() || !d.cost || !d.value} onClick={async () => { if (await save(() => api.post("/loyalty/rewards", d), "Reward added")) { setD(blank); onSaved(); } }}>Add</button></div>;
}

export default function Loyalty() {
  const [q, setQ] = useState("");
  const { data, error, reload } = useFetch<Data>(`/loyalty?q=${encodeURIComponent(q)}`, [q]);
  const { save } = useSave();
  const [rules, setRules] = useState(false);
  const [open, setOpen] = useState<Member | null>(null);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const p = data.program;
  return (
    <div className="page">
      <PageHead title="Loyalty and referrals" sub="Points for every order, rewards worth coming back for, and a thank-you for bringing friends."><Badge status={p.on ? "on" : "off"}>{p.on ? "On" : "Off"}</Badge><button className="needs-edit btn btn-dark" onClick={() => setRules(true)}><Icon name="sliders" /> Rules</button></PageHead>
      {!p.on && <p className="notice info">The program is off. Open Rules to switch it on; orders from {p.startsOn} will then get {p.perUnit} {p.perUnit === 1 ? "point" : "points"} per $1.</p>}
      <div className="stat-row mb16"><Stat dark label="Members with points" value={num(data.totals.members)} /><Stat label="Points not used yet" value={num(data.totals.open)} /><Stat label="Rewards given" value={num(data.totals.redeemed)} /><Stat label="Friends invited" value={num(data.totals.invited)} sub={`${data.totals.bought} bought something`} /></div>
      <div className="grid mb16" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", alignItems: "start" }}>
        <div className="card"><div className="card-head"><h3>Rewards</h3></div>{data.rewards.length ? <table className="table"><tbody>{data.rewards.map((r) => <tr key={r.id}><td><b>{r.name}</b><div className="small muted">{worth(r)}, works once</div></td><td className="num">{num(r.cost)} points</td><td className="num"><button className="needs-edit btn btn-ghost btn-sm" aria-label={`Delete ${r.name}`} onClick={async () => { if (confirm(`Delete "${r.name}"? Codes already given keep working.`) && (await save(() => api.del(`/loyalty/rewards/${r.id}`), "Deleted"))) void reload(); }}><Icon name="trash" size={15} /></button></td></tr>)}</tbody></table> : <p className="muted">No rewards yet.</p>}<RewardForm onSaved={() => void reload()} /></div>
        <div className="card"><div className="card-head"><h3>Levels</h3></div><BarList items={data.levels.map((l) => ({ label: `${l.name} (from ${num(l.from)})`, value: l.people }))} format={(v) => `${num(v)} ${v === 1 ? "person" : "people"}`} /></div>
      </div>
      <div className="card" style={{ padding: 0 }}>
        <div className="card-head wrap" style={{ padding: "16px 20px 0" }}><h3 className="grow">Customers</h3><input className="input" style={{ width: 220 }} aria-label="Search customers" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        {data.members.length ? <div className="table-scroll"><table className="table"><thead><tr><th>Customer</th><th>Level</th><th className="num">Points</th><th className="num">Friends</th><th /></tr></thead><tbody>{data.members.map((m) => <tr key={m.id}><td><b>{m.name}</b><div className="small muted">{m.email}</div></td><td>{m.earned ? m.level : "—"}</td><td className="num">{num(m.points)}</td><td className="num">{m.friends || "—"}</td><td className="num"><button className="btn btn-ghost btn-sm" onClick={() => setOpen(m)}>Open</button></td></tr>)}</tbody></table></div> : <Empty title="Nobody found">{q ? "Try another word." : "Customers appear here from Customer Data."}</Empty>}
      </div>
      <p className="small muted">Points come from orders linked to a customer in Customer Data. A person on your team gives out rewards, so nobody can claim one with a faked order.</p>
      {rules && <Rules data={data} onClose={() => setRules(false)} onSaved={() => { setRules(false); void reload(); }} />}
      {open && <MemberCard member={open} rewards={data.rewards} onClose={() => setOpen(null)} onChanged={() => void reload()} />}
    </div>
  );
}
