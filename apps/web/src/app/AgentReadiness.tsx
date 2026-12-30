import { useState } from "react";
import type { FormEvent } from "react";
import { api, errMsg } from "../api.ts";
import type { ReadinessReport } from "../types.ts";
import { Icon, PageHead, Spinner, useToast } from "../ui.tsx";

function Ring({ score, grade }: { score: number; grade: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const color = score >= 70 ? "#7ccf1f" : score >= 50 ? "#f5a524" : "#e5484d";
  return (
    <svg className="score-ring" viewBox="0 0 120 120">
      <circle cx="60" cy="60" r={r} fill="none" stroke="#e2eedb" strokeWidth="10" />
      <circle cx="60" cy="60" r={r} fill="none" stroke={color} strokeWidth="10" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} transform="rotate(-90 60 60)" />
      <text x="60" y="58" textAnchor="middle" fontFamily="var(--display)" fontSize="32" fontWeight="700" fill="#08251a">{score}</text>
      <text x="60" y="80" textAnchor="middle" fontSize="13" fill="#557063">Grade {grade}</text>
    </svg>
  );
}

export default function AgentReadiness() {
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ReadinessReport | null>(null);
  async function scan(e?: FormEvent) {
    e?.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      setReport(await api.post<ReadinessReport>("/agent-readiness", { url }));
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setBusy(false);
    }
  }
  const failing = report?.checks.filter((c) => !c.pass) || [];
  return (
    <div className="page">
      <PageHead title="Agent Readiness" sub="AI agents and LLMs now research and shop for your customers. See how well they can find, read and act on your site." />
      <form className="card row" onSubmit={scan}>
        <Icon name="globe" />
        <input className="input grow" placeholder="https://www.example.com" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn btn-dark" disabled={busy}>{busy ? <><Spinner /> Scanning…</> : "Scan site"}</button>
      </form>
      {!report && !busy && (
        <div className="grid g3 mt16">
          {[
            ["Discoverable", "robots.txt rules for GPTBot, ClaudeBot and PerplexityBot, an XML sitemap and llms.txt."],
            ["Understandable", "Structured data, clear titles and headings, alt text and server-rendered content."],
            ["Actionable", "Canonical URLs, Open Graph and language tags so agents cite and link correctly."],
          ].map(([t, d]) => <div key={t} className="card"><h3>{t}</h3><p className="muted" style={{ marginBottom: 0 }}>{d}</p></div>)}
        </div>
      )}
      {report && (
        <div className="grid mt16" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,2fr)", alignItems: "start" }}>
          <div className="card" style={{ textAlign: "center" }}>
            <Ring score={report.score} grade={report.grade} />
            <h3 className="mt8">{report.title || report.url}</h3>
            <a className="small muted" href={report.url} target="_blank" rel="noreferrer">{report.url}</a>
            <p className="small muted">{report.checks.filter((c) => c.pass).length} of {report.checks.length} checks passed</p>
            {failing.length > 0 && (
              <div className="ai-panel" style={{ textAlign: "left", marginTop: 12 }}>
                <h3><Icon name="sparkle" size={15} /> Top fixes</h3>
                <ul>{failing.sort((a, b) => b.weight - a.weight).slice(0, 3).map((c) => <li key={c.id}>{c.fix}</li>)}</ul>
              </div>
            )}
          </div>
          <div className="card">
            <h3 className="mb8">Checks</h3>
            {report.checks.map((c) => (
              <div key={c.id} className="check-row">
                <span className={`check-icon ${c.pass ? "pass" : "fail"}`}>{c.pass ? "✓" : "✗"}</span>
                <div className="grow">
                  <div className="row"><b>{c.label}</b><span className="muted small right">weight {c.weight}</span></div>
                  {c.detail && <div className="small muted">{c.detail}</div>}
                  {!c.pass && <div className="small mt8">{c.fix}</div>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
