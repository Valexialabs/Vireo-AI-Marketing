import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ago, errMsg, money, num } from "../api.ts";
import { Empty, Field, Icon, Loading, Modal, PageHead, Switch, useFetch, useToast } from "../ui.tsx";
import type { AnonymousVisitor, CustomerList, CustomerView, ProfileRow } from "../types.ts";
import CustomerTimeline from "./CustomerTimeline.tsx";
import { LIKELY, PHASE, PHASE_HINT, SPEND, STAGE, ZONE, ZONE_HINT } from "./customerWords.ts";

/** Create a profile (optionally for a visitor id) or edit one. */
function ProfileEditor({ profile, visitorId, onClose, onSaved }: { profile: ProfileRow | null; visitorId?: string; onClose: () => void; onSaved: (v: CustomerView) => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: profile?.name ?? "", email: profile?.email ?? "" });
  const [traits, setTraits] = useState<[string, string][]>(() => Object.entries(profile?.traits ?? { plan: "" }));
  const save = async () => {
    const body = { ...f, traits: Object.fromEntries(traits.filter(([k]) => k.trim())), ...(visitorId ? { ids: [visitorId] } : {}) };
    try {
      const v = profile ? await api.put<CustomerView>(`/profiles/${profile.id}`, body) : await api.post<CustomerView>("/profiles", body);
      toast("Customer saved");
      onSaved(v);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };
  const setTrait = (i: number, t: [string, string]) => setTraits(traits.map((x, j) => (j === i ? t : x)));
  return (
    <Modal title={profile ? `Edit ${profile.name}` : "New customer"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={!f.name.trim() || !f.email.trim()} onClick={() => void save()}>Save</button></>}>
      {visitorId && <p className="mt0 muted">Joins visitor <span className="mono">{visitorId}</span> to this person.</p>}
      <div className="grid g2">
        <Field label="Name"><input className="input" aria-label="Name" autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Email"><input className="input" aria-label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
      </div>
      <Field label="What you know about them" hint="Audiences can use these, for example plan equals enterprise. They win over what the website sends.">
        {traits.map(([k, v], i) => (
          <div key={i} className="row">
            <input className="input mono" aria-label={`Trait ${i + 1} name`} placeholder="plan" value={k} onChange={(e) => setTrait(i, [e.target.value, v])} />
            <input className="input" aria-label={`Trait ${i + 1} value`} placeholder="enterprise" value={v} onChange={(e) => setTrait(i, [k, e.target.value])} />
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Remove trait" onClick={() => setTraits(traits.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button>
          </div>
        ))}
      </Field>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTraits([...traits, ["", ""]])}><Icon name="plus" size={15} /> Add</button>
    </Modal>
  );
}

function Details({ view, onView, onChanged, onDeleted }: { view: CustomerView; onView: (v: CustomerView) => void; onChanged: () => void; onDeleted: () => void }) {
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [id, setId] = useState("");
  const [tab, setTab] = useState<"Event history" | "Customer details" | "Identifiers" | "List subscriptions">("Event history");
  const { profile } = view;
  const act = async (fn: () => Promise<CustomerView>, done: string) => {
    try {
      onView(await fn());
      setId("");
      toast(done);
      onChanged();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };
  const remove = async () => {
    if (!profile || !confirm(`Delete the profile of ${profile.name}? Their visits stay, without a name.`)) return;
    try {
      await api.del(`/profiles/${profile.id}`);
      toast("Deleted");
      onDeleted();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };
  const s = view.standing;
  const name = profile?.name ?? "Unknown visitor";
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
      <div className="card">
        <div className="card-head wrap">
          <span className="avatar-lg" aria-hidden="true">{profile ? name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() : "?"}</span>
          <div className="grow"><h3>{name}</h3><div className="muted" style={{ overflowWrap: "anywhere" }}>{profile?.email ?? view.ids[0]}</div><div className="small muted">First seen {ago(view.firstSeen)} · last seen {ago(view.lastSeen)}</div></div>
          <button className="needs-edit btn btn-dark btn-sm" onClick={() => setEditing(true)}>{profile ? "Edit" : "Create profile"}</button>
          {profile && <button className="needs-edit btn btn-ghost btn-sm" aria-label="Delete profile" onClick={() => void remove()}><Icon name="trash" size={15} /></button>}
        </div>
        {s && (
          <div className="chips">
            <span className="badge plain">{STAGE[s.stage]}</span><span className="badge plain" title={PHASE_HINT[s.phase]}>{PHASE[s.phase]}</span><span className="badge plain">{SPEND[s.spend]}</span>
            {s.stage !== "none" && <span className="badge plain" title={ZONE_HINT[s.zone]}>{ZONE[s.zone]}</span>}
            <span className="badge plain">{view.reachable === "email" ? "Can get email" : view.reachable === "unsubscribed" ? "Unsubscribed from email" : "No email address"}</span>
          </div>
        )}
      </div>
      {s && (
        <div className="grid g2" style={{ alignItems: "stretch" }}>
          <div className="card">
            <h3>Compared with other buyers</h3>
            {s.ranks ? <div className="rings mt16"><Ring label="Lifetime value" value={money(s.ranks.lifetimeValue.value)} share={s.ranks.lifetimeValue.higherThan} /><Ring label="Average order" value={money(s.ranks.orderValue.value)} share={s.ranks.orderValue.higherThan} /><Ring label="Orders" value={num(s.ranks.orders.value)} share={s.ranks.orders.higherThan} /></div> : <p className="muted">No order yet, so there is nothing to compare.</p>}
          </div>
          <div className="card">
            <h3>Will they order soon?</h3>
            <div className="lc-big">{LIKELY[s.likelihood.level]}</div>
            <ul className="small" style={{ paddingLeft: 18, margin: "8px 0" }}>{s.likelihood.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
            {s.stage !== "none" && <p className="small muted" style={{ marginBottom: 0 }}>{ZONE[s.zone]}: {ZONE_HINT[s.zone].toLowerCase()}.{s.usualGap !== null && ` Usually orders every ${Math.round(s.usualGap)} days.`}</p>}
          </div>
        </div>
      )}
      <div className="card">
        <div className="tabs">{(["Event history", "Customer details", "Identifiers", "List subscriptions"] as const).map((t) => <button key={t} className={`tab ${tab === t ? "active" : ""}`} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}</div>
        {tab === "Event history" && <CustomerTimeline events={view.events} total={view.eventCount} />}
        {tab === "Customer details" && (
          <>
            <p className="mt0">In audiences: {view.audiences.length ? <span className="chips mt8">{view.audiences.map((a) => <span key={a.id} className="badge plain" style={{ textTransform: "none" }}>{a.name}</span>)}</span> : "none"}</p>
            <table className="table"><tbody>{Object.entries(view.attributes).map(([k, v]) => <tr key={k}><td className="muted">{k.replace(/_/g, " ")}</td><td style={{ overflowWrap: "anywhere" }}>{String(v)}</td></tr>)}</tbody></table>
          </>
        )}
        {tab === "Identifiers" && (
          <>
            <p className="small muted mt0">Every phone, laptop or order account this person uses.</p>
            {view.ids.map((v) => <div key={v} className="row" style={{ padding: "5px 0" }}><span className="mono grow" style={{ overflowWrap: "anywhere" }}>{v}</span>{profile && <button className="needs-edit btn btn-ghost btn-sm" onClick={() => void act(() => api.del(`/profiles/${profile.id}/ids/${encodeURIComponent(v)}`) as unknown as Promise<CustomerView>, "Removed")}>Remove</button>}</div>)}
            {profile && <form className="needs-edit row mt8" onSubmit={(e) => { e.preventDefault(); void act(() => api.post<CustomerView>(`/profiles/${profile.id}/ids`, { userId: id }), "Added"); }}><input className="input mono" aria-label="Visitor id" placeholder="Add a visitor id" value={id} onChange={(e) => setId(e.target.value)} /><button className="btn btn-ghost btn-sm" disabled={!id.trim()}>Add</button></form>}
          </>
        )}
        {tab === "List subscriptions" && (!profile ? <p className="muted">Create a profile with an email address first.</p> : (
          <>
            <div className="row"><div className="grow"><b>Marketing email</b><div className="small muted">{view.reachable === "email" ? "Gets email campaigns and journey emails." : "Gets no marketing email."}</div></div><span className="needs-edit"><Switch on={view.reachable === "email"} label="Marketing email" onChange={(on) => void act(() => api.post<CustomerView>(`/profiles/${profile.id}/subscription`, { on }), on ? "Subscribed" : "Unsubscribed")} /></span></div>
            <h4 className="mt24 mb8">Emails for this customer</h4>
            {!view.emails.length ? <p className="muted">None yet.</p> : <table className="table"><tbody>{view.emails.map((e, i) => <tr key={i}><td><b>{e.name}</b></td><td className="muted">{ago(e.at)}</td><td>{e.clicked_at ? <span className="pos">Clicked {ago(e.clicked_at)}</span> : <span className="muted">No click</span>}</td></tr>)}</tbody></table>}
          </>
        ))}
      </div>
      {editing && <ProfileEditor profile={profile} visitorId={profile ? undefined : view.ids[0]} onClose={() => setEditing(false)} onSaved={(v) => { setEditing(false); onView(v); onChanged(); }} />}
    </div>
  );
}

/** How a number compares with that of other buyers. */
function Ring({ label, value, share }: { label: string; value: string; share: number }) {
  const r = 34, c = 2 * Math.PI * r, p = Math.min(99, Math.round(share * 100));
  return (
    <div className="ring">
      <svg viewBox="0 0 80 80" width="84" role="img" aria-label={`${label} ${value}, higher than ${p}% of buyers`}><circle cx="40" cy="40" r={r} fill="none" stroke="var(--mint-2)" strokeWidth="7" /><circle cx="40" cy="40" r={r} fill="none" stroke="var(--forest-3)" strokeWidth="7" strokeLinecap="round" strokeDasharray={`${share * c} ${c}`} opacity={share ? 1 : 0} transform="rotate(-90 40 40)" /><text x="40" y="45" textAnchor="middle" style={{ font: "700 16px var(--display)", fill: "var(--ink)" }}>{p}%</text></svg>
      <b>{value}</b><span className="small">{label}</span><span className="small muted">higher than {p}% of buyers</span>
    </div>
  );
}

export default function Customers() {
  const toast = useToast();
  const [tab, setTab] = useState<"known" | "visitors">("known");
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQ(typed), 250);
    return () => clearTimeout(t);
  }, [typed]);
  const known = useFetch<CustomerList>(`/profiles?q=${encodeURIComponent(q)}`);
  const visitors = useFetch<AnonymousVisitor[]>(`/profiles/visitors?q=${encodeURIComponent(q)}`);
  const [view, setView] = useState<CustomerView | null>(null);
  const [creating, setCreating] = useState(false);
  const open = (url: string) => void api.get<CustomerView>(url).then(setView).catch((e: unknown) => toast(errMsg(e), "error"));
  const first = known.data?.profiles[0]?.id;
  // Other pages link to one customer.
  const [params] = useSearchParams();
  const [wantId, wantVisitor] = [params.get("id"), params.get("visitor")];
  useEffect(() => {
    if (wantId) open(`/profiles/${encodeURIComponent(wantId)}`);
    else if (wantVisitor) { setTab("visitors"); open(`/profiles/visitors/${encodeURIComponent(wantVisitor)}`); }
  }, [wantId, wantVisitor]);
  useEffect(() => {
    if (first !== undefined && !view && !wantId && !wantVisitor) open(`/profiles/${first}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first]);
  const changed = () => void Promise.all([known.reload(), visitors.reload()]);
  const error = known.error ?? visitors.error;
  const row = (key: string, active: boolean, title: string, sub: string, onClick: () => void) => (
    <button key={key} onClick={onClick} style={{ display: "block", width: "100%", textAlign: "left", border: 0, font: "inherit", color: "inherit", background: active ? "var(--mint-2)" : "transparent", borderRadius: 10, padding: "10px 12px", cursor: "pointer", marginBottom: 2 }}>
      <b style={{ display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</b><span className="small muted">{sub}</span>
    </button>
  );
  return (
    <div className="page">
      <PageHead title="Customer data" sub="One profile per customer, built from every visit and order. Personalization uses it.">
        <input className="input" style={{ width: 240 }} aria-label="Search customers" placeholder={tab === "known" ? "Search name or email" : "Search visitor id"} value={typed} onChange={(e) => setTyped(e.target.value)} />
        <button className="needs-edit btn btn-dark" onClick={() => setCreating(true)}><Icon name="plus" /> New customer</button>
      </PageHead>
      {error ? <div className="card">{error}</div> : (
        <div className="split">
          <div className="card cust-list">
            <div className="tabs" style={{ marginBottom: 10 }}><button className={`tab ${tab === "known" ? "active" : ""}`} onClick={() => setTab("known")}>Customers {known.data ? num(known.data.total) : ""}</button><button className={`tab ${tab === "visitors" ? "active" : ""}`} onClick={() => setTab("visitors")}>Unknown visitors</button></div>
            {tab === "known" ? (
              !known.data ? <Loading /> : known.data.profiles.length === 0 ? <p className="muted" style={{ padding: 10 }}>{q ? "No customer matches." : "No profiles yet. Open an unknown visitor and give them a name."}</p>
                : known.data.profiles.map((p) => row(String(p.id), view?.profile?.id === p.id, p.name, `${money(p.computed.lifetime_value)} spent · ${p.ids.length} id${p.ids.length === 1 ? "" : "s"} · seen ${ago(p.lastSeen)}`, () => open(`/profiles/${p.id}`)))
            ) : !visitors.data ? <Loading /> : visitors.data.length === 0 ? <p className="muted" style={{ padding: 10 }}>No visitor matches.</p> : (
              <>
                {visitors.data.map((v) => row(v.user_id, !view?.profile && view?.ids[0] === v.user_id, v.user_id, `${money(v.spent)} spent · ${v.events} events · seen ${ago(v.last_seen)}`, () => open(`/profiles/visitors/${encodeURIComponent(v.user_id)}`)))}
                {visitors.data.length === 50 && <p className="small muted" style={{ padding: "0 12px" }}>Top 50 by spend. Search to find others.</p>}
              </>
            )}
          </div>
          {view ? <Details key={view.profile?.id ?? view.ids[0]} view={view} onView={setView} onChanged={changed} onDeleted={() => { setView(null); changed(); }} /> : <div className="card"><Empty title="Pick a customer">Their visits, orders and audiences appear here.</Empty></div>}
        </div>
      )}
      {creating && <ProfileEditor profile={null} onClose={() => setCreating(false)} onSaved={(v) => { setCreating(false); setTab("known"); setView(v); changed(); }} />}
    </div>
  );
}
