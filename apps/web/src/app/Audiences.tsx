import { useState } from "react";
import { api, errMsg } from "../api.ts";
import type { AudienceRow, Condition, Operator } from "../types.ts";

type AudienceDraft = Pick<AudienceRow, "name" | "description" | "match" | "conditions">;
import { useFetch, Modal, Field, Loading, Empty, Icon, PageHead, useToast } from "../ui.tsx";

const ATTRS = ["device", "country", "plan", "source", "returning", "cart_value", "language", "url", "visits_7d", "days_since_visit", "cart_abandoned", "lifecycle_stage", "lifecycle_phase", "spend_group", "winback_zone", "order_likelihood", "days_since_order", "favorite_category"];
const OP_LABEL: Record<Operator, string> = { equals: "equals", not_equals: "does not equal", contains: "contains", not_contains: "does not contain", gt: "greater than", lt: "less than", in: "is one of (comma list)", exists: "exists" };

function AudienceEditor({ initial, onClose, onSaved }: { initial: AudienceRow | null; onClose: () => void; onSaved: (a: AudienceRow) => void }) {
  const toast = useToast();
  const [a, setA] = useState<AudienceDraft>(() => initial ? structuredClone(initial) : { name: "", description: "", match: "all", conditions: [{ attribute: "device", operator: "equals", value: "mobile" }] });
  const set = <K extends keyof AudienceDraft>(k: K, v: AudienceDraft[K]) => setA((x) => ({ ...x, [k]: v }));
  const setCond = (i: number, patch: Partial<Condition>) => set("conditions", a.conditions.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  async function save() {
    try {
      const saved = initial ? await api.put<AudienceRow>(`/audiences/${initial.id}`, a) : await api.post<AudienceRow>("/audiences", a);
      toast("Audience saved");
      onSaved(saved);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  return (
    <Modal title={initial ? `Edit ${initial.name}` : "New audience"} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" onClick={save}>Save audience</button></>}>
      <Field label="Name"><input className="input" value={a.name} onChange={(e) => set("name", e.target.value)} autoFocus /></Field>
      <Field label="Description"><input className="input" value={a.description} onChange={(e) => set("description", e.target.value)} /></Field>
      <div className="row mb8">
        <b>Visitors match</b>
        <select className="input" style={{ width: 110 }} value={a.match} onChange={(e) => set("match", e.target.value as AudienceDraft["match"])}><option value="all">all</option><option value="any">any</option></select>
        <b>of these conditions</b>
      </div>
      <datalist id="attrs">{ATTRS.map((x) => <option key={x} value={x} />)}</datalist>
      {a.conditions.map((c, i) => (
        <div key={i} className="cond-row">
          <input className="input mono" list="attrs" value={c.attribute} onChange={(e) => setCond(i, { attribute: e.target.value })} placeholder="attribute" />
          <select className="input" value={c.operator} onChange={(e) => setCond(i, { operator: e.target.value as Operator })}>
            {Object.entries(OP_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input className="input" value={c.value ?? ""} disabled={c.operator === "exists"} onChange={(e) => setCond(i, { value: e.target.value })} placeholder="value" />
          <button className="btn btn-ghost btn-sm" onClick={() => set("conditions", a.conditions.filter((_, j) => j !== i))}><Icon name="trash" size={15} /></button>
        </div>
      ))}
      <button className="btn btn-ghost btn-sm" onClick={() => set("conditions", [...a.conditions, { attribute: "", operator: "equals", value: "" }])}><Icon name="plus" size={15} /> Add condition</button>
      <p className="small muted mt16">Attributes come from the SDK: <code>Vireo.init({"{"} attributes: {"{"} device: "mobile", plan: "pro" {"}"} {"}"})</code>. Any attribute name works.</p>
      <p className="small muted">Vireo works these out itself from past visits: <code>visits_7d</code> (page views in 7 days), <code>days_since_visit</code>, <code>cart_abandoned</code> (true or false) and <code>favorite_category</code>. From their orders: <code>lifecycle_stage</code> (none, one, repeat, loyal), <code>lifecycle_phase</code>, <code>spend_group</code>, <code>winback_zone</code> and <code>order_likelihood</code>. The easy way: choose a group in Lifecycles and save it as an audience.</p>
    </Modal>
  );
}

export default function Audiences() {
  const { data, reload } = useFetch<AudienceRow[]>("/audiences");
  // "new" opens an empty editor; a row opens it for editing.
  const [editing, setEditing] = useState<AudienceRow | "new" | null>(null);
  return (
    <div className="page">
      <PageHead title="Audiences" sub="Reusable segments for experiments, flag rules and personalization.">
        <button className="needs-edit btn btn-dark" onClick={() => setEditing("new")}><Icon name="plus" /> New audience</button>
      </PageHead>
      {!data ? <Loading /> : data.length === 0 ? <div className="card"><Empty title="No audiences">Create segments like "Mobile visitors" or "Enterprise accounts".</Empty></div> : (
        <div className="grid g3">
          {data.map((a) => (
            <div key={a.id} className="card">
              <div className="card-head">
                <span style={{ width: 36, height: 36, borderRadius: 10, background: "var(--forest)", color: "var(--lime)", display: "grid", placeItems: "center" }}><Icon name="users" size={17} /></span>
                <div className="grow"><h3>{a.name}</h3><div className="small muted">{a.description}</div></div>
              </div>
              <div className="small" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {a.conditions.map((c, i) => (
                  <div key={i}>
                    {i > 0 && <span className="badge plain" style={{ marginRight: 6 }}>{a.match === "any" ? "or" : "and"}</span>}
                    <code>{c.attribute}</code> {OP_LABEL[c.operator]} {c.operator !== "exists" && <b>{String(c.value)}</b>}
                  </div>
                ))}
              </div>
              <div className="row mt16">
                <button className="needs-edit btn btn-ghost btn-sm" onClick={() => setEditing(a)}>Edit</button>
                <button className="needs-edit btn btn-ghost btn-sm" onClick={async () => { if (confirm(`Delete "${a.name}"? Experiments using it will target everyone.`)) { await api.del(`/audiences/${a.id}`); reload(); } }}><Icon name="trash" size={15} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && <AudienceEditor initial={editing === "new" ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </div>
  );
}
