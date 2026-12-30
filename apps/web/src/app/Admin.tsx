// Admin console: people, permissions, OAuth sign-in and workspace settings.
import { useState } from "react";
import type { FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { api, ago, errMsg } from "../api.ts";
import { Empty, Field, Icon, Loading, Modal, PageHead, Spinner, Switch, useFetch, useToast } from "../ui.tsx";
import type { AccessConfig, AccessLevel, AdminProvider, AdminSettings, AdminUser, AdminUsers, ModuleId, ProviderId, Role, WorkspaceSetting } from "../types.ts";
import { ProviderMark, useAuth } from "./AuthGate.tsx";
import { LevelSelect, UserAvatar } from "./access.tsx";

const STATUS: Record<AdminUser["status"], { label: string; css: string }> = {
  pending: { label: "Waiting for approval", css: "paused" },
  invited: { label: "Added, not signed in yet", css: "concluded" },
  active: { label: "Active", css: "on" },
  suspended: { label: "Suspended", css: "lost" },
};

/** Run a change, show the result, and report whether it worked. */
function useAct() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, done: string): Promise<boolean> => {
    setBusy(true);
    try {
      await fn();
      toast(done);
      return true;
    } catch (e) {
      toast(errMsg(e), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { act, busy };
}

// ------------------------------------------------------------------ people
function AddPerson({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { act, busy } = useAct();
  const [f, setF] = useState({ email: "", name: "", role: "user" as Role });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (await act(() => api.post("/admin/users", f), `${f.email} added`)) onSaved();
  };
  return (
    <Modal title="Add a person" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" form="add-person" disabled={busy || !f.email}>{busy ? <Spinner /> : "Add person"}</button></>}>
      <form id="add-person" onSubmit={submit}>
        <Field label="Email address" hint="They sign in with the account that has this address. Vireo does not send an email, so share the link yourself."><input className="input" aria-label="Email address" type="email" required autoFocus value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Name (optional)"><input className="input" aria-label="Name" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Role"><RoleSelect value={f.role} onChange={(role) => setF({ ...f, role })} /></Field>
      </form>
    </Modal>
  );
}

const RoleSelect = ({ value, onChange, disabled }: { value: Role; onChange: (r: Role) => void; disabled?: boolean }) => (
  <select className="input" aria-label="Role" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as Role)}>
    <option value="user">User: only what permissions allow</option>
    <option value="admin">Admin: controls everything</option>
  </select>
);

function EditPerson({ person, access, isMe, onClose, onSaved }: { person: AdminUser; access: AccessConfig; isMe: boolean; onClose: () => void; onSaved: () => void }) {
  const { act, busy } = useAct();
  const [role, setRole] = useState(person.role);
  const [permissions, setPermissions] = useState(person.permissions);
  const fixed = isMe || person.locked;
  const setLevel = (id: ModuleId, v: AccessLevel | "") => {
    const next = { ...permissions };
    if (v) next[id] = v;
    else delete next[id];
    setPermissions(next);
  };
  const done = async (fn: () => Promise<unknown>, message: string) => {
    if (await act(fn, message)) onSaved();
  };
  const url = `/admin/users/${person.id}`;
  return (
    <Modal
      title={person.name || person.email}
      onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" disabled={busy} onClick={() => void done(() => api.put(url, { role, permissions }), "Saved")}>{busy ? <Spinner /> : "Save"}</button></>}
    >
      <p className="muted mt0">{person.email}{person.providers.length > 0 && ` · signs in with ${person.providers.join(" and ")}`}</p>
      <Field label="Role" hint={isMe ? "You can't change your own role. Ask another admin." : person.locked ? "Set on the server in VIREO_ADMIN_EMAILS." : undefined}><RoleSelect value={role} onChange={setRole} disabled={fixed} /></Field>
      {role === "user" ? (
        <>
          <b>Permissions for this person</b>
          <p className="small muted" style={{ margin: "2px 0 8px" }}>"Default" follows the Permissions tab, including later changes.</p>
          <table className="table">
            <tbody>
              {access.modules.map((m) => (
                <tr key={m.id}><td><b>{m.label}</b>{access.modulesOff.includes(m.id) && <span className="small muted"> · off for everyone</span>}</td><td className="num"><LevelSelect label={m.label} tool={m.tool} inherit={access.defaults[m.id]} value={permissions[m.id] ?? ""} onChange={(v) => setLevel(m.id, v)} /></td></tr>
              ))}
            </tbody>
          </table>
        </>
      ) : <p className="notice info">Admins can use every area, manage people and change all settings.</p>}
      <div className="row wrap mt24">
        <button className="btn btn-ghost btn-sm" disabled={busy || !person.sessions} onClick={() => void done(() => api.post(`${url}/sign-out`), "Signed out everywhere")}>Sign out everywhere ({person.sessions})</button>
        {!fixed && person.status !== "pending" && (person.status === "suspended"
          ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void done(() => api.put(url, { status: "active" }), "Account active again")}>Reactivate</button>
          : <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => void done(() => api.put(url, { status: "suspended" }), "Suspended and signed out")}>Suspend</button>)}
        {!fixed && <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => { if (confirm(`Delete ${person.email}? They could ask to join again. To block them, suspend instead.`)) void done(() => api.del(url), "Deleted"); }}>Delete</button>}
      </div>
    </Modal>
  );
}

function People() {
  const { user } = useAuth();
  const { act, busy } = useAct();
  const { data, error, reload } = useFetch<AdminUsers>("/admin/users");
  const access = useFetch<AccessConfig>("/admin/access").data;
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  const needle = q.trim().toLowerCase();
  const rows = data.users.filter((u) => `${u.name} ${u.email}`.toLowerCase().includes(needle));
  const decide = async (u: AdminUser, status: "active" | "suspended") => {
    if (await act(() => api.put(`/admin/users/${u.id}`, { status }), status === "active" ? `${u.email} approved` : `${u.email} declined`)) void reload();
  };
  return (
    <>
      <div className="row wrap mb16">
        <input className="input" style={{ maxWidth: 320 }} aria-label="Search people" placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
        {data.pending > 0 && <span className="badge paused">{data.pending} waiting for approval</span>}
        <button className="btn btn-dark right" onClick={() => setAdding(true)}><Icon name="plus" /> Add person</button>
      </div>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        {rows.length === 0 ? <Empty title={needle ? "No one matches" : "No people yet"}>{needle ? "Try another name or email." : "Add yourself as an admin first, then your team. People appear here when they sign in with OAuth."}</Empty> : (
          <table className="table">
            <thead><tr><th>Person</th><th>Role</th><th>Status</th><th>Signs in with</th><th>Last sign-in</th><th /></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td><div className="row"><UserAvatar name={u.name || u.email} url={u.avatar_url} /><div><b>{u.name || u.email}</b>{u.id === user?.id && <span className="muted"> (you)</span>}{u.name && <div className="small muted">{u.email}</div>}</div></div></td>
                  <td><span className={`badge plain ${u.role === "admin" ? "ai" : ""}`}>{u.role === "admin" ? "Admin" : "User"}</span>{u.role === "user" && Object.keys(u.permissions).length > 0 && <div className="small muted" style={{ marginTop: 2 }}>custom permissions</div>}</td>
                  <td><span className={`badge ${STATUS[u.status].css}`} style={{ textTransform: "none" }}>{STATUS[u.status].label}</span></td>
                  <td>{u.providers.join(", ") || "—"}</td>
                  <td className="muted">{u.last_login_at ? ago(u.last_login_at) : "Never"}</td>
                  <td className="num" style={{ whiteSpace: "nowrap" }}>
                    {u.status === "pending" && <><button className="btn btn-lime btn-sm" disabled={busy} onClick={() => void decide(u, "active")}>Approve</button>{" "}<button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void decide(u, "suspended")}>Decline</button>{" "}</>}
                    <button className="btn btn-ghost btn-sm" disabled={!access} onClick={() => setEditing(u)}>Manage</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {adding && <AddPerson onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void reload(); }} />}
      {editing && access && <EditPerson person={editing} access={access} isMe={editing.id === user?.id} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ permissions
function Permissions() {
  const { signIn, refresh } = useAuth();
  const { act, busy } = useAct();
  const { data, error, setData } = useFetch<AccessConfig>("/admin/access");
  const [draft, setDraft] = useState<Pick<AccessConfig, "defaults" | "modulesOff"> | null>(null);
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  const f = draft ?? data;
  const save = () => act(async () => {
    setData(await api.put<AccessConfig>("/admin/access", { defaults: f.defaults, modulesOff: f.modulesOff }));
    setDraft(null);
    await refresh();
  }, "Permissions saved. They apply right away.");
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      {signIn && <p className="mt0 muted" style={{ maxWidth: 680 }}>Choose what every user can do. Change it for one person in People &gt; Manage. Admins always have full access to areas that are on.</p>}
      <table className="table">
        <thead><tr><th>Area</th>{signIn && <th>Users</th>}<th>On for the workspace</th></tr></thead>
        <tbody>
          {data.modules.map((m) => {
            const on = !f.modulesOff.includes(m.id);
            return (
              <tr key={m.id} style={{ opacity: on ? 1 : 0.6 }}>
                <td><b>{m.label}</b><div className="small muted">{m.description}</div></td>
                {signIn && <td><LevelSelect label={`${m.label} for users`} tool={m.tool} value={f.defaults[m.id]} onChange={(v) => v && setDraft({ ...f, defaults: { ...f.defaults, [m.id]: v } })} /></td>}
                <td><Switch label={`${m.label} on`} on={on} onChange={(v) => setDraft({ ...f, modulesOff: v ? f.modulesOff.filter((x) => x !== m.id) : [...f.modulesOff, m.id] })} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="small muted">Switching an area off hides it from everyone here, admins included. Tests, flags, campaigns and content that are already live on your website keep running. Scheduled automations and agent sweeps pause.</p>
      <SaveBar dirty={!!draft} busy={busy} onSave={() => void save()} onReset={() => setDraft(null)} />
    </div>
  );
}

const SaveBar = ({ dirty, busy, onSave, onReset }: { dirty: boolean; busy: boolean; onSave: () => void; onReset: () => void }) => (
  <div className="row mt16"><button className="btn btn-dark" disabled={!dirty || busy} onClick={onSave}>{busy ? <Spinner /> : "Save changes"}</button>{dirty && <button className="btn btn-ghost" disabled={busy} onClick={onReset}>Discard</button>}</div>
);

// ------------------------------------------------------------------ OAuth
const SETUP: Record<ProviderId, { about: string; where: string; url: string | null; steps: string }> = {
  google: { about: "Google accounts and Google Workspace", where: "Google Cloud console", url: "https://console.cloud.google.com/apis/credentials", steps: "Create an OAuth client ID of type Web application and add the callback address as an authorized redirect URI." },
  microsoft: { about: "Microsoft Entra ID work accounts from your organisation", where: "Microsoft Entra admin center", url: "https://entra.microsoft.com", steps: "Under App registrations, add a new registration with the callback address as a Web redirect URI. Then create a client secret and copy the tenant ID." },
  github: { about: "GitHub accounts", where: "GitHub developer settings", url: "https://github.com/settings/developers", steps: "Create a new OAuth app with the callback address as its authorization callback URL, then generate a client secret." },
  oidc: { about: "Okta, Auth0, Keycloak or any OpenID Connect provider", where: "your provider's admin page", url: null, steps: "Create a web application that uses the authorization code flow and add the callback address as a redirect URI." },
};

function ProviderEditor({ p, onClose, onSaved }: { p: AdminProvider; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { act, busy } = useAct();
  const [f, setF] = useState({ clientId: p.clientId, clientSecret: "", issuer: p.issuer, label: p.label });
  const s = SETUP[p.id];
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await act(() => api.put(`/admin/providers/${p.id}`, { ...f, enabled: true }), `${f.label} sign-in is on`);
    if (ok) onSaved();
  };
  return (
    <Modal title={`Set up ${p.label}`} onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-dark" form="provider" disabled={busy}>{busy ? <Spinner /> : "Save and turn on"}</button></>}>
      <p className="mt0"><b>1.</b> Open {s.url ? <a href={s.url} target="_blank" rel="noreferrer">{s.where}</a> : s.where}. {s.steps}</p>
      <Field label="Callback address to paste there">
        <div className="row"><input className="input mono" aria-label="Callback address" readOnly value={p.callbackUrl} onFocus={(e) => e.target.select()} /><button type="button" className="btn btn-ghost btn-sm" onClick={() => { void navigator.clipboard?.writeText(p.callbackUrl); toast("Copied"); }}>Copy</button></div>
      </Field>
      <p><b>2.</b> Copy the values it gives you:</p>
      <form id="provider" onSubmit={save}>
        {p.id === "oidc" && <Field label="Button name"><input className="input" aria-label="Button name" maxLength={40} required value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>}
        {p.id === "oidc" && <Field label="Issuer URL"><input className="input mono" aria-label="Issuer URL" type="url" required placeholder="https://acme.okta.com" value={f.issuer} onChange={(e) => setF({ ...f, issuer: e.target.value })} /></Field>}
        {p.id === "microsoft" && <Field label="Tenant ID" hint="Your organisation's own ID. Shared tenants such as “common” are not accepted."><input className="input mono" aria-label="Tenant ID" required value={f.issuer} onChange={(e) => setF({ ...f, issuer: e.target.value })} /></Field>}
        <Field label="Client ID"><input className="input mono" aria-label="Client ID" required autoComplete="off" value={f.clientId} onChange={(e) => setF({ ...f, clientId: e.target.value })} /></Field>
        <Field label="Client secret" hint={p.hasSecret ? "A secret is saved. Leave empty to keep it." : "Stored encrypted. It is never shown again."}><input className="input mono" aria-label="Client secret" type="password" autoComplete="new-password" required={!p.hasSecret} value={f.clientSecret} onChange={(e) => setF({ ...f, clientSecret: e.target.value })} /></Field>
      </form>
    </Modal>
  );
}

function SignIn() {
  const { refresh } = useAuth();
  const { act, busy } = useAct();
  const { data, error, reload } = useFetch<AdminProvider[]>("/admin/providers");
  const [editing, setEditing] = useState<AdminProvider | null>(null);
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  const toggle = async (p: AdminProvider, enabled: boolean) => {
    if (enabled && p.problem) return setEditing(p);
    if (await act(() => api.put(`/admin/providers/${p.id}`, { enabled }), `${p.label} sign-in is ${enabled ? "on" : "off"}`)) await Promise.all([reload(), refresh()]);
  };
  return (
    <>
      <div className="card" style={{ padding: 0, overflowX: "auto" }}>
        <table className="table">
          <thead><tr><th>Provider</th><th>Setup</th><th>On</th><th /></tr></thead>
          <tbody>
            {data.map((p) => (
              <tr key={p.id}>
                <td><div className="row"><ProviderMark id={p.id} /><div><b>{p.label}</b><div className="small muted">{SETUP[p.id].about}</div></div></div></td>
                <td>{p.problem ? <span className="muted">{p.source ? p.problem : "Not set up"}</span> : <>Ready{p.source === "server" && <span className="small muted"> · from server settings</span>}</>}</td>
                <td><Switch label={`${p.label} sign-in`} on={p.enabled && !p.problem} onChange={(v) => { if (!busy) void toggle(p, v); }} /></td>
                <td className="num"><button className="btn btn-ghost btn-sm" onClick={() => setEditing(p)}>{p.problem ? "Set up" : "Edit"}</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3 style={{ margin: "28px 0 12px" }}>Sign-in rules</h3>
      <SettingsForm groups={["Sign-in"]} />
      {editing && <ProviderEditor p={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); void refresh(); }} />}
    </>
  );
}

// ------------------------------------------------------------------ settings
function SettingInput({ s, value, onChange }: { s: WorkspaceSetting; value: WorkspaceSetting["value"]; onChange: (v: WorkspaceSetting["value"]) => void }) {
  if (s.type === "boolean") return <Switch label={s.label} on={value === true} onChange={onChange} />;
  if (s.type === "select") return <select className="input" aria-label={s.label} value={String(value)} onChange={(e) => onChange(e.target.value)}>{s.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>;
  return <input className="input" aria-label={s.label} type={s.type === "number" ? "number" : "text"} min={s.min} max={s.max} value={String(value)} onChange={(e) => onChange(e.target.value)} />;
}

function SettingsForm({ groups }: { groups?: string[] }) {
  const { refresh } = useAuth();
  const { act, busy } = useAct();
  const { data, error, setData } = useFetch<AdminSettings>("/admin/settings");
  const [draft, setDraft] = useState<Record<string, WorkspaceSetting["value"]>>({});
  if (error) return <div className="card">{error}</div>;
  if (!data) return <Loading />;
  const shown = data.settings.filter((s) => (groups ? groups.includes(s.group) : s.group !== "Sign-in") && (s.key !== "passwordLogin" || data.passwordConfigured));
  const put = (values: Record<string, unknown>, done: string) => act(async () => {
    setData(await api.put<AdminSettings>("/admin/settings", { values }));
    setDraft({});
    await refresh();
  }, done);
  return (
    <div style={{ maxWidth: 820 }}>
      {[...new Set(shown.map((s) => s.group))].map((g) => (
        <div key={g} className="card mb16">
          {!groups && <h3 style={{ marginBottom: 8 }}>{g}</h3>}
          {shown.filter((s) => s.group === g).map((s) => (
            <div key={s.key} className="setting-row">
              <div><b>{s.label}</b>{s.hint && <div className="small muted">{s.hint}</div>}{s.changed && s.type !== "select" && s.type !== "boolean" && <button className="link-btn small" disabled={busy} onClick={() => void put({ [s.key]: null }, `${s.label}: back to the server default`)}>Use server default</button>}</div>
              <SettingInput s={s} value={draft[s.key] ?? s.value} onChange={(v) => setDraft((d) => {
                const next = { ...d, [s.key]: v };
                if (String(v) === String(s.value)) delete next[s.key];
                return next;
              })} />
            </div>
          ))}
        </div>
      ))}
      <SaveBar dirty={Object.keys(draft).length > 0} busy={busy} onSave={() => void put(draft, "Settings saved")} onReset={() => setDraft({})} />
    </div>
  );
}

// ------------------------------------------------------------------ page
const TABS = [["people", "People"], ["permissions", "Permissions"], ["sign-in", "OAuth sign-in"], ["workspace", "Workspace"]] as const;

export default function Admin() {
  const { signIn, authEnabled } = useAuth();
  const [params, setParams] = useSearchParams();
  // Without sign-in there are no people to manage: keep the workspace settings and area switches.
  const tabs = signIn ? TABS : TABS.filter(([id]) => id === "workspace" || id === "permissions").toReversed();
  const tab = tabs.find(([id]) => id === params.get("tab"))?.[0] ?? tabs[0]![0];
  return (
    <div className="page">
      {signIn ? <PageHead title="Users & access" sub="Who can sign in, how they sign in, and what they can do." /> : <PageHead title="Workspace" sub="Names, limits, and which areas are switched on." />}
      {signIn && !authEnabled && <p className="notice info"><b>Sign-in is off on this computer.</b> Add yourself in People as an admin, then turn on a provider in OAuth sign-in. From then on everyone has to sign in.</p>}
      <div className="tabs" role="tablist">
        {tabs.map(([id, l]) => <button key={id} role="tab" aria-selected={tab === id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => setParams({ tab: id })}>{!signIn && id === "permissions" ? "Areas" : l}</button>)}
      </div>
      {tab === "people" && <People />}
      {tab === "permissions" && <Permissions />}
      {tab === "sign-in" && <SignIn />}
      {tab === "workspace" && <SettingsForm />}
    </div>
  );
}
