import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { api, num, signedPct, pct, ago, errMsg } from "../api.ts";
import { useFetch, Modal, Field, Badge, Loading, Empty, Icon, PageHead, Switch, useToast } from "../ui.tsx";
import type { Autopilot } from "@vireo/db/types";
import type { AudienceRow, ExperimentListItem, ExperimentMode, ExperimentRow, ExperimentStatus, Json, Metric, PageChange } from "../types.ts";
import PageEdits from "./PageEdits.tsx";

// Form state keeps raw text (weights, payload JSON); save() converts it.
type VariationDraft = { key: string; name: string; weight: number | string; payload?: Record<string, Json>; payloadText: string; changes?: PageChange[]; combo?: Record<string, string>; redirect?: string };
type ExperimentDraft = Pick<ExperimentRow, "name" | "key" | "hypothesis" | "page_url" | "traffic_allocation" | "mode" | "stats" | "group_name" | "group_size"> & {
  audience_id: number | string | null;
  variations: VariationDraft[];
  metrics: Metric[];
  autopilot: Autopilot | null;
};
const PILOT: Autopilot = { min_visitors: 500, min_days: 7, rollout: true, guard: { event: "purchase", max_drop: 5 } };

export const MODES: { id: ExperimentMode; label: string; text: string }[] = [
  { id: "ab", label: "A/B test", text: "Split visitors evenly and learn which version is better." },
  { id: "bandit", label: "Auto-optimize", text: "Send more visitors to whatever works best while the test runs." },
  { id: "multivariate", label: "Combination test", text: "Test several parts of a page at once and see what each part adds." },
];

type Idea = { name: string; hypothesis: string; page: string; metric: Metric; variation: string };
const IDEAS: Idea[] = [
  { name: "Benefit headline", variation: "Benefit first", page: "/", metric: { event: "cta_click", name: "CTA clicks" }, hypothesis: "If the headline says what the visitor gets instead of what we are, more people will click, because the value is clear at once." },
  { name: "Reviews next to the button", variation: "With reviews", page: "/product*", metric: { event: "add_to_cart", name: "Added to cart" }, hypothesis: "If we show a customer review next to the buy button, more people will add to cart, because others already trust us." },
  { name: "Shorter form", variation: "Three fields", page: "/signup", metric: { event: "signup", name: "Sign-ups" }, hypothesis: "If we ask for three fields instead of eight, more people will finish, because it takes less effort." },
  { name: "Free delivery message", variation: "Message on top", page: "/cart", metric: { event: "purchase", name: "Purchases" }, hypothesis: "If the cart shows how much is missing for free delivery, more people will order, because the extra cost disappears." },
  { name: "One clear button", variation: "One button", page: "/", metric: { event: "cta_click", name: "CTA clicks" }, hypothesis: "If the page has one main button instead of three equal ones, more people will click it, because there is less to choose." },
  { name: "Yearly price first", variation: "Yearly first", page: "/pricing", metric: { event: "purchase", name: "Purchases" }, hypothesis: "If yearly billing is selected at first, more people will pick it, because the lower monthly price stands out." },
];

interface Part {
  name: string;
  options: { name: string; changes: PageChange[] }[];
}
const blankParts = (): Part[] => ["Headline", "Button"].map((name) => ({ name, options: [{ name: "Current", changes: [] }, { name: "New", changes: [] }] }));
/** Every combination of the options, the unchanged page first. */
function combine(parts: Part[]): VariationDraft[] {
  let rows: { combo: Record<string, string>; changes: PageChange[] }[] = [{ combo: {}, changes: [] }];
  for (const p of parts) rows = rows.flatMap((r) => p.options.map((o) => ({ combo: { ...r.combo, [p.name.trim()]: o.name.trim() }, changes: [...r.changes, ...o.changes] })));
  return rows.map((r, i) => ({ key: i ? `combo_${i}` : "control", name: Object.values(r.combo).join(" + "), weight: 1, payloadText: JSON.stringify(r.combo), ...r }));
}

const blankVariation = (i: number) => ({ name: i === 0 ? "Control" : `Variation ${i}`, key: i === 0 ? "control" : `variation_${i}`, weight: 50, payload: {} });

/** An idea from somewhere else in Vireo, such as a page audit. */
export type StartIdea = Pick<ExperimentRow, "name" | "hypothesis" | "page_url">;

export function ExperimentForm({ initial, start, onClose, onSaved }: { initial?: ExperimentRow | null; start?: StartIdea | null; onClose: () => void; onSaved: (e: ExperimentRow) => void }) {
  const toast = useToast();
  const { data: audiences } = useFetch<AudienceRow[]>("/audiences");
  const editing = !!initial?.id;
  const [f, setF] = useState<ExperimentDraft>(() =>
    initial
      ? { ...initial, variations: initial.variations.map((v) => ({ ...v, payloadText: JSON.stringify(v.payload || {}, null, 0) })) }
      : {
          name: "",
          key: "",
          hypothesis: "",
          page_url: "",
          traffic_allocation: 100,
          audience_id: "",
          variations: [blankVariation(0), blankVariation(1)].map((v) => ({ ...v, payloadText: "{}" })),
          metrics: [{ event: "cta_click", name: "CTA clicks" }],
          mode: "ab",
          stats: "sequential",
          group_name: "",
          group_size: 50,
          autopilot: null,
          ...start,
        },
  );
  const [parts, setParts] = useState<Part[]>(blankParts);
  const [showIdeas, setShowIdeas] = useState(false);
  const [editsOpen, setEditsOpen] = useState<number | null>(null);
  const building = !editing && f.mode === "multivariate";
  const combos = parts.reduce((n, p) => n * p.options.length, 1);
  const setPart = (i: number, p: Part) => setParts(parts.map((x, j) => (j === i ? p : x)));
  const useIdea = (x: Idea) => {
    setF({ ...f, name: x.name, hypothesis: x.hypothesis, page_url: x.page, metrics: [x.metric], variations: f.variations.map((v, i) => (i === 1 ? { ...v, name: x.variation, key: "variation_1" } : v)) });
    setShowIdeas(false);
  };
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof ExperimentDraft>(k: K, v: ExperimentDraft[K]) => setF((x) => ({ ...x, [k]: v }));
  const setVar = <K extends keyof VariationDraft>(i: number, k: K, v: VariationDraft[K]) => set("variations", f.variations.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const setMetric = <K extends keyof Metric>(i: number, k: K, v: Metric[K]) => set("metrics", f.metrics.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const pilot = (patch: Partial<Autopilot>) => setF((x) => ({ ...x, autopilot: { ...(x.autopilot ?? PILOT), ...patch } }));
  const totalWeight = f.variations.reduce((s, v) => s + Number(v.weight || 0), 0);

  async function save() {
    let variations;
    try {
      variations = (building ? combine(parts) : f.variations).map((v) => ({ key: v.key, name: v.name, weight: Number(v.weight), payload: JSON.parse(v.payloadText || "{}"), changes: v.changes, combo: v.combo, redirect: v.redirect }));
    } catch {
      toast("A variation payload is not valid JSON", "error");
      return;
    }
    setSaving(true);
    try {
      const body = { ...f, variations, audience_id: f.audience_id || null };
      const saved = initial?.id ? await api.put<ExperimentRow>(`/experiments/${initial.id}`, body) : await api.post<ExperimentRow>("/experiments", body);
      toast(editing ? "Experiment updated" : "Experiment created");
      onSaved(saved);
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      wide
      title={initial?.id ? `Edit ${initial.name}` : "New experiment"}
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-dark" onClick={save} disabled={saving}>{saving ? "Saving…" : editing ? "Save changes" : "Create experiment"}</button>
        </>
      }
    >
      {!editing && (
        <>
          <button type="button" className="btn btn-ghost btn-sm mb16" onClick={() => setShowIdeas(!showIdeas)}><Icon name="book" size={15} /> Start from a proven idea</button>
          {showIdeas && <div className="cards3 mb16">{IDEAS.map((x) => <button key={x.name} type="button" className="pick" onClick={() => useIdea(x)}><b>{x.name}</b><div className="small muted">{x.hypothesis}</div></button>)}</div>}
        </>
      )}
      <div className="cards3 mb16" role="radiogroup" aria-label="Type of test">
        {MODES.map((m) => (
          <button key={m.id} type="button" role="radio" aria-checked={f.mode === m.id} disabled={editing && (initial?.status === "running" || (m.id === "multivariate") !== (f.mode === "multivariate"))} className={`pick ${f.mode === m.id ? "active" : ""}`} onClick={() => setF({ ...f, mode: m.id, autopilot: m.id === "bandit" ? null : f.autopilot })}><b>{m.label}</b><div className="small muted">{m.text}</div></button>
        ))}
      </div>
      <div className="grid g2">
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Homepage hero headline" autoFocus /></Field>
        <Field label="Key" hint={editing ? "Keys can't change after creation" : "Used in the SDK. Leave blank to generate from the name."}>
          <input className="input mono" value={f.key} disabled={editing} onChange={(e) => set("key", e.target.value)} placeholder="homepage_hero" />
        </Field>
      </div>
      <Field label="Hypothesis" hint="If we…, then…, because…">
        <textarea className="input" rows={2} value={f.hypothesis} onChange={(e) => set("hypothesis", e.target.value)} />
      </Field>
      <div className="grid g3">
        <Field label="Page address" hint="End with * to match every page below it, like /shop*"><input className="input" value={f.page_url} onChange={(e) => set("page_url", e.target.value)} placeholder="/pricing" /></Field>
        <Field label="Audience">
          <select className="input" value={f.audience_id || ""} onChange={(e) => set("audience_id", e.target.value)}>
            <option value="">Everyone</option>
            {audiences?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </Field>
        <Field label={`Traffic allocation: ${f.traffic_allocation}%`}>
          <input type="range" min="0" max="100" value={f.traffic_allocation} onChange={(e) => set("traffic_allocation", Number(e.target.value))} />
        </Field>
      </div>

      {building && (
        <>
          <h3 className="mt8 mb8">Parts to test</h3>
          {parts.map((p, i) => (
            <div key={i} className="inset">
              <div className="row mb8"><b className="small">Part</b><input className="input" style={{ width: 240 }} aria-label={`Name of part ${i + 1}`} value={p.name} onChange={(e) => setPart(i, { ...p, name: e.target.value })} />{parts.length > 1 && <button type="button" className="btn btn-ghost btn-sm right" onClick={() => setParts(parts.filter((_, j) => j !== i))}>Remove part</button>}</div>
              {p.options.map((o, k) => (
                <div key={k} className="mb8" style={{ paddingLeft: 14, borderLeft: "3px solid var(--line)" }}>
                  <div className="row mb8"><input className="input" style={{ width: 240 }} aria-label={`Option ${k + 1} of ${p.name}`} value={o.name} onChange={(e) => setPart(i, { ...p, options: p.options.map((x, j) => (j === k ? { ...x, name: e.target.value } : x)) })} />{k === 0 ? <span className="small muted">the page as it is now</span> : p.options.length > 2 && <button type="button" className="btn btn-ghost btn-sm" aria-label="Remove option" onClick={() => setPart(i, { ...p, options: p.options.filter((_, j) => j !== k) })}><Icon name="trash" size={15} /></button>}</div>
                  {k > 0 && <PageEdits page={f.page_url} changes={o.changes} onChange={(changes) => setPart(i, { ...p, options: p.options.map((x, j) => (j === k ? { ...x, changes } : x)) })} />}
                </div>
              ))}
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPart(i, { ...p, options: [...p.options, { name: `Option ${p.options.length + 1}`, changes: [] }] })}><Icon name="plus" size={15} /> Add option</button>
            </div>
          ))}
          <div className="row"><button type="button" className="btn btn-ghost btn-sm" disabled={parts.length >= 5} onClick={() => setParts([...parts, { name: `Part ${parts.length + 1}`, options: [{ name: "Current", changes: [] }, { name: "New", changes: [] }] }])}><Icon name="plus" size={15} /> Add part</button><span className={combos > 32 ? "neg small" : "small muted"}>{combos} combinations{combos > 32 ? ", but 32 is the most. Take out an option." : ""}</span></div>
        </>
      )}
      {!building && <><h3 className="mt8 mb8">Variations</h3>
      {f.mode === "bandit" && <p className="small muted" style={{ marginTop: 0 }}>These weights are the starting point. While the test runs, Vireo moves visitors to the versions that do best and always keeps at least 5% on each.</p>}
      <div className="var-row small muted" style={{ fontWeight: 600 }}><span>Name / key</span><span>Payload (JSON delivered to the SDK)</span><span>Weight</span><span /></div>
      {f.variations.map((v, i) => (
        <div key={i} className="mb8"><div className="var-row">
          <div>
            <input className="input" value={v.name} onChange={(e) => setVar(i, "name", e.target.value)} />
            <input className="input mono mt8" value={v.key} onChange={(e) => setVar(i, "key", e.target.value)} disabled={editing && initial?.status === "running"} />
          </div>
          <textarea className="input mono" style={{ minHeight: 76 }} value={v.payloadText} onChange={(e) => setVar(i, "payloadText", e.target.value)} />
          <div>
            <input className="input" type="number" min="0" value={v.weight} onChange={(e) => setVar(i, "weight", e.target.value)} />
            <div className="small muted mt8">{totalWeight ? Math.round((Number(v.weight) / totalWeight) * 100) : 0}%</div>
          </div>
          <button className="btn btn-ghost btn-sm" disabled={f.variations.length <= 2 || i === 0} onClick={() => set("variations", f.variations.filter((_, j) => j !== i))} title="Remove"><Icon name="trash" size={15} /></button>
        </div>
        {i > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditsOpen(editsOpen === i ? null : i)}><Icon name="target" size={15} /> Change the page without code{v.changes?.length ? ` (${v.changes.length})` : ""}</button>}
        {i > 0 && f.mode !== "multivariate" && <label className="row mt8 small"><span className="muted">Or send these visitors to another page</span><input className="input mono" style={{ width: 260 }} aria-label={`Other page for ${v.name}`} value={v.redirect ?? ""} placeholder="/pricing-new" onChange={(e) => setVar(i, "redirect", e.target.value)} /></label>}
        {i > 0 && editsOpen === i && <div className="inset mt8"><PageEdits page={f.page_url} changes={v.changes ?? []} onChange={(c) => setVar(i, "changes", c)} /></div>}
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={() => set("variations", [...f.variations, { ...blankVariation(f.variations.length), payloadText: "{}" }])}><Icon name="plus" size={15} /> Add variation</button></>}

      <h3 className="mt24 mb8">Metrics <span className="muted small" style={{ fontFamily: "var(--body)", fontWeight: 400 }}>— the first is the primary metric</span></h3>
      {f.metrics.map((m, i) => (
        <div key={i} className="row mb8">
          <input className="input mono" placeholder="event_name" value={m.event} onChange={(e) => setMetric(i, "event", e.target.value)} />
          <input className="input" placeholder="Display name" value={m.name ?? ""} onChange={(e) => setMetric(i, "name", e.target.value)} />
          {i === 0 ? <span className="badge running plain" style={{ whiteSpace: "nowrap" }}>Primary</span> : <button className="btn btn-ghost btn-sm" onClick={() => set("metrics", f.metrics.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button>}
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={() => set("metrics", [...f.metrics, { event: "", name: "" }])}><Icon name="plus" size={15} /> Add metric</button>

      {f.mode !== "bandit" && (
        <>
          <div className="row mt24 mb8"><h3 style={{ margin: 0 }}>Autopilot</h3><Switch label="Autopilot" on={!!f.autopilot} onChange={(on) => setF({ ...f, autopilot: on ? PILOT : null, ...(on ? { stats: "sequential" as const } : {}) })} /><span className="small muted">Stops versions that lose and ends the test when one clearly wins.</span></div>
          {f.autopilot && (
            <div className="inset">
              <div className="grid g2">
                <Field label="Visitors per version, at least"><input className="input" type="number" min="100" value={f.autopilot.min_visitors} onChange={(e) => pilot({ min_visitors: Number(e.target.value) })} /></Field>
                <Field label="Days before a winner is called, at least" hint="Seven days cover every day of the week."><input className="input" type="number" min="1" max="90" value={f.autopilot.min_days} onChange={(e) => pilot({ min_days: Number(e.target.value) })} /></Field>
                <Field label="Event to protect" hint="A version is stopped as soon as this clearly falls. Leave empty for none."><input className="input mono" value={f.autopilot.guard?.event ?? ""} placeholder="purchase" onChange={(e) => pilot({ guard: e.target.value ? { event: e.target.value, max_drop: f.autopilot?.guard?.max_drop ?? 5 } : null })} /></Field>
                {f.autopilot.guard && <Field label="Stop when it falls by (%)"><input className="input" type="number" min="0" max="90" value={f.autopilot.guard.max_drop} onChange={(e) => pilot({ guard: { event: f.autopilot!.guard!.event, max_drop: Number(e.target.value) } })} /></Field>}
              </div>
              <label className="row small"><input type="checkbox" checked={f.autopilot.rollout} onChange={(e) => pilot({ rollout: e.target.checked })} /> Show the winner to everyone when the test ends</label>
            </div>
          )}
        </>
      )}

      <h3 className="mt24 mb8">Advanced</h3>
      <div className="grid g3">
        <Field label="When may I look at the results?" hint={f.stats === "sequential" ? "The confidence stays correct however often you look." : "Only trust the result at the planned number of visitors."}>
          <select className="input" value={f.stats} disabled={!!f.autopilot} onChange={(e) => set("stats", e.target.value as ExperimentRow["stats"])}><option value="sequential">At any time</option><option value="fixed">Only at the end (classic test)</option></select>
        </Field>
        <Field label="Exclusive group" hint="Tests in the same group never share a visitor. Leave empty for none."><input className="input" value={f.group_name} disabled={initial?.status === "running"} placeholder="checkout_tests" onChange={(e) => set("group_name", e.target.value)} /></Field>
        {f.group_name.trim() && <Field label={`Share of the group: ${f.group_size}%`}><input type="range" min="5" max="100" step="5" value={f.group_size} disabled={initial?.status === "running"} onChange={(e) => set("group_size", Number(e.target.value))} /></Field>}
      </div>
    </Modal>
  );
}

export default function Experiments() {
  const { data, error, reload } = useFetch<ExperimentListItem[]>("/experiments");
  const [params, setParams] = useSearchParams();
  const [creating, setCreating] = useState(params.get("new") === "1");
  const [start, setStart] = useState<StartIdea | null>(() => (params.get("name") ? { name: params.get("name")!.slice(0, 120), hypothesis: params.get("hypothesis") ?? "", page_url: params.get("page") ?? "" } : null));
  const [filter, setFilter] = useState<"all" | ExperimentStatus>("all");
  const nav = useNavigate();
  useEffect(() => {
    if (params.get("new")) setParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = (data || []).filter((e) => filter === "all" || e.status === filter);
  return (
    <div className="page">
      <PageHead title="Experiments" sub="A/B tests, auto-optimizing tests and combination tests, with results you can trust.">
        <button className="needs-edit btn btn-dark" onClick={() => setCreating(true)}><Icon name="plus" /> New experiment</button>
      </PageHead>
      <div className="tabs">
        {(["all", "running", "paused", "draft", "concluded"] as const).map((s) => (
          <button key={s} className={`tab ${filter === s ? "active" : ""}`} onClick={() => setFilter(s)} style={{ textTransform: "capitalize" }}>
            {s} {data && <span className="muted">({s === "all" ? data.length : data.filter((e) => e.status === s).length})</span>}
          </button>
        ))}
      </div>
      <div className="card" style={{ padding: 0 }}>
        {error && <p style={{ padding: 20 }}>{error}</p>}
        {!data ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Empty title="No experiments here" action={<button className="needs-edit btn btn-dark" onClick={() => setCreating(true)}>Create one</button>}>Create an experiment to start testing ideas.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr><th style={{ paddingLeft: 20 }}>Experiment</th><th>Status</th><th>Variations</th><th className="num">Visitors</th><th className="num">Best uplift</th><th className="num">Confidence</th><th>Result</th><th>Created</th></tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} className="click" onClick={() => nav(`/app/experiments/${e.id}`)}>
                  <td style={{ paddingLeft: 20 }}><b>{e.name}</b><div className="mono muted">{e.key}{e.group_name && ` · group ${e.group_name}`}</div></td>
                  <td><Badge status={e.status} />{e.rollout === 1 && <div className="small muted">Winner shown to everyone</div>}{e.autopilot && e.status === "running" && <div className="small muted">On autopilot</div>}</td>
                  <td>{e.variations.length}{e.mode !== "ab" && <div className="small muted">{MODES.find((m) => m.id === e.mode)?.label}</div>}</td>
                  <td className="num">{num(e.summary.visitors)}</td>
                  <td className={`num ${(e.summary.bestUplift ?? 0) > 0 ? "pos" : (e.summary.bestUplift ?? 0) < 0 ? "neg" : ""}`}>{signedPct(e.summary.bestUplift)}</td>
                  <td className="num">{pct(e.summary.bestConfidence)}</td>
                  <td>{e.winner ? <Badge status="winner">Winner: {e.variations.find((v) => v.key === e.winner)?.name}</Badge> : e.summary.visitors ? <Badge status={e.summary.leader?.status} /> : <span className="muted">—</span>}</td>
                  <td className="muted">{ago(e.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {creating && (
        <ExperimentForm
          start={start}
          onClose={() => { setCreating(false); setStart(null); }}
          onSaved={(e) => {
            setCreating(false);
            reload();
            nav(`/app/experiments/${e.id}`);
          }}
        />
      )}
    </div>
  );
}
