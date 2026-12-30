import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ago } from "../api.ts";
import { Icon, PageHead, Spinner, Loading, Empty, useToast } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import { errMsg } from "../api.ts";
import type { ItemType, PendingItem, ReviewQueue } from "../types.ts";

const TYPE_ICON: Record<ItemType, IconName> = { experiment: "flask", content: "doc", campaign: "target", flag: "flag", audience: "users", plan: "calendar" };

export default function Review() {
  const toast = useToast();
  const [data, setData] = useState<ReviewQueue | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () => api.get<ReviewQueue>("/review").then(setData).catch((e: unknown) => toast(errMsg(e), "error"));
  useEffect(() => {
    load();
  }, []);

  async function decide(item: PendingItem, decision: "approve" | "reject") {
    if (decision === "reject" && !confirm(`Reject and delete "${item.title}"?`)) return;
    setBusy(`${item.type}:${item.id}`);
    try {
      await api.post(`/review/${item.type}/${item.id}/${decision}`, {});
      toast(decision === "approve" ? `${item.approveLabel}: done` : "Rejected and deleted");
      window.dispatchEvent(new Event("vireo:review-changed"));
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setBusy(null);
    }
  }

  if (!data) return <Loading />;
  return (
    <div className="page">
      <PageHead title="Review queue" sub="Everything the AI agents created waits here. Approve to start or publish it, or reject to delete it. Nothing goes live without you." />
      {data.pending.length === 0 ? (
        <div className="card"><Empty title="All caught up">No agent drafts are waiting. Ask an agent to design a test, write content or build an audience. <Link to="/app/agents">Open the agent team</Link>.</Empty></div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {data.pending.map((i) => {
            const k = `${i.type}:${i.id}`;
            return (
              <div key={k} className="card row top" style={{ gap: 16 }}>
                <span style={{ width: 40, height: 40, borderRadius: 12, background: "var(--forest)", color: "var(--lime)", display: "grid", placeItems: "center", flexShrink: 0 }}><Icon name={TYPE_ICON[i.type]} /></span>
                <div className="grow">
                  <div className="row wrap" style={{ gap: 8 }}>
                    <b style={{ fontSize: 15 }}>{i.title}</b>
                    <span className="badge plain">{i.type}</span>
                    <span className={`badge ${i.status}`}>{i.status}</span>
                  </div>
                  {i.detail && <p style={{ margin: "6px 0 2px" }}>{i.detail}</p>}
                  <div className="small muted">{i.meta}</div>
                  <div className="small muted" style={{ marginTop: 6 }}>Created {ago(i.createdAt)} by <Link to={`/app/agents?agent=${i.agentId}`}>{i.agentId.replace(/_/g, " ")}</Link> for: “{i.task.slice(0, 120)}”</div>
                </div>
                <div className="row" style={{ flexShrink: 0 }}>
                  <Link className="btn btn-ghost btn-sm" to={i.link}>Open</Link>
                  {i.canDecide && <><button className="btn btn-ghost btn-sm needs-edit" disabled={busy === k} onClick={() => decide(i, "reject")}><Icon name="trash" size={14} /> Reject</button>
                  <button className="btn btn-lime btn-sm needs-edit" disabled={busy === k} onClick={() => decide(i, "approve")}>{busy === k ? <Spinner /> : <Icon name="check" size={14} />} {i.approveLabel}</button></>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {data.recent.length > 0 && (
        <div className="card mt16">
          <h3>Recent decisions</h3>
          <table className="table">
            <thead><tr><th>Item</th><th>Type</th><th>Decision</th><th>When</th></tr></thead>
            <tbody>
              {data.recent.map((d) => (
                <tr key={d.id}><td>{d.note}</td><td>{d.item_type}</td><td><span className={`badge ${d.decision === "approve" ? "running" : "lost"}`}>{d.decision === "approve" ? "approved" : "rejected"}</span></td><td className="muted small">{ago(d.decided_at)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
