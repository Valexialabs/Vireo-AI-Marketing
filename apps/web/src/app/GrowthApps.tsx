// The gallery of growth apps.
import { useState } from "react";
import { Link } from "react-router-dom";
import type { PublicApp } from "@vireo/ai/apps/types";
import { ago } from "../api.ts";
import { Badge, Empty, Icon, Loading, PageHead, useFetch } from "../ui.tsx";
import type { IconName } from "../ui.tsx";

export type AppCard = PublicApp & { locked: boolean };
export interface ProjectRow { id: number; app_id: string; name: string; status: "running" | "done" | "failed"; source: "claude" | "offline" | null; repeat: string; created_by: string; updated_at: string; summary: string | null }
export interface Gallery { categories: string[]; apps: AppCard[]; projects: ProjectRow[]; usage: { claudeRunsToday: number; dailyLimit: number } }

export function ProjectList({ projects, apps }: { projects: ProjectRow[]; apps?: AppCard[] }) {
  return (
    <div className="card" style={{ padding: 0 }}>
      <div className="table-scroll"><table className="table"><tbody>{projects.map((p) => (
        <tr key={p.id}>
          <td style={{ paddingLeft: 20 }}><Link to={`/app/apps/${p.app_id}/${p.id}`}><b>{p.name}</b></Link><div className="small muted clamp">{p.status === "running" ? "The agent is working on it" : p.summary}</div></td>
          {apps && <td className="muted" style={{ whiteSpace: "nowrap" }}>{apps.find((a) => a.id === p.app_id)?.name}</td>}
          <td>{p.status === "failed" ? <Badge status="lost">Needs attention</Badge> : p.status === "running" ? <Badge status="scheduled">Working</Badge> : p.repeat !== "off" ? <Badge status="on">{p.repeat}</Badge> : null}</td>
          <td className="num small muted" style={{ whiteSpace: "nowrap", paddingRight: 20 }}>{ago(p.updated_at)}</td>
        </tr>
      ))}</tbody></table></div>
    </div>
  );
}

export default function GrowthApps() {
  const { data, error } = useFetch<Gallery>("/apps");
  const [cat, setCat] = useState("All");
  const [find, setFind] = useState("");
  if (error) return <div className="page"><p className="notice error">{error}</p></div>;
  if (!data) return <Loading />;
  const f = find.trim().toLowerCase();
  const list = data.apps.filter((a) => (cat === "All" || (a.categories as string[]).includes(cat)) && (!f || `${a.name} ${a.tagline} ${a.description} ${a.categories.join(" ")}`.toLowerCase().includes(f)));
  return (
    <div className="page">
      <PageHead title="Growth Apps" sub="Pick a job. An agent does the work, and you check and use the result." />
      <div className="row wrap mb16">
        <input className="input" style={{ maxWidth: 260 }} type="search" aria-label="Search apps" placeholder="Search apps" value={find} onChange={(e) => setFind(e.target.value)} />
        <div className="chips" role="group" aria-label="Categories">{["All", ...data.categories].map((c) => <button key={c} type="button" className={`chip ${cat === c ? "on" : ""}`} aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}</div>
      </div>
      {list.length === 0 ? <div className="card"><Empty title="No app matches">Try another word or category.</Empty></div> : (
        <div className="app-grid">
          {list.map((a) => {
            const inside = <>
              <span className="app-icon"><Icon name={a.icon as IconName} size={22} /></span>
              <h3>{a.tagline}</h3>
              <p className="muted">{a.description}</p>
              <span className="app-foot"><span className="chips">{a.categories.map((c) => <span key={c} className="badge plain">{c}</span>)}</span>{a.locked ? <span className="small muted row" style={{ gap: 5 }}><Icon name="lock" size={14} /> No access</span> : <span className="app-open">Open <Icon name="arrow" size={15} /></span>}</span>
            </>;
            return a.locked ? <div key={a.id} className="card app-card locked" title="This app shows data you can't open. Ask an admin.">{inside}</div> : <Link key={a.id} to={`/app/apps/${a.id}`} className="card app-card">{inside}</Link>;
          })}
        </div>
      )}
      {data.projects.length > 0 && !f && cat === "All" && <><h2 className="mt24 mb16">Recent projects</h2><ProjectList projects={data.projects} apps={data.apps} /></>}
    </div>
  );
}
