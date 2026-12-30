import { useState } from "react";
import { api } from "../api.ts";
import { Badge, Icon, Switch, useFetch, useSave, useToast } from "../ui.tsx";

interface Mcp {
  on: boolean;
  writes: boolean;
  tools: { name: string; description: string; write: boolean }[];
  /** Only right after it was made. */
  key?: string;
}

/** Let AI apps such as Claude work with this workspace over MCP. Admins only. */
export default function McpCard() {
  const toast = useToast();
  const { data, setData } = useFetch<Mcp>("/settings/mcp");
  const { save, busy } = useSave();
  const [list, setList] = useState(false);
  if (!data) return null;
  const url = `${window.location.origin}/api/mcp`;
  const command = `claude mcp add --transport http vireo ${url} --header "Authorization: Bearer ${data.key ?? "YOUR_KEY"}"`;
  return (
    <div className="card mt16">
      <div className="card-head"><div className="grow"><h3>Connect your AI apps (MCP)</h3><div className="small muted">Claude and other AI apps can read your tests, flags, content and analytics, with {data.tools.length} tools.</div></div><Badge status={data.on ? "on" : "off"}>{data.on ? "On" : "Off"}</Badge></div>
      {data.on && (
        <>
          {data.key && <p className="notice info">Copy the command now: the key is not shown again.</p>}
          <p className="small" style={{ marginBottom: 4 }}>For Claude Code, run:</p>
          <pre className="code">{command}</pre>
          <p className="small muted">Other apps: address <code>{url}</code>, with the header <code>Authorization: Bearer</code> and your key.</p>
          <div className="row mb16"><Switch label="May create drafts" on={data.writes} onChange={(writes) => void save(async () => setData({ ...(await api.put<Mcp>("/settings/mcp", { writes })), key: data.key }), "Saved")} /> AI apps may create drafts. They wait in the review queue; nothing goes live.</div>
        </>
      )}
      <div className="row wrap">
        <button className="btn btn-dark btn-sm" disabled={busy} onClick={() => { if (!data.on || confirm("Make a new key? The old one stops working.")) void save(async () => setData(await api.post<Mcp>("/settings/mcp/key")), "Key made"); }}>{data.on ? "New key" : "Switch on"}</button>
        {data.key && <button className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard?.writeText(command).then(() => toast("Copied")); }}>Copy command</button>}
        {data.on && <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => { if (confirm("Switch off access for all AI apps?")) void save(async () => { await api.del("/settings/mcp"); setData({ ...data, on: false, key: undefined }); }, "Switched off"); }}>Switch off</button>}
        <button className="btn btn-ghost btn-sm" onClick={() => setList(!list)}><Icon name="book" size={15} /> {list ? "Hide tools" : "Show tools"}</button>
      </div>
      {list && <table className="table mt8"><tbody>{data.tools.map((t) => <tr key={t.name}><td className="mono">{t.name}</td><td className="small">{t.description}</td><td>{t.write && <span className="badge plain">makes drafts</span>}</td></tr>)}</tbody></table>}
    </div>
  );
}
