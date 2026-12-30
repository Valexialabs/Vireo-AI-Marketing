// Pictures of the product on the public home page. All numbers in here are samples, and the page says so.
import { useEffect, useState } from "react";
import type { JSX } from "react";
import { Icon } from "../ui.tsx";
import type { IconName } from "../ui.tsx";

function PvHead({ title, badge }: { title: string; badge?: string }) {
  return (
    <div className="row" style={{ marginBottom: 16 }}>
      <h3 style={{ fontSize: 22 }}>{title}</h3>
      {badge && <span className="badge ai right plain">✦ {badge}</span>}
    </div>
  );
}

function PvColumns({ cols }: { cols: string[] }) {
  return (
    <div className="mini-row" style={{ background: "transparent", border: 0, color: "var(--muted)", fontWeight: 600, fontSize: 12 }}>
      {cols.map((c) => <span key={c}>{c}</span>)}
    </div>
  );
}

function PvExperiments() {
  const rows = [
    { n: "Homepage hero headline", s: "Running", u: "+18.7%", c: "98.6%" },
    { n: "Checkout button copy", s: "Winner", u: "+24.1%", c: "99.9%" },
    { n: "Pricing page layout", s: "Running", u: "+6.0%", c: "48.4%" },
  ];
  return (
    <>
      <PvHead title="Experiments" badge={'Agent: "Bold outcome" is winning — ship it?'} />
      <PvColumns cols={["EXPERIMENT", "STATUS", "UPLIFT", "CONFIDENCE"]} />
      {rows.map((r) => (
        <div className="mini-row" key={r.n}>
          <b>{r.n}</b>
          <span><span className={`badge ${r.s === "Winner" ? "winner" : "running"}`}>{r.s}</span></span>
          <span className="pos">{r.u}</span>
          <span>{r.c}</span>
        </div>
      ))}
      <svg viewBox="0 0 600 90" width="100%" style={{ marginTop: 10 }}>
        <polyline points="0,70 60,64 120,66 180,55 240,58 300,44 360,40 420,36 480,30 540,24 600,20" fill="none" stroke="#7ccf1f" strokeWidth="3" />
        <polyline points="0,72 60,70 120,71 180,68 240,69 300,66 360,67 420,64 480,65 540,63 600,62" fill="none" stroke="#145238" strokeWidth="3" />
      </svg>
    </>
  );
}

function PvPersonalization() {
  const rows: [string, string][] = [
    ["Enterprise accounts", "Built for teams that move fast"],
    ["Mobile visitors", "Shop the collection on the go"],
    ["Everyone else", "Everything you need, beautifully made"],
  ];
  return (
    <>
      <PvHead title="Personalization" badge="Strategist: try a campaign for returning visitors" />
      <div className="pv-split">
        <div className="pv-card">
          <div className="pv-label">Homepage hero campaign · <span className="badge running">Running</span></div>
          {rows.map(([a, c], i) => (
            <div key={a} className="pv-map">
              <span className="pv-num">{i + 1}</span>
              <b>{a}</b>
              <span className="pv-arrow">→</span>
              <span>"{c}"</span>
            </div>
          ))}
          <div className="pv-note" style={{ marginTop: 10 }}>First matching audience wins.</div>
        </div>
        <div className="pv-card pv-preview">
          <div className="pv-label">Preview as: Enterprise visitor</div>
          <div className="pv-site">
            <i /><i /><i />
            <b>Built for teams that move fast</b>
            <span>Volume pricing, SSO and a dedicated success manager.</span>
            <em>Talk to sales</em>
          </div>
        </div>
      </div>
    </>
  );
}

function PvAgent() {
  return (
    <>
      <PvHead title="Vireo Agent" badge="13 specialists ready" />
      <div className="pv-chat">
        <div className="pv-bubble u">What should I work on this week?</div>
        <div className="pv-bubble a">Ship <b>Checkout button copy</b>: it won with +24.1% at 99.9% confidence. Then raise the new checkout from 25% to 50%: no errors in 6 days.</div>
        <div className="pv-bubble u">Draft a test for the pricing page.</div>
        <div className="pv-bubble a">Done. "Annual plan as default" is in your Review queue with a hypothesis, 2 variations and a 13,000-visitor sample plan.</div>
      </div>
    </>
  );
}

function PvPlan() {
  const areas: [string, number][] = [["Set up", 100], ["Reach people", 72], ["Turn visitors into customers", 58], ["Bring customers back", 40], ["Know what works", 75]];
  return (
    <>
      <PvHead title="Growth Plan" badge="3 things to do next" />
      <div className="pv-split">
        <div className="pv-card">
          <div className="pv-label">Marketing score</div>
          <div className="pv-score">68<span>of 100</span></div>
          {areas.map(([l, p]) => <div key={l} className="pv-funnel pv-area"><span>{l}</span><span className="pv-bar wide"><span style={{ width: `${p}%` }} /></span><b>{p}%</b></div>)}
        </div>
        <div className="pv-card">
          <div className="pv-label">Needs attention</div>
          <div className="pv-alert"><span className="badge lost plain">Now</span>2 unhappy reviews have no answer</div>
          <div className="pv-alert"><span className="badge lost plain">Now</span>1 social post is due</div>
          <div className="pv-alert"><span className="badge paused plain">Soon</span>TikTok ads will go over budget</div>
          <div className="pv-label" style={{ marginTop: 18 }}>Do this next</div>
          <div className="pv-alert"><b>1</b>Switch on a journey</div>
          <div className="pv-alert"><b>2</b>Start a loyalty program</div>
        </div>
      </div>
    </>
  );
}

function PvSocial() {
  const posts: Record<number, [string, string]> = { 1: ["Instagram", "#c13584"], 3: ["Facebook", "#1877f2"], 6: ["TikTok", "#111"], 8: ["Instagram", "#c13584"], 9: ["Pinterest", "#bd081c"], 12: ["LinkedIn", "#0a66c2"] };
  return (
    <>
      <PvHead title="Social Posts" badge="Agent: 4 drafts written for this week" />
      <div className="pv-month">{["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <span key={d} className="pv-dow">{d}</span>)}
        {Array.from({ length: 14 }, (_, i) => <div key={i} className="pv-day"><span>{i + 4}</span>{posts[i] && <em style={{ borderColor: posts[i][1] }}>{posts[i][0]}</em>}</div>)}
      </div>
      <div className="pv-note">Vireo reminds you when a post is due. Add a campaign link, and you see which post sold.</div>
    </>
  );
}

function PvAds() {
  const rows: [string, string, string, string, string][] = [
    ["Google Ads", "$1,840", "$7,910", "+$1,324", "good"], ["Meta", "$1,260", "$3,310", "+$64", "close"], ["TikTok", "$620", "$890", "-$264", "bad"],
  ];
  return (
    <>
      <PvHead title="Ad Returns" badge="TikTok loses money" />
      <div className="pv-kpis">{([["Cost", "$3,720"], ["Sales from ads", "$12,110"], ["You keep of sales", "40%"], ["Profit after ads", "$1,124"]] as const).map(([l, v]) => <div key={l} className="pv-kpi"><span>{l}</span><b>{v}</b></div>)}</div>
      <PvColumns cols={["CHANNEL", "COST", "SALES", "PROFIT"]} />
      {rows.map(([n, c, s, p, v]) => <div key={n} className="mini-row"><b>{n}</b><span>{c}</span><span>{s}</span><span className={v === "bad" ? "neg" : "pos"}>{p}</span></div>)}
      <div className="pv-note">Profit counts your product costs, not only the sales.</div>
    </>
  );
}

function PvReviews() {
  return (
    <>
      <PvHead title="Reviews" badge="Agent: 1 answer drafted" />
      <div className="pv-split">
        <div className="pv-card">
          <div className="pv-label">Average</div>
          <div className="pv-score">4.6<span>from 128 reviews</span></div>
          {([[5, 74], [4, 17], [3, 5], [2, 2], [1, 2]] as const).map(([s, p]) => <div key={s} className="pv-funnel" style={{ gridTemplateColumns: "50px 1fr 40px" }}><span>{s} star{s > 1 && "s"}</span><span className="pv-bar wide"><span style={{ width: `${p}%` }} /></span><b>{p}%</b></div>)}
        </div>
        <div className="pv-card">
          <div className="pv-label">★★☆☆☆ · Linen throw</div>
          <p style={{ margin: "0 0 12px" }}>Lovely colour, but it arrived a week late.</p>
          <div className="pv-bubble a" style={{ maxWidth: "none", background: "var(--mint)" }}>Sorry for the wait. We changed our carrier this month, and your next delivery is on us.</div>
          <div className="pv-note">Draft answer. You decide if it goes out.</div>
        </div>
      </div>
    </>
  );
}

function PvLoyalty() {
  return (
    <>
      <PvHead title="Loyalty & Referrals" badge="86 friends invited" />
      <div className="pv-kpis">{([["Members", "1,204"], ["Points not used yet", "48,300"], ["Rewards given", "212"], ["Friends who bought", "31"]] as const).map(([l, v]) => <div key={l} className="pv-kpi"><span>{l}</span><b>{v}</b></div>)}</div>
      <PvColumns cols={["LEVEL", "FROM", "MEMBERS", "POINTS"]} />
      {([["Bronze", "0 points", "890", "1 per $1"], ["Silver", "500 points", "251", "1.25 per $1"], ["Gold", "2,000 points", "63", "1.5 per $1"]] as const).map((r) => <div key={r[0]} className="mini-row"><b>{r[0]}</b><span>{r[1]}</span><span>{r[2]}</span><span>{r[3]}</span></div>)}
    </>
  );
}

const PREVIEW_TABS: [string, IconName, () => JSX.Element][] = [
  ["Growth Plan", "zap", PvPlan],
  ["Social Posts", "share", PvSocial],
  ["Ad Returns", "coins", PvAds],
  ["Reviews", "star", PvReviews],
  ["Loyalty", "gift", PvLoyalty],
  ["Experiments", "flask", PvExperiments],
  ["Personalization", "target", PvPersonalization],
  ["AI Agents", "bot", PvAgent],
];

export function ProductPreview() {
  const [tab, setTab] = useState(0);
  const [auto, setAuto] = useState(() => !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  // Tour the sections on its own until the visitor picks one, points at it or tabs into it.
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => setTab((x) => (x + 1) % PREVIEW_TABS.length), 5000);
    return () => clearInterval(t);
  }, [auto]);
  const Panel = PREVIEW_TABS[tab]![2];
  return (
    <div className="mk-product" onPointerEnter={() => setAuto(false)} onFocus={() => setAuto(false)}>
      <div className="mk-window">
        <div className="side" role="tablist" aria-label="Screens">
          {PREVIEW_TABS.map(([name, icon], i) => (
            <button key={name} type="button" role="tab" aria-selected={i === tab} className={i === tab ? "on" : ""} onClick={() => { setTab(i); setAuto(false); }}><Icon name={icon} size={15} /> {name}</button>
          ))}
          <span className="mk-sample">Sample numbers</span>
        </div>
        <div className="body" role="tabpanel" key={tab}><Panel /></div>
      </div>
    </div>
  );
}
