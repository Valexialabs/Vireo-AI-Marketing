// Sign-in for admins and users: OAuth 2.0 providers, plus the admin password as a
// backup. Also the "My account" page. Mounted at /api/auth, before `authorize`.
import express from "express";
import type { Request, Response } from "express";
import { actorContext, all, logActivity, run } from "@vireo/db";
import type { SessionRow } from "@vireo/db";
import { config } from "../config.ts";
import { HttpError, bad, idParam, queryString, wrap } from "../lib/http.ts";
import { clearSession, cookieOptions, createSession, endSession, getPrincipal, readCookie, verifyPassword } from "../middleware/auth.ts";
import type { Principal } from "../middleware/auth.ts";
import { rateLimit } from "../middleware/rateLimit.ts";
import { authEnabled, passwordLoginOn, resolveUser } from "../services/accounts.ts";
import { decrypt, encrypt, randomToken, sha256 } from "../services/crypto.ts";
import { authorizeUrl, fetchProfile, getProvider, isProviderId, providerLabel, usableProviders } from "../services/oauth.ts";
import type { ProviderId } from "../services/oauth.ts";
import { MODULES, modulesOff } from "../services/permissions.ts";
import { setting } from "../services/settings.ts";

export const router = express.Router();
// Slow down password guessing: 10 attempts per 15 minutes per IP.
const loginLimit = rateLimit({ windowMs: 15 * 60_000, max: 10, name: "sign-in attempts" });
const oauthLimit = rateLimit({ windowMs: 15 * 60_000, max: 100, name: "sign-in attempts" });

router.get("/me", (req, res) => {
  const p = getPrincipal(req);
  res.json({
    workspace: setting("workspaceName"),
    signIn: config.signIn,
    authEnabled: authEnabled(),
    authenticated: !!p,
    providers: config.signIn ? usableProviders().map(({ id, label }) => ({ id, label })) : [],
    passwordLogin: config.signIn && passwordLoginOn(),
    user: p && { id: p.user?.id ?? null, name: p.user ? p.user.name || p.user.email : p.name, email: p.user?.email ?? null, avatar: p.user?.avatar_url ?? null, role: p.isAdmin ? "admin" : "user" },
    permissions: p?.permissions ?? null,
    modulesOff: p ? modulesOff() : [],
    expiresAt: p?.session?.expires_at ?? null,
  });
});

router.post("/login", loginLimit, (req, res) => {
  if (!authEnabled()) return res.json({ ok: true, authEnabled: false });
  if (!passwordLoginOn()) return res.status(403).json({ error: "Password sign-in is turned off. Use one of the other sign-in buttons." });
  if (!verifyPassword(req.body?.password)) {
    logActivity("security", `Failed sign-in attempt from ${req.ip}`);
    return res.status(401).json({ error: "Wrong password" });
  }
  createSession(req, res, "password", null);
  actorContext.run("Admin (password)", () => logActivity("security", `Admin signed in from ${req.ip} with the admin password`));
  res.json({ ok: true });
});

router.post("/logout", (req, res) => {
  endSession(req);
  clearSession(res);
  res.json({ ok: true });
});

// ------------------------------------------------------------------ OAuth 2.0
const FLOW_COOKIE = "vireo_oauth";
const FLOW_PATH = "/api/auth/oauth";
const FLOW_MS = 10 * 60_000;
interface Flow {
  provider: ProviderId;
  state: string;
  verifier: string;
  returnTo: string;
  exp: number;
}

/** The address to register at the provider. */
export const callbackUrl = (req: Request, id: ProviderId): string => `${config.site.publicUrl || `${req.protocol}://${req.get("host")}`}/api/auth/oauth/${id}/callback`;

/** Only ever send people back into the app itself. */
const safeReturn = (v: unknown): string => (typeof v === "string" && v.length < 500 && /^\/app([/?#][^\\\s]*)?$/.test(v) ? v : "/app");
const fail = (res: Response, code: string): void => res.redirect(303, `/app?auth_error=${code}`);

router.get(
  "/oauth/:provider/start",
  oauthLimit,
  wrap(async (req, res) => {
    const id = req.params.provider;
    const p = isProviderId(id) ? getProvider(id) : null;
    if (!config.signIn || !p?.enabled || p.problem) return fail(res, "provider_off");
    const flow: Flow = { provider: p.id, state: randomToken(), verifier: randomToken(48), returnTo: safeReturn(req.query.returnTo), exp: Date.now() + FLOW_MS };
    let url: string;
    try {
      url = await authorizeUrl(p, { redirectUri: callbackUrl(req, p.id), state: flow.state, verifier: flow.verifier });
    } catch (e) {
      console.error(`[oauth:${p.id}]`, e instanceof Error ? e.message : e);
      return fail(res, "failed");
    }
    res.cookie(FLOW_COOKIE, encrypt(JSON.stringify(flow), "oauth-flow"), { ...cookieOptions(req), maxAge: FLOW_MS, path: FLOW_PATH });
    res.redirect(303, url);
  }),
);

router.get(
  "/oauth/:provider/callback",
  oauthLimit,
  wrap(async (req, res) => {
    const raw = readCookie(req, FLOW_COOKIE);
    res.clearCookie(FLOW_COOKIE, { path: FLOW_PATH }); // one use only
    const text = raw && decrypt(raw, "oauth-flow");
    const flow = text ? (JSON.parse(text) as Flow) : null;
    const state = queryString(req.query.state) ?? "";
    // The state proves this browser started this sign-in, with this provider.
    if (!flow || flow.exp < Date.now() || flow.provider !== req.params.provider || sha256(flow.state) !== sha256(state)) return fail(res, "expired");
    if (req.query.error) return fail(res, req.query.error === "access_denied" ? "denied" : "failed");
    const code = queryString(req.query.code);
    const p = getProvider(flow.provider);
    if (!code) return fail(res, "failed");
    if (!config.signIn || !p.enabled || p.problem) return fail(res, "provider_off");

    let result: ReturnType<typeof resolveUser>;
    try {
      result = resolveUser(p.id, await fetchProfile(p, { code, redirectUri: callbackUrl(req, p.id), verifier: flow.verifier }));
    } catch (e) {
      console.error(`[oauth:${p.id}]`, e instanceof Error ? e.message : e);
      logActivity("security", `${p.label} sign-in failed from ${req.ip}`);
      return fail(res, "failed");
    }
    const email = result.user?.email;
    if ("error" in result) {
      if (result.isNew) logActivity("access", `${email} asked to join with ${p.label}`);
      else logActivity("security", `${p.label} sign-in refused from ${req.ip}${email ? ` for ${email}` : ""} (${result.error.replace("_", " ")})`);
      return fail(res, result.error);
    }
    createSession(req, res, p.id, result.user.id);
    actorContext.run(result.user.name ? `${result.user.name} (${email})` : email!, () => {
      if (result.isNew) logActivity("access", `${email} joined with ${p.label}`);
      logActivity("security", `${email} signed in from ${req.ip} with ${p.label}`);
    });
    res.redirect(303, flow.returnTo);
  }),
);

// ------------------------------------------------------------------ my account
function me(req: Request): Principal {
  const p = getPrincipal(req);
  if (!p) throw new HttpError(401, "Sign in required");
  return p;
}
const mySessions = (p: Principal): SessionRow[] =>
  !p.session ? [] : p.user ? all<SessionRow>("SELECT * FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC", p.user.id, Date.now()) : all<SessionRow>("SELECT * FROM sessions WHERE user_id IS NULL AND expires_at > ? ORDER BY last_seen_at DESC", Date.now());

router.get(
  "/account",
  wrap((req, res) => {
    const p = me(req);
    res.json({
      modules: MODULES,
      createdAt: p.user?.created_at ?? null,
      providers: p.user ? all<{ provider: string }>("SELECT provider FROM user_identities WHERE user_id = ?", p.user.id).map((i) => providerLabel(i.provider)) : [],
      sessions: mySessions(p).map((s) => ({ id: s.id, current: s.id === p.session?.id, provider: providerLabel(s.provider), ip: s.ip, userAgent: s.user_agent, createdAt: s.created_at, lastSeenAt: new Date(s.last_seen_at).toISOString() })),
    });
  }),
);

router.put(
  "/account",
  wrap((req, res) => {
    const p = me(req);
    const name = String(req.body?.name ?? "").trim();
    if (!p.user) throw bad("This sign-in has no profile");
    if (!name || name.length > 120) throw bad("Enter a name of up to 120 characters");
    run("UPDATE users SET name = ? WHERE id = ?", name, p.user.id);
    res.json({ ok: true });
  }),
);

router.delete(
  "/account/sessions/:id",
  wrap((req, res) => {
    const s = mySessions(me(req)).find((x) => x.id === idParam(req));
    if (!s) throw new HttpError(404, "Session not found");
    run("DELETE FROM sessions WHERE id = ?", s.id);
    res.status(204).end();
  }),
);
