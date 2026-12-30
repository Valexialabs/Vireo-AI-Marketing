// Journeys: a planned series of messages for a group of customers, and who has reached which step.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ago, api, num, pct } from "../api.ts";
import { Badge, Empty, Field, Icon, Loading, Modal, PageHead, useFetch, useSave } from "../ui.tsx";
import type { AudienceRow, Journey, JourneyStatus, JourneyStep } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";

const CHANNEL: Record<JourneyStep["channel"], string> = { message: "On the website", email: "Email", webhook: "Another system" };
const STATUS: Record<JourneyStatus, [label: string, style: string]> = { draft: ["Draft", "draft"], live: ["Live", "running"], paused: ["Paused", "paused"], completed: ["Completed", "concluded"] };
const Status = ({ s }: { s: JourneyStatus }) => <Badge status={STATUS[s][1]}>{STATUS[s][0]}</Badge>;
const newId = (): string => `s${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
const step = (name: string, wait_days: number, headline = "", body = "", button = "", url = "", channel: JourneyStep["channel"] = "message"): JourneyStep => ({ id: newId(), name, channel, wait_days, headline, body, button, url, style: "side" });
const STARTS: { name: string; hint: string; exit: string; steps: () => JourneyStep[] }[] = [
  { name: "Welcome", hint: "Greet new visitors and help them to a first order", exit: "purchase", steps: () => [step("Say hello", 0, "Welcome", "Good to have you here. Start with what others love.", "See favourites", "/"), step("Remind", 3, "Still looking around?", "Our guide helps you choose.", "Read the guide", "/")] },
  { name: "Win back", hint: "Bring customers back who stay away", exit: "purchase", steps: () => [step("We miss you", 0, "It has been a while, {name}", "See what is new since your last visit.", "", "", "email"), step("On the site", 5, "Welcome back", "Here is what is new.", "Have a look", "/")] },
  { name: "Empty", hint: "Start with nothing and build your own", exit: "purchase", steps: () => [] },
];

function NewJourney({ audience, audiences, onClose }: { audience: string; audiences: AudienceRow[]; onClose: () => void }) {
  const go = useNavigate();
  const { save, busy } = useSave();
  const [start, setStart] = useState(0);
  const [name, setName] = useState("");
  const [who, setWho] = useState(audience);
  const create = () => save(async () => {
    const s = STARTS[start]!;
    const j = await api.post<Journey>("/journeys", { name, audience_id: Number(who) || null, exit_event: s.exit, steps: s.steps() });
    go(`/app/journeys/${j.id}`);
  });
  return (
    <Modal title="New journey" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy || !name.trim()} onClick={() => void create()}>Create</button></>}>
      <Field label="Name"><input className="input" aria-label="Journey name" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="For"><select className="input" aria-label="Audience" value={who} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
      <Field label="Start with"><div className="cards3">{STARTS.map((s, i) => <button type="button" key={s.name} className={`pick ${start === i ? "active" : ""}`} aria-pressed={start === i} onClick={() => setStart(i)}><b>{s.name}</b><div className="small muted">{s.hint}</div></button>)}</div></Field>
    </Modal>
  );
}

export default function Journeys() {
  const go = useNavigate();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useFetch<Journey[]>("/journeys");
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  const { save } = useSave();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState("");
  const [tag, setTag] = useState("");
  const [sort, setSort] = useState("updated");
  const adding = params.get("new");
  const inAll = (j: Journey, skip: string): boolean =>
    (skip === "status" || !status || j.status === status) && (skip === "channel" || !channel || j.steps.some((s) => s.channel === channel)) && (skip === "tag" || !tag || j.tags.includes(tag)) && `${j.name} ${j.tags.join(" ")}`.toLowerCase().includes(q.trim().toLowerCase());
  const count = (skip: string, test: (j: Journey) => boolean): number => (data ?? []).filter((j) => inAll(j, skip) && test(j)).length;
  const people = (j: Journey): number => j.active + j.done + j.exited;
  const shown = (data ?? []).filter((j) => inAll(j, "")).sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : sort === "people" ? people(b) - people(a) : b.updated_at.localeCompare(a.updated_at)));
  const chips = (label: string, skip: string, value: string, set: (v: string) => void, options: [string, string][], test: (j: Journey, v: string) => boolean) => (
    <div className="jn-group"><b className="small muted">{label}</b><div className="chips">{options.map(([v, l]) => <button key={v} className={`chip ${value === v ? "active" : ""}`} aria-pressed={value === v} onClick={() => set(value === v ? "" : v)}>{l} {count(skip, (j) => test(j, v))}</button>)}</div></div>
  );
  const tags = [...new Set((data ?? []).flatMap((j) => j.tags))].sort();
  const copy = (j: Journey) => save(async () => {
    const c = await api.post<Journey>("/journeys", { name: `${j.name} (copy)`, tags: j.tags, audience_id: j.audience_id, exit_event: j.exit_event, steps: j.steps });
    go(`/app/journeys/${c.id}`);
  }, "Copied");
  return (
    <div className="page">
      <PageHead title="Journeys" sub="A series of messages that follows each customer, step by step.">{can("customers", "edit") && <button className="btn btn-dark" onClick={() => setParams({ new: "0" })}><Icon name="plus" /> New journey</button>}</PageHead>
      {error ? <div className="card">{error}</div> : !data ? <Loading /> : (
        <>
          <div className="card mb16">
            <div className="row wrap"><input className="input grow" style={{ minWidth: 200 }} aria-label="Search journeys" placeholder="Search name or tag" value={q} onChange={(e) => setQ(e.target.value)} /><select className="input" style={{ width: 190 }} aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="updated">Last changed first</option><option value="name">By name</option><option value="people">Most people first</option></select></div>
            <div className="row wrap top mt16" style={{ gap: 24 }}>
              {chips("Status", "status", status, setStatus, Object.entries(STATUS).map(([k, v]) => [k, v[0]]), (j, v) => j.status === v)}
              {chips("Channel", "channel", channel, setChannel, Object.entries(CHANNEL), (j, v) => j.steps.some((s) => s.channel === v))}
              {tags.length > 0 && chips("Tags", "tag", tag, setTag, tags.map((t) => [t, t]), (j, v) => j.tags.includes(v))}
            </div>
          </div>
          <div className="card" style={{ overflowX: "auto" }}>
            {!shown.length ? <Empty title={data.length ? "Nothing matches" : "No journeys yet"}>{data.length ? "Change the search or the filters." : "Create one to greet new visitors or win customers back."}</Empty> : (
              <table className="table">
                <thead><tr><th>Journey</th><th>Status</th><th>For</th><th>Steps</th><th className="num">In it now</th><th className="num">Left with goal</th><th className="num">Finished</th><th /></tr></thead>
                <tbody>{shown.map((j) => (
                  <tr key={j.id}>
                    <td><Link to={`/app/journeys/${j.id}`}><b>{j.name}</b></Link><div className="small muted">Changed {ago(j.updated_at)}{j.tags.map((t) => ` · ${t}`)}</div></td>
                    <td><Status s={j.status} /></td>
                    <td>{j.audience_id ? audiences?.find((a) => a.id === j.audience_id)?.name ?? "Deleted audience" : "Everyone"}</td>
                    <td>{j.steps.length}<div className="small muted">{[...new Set(j.steps.map((s) => CHANNEL[s.channel]))].join(", ")}</div></td>
                    <td className="num">{num(j.active)}</td><td className="num">{num(j.exited)}</td><td className="num">{num(j.done)}</td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{can("customers", "edit") && <><button className="btn btn-ghost btn-sm" aria-label={`Copy ${j.name}`} onClick={() => void copy(j)}>Copy</button> <button className="btn btn-ghost btn-sm" aria-label={`Delete ${j.name}`} onClick={async () => { if (confirm(`Delete "${j.name}"? Its results are deleted too.`) && (await save(() => api.del(`/journeys/${j.id}`), "Deleted"))) void reload(); }}><Icon name="trash" size={15} /></button></>}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </div>
        </>
      )}
      {adding !== null && audiences && <NewJourney audience={adding === "0" ? "" : adding} audiences={audiences} onClose={() => setParams({}, { replace: true })} />}
    </div>
  );
}

// ------------------------------------------------------------------ one journey
type Draft = Pick<Journey, "name" | "tags" | "audience_id" | "starts_at" | "ends_at" | "exit_event" | "steps">;
const draftOf = (j: Journey): Draft => ({ name: j.name, tags: j.tags, audience_id: j.audience_id, starts_at: j.starts_at, ends_at: j.ends_at, exit_event: j.exit_event, steps: j.steps });
const date = (d: Date): string => d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

function StepPreview({ s }: { s: JourneyStep }) {
  if (s.channel === "webhook") return <p className="small muted">Sends the event <code>journey.step</code> with this text to your webhooks. Set them up under Developers.</p>;
  const button = s.button && <span className="btn btn-dark btn-sm mt8">{s.button}</span>;
  if (s.channel === "email") return <div className="inset"><div className="small muted">Subject</div><b>{s.headline || "No subject yet"}</b><p style={{ whiteSpace: "pre-wrap" }}>{s.body}</p>{button}</div>;
  if (s.style === "bar") return <div className="msg-stage"><div className="msg-bar"><b>{s.headline || "No headline yet"}</b>{s.body}{s.button && <span className="btn btn-lime btn-sm">{s.button}</span>}</div></div>;
  return <div className="msg-stage"><div className="msg-pop" style={s.style === "side" ? { justifySelf: "end", alignSelf: "end", maxWidth: 220, padding: 14 } : undefined}><h3>{s.headline || "No headline yet"}</h3><div>{s.body}</div>{button}</div></div>;
}

function Emulate({ d, onClose }: { d: Draft; onClose: () => void }) {
  const [join, setJoin] = useState(new Date().toISOString().slice(0, 10));
  const [goal, setGoal] = useState("");
  const from = Date.parse(join || new Date().toISOString().slice(0, 10));
  const open = (!d.starts_at || from >= Date.parse(d.starts_at.slice(0, 10))) && (!d.ends_at || from <= Date.parse(d.ends_at));
  let day = 0;
  const rows = d.steps.map((s) => { day += s.wait_days; const at = from + day * 86400000; return { s, at, left: !!goal && !!d.exit_event && at >= Date.parse(goal) }; });
  return (
    <Modal wide title="Try it out" onClose={onClose} footer={<button className="btn btn-dark" onClick={onClose}>Close</button>}>
      <p className="mt0 muted">See what one customer would get, and when. Nothing is sent.</p>
      <div className="grid g2">
        <Field label="Joins on"><input type="date" className="input" aria-label="Joins on" value={join} onChange={(e) => setJoin(e.target.value)} /></Field>
        {d.exit_event && <Field label={`Reaches the goal (${d.exit_event.replace(/_/g, " ")}) on`} hint="Leave empty if they never do."><input type="date" className="input" aria-label="Reaches the goal on" min={join} value={goal} onChange={(e) => setGoal(e.target.value)} /></Field>}
      </div>
      {!open ? <p className="notice info">Nobody can join on this day. It is outside the dates of the journey.</p> : !rows.length ? <p className="muted">Add a step first.</p> : rows.map(({ s, at, left }) => (
        <div key={s.id} className="row top" style={{ opacity: left ? 0.45 : 1, padding: "10px 0", borderTop: "1px solid #eaf1e5" }}><b style={{ width: 110, flexShrink: 0 }}>{date(new Date(at))}</b><div className="grow"><b>{s.name}</b> <span className="small muted">{CHANNEL[s.channel]}</span>{left ? <p className="small">Not sent: the customer reached the goal and left.</p> : <StepPreview s={{ ...s, headline: s.headline.replaceAll("{name}", "Anna"), body: s.body.replaceAll("{name}", "Anna") }} />}</div></div>
      ))}
      <p className="small muted">A message on the website appears on the first visit on or after its day.</p>
    </Modal>
  );
}

export function JourneyPage() {
  const { id } = useParams();
  const { data, error, setData } = useFetch<Journey>(`/journeys/${id}`, [id]);
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data || !audiences) return <Loading />;
  return <Builder key={data.id} j={data} audiences={audiences} onChange={setData} />;
}

function Builder({ j, audiences, onChange }: { j: Journey; audiences: AudienceRow[]; onChange: (j: Journey) => void }) {
  const { can } = useAuth();
  const { save, busy } = useSave();
  const [d, setD] = useState<Draft>(() => draftOf(j));
  const [tags, setTags] = useState(j.tags.join(", "));
  const [open, setOpen] = useState<string | null>(j.steps[0]?.id ?? null);
  const [trying, setTrying] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const { data: reach } = useFetch<{ customers: number; email: number }>(`/journeys/reach/${d.audience_id ?? 0}`, [d.audience_id]);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const setStep = (i: number, patch: Partial<JourneyStep>) => set({ steps: d.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const move = (from: number, to: number) => { const steps = [...d.steps]; const [s] = steps.splice(from, 1); if (s) steps.splice(to, 0, s); set({ steps }); };
  const body = { ...d, tags: tags.split(",").map((t) => t.trim()).filter(Boolean) };
  const dirty = JSON.stringify(body) !== JSON.stringify(draftOf(j));
  const live = j.status === "live";
  const locked = live || !can("customers", "edit");
  // People wait at a numbered step, so saved steps stay where they are while someone is inside.
  const fixed = (i: number): boolean => locked || (j.active > 0 && i < j.steps.length);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const take = (n: Journey) => { onChange(n); setD(draftOf(n)); setTags(n.tags.join(", ")); };
  const store = () => save(async () => take(await api.put<Journey>(`/journeys/${j.id}`, body)), "Saved");
  const status = (to: "live" | "paused") => save(async () => {
    if (dirty && to === "live") take(await api.put<Journey>(`/journeys/${j.id}`, body));
    take(await api.post<Journey>(`/journeys/${j.id}/status`, { status: to }));
  }, to === "live" ? "The journey is live" : "Paused");
  const add = () => { const s = step(`Step ${d.steps.length + 1}`, d.steps.length ? 3 : 0); set({ steps: [...d.steps, s] }); setOpen(s.id); };
  const total = j.active + j.done + j.exited;
  return (
    <div className="page">
      <PageHead crumb={<Link to="/app/journeys" className="small muted">Journeys ›</Link>} title={d.name || "Journey"} sub={<><Status s={j.status} /> {dirty && <span className="small">Changes not saved</span>}</>}>
        <button className="btn btn-ghost" onClick={() => setTrying(true)}><Icon name="eye" size={15} /> Try it out</button>
        {can("customers", "edit") && <>{!live && <button className="btn btn-ghost" disabled={busy || !dirty} onClick={() => void store()}>Save</button>}{live ? <button className="btn btn-dark" disabled={busy} onClick={() => void status("paused")}><Icon name="pause" size={15} /> Pause</button> : <button className="btn btn-lime" disabled={busy} onClick={() => void status("live")}><Icon name="play" size={15} /> Go live</button>}</>}
      </PageHead>
      {live && <p className="notice info" style={{ marginTop: 0 }}>This journey is live. Pause it to make changes. People keep their place.</p>}
      {!live && j.active > 0 && <p className="notice info" style={{ marginTop: 0 }}>{num(j.active)} people are in this journey. You can change the words or add steps at the end. To move or remove steps, make a copy.</p>}
      <div className="split jn-split">
        <div>
          <div className="card mb16">
            <fieldset disabled={locked} className="plain">
              <Field label="Name"><input className="input" aria-label="Name" value={d.name} onChange={(e) => set({ name: e.target.value })} /></Field>
              <Field label="Tags" hint="Separate with commas."><input className="input" aria-label="Tags" value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
              <h3 className="mt16 mb8">Who joins</h3>
              <Field label="Audience"><select className="input" aria-label="Audience" value={d.audience_id ?? ""} onChange={(e) => set({ audience_id: Number(e.target.value) || null })}><option value="">Everyone</option>{audiences.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></Field>
              <div className="inset"><span className="lc-big">{reach ? num(reach.customers) : "…"}</span><div className="small muted">customers in this audience now, {reach ? num(reach.email) : "…"} of them can get email</div></div>
              <div className="grid g2">
                <Field label="Starts"><input type="date" className="input" aria-label="Starts" value={d.starts_at?.slice(0, 10) ?? ""} onChange={(e) => set({ starts_at: e.target.value ? `${e.target.value}T00:00:00.000Z` : null })} /></Field>
                <Field label="Ends"><input type="date" className="input" aria-label="Ends" value={d.ends_at?.slice(0, 10) ?? ""} onChange={(e) => set({ ends_at: e.target.value ? `${e.target.value}T23:59:59.000Z` : null })} /></Field>
              </div>
              <p className="small muted" style={{ marginTop: 0 }}>Empty: starts when you go live, and runs until you pause it.</p>
              <h3 className="mt16 mb8">When they leave early</h3>
              <Field label="As soon as they do" hint="The rest of the steps are then skipped. Empty: nobody leaves early."><input className="input" aria-label="Leaves after event" list="jn-events" value={d.exit_event} onChange={(e) => set({ exit_event: e.target.value })} /></Field>
              <datalist id="jn-events">{["purchase", "add_to_cart", "signup"].map((e) => <option key={e} value={e} />)}</datalist>
            </fieldset>
          </div>
          <div className="card">
            <h3>Results</h3>
            <dl className="kv"><dt>Joined</dt><dd>{num(total)}</dd><dt>In it now</dt><dd>{num(j.active)}</dd><dt>Left with the goal</dt><dd>{num(j.exited)}{total > 0 && ` (${pct(j.exited / total)})`}</dd><dt>Got every step</dt><dd>{num(j.done)}</dd></dl>
            {d.steps.some((s) => s.channel === "email") && <><a className="btn btn-ghost btn-sm" href={`/api/journeys/${j.id}/emails.csv`}><Icon name="download" size={15} /> Emails that are due (CSV)</a><p className="small muted">Vireo does not send email itself. Your email service sends them, through a webhook or this list.</p></>}
          </div>
        </div>
        <div>
          {d.steps.map((s, i) => {
            const st = j.stats.find((x) => x.id === s.id);
            const on = open === s.id;
            return (
              <div key={s.id} onDragOver={(e) => drag !== null && !fixed(i) && e.preventDefault()} onDrop={() => { if (drag !== null && !fixed(i)) move(drag, i); setDrag(null); }}>
                <div className="jn-wait"><Icon name="clock" size={14} />{i ? "Then wait" : "After joining, wait"} <input type="number" min="0" max="365" className="input" aria-label={`Days before ${s.name}`} disabled={locked} value={s.wait_days} onChange={(e) => setStep(i, { wait_days: Math.min(365, Math.max(0, Math.round(Number(e.target.value)))) })} /> day{s.wait_days === 1 ? "" : "s"}</div>
                <div className={`card jn-step ${drag === i ? "dragging" : ""}`}>
                  <div className="row wrap">
                    {!fixed(i) && <span className="jn-grip" draggable title="Drag to move" aria-hidden="true" onDragStart={() => setDrag(i)} onDragEnd={() => setDrag(null)}>⠿</span>}
                    <button className="link-btn grow no-line" style={{ textAlign: "left" }} aria-expanded={on} onClick={() => setOpen(on ? null : s.id)}><b>{i + 1}. {s.name}</b><div className="small muted">{CHANNEL[s.channel]} · {s.headline || "no text yet"}</div></button>
                    {st && total > 0 && <span className="small muted">{num(st.waiting)} waiting · {num(st.sent)} reached · {num(st.clicks)} clicked{st.sent > 0 && ` (${pct(st.clicks / st.sent)})`}</span>}
                    {!fixed(i) && <><button className="btn btn-ghost btn-sm" aria-label={`Move ${s.name} up`} disabled={i === 0 || fixed(i - 1)} onClick={() => move(i, i - 1)}>↑</button><button className="btn btn-ghost btn-sm" aria-label={`Move ${s.name} down`} disabled={i === d.steps.length - 1} onClick={() => move(i, i + 1)}>↓</button><button className="btn btn-ghost btn-sm" aria-label={`Remove ${s.name}`} onClick={() => set({ steps: d.steps.filter((_, k) => k !== i) })}><Icon name="trash" size={15} /></button></>}
                  </div>
                  {on && (
                    <div className="mt16">
                      <fieldset disabled={locked} className="plain">
                        <div className="grid g2">
                          <Field label="Step name"><input className="input" aria-label="Step name" value={s.name} onChange={(e) => setStep(i, { name: e.target.value })} /></Field>
                          <Field label="Channel"><select className="input" aria-label="Channel" value={s.channel} onChange={(e) => setStep(i, { channel: e.target.value as JourneyStep["channel"] })}>{Object.entries(CHANNEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                        </div>
                        {s.channel === "message" && <Field label="Looks like"><select className="input" aria-label="Looks like" value={s.style} onChange={(e) => setStep(i, { style: e.target.value as JourneyStep["style"] })}><option value="side">A small card in the corner</option><option value="middle">A window in the middle</option><option value="bar">A bar at the top</option></select></Field>}
                        <Field label={s.channel === "email" ? "Subject" : "Headline"}><input className="input" aria-label="Headline" value={s.headline} onChange={(e) => setStep(i, { headline: e.target.value })} /></Field>
                        <Field label="Text" hint={s.channel === "email" ? "{name} becomes the customer's name." : undefined}><textarea className="input" aria-label="Text" value={s.body} onChange={(e) => setStep(i, { body: e.target.value })} /></Field>
                        <div className="grid g2">
                          <Field label="Button"><input className="input" aria-label="Button" value={s.button} onChange={(e) => setStep(i, { button: e.target.value })} /></Field>
                          <Field label="Button opens" hint={s.channel === "email" ? "Must start with https://" : undefined}><input className="input" aria-label="Button opens" placeholder={s.channel === "email" ? "https://" : "/"} value={s.url} onChange={(e) => setStep(i, { url: e.target.value })} /></Field>
                        </div>
                      </fieldset>
                      <StepPreview s={s} />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
          {!d.steps.length && <div className="card"><Empty title="No steps yet">Add the first message this customer should get.</Empty></div>}
          {!locked && d.steps.length < 20 && <button className="btn btn-ghost mt16" onClick={add}><Icon name="plus" size={15} /> Add a step</button>}
        </div>
      </div>
      {trying && <Emulate d={d} onClose={() => setTrying(false)} />}
    </div>
  );
}
