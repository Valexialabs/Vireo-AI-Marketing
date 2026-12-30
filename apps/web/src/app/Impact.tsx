import { num, pct, signedPct } from "../api.ts";
import { Loading, useFetch } from "../ui.tsx";
import type { FlagImpact } from "../types.ts";

/** What visitors did with something on, compared with visitors who did not get it. */
export default function Impact({ url, on, off, empty, note }: { url: string; on: string; off: string; empty: string; note: string }) {
  const { data, error } = useFetch<FlagImpact>(url);
  if (error) return <p className="notice error">{error}</p>;
  if (!data) return <Loading />;
  if (!data.on || !data.off) return <p className="muted" style={{ marginTop: 0 }}>{empty}</p>;
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>{num(data.on)} visitors {on}, {num(data.off)} {off}.</p>
      <table className="table">
        <thead><tr><th>What visitors did</th><th className="num">Without</th><th className="num">With</th><th className="num">Change</th><th>Verdict</th></tr></thead>
        <tbody>
          {data.metrics.map((m) => (
            <tr key={m.event}><td>{m.event.replace(/_/g, " ")}</td><td className="num">{pct(m.off / data.off)}</td><td className="num">{pct(m.on / data.on)}</td><td className="num">{signedPct(m.result.uplift)}</td><td>{!m.result.significant ? <span className="muted">No clear difference</span> : (m.result.uplift ?? 0) > 0 ? <span className="pos">Goes up</span> : <span className="neg">Goes down</span>}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">{note}</p>
    </>
  );
}
