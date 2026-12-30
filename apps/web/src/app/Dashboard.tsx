// The app's front page: your numbers, what needs you today, what is planned, and a way to every tool.
import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { SevBadge } from "./Agents.tsx";
import { useAuth } from "./AuthGate.tsx";
import type { Plan } from "./hub/GrowthPlan.tsx";
import { openFor } from "./tools.ts";
import { useFetch, Stat, LineChart, Loading, Badge, Icon, PageHead, Ring } from "../ui.tsx";
import type { IconName } from "../ui.tsx";
import { num, money, signedPct, pct, ago } from "../api.ts";
import type { Dashboard as DashboardData, ModuleId, Severity, SweepSummary } from "../types.ts";

const DO: { m: ModuleId; to: string; icon: IconName; t: string }[] = [
  { m: "marketing", to: "/app/social", icon: "share", t: "Write a post" },
  { m: "marketing", to: "/app/links", icon: "link", t: "Make a link or QR code" },
  { m: "customers", to: "/app/forms", icon: "form", t: "Open a form" },
  { m: "customers", to: "/app/email", icon: "mail", t: "Write an email" },
  { m: "apps", to: "/app/apps/ai-ad-studio", icon: "image", t: "Make an ad" },
  { m: "experiments", to: "/app/experiments?new=1", icon: "flask", t: "Start a test" },
];

const hello = (): string => { const h = new Date().getHours(); return h < 5 || h >= 18 ? "Good evening" : h < 12 ? "Good morning" : "Good afternoon"; };
const signedMoney = (v: number): string => (v < 0 ? `-${money(-v)}` : money(v));

function Change({ now, before }: { now: number; before: number | null }) {
  if (before == null) return <>last 30 days</>;
  if (before <= 0) return <>{now === before ? "same as" : now > before ? "up on" : "down on"} the 30 days before</>;
  const d = now / before - 1;
  return <><span className={d > 0 ? "pos" : d < 0 ? "neg" : ""}>{d > 0 ? "▲" : d < 0 ? "▼" : ""} {Math.abs(d) < 0.0005 ? "same" : `${Math.abs(d * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)}%`}</span> vs the 30 days before</>;
}

function day(at: string): { text: string; late: boolean } {
  const plain = at.length === 10, d = new Date(plain ? `${at}T12:00` : at), today = new Date();
  const off = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(today).setHours(0, 0, 0, 0)) / 86400000);
  return { late: off < 0, text: off < 0 ? "Late" : off === 0 ? "Today" : off === 1 ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }) };
}

function Today({ upcoming }: { upcoming: DashboardData["upcoming"] }) {
  const { can } = useAuth();
  const plans = (["marketing", "planner", "content"] as const).some((m) => can(m));
  if (!plans) return null;
  const coming = (
    <div className="card">
      <div className="card-head"><h3>Coming up this week</h3></div>
      {upcoming.length ? <div className="grid" style={{ gap: 12 }}>{upcoming.map((u, i) => {
        const d = day(u.at);
        return <Link key={i} to={u.to} className="todo" style={{ gridTemplateColumns: "76px minmax(0,1fr)" }}><span className={`when ${d.late ? "neg" : ""}`}>{d.text}</span><span><b>{u.title}</b><span className="small muted" style={{ display: "block" }}>{u.kind === "Post" ? "Social post" : u.kind === "Plan" ? "Content plan" : "Page goes live"}</span></span></Link>;
      })}</div> : <p className="muted" style={{ margin: 0 }}>Nothing planned for the next 7 days. {can("marketing", "edit") && <Link to="/app/social">Plan a post</Link>}</p>}
    </div>
  );
  return can("marketing") ? <WithPlan>{coming}</WithPlan> : <div className="mt16">{coming}</div>;
}

/** The growth plan in short: the score, the next step, and what costs money while nobody looks. */
function WithPlan({ children }: { children: ReactNode }) {
  const { data } = useFetch<Plan>("/growth-plan");
  return (
    <>
      {data && <div className="home-day">
        <div className="card">
          <div className="card-head"><h3>Needs attention</h3></div>
          {data.attention.length ? <div className="grid" style={{ gap: 12 }}>{data.attention.slice(0, 5).map((a) => (
            <Link key={a.title} to={a.to} className="todo"><Badge status={a.level === "now" ? "lost" : "paused"}>{a.level === "now" ? "Now" : "Soon"}</Badge><span><b>{a.title}</b><span className="small muted" style={{ display: "block" }}>{a.text}</span></span></Link>
          ))}</div> : <p className="muted" style={{ margin: 0 }}>Nothing is waiting for you.</p>}
        </div>
        <div className="card stat dark home-score">
          <Ring value={data.score} />
          <div className="grow">
            <div className="card-head"><h3>{data.next.length ? "Do this next" : "Marketing score"}</h3></div>
            {data.next.length ? <div className="grid" style={{ gap: 10 }}>{data.next.map((n) => <Link key={n.id} to={n.to} style={{ textDecoration: "none" }}><b>{n.title}</b><span className="small" style={{ display: "block" }}>{n.why}</span></Link>)}</div> : <p style={{ margin: 0 }}>Everything in your plan is done.</p>}
            <Link className="btn btn-lime btn-sm mt16" to="/app/growth">Open the Growth Plan</Link>
          </div>
        </div>
      </div>}
      <div className="mt16">{children}</div>
    </>
  );
}

export default function Dashboard() {
  const { can, isAdmin, user, signIn } = useAuth();
  const { data, error } = useFetch<DashboardData>("/dashboard");
  const nav = useNavigate();
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data) return <Loading />;
  const { month: m, rating } = data;
  const name = signIn ? user?.name?.split(" ")[0] : "";
  const doable = DO.filter((d) => can(d.m, "edit"));
  return (
    <div className="page">
      <PageHead title={`${hello()}${name ? `, ${name}` : ""}`} sub="The last 30 days, and what needs you today." />
      {doable.length > 0 && <div className="home-do">{doable.map((d) => <Link key={d.to} className="btn btn-ghost" style={{ background: "#fff" }} to={d.to}><Icon name={d.icon} size={16} /> {d.t}</Link>)}</div>}

      <div className="home-nums">
        {m.sales && <Link to="/app/analytics"><Stat dark label="Sales" value={money(m.sales.now)} sub={<Change {...m.sales} />} /></Link>}
        {m.orders && <Link to="/app/analytics"><Stat label="Orders" value={num(m.orders.now)} sub={<Change {...m.orders} />} /></Link>}
        {m.visitors && <Link to="/app/analytics"><Stat label="Visitors" value={num(m.visitors.now)} sub={<Change {...m.visitors} />} /></Link>}
        {m.leads && <Link to="/app/forms"><Stat label="Form answers" value={num(m.leads.now)} sub={<Change {...m.leads} />} /></Link>}
        {m.adProfit && <Link to="/app/ad-returns"><Stat label="Profit after ads" value={<span className={m.adProfit.now < 0 ? "neg" : ""}>{signedMoney(m.adProfit.now)}</span>} sub={m.adProfit.before == null ? "last 30 days" : `${signedMoney(m.adProfit.before)} the 30 days before`} /></Link>}
        {rating && rating.average != null && <Link to="/app/reviews"><Stat label="Rating" value={`${rating.average} ★`} sub={`from ${num(rating.count)} review${rating.count === 1 ? "" : "s"}`} /></Link>}
      </div>

      <Today upcoming={data.upcoming} />

      <div className={can("analytics") ? "home-day" : "mt16"}>
        {can("analytics") && <div className="card">
          <div className="card-head"><h3>Traffic and conversions</h3><span className="muted small right">last 14 days</span></div>
          <LineChart
            data={data.daily.map((d) => ({ x: d.d, visitors: d.visitors, conversions: d.conversions }))}
            series={[{ key: "visitors", label: "Visitors" }, { key: "conversions", label: "Conversions" }]}
            xFormat={(x) => String(x).slice(5)}
            format={(v) => Math.round(v).toLocaleString()}
            area
          />
        </div>}
        <div className="card">
          <div className="card-head"><h3>Recent activity</h3></div>
          {data.activity.length ? <div className="grid" style={{ gap: 12 }}>
            {data.activity.slice(0, 7).map((a) => (
              <div key={a.id} className="row top small"><span className="grow">{a.message}</span><span className="muted" style={{ whiteSpace: "nowrap" }}>{ago(a.ts)}</span></div>
            ))}
          </div> : <p className="muted" style={{ margin: 0 }}>Nothing has happened yet.</p>}
        </div>
      </div>

      {can("experiments") && data.running.length > 0 && <div className="card mt16">
        <div className="card-head">
          <h3>Running experiments</h3>
          <Link className="btn btn-ghost btn-sm right" to="/app/experiments">View all</Link>
        </div>
        <div className="table-scroll"><table className="table">
          <thead><tr><th>Experiment</th><th className="num">Visitors</th><th className="num">Best uplift</th><th className="num">Confidence</th><th>Status</th></tr></thead>
          <tbody>
            {data.running.map((e) => (
              <tr key={e.id} className="click" onClick={() => nav(`/app/experiments/${e.id}`)}>
                <td><Link to={`/app/experiments/${e.id}`} style={{ textDecoration: "none" }} onClick={(x) => x.stopPropagation()}><b>{e.name}</b></Link></td>
                <td className="num">{num(e.visitors)}</td>
                <td className={`num ${(e.bestUplift ?? 0) > 0 ? "pos" : (e.bestUplift ?? 0) < 0 ? "neg" : ""}`}>{signedPct(e.bestUplift)}</td>
                <td className="num">{pct(e.bestConfidence)}</td>
                <td><Badge status={e.leader?.status} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </div>}

      {can("agents") && <AgentInsights />}

      <h2 className="mt24 mb16">All your tools</h2>
      <div className="tool-groups">{openFor(can, isAdmin).map((s) => (
        <div key={s.sec} className="card">
          <h3>{s.goal}</h3>
          {s.tools.filter((t) => t.to !== "/app").map((t) => <Link key={t.to} to={t.to} className="tool-link"><Icon name={t.icon} /><span><b>{t.label}</b><span className="small muted">{t.text}</span></span></Link>)}
        </div>
      ))}</div>
    </div>
  );
}

function AgentInsights() {
  const sweep = useFetch<SweepSummary | null>("/agents/sweep/latest").data;
  if (!sweep) return null;
  const order: Record<Severity, number> = { critical: 0, warning: 1, good: 2, info: 3 };
  const top = sweep.runs
    .flatMap((r) => (r.report.findings || []).map((f) => ({ ...f, agent: r.agentName, agentId: r.agent_id })))
    .sort((a, b) => order[a.severity] - order[b.severity])
    .slice(0, 5);
  return (
    <div className="card mt16">
      <div className="card-head">
        <h3>Agent insights</h3>
        <span className="muted small">checked {ago(sweep.at)} · {sweep.counts.critical} critical · {sweep.counts.warning} warnings</span>
        <Link className="btn btn-ghost btn-sm right" to="/app/agents">Open agent team</Link>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {top.map((f, i) => (
          <Link key={i} to={`/app/agents?agent=${f.agentId}`} className="row top" style={{ textDecoration: "none", color: "inherit" }}>
            <SevBadge s={f.severity} />
            <div className="grow"><b>{f.title}</b><div className="small muted">{f.recommendation}</div></div>
            <span className="small muted" style={{ whiteSpace: "nowrap" }}>{f.agent}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
