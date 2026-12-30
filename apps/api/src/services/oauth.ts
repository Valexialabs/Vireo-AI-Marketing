// OAuth 2.0 sign-in: Authorization Code flow with PKCE (RFC 6749, RFC 7636).
// Google, Microsoft and any other OpenID Connect provider are set up from their
// discovery document; GitHub has fixed addresses. The access token is used once,
// to read who signed in, and is never stored.
import { createHash } from "node:crypto";
import { all, get, run } from "@vireo/db";
import { assertPublic } from "@vireo/ai";
import { config } from "../config.ts";
import { HttpError, bad } from "../lib/http.ts";
import { decrypt, encrypt } from "./crypto.ts";

export const PROVIDER_IDS = ["google", "microsoft", "github", "oidc"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
export const isProviderId = (v: unknown): v is ProviderId => (PROVIDER_IDS as readonly unknown[]).includes(v);

const LABEL: Record<ProviderId, string> = { google: "Google", microsoft: "Microsoft", github: "GitHub", oidc: "Company SSO" };
const SCOPE: Record<ProviderId, string> = { google: "openid email profile", microsoft: "openid email profile", github: "read:user user:email", oidc: "openid email profile" };

interface ProviderRow {
  id: ProviderId;
  enabled: number;
  client_id: string;
  client_secret: string;
  issuer: string;
  label: string;
}

export interface Provider {
  id: ProviderId;
  label: string;
  enabled: boolean;
  clientId: string;
  clientSecret: string;
  /** Microsoft: the tenant ID. Company SSO: the issuer URL. Others: empty. */
  issuer: string;
  /** Where the settings come from: saved by an admin, the server environment, or nowhere yet. */
  source: "admin" | "server" | null;
  /** Null when it can be used, otherwise what is missing. */
  problem: string | null;
}

const secretPurpose = (id: ProviderId): string => `oauth-client:${id}`;

function problemWith(p: Pick<Provider, "id" | "clientId" | "clientSecret" | "issuer">): string | null {
  if (!p.clientId) return "Add the client ID";
  if (!p.clientSecret) return "Add the client secret";
  if (p.id === "microsoft") return tenantProblem(p.issuer);
  if (p.id === "oidc") return issuerProblem(p.issuer);
  return null;
}

/**
 * Only one organisation's tenant is accepted. With Microsoft's shared tenants
 * anyone can set any email address on their own account, and accounts here are
 * matched by email.
 */
function tenantProblem(tenant: string): string | null {
  if (!tenant) return "Add your Microsoft tenant ID";
  if (/^(common|organizations|consumers|9188040d-6c67-4c5b-b112-36a304b66dad)$/i.test(tenant)) return "Use your own organisation's tenant ID, not a shared one";
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(tenant) || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(tenant) ? null : "The tenant must be an ID or a domain such as contoso.onmicrosoft.com";
}

function issuerProblem(issuer: string): string | null {
  if (!issuer) return "Add the issuer URL";
  try {
    const u = new URL(issuer);
    if (u.protocol === "https:" || (!config.isProduction && u.protocol === "http:")) return null;
  } catch {
    /* fall through */
  }
  return "The issuer must be an https address";
}

export function getProvider(id: ProviderId): Provider {
  const row = get<ProviderRow>("SELECT * FROM oauth_providers WHERE id = ?", id);
  const env = config.oauth[id];
  const base = row
    ? { clientId: row.client_id, clientSecret: row.client_secret ? (decrypt(row.client_secret, secretPurpose(id)) ?? "") : "", issuer: row.issuer, label: row.label, source: "admin" as const }
    : { ...env, source: env.clientId ? ("server" as const) : null };
  const p = { id, ...base, label: base.label || LABEL[id] };
  return { ...p, enabled: row ? !!row.enabled : !!env.clientId, problem: problemWith(p) };
}

export const listProviders = (): Provider[] => PROVIDER_IDS.map(getProvider);
export const usableProviders = (): Provider[] => listProviders().filter((p) => p.enabled && !p.problem);

/** Current settings plus what an admin typed. An empty secret keeps the current one. */
export function mergeProvider(id: ProviderId, input: { enabled?: unknown; clientId?: unknown; clientSecret?: unknown; issuer?: unknown; label?: unknown }): Provider {
  // Nothing is stored here: see storeProvider.
  const now = getProvider(id);
  const text = (v: unknown, old: string, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : old);
  const next = {
    id,
    enabled: typeof input.enabled === "boolean" ? input.enabled : now.enabled,
    clientId: text(input.clientId, now.clientId, 500),
    clientSecret: text(input.clientSecret, "", 1000) || now.clientSecret,
    issuer: id === "microsoft" || id === "oidc" ? text(input.issuer, now.issuer, 500).replace(/\/$/, "") : "",
    label: (id === "oidc" && text(input.label, now.label, 40)) || LABEL[id],
    source: "admin" as const,
  };
  return { ...next, problem: problemWith(next) };
}

export function storeProvider(next: Provider): Provider {
  const { id } = next;
  run(
    `INSERT INTO oauth_providers (id, enabled, client_id, client_secret, issuer, label) VALUES (?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET enabled=excluded.enabled, client_id=excluded.client_id, client_secret=excluded.client_secret,
       issuer=excluded.issuer, label=excluded.label, updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')`,
    id, next.enabled ? 1 : 0, next.clientId, next.clientSecret ? encrypt(next.clientSecret, secretPurpose(id)) : "", next.issuer, id === "oidc" ? next.label : "",
  );
  return getProvider(id);
}

// ------------------------------------------------------------------ protocol
interface Endpoints {
  authorize: string;
  token: string;
  userinfo: string;
  basicAuth: boolean;
}

async function fetchJson(url: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; json: any }> {
  if (config.isProduction) {
    if (new URL(url).protocol !== "https:") throw new Error("The provider address must use https");
    if (!config.oauthAllowPrivate) await assertPublic(url);
  }
  const res = await fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000), headers: { accept: "application/json", "user-agent": "Vireo", ...(init.headers as Record<string, string>) } });
  return { ok: res.ok, status: res.status, json: await res.json().catch(() => null) };
}

const discovered = new Map<string, { at: number; endpoints: Endpoints }>();
const issuerOf = (p: Provider): string => (p.id === "google" ? "https://accounts.google.com" : p.id === "microsoft" ? `https://login.microsoftonline.com/${p.issuer}/v2.0` : p.issuer);

async function endpointsOf(p: Provider, fresh = false): Promise<Endpoints> {
  if (p.id === "github") return { authorize: "https://github.com/login/oauth/authorize", token: "https://github.com/login/oauth/access_token", userinfo: "https://api.github.com/user", basicAuth: false };
  const issuer = issuerOf(p);
  const hit = discovered.get(issuer);
  if (hit && !fresh && Date.now() - hit.at < 3600_000) return hit.endpoints;
  const { ok, status, json } = await fetchJson(`${issuer}/.well-known/openid-configuration`);
  if (!ok || !json) throw new Error(`No OpenID configuration at ${issuer} (HTTP ${status})`);
  // Microsoft answers with the tenant ID even when the tenant was given as a domain.
  if (p.id !== "microsoft" && String(json.issuer).replace(/\/$/, "") !== issuer) throw new Error("The provider reports a different issuer");
  for (const k of ["authorization_endpoint", "token_endpoint", "userinfo_endpoint"]) if (typeof json[k] !== "string") throw new Error(`The provider does not publish its ${k.replace("_", " ")}`);
  const methods: unknown = json.token_endpoint_auth_methods_supported;
  const endpoints: Endpoints = {
    authorize: json.authorization_endpoint,
    token: json.token_endpoint,
    userinfo: json.userinfo_endpoint,
    // OpenID Connect Discovery: when the list is missing the default is client_secret_basic.
    basicAuth: !(Array.isArray(methods) && methods.includes("client_secret_post")),
  };
  if (!["https:", ...(config.isProduction ? [] : ["http:"])].includes(new URL(endpoints.authorize).protocol)) throw new Error("The provider address must use https");
  discovered.set(issuer, { at: Date.now(), endpoints });
  return endpoints;
}

/** Refuse settings that are incomplete or point at a provider that does not answer. */
export async function checkProvider(p: Provider): Promise<void> {
  if (p.problem) throw bad(p.problem);
  try {
    await endpointsOf(p, true);
  } catch (e) {
    throw new HttpError(400, `Could not reach ${p.label}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function authorizeUrl(p: Provider, o: { redirectUri: string; state: string; verifier: string }): Promise<string> {
  const u = new URL((await endpointsOf(p)).authorize);
  const params: Record<string, string> = {
    response_type: "code",
    client_id: p.clientId,
    redirect_uri: o.redirectUri,
    scope: SCOPE[p.id],
    state: o.state,
    code_challenge: createHash("sha256").update(o.verifier).digest("base64url"),
    code_challenge_method: "S256",
    prompt: "select_account",
  };
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  return u.toString();
}

export interface Profile {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string;
  avatar: string | null;
}

/** Swap the one-time code for an access token and read who signed in. */
export async function fetchProfile(p: Provider, o: { code: string; redirectUri: string; verifier: string }): Promise<Profile> {
  const ep = await endpointsOf(p);
  const form = new URLSearchParams({ grant_type: "authorization_code", code: o.code, redirect_uri: o.redirectUri, code_verifier: o.verifier });
  const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
  if (ep.basicAuth) {
    headers.authorization = `Basic ${Buffer.from(`${encodeURIComponent(p.clientId)}:${encodeURIComponent(p.clientSecret)}`).toString("base64")}`;
  } else {
    form.set("client_id", p.clientId);
    form.set("client_secret", p.clientSecret);
  }
  const token = await fetchJson(ep.token, { method: "POST", headers, body: form.toString() });
  const access: unknown = token.json?.access_token;
  // GitHub reports errors with HTTP 200. Only the error code is logged, never the response.
  if (!token.ok || typeof access !== "string") throw new Error(`${p.label} refused the sign-in code (${String(token.json?.error ?? `HTTP ${token.status}`).slice(0, 100)})`);

  const auth = { headers: { authorization: `Bearer ${access}` } };
  const me = await fetchJson(ep.userinfo, auth);
  if (!me.ok || !me.json) throw new Error(`${p.label} did not return a profile (HTTP ${me.status})`);
  const u = me.json;
  const image = (v: unknown): string | null => (typeof v === "string" && /^https:\/\//.test(v) ? v.slice(0, 500) : null);
  const name = (v: unknown): string => (typeof v === "string" ? v.trim().slice(0, 120) : "");

  if (p.id === "github") {
    const emails = await fetchJson("https://api.github.com/user/emails", auth);
    const primary = (Array.isArray(emails.json) ? (emails.json as { email: string; primary: boolean; verified: boolean }[]) : []).find((e) => e.primary);
    if (u.id == null) throw new Error("GitHub did not return an account ID");
    return { subject: String(u.id), email: String(primary?.email ?? "").toLowerCase(), emailVerified: primary?.verified === true, name: name(u.name) || name(u.login), avatar: image(u.avatar_url) };
  }
  if (typeof u.sub !== "string" || !u.sub) throw new Error(`${p.label} did not return an account ID`);
  return {
    subject: u.sub,
    email: String(u.email ?? "").trim().toLowerCase(),
    // Microsoft does not send email_verified; its addresses come from the one tenant allowed above.
    emailVerified: p.id === "microsoft" || u.email_verified === true || u.email_verified === "true",
    name: name(u.name),
    avatar: p.id === "microsoft" ? null : image(u.picture),
  };
}

export const providerLabel = (id: string): string => (id === "password" ? "Admin password" : isProviderId(id) ? getProvider(id).label : id);
export const providersOfUsers = (): Map<number, string[]> => {
  const out = new Map<number, string[]>();
  for (const r of all<{ user_id: number; provider: string }>("SELECT user_id, provider FROM user_identities ORDER BY id")) out.set(r.user_id, [...(out.get(r.user_id) ?? []), providerLabel(r.provider)]);
  return out;
};
