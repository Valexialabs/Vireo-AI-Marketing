import { useEffect, useState } from "react";
import { api, ago, errMsg } from "../api.ts";
import { Field, Loading, PageHead, useFetch, useToast } from "../ui.tsx";
import type { AccountInfo } from "../types.ts";
import { useAuth } from "./AuthGate.tsx";
import { LevelBadge, UserAvatar } from "./access.tsx";

/** "Chrome on Windows" from a user agent, good enough to recognise your own device. */
function device(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

export default function Account() {
  const { user, isAdmin, can, authEnabled, refresh } = useAuth();
  const toast = useToast();
  const { data, error, reload } = useFetch<AccountInfo>("/auth/account");
  const [name, setName] = useState(user?.name ?? "");
  useEffect(() => setName(user?.name ?? ""), [user?.name]);
  if (error) return <div className="page"><div className="card">{error}</div></div>;
  if (!data || !user) return <Loading />;

  async function act(fn: () => Promise<unknown>, done: string) {
    try {
      await fn();
      toast(done);
      await Promise.all([reload(), refresh()]);
    } catch (e) {
      toast(errMsg(e), "error");
    }
  }
  return (
    <div className="page">
      <PageHead title="My account" sub="Your profile, what you can do here, and where you are signed in." />
      <div className="grid g2" style={{ alignItems: "start" }}>
        <div className="card">
          <div className="row" style={{ marginBottom: 18 }}>
            <UserAvatar name={user.name} url={user.avatar} size={48} />
            <div className="grow"><h3 style={{ margin: 0 }}>{user.name}</h3><div className="muted">{user.email ?? (authEnabled ? "Signed in with the admin password" : "Sign-in is off on this computer")}</div></div>
            <span className={`badge plain ${isAdmin ? "ai" : ""}`}>{isAdmin ? "Admin" : "User"}</span>
          </div>
          {user.id !== null && (
            <form onSubmit={(e) => { e.preventDefault(); void act(() => api.put("/auth/account", { name }), "Name saved"); }}>
              <Field label="Display name" hint={`Signed in with ${data.providers.join(" and ")}. Your email address comes from there.`}>
                <div className="row"><input className="input" aria-label="Display name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /><button className="btn btn-dark" disabled={!name.trim() || name.trim() === user.name}>Save</button></div>
              </Field>
            </form>
          )}
        </div>
        <div className="card">
          <h3>What you can do</h3>
          <p className="small muted">{isAdmin ? "Admins can use everything that is switched on." : "Set by an admin of this workspace."}</p>
          <table className="table">
            <tbody>{data.modules.map((m) => <tr key={m.id}><td><b>{m.label}</b></td><td className="num"><LevelBadge level={can(m.id, "edit") ? "edit" : can(m.id) ? "view" : "none"} tool={m.tool} /></td></tr>)}</tbody>
          </table>
        </div>
      </div>
      {data.sessions.length > 0 && (
        <div className="card mt16" style={{ overflowX: "auto" }}>
          <h3>Where you are signed in</h3>
          <table className="table">
            <thead><tr><th>Device</th><th>Signed in with</th><th>IP address</th><th>Last active</th><th /></tr></thead>
            <tbody>
              {data.sessions.map((s) => (
                <tr key={s.id}>
                  <td><b>{device(s.userAgent)}</b></td><td>{s.provider}</td><td className="mono">{s.ip}</td><td className="muted">{ago(s.lastSeenAt)}</td>
                  <td className="num">{s.current ? <span className="badge running">This device</span> : <button className="btn btn-ghost btn-sm" onClick={() => void act(() => api.del(`/auth/account/sessions/${s.id}`), "Signed out of that device")}>Sign out</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
