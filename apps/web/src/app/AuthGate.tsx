import { createContext, useContext, useEffect, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, errMsg } from "../api.ts";
import { Logo, Spinner, Loading } from "../ui.tsx";
import type { AccessLevel, AuthState, ModuleId, ProviderId } from "../types.ts";

interface AuthContext {
  workspace: string;
  /** False while the server runs without sign-in. */
  signIn: boolean;
  authEnabled: boolean;
  user: AuthState["user"];
  isAdmin: boolean;
  /** May this person view or edit an area? The server checks again on every request. */
  can: (module: ModuleId, level?: AccessLevel) => boolean;
  isOff: (module: ModuleId) => boolean;
  refresh: () => Promise<void>;
  signOut: () => void;
}
const AuthCtx = createContext<AuthContext>({ workspace: "My workspace", signIn: false, authEnabled: false, user: null, isAdmin: false, can: () => false, isOff: () => false, refresh: async () => {}, signOut: () => {} });
export const useAuth = () => useContext(AuthCtx);
const RANK: Record<AccessLevel, number> = { none: 0, view: 1, edit: 2 };

/** What the server means by /app?auth_error=... */
const MESSAGES: Record<string, { tone: "info" | "error"; text: string }> = {
  pending: { tone: "info", text: "Your request was sent. An admin needs to approve your account before you can sign in." },
  suspended: { tone: "error", text: "Your account is suspended. Contact an admin of this workspace." },
  not_invited: { tone: "error", text: "This workspace is invite only. Ask an admin to add your email address." },
  domain: { tone: "error", text: "Your email domain is not allowed here. Sign in with your work account." },
  unverified: { tone: "error", text: "Your provider has not verified your email address. Verify it there, then try again." },
  denied: { tone: "error", text: "Sign-in was cancelled." },
  expired: { tone: "error", text: "That sign-in took too long or was opened in another tab. Please try again." },
  provider_off: { tone: "error", text: "That sign-in method is not available right now." },
  failed: { tone: "error", text: "The provider could not sign you in. Try again, or ask an admin to check its settings." },
};

const MARK: Record<ProviderId, ReactNode> = {
  google: (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3A12 12 0 1 1 24 12c3 0 5.8 1.2 8 3l5.600-5.700A20 20 0 1 0 44 24c0-1.300-.1-2.700-.4-3.900z" /><path fill="#FF3D00" d="m6.300 14.700 6.600 4.800A12 12 0 0 1 24 12c3 0 5.800 1.200 8 3l5.600-5.700A20 20 0 0 0 6.300 14.700z" /><path fill="#4CAF50" d="M24 44c5.200 0 9.900-2 13.400-5.200l-6.200-5.200A12 12 0 0 1 12.700 28l-6.500 5A20 20 0 0 0 24 44z" /><path fill="#1976D2" d="M43.600 20.100H42V20H24v8h11.300a12 12 0 0 1-4.100 5.600l6.200 5.200C37 39.200 44 34 44 24c0-1.300-.1-2.700-.4-3.900z" /></svg>
  ),
  microsoft: <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true"><path fill="#f25022" d="M1 1h9v9H1z" /><path fill="#7fba00" d="M11 1h9v9h-9z" /><path fill="#00a4ef" d="M1 11h9v9H1z" /><path fill="#ffb900" d="M11 11h9v9h-9z" /></svg>,
  github: <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 0C3.580 0 0 3.580 0 8c0 3.540 2.290 6.530 5.470 7.590.4.070.55-.17.55-.38 0-.19-.01-.82-.01-1.490-2.010.37-2.530-.49-2.690-.94-.09-.23-.48-.94-.82-1.130-.28-.15-.68-.52-.01-.53.63-.01 1.080.58 1.230.82.72 1.210 1.870.87 2.330.66.07-.52.28-.87.51-1.070-1.780-.2-3.640-.89-3.640-3.950 0-.87.31-1.590.82-2.150-.08-.2-.36-1.020.08-2.120 0 0 .67-.21 2.200.82a7.600 7.600 0 0 1 4 0c1.530-1.040 2.200-.82 2.200-.82.44 1.100.16 1.920.08 2.120.51.56.82 1.270.82 2.150 0 3.070-1.870 3.750-3.650 3.950.29.25.54.73.54 1.480 0 1.070-.01 1.930-.01 2.200 0 .21.15.46.55.38A8 8 0 0 0 16 8c0-4.420-3.580-8-8-8z" /></svg>,
  oidc: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 11h14v10H5zM8 11V7a4 4 0 018 0v4" /></svg>,
};
export const ProviderMark = ({ id }: { id: ProviderId }) => MARK[id];

/** One sign-in screen for admins and users; the account's role decides what opens. */
function Login({ me, onDone }: { me: AuthState; onDone: () => void }) {
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(search);
  // Remember the message, then take it out of the address so a refresh starts clean.
  const [notice] = useState(MESSAGES[params.get("auth_error") ?? ""]);
  useEffect(() => {
    if (params.has("auth_error")) navigate(pathname, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  params.delete("auth_error");
  const returnTo = pathname + (params.size ? `?${params}` : "");

  const [showPassword, setShowPassword] = useState(me.providers.length === 0);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post("/auth/login", { password });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <div className="card login-card">
        <div className="login-brand"><Logo /></div>
        <h1 style={{ fontSize: 22 }}>Sign in to {me.workspace || "Vireo"}</h1>
        {notice && <p role="alert" className={`notice ${notice.tone}`}>{notice.text}</p>}
        {me.providers.length > 0 && (
          <div className="login-providers">
            {me.providers.map((p) => (
              <a key={p.id} className="btn btn-ghost login-provider" href={`/api/auth/oauth/${p.id}/start?returnTo=${encodeURIComponent(returnTo)}`}><ProviderMark id={p.id} /> Continue with {p.label}</a>
            ))}
          </div>
        )}
        {me.passwordLogin && !showPassword && <button type="button" className="link-btn small" onClick={() => setShowPassword(true)}>Use the admin password instead</button>}
        {me.passwordLogin && showPassword && (
          <form onSubmit={submit} className="mt16">
            <div className="field">
              <label htmlFor="admin-password">Admin password</label>
              <input id="admin-password" className="input" type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </div>
            {error && <p role="alert" className="notice error">{error}</p>}
            <button className="btn btn-dark" style={{ width: "100%", justifyContent: "center" }} disabled={busy || !password}>{busy ? <Spinner /> : "Sign in"}</button>
          </form>
        )}
        {!me.passwordLogin && me.providers.length === 0 && <p className="notice error">No sign-in method is available. Ask the person who runs this server to check its settings.</p>}
      </div>
    </main>
  );
}

/** Shows the sign-in screen when the API requires a session. */
export default function AuthGate({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<AuthState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api
      .get<AuthState>("/auth/me")
      .then((d) => {
        setMe(d);
        setError(null);
      })
      .catch((e: unknown) => setError(errMsg(e)));
  useEffect(() => {
    void load();
    const reload = () => void load();
    window.addEventListener("vireo:auth-required", reload);
    window.addEventListener("vireo:forbidden", reload); // an admin changed something: refresh the menu
    return () => {
      window.removeEventListener("vireo:auth-required", reload);
      window.removeEventListener("vireo:forbidden", reload);
    };
  }, []);
  if (!me) return error ? <div className="empty"><h3>Vireo can't reach its server</h3><p>{error}</p><button className="btn btn-dark" onClick={() => void load()}>Try again</button></div> : <Loading />;
  if (!me.authenticated) return <Login me={me} onDone={() => void load()} />;
  const signOut = async () => {
    await api.post("/auth/logout");
    void load();
  };
  const value: AuthContext = {
    workspace: me.workspace || "My workspace",
    signIn: me.signIn,
    authEnabled: me.authEnabled,
    user: me.user,
    isAdmin: me.user?.role === "admin",
    can: (m, level = "view") => RANK[me.permissions?.[m] ?? "none"] >= RANK[level],
    isOff: (m) => me.modulesOff.includes(m),
    refresh: load,
    signOut,
  };
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
