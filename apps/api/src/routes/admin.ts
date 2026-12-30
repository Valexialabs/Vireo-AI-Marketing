// Admin console: people, permissions, OAuth providers and workspace settings.
// `authorize` lets only admins reach /admin (it is not in the permission table).
import express from "express";
import { all, count, get, logActivity, run } from "@vireo/db";
import type { UserRow } from "@vireo/db";
import { HttpError, bad, idParam, notFound, wrap } from "../lib/http.ts";
import type { Body } from "../lib/http.ts";
import { principalOf } from "../middleware/auth.ts";
import { EMAIL_RE, authEnabled, isServerAdmin, keepingAdminAccess, passwordConfigured, passwordLoginOn } from "../services/accounts.ts";
import { checkProvider, getProvider, isProviderId, listProviders, mergeProvider, providersOfUsers, storeProvider } from "../services/oauth.ts";
import type { Provider, ProviderId } from "../services/oauth.ts";
import { MODULES, cleanPermissions, defaultPermissions, effectivePermissions, modulesOff, saveAccess } from "../services/permissions.ts";
import { describeSettings, saveSettings } from "../services/settings.ts";
import { callbackUrl } from "./auth.ts";

export const router = express.Router();

// ------------------------------------------------------------------ people
function publicUsers(where = "1=1", ...params: number[]) {
  const providers = providersOfUsers();
  const now = Date.now();
  const sessions = new Map(all<{ user_id: number; n: number }>("SELECT user_id, COUNT(*) n FROM sessions WHERE user_id IS NOT NULL AND expires_at > ? GROUP BY user_id", now).map((r) => [r.user_id, r.n]));
  return all<UserRow>(`SELECT * FROM users WHERE ${where} ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, role, email`, ...params).map((u) => ({
    ...u,
    providers: providers.get(u.id) ?? [],
    sessions: sessions.get(u.id) ?? 0,
    /** Named in VIREO_ADMIN_EMAILS: role and status are fixed by the server. */
    locked: isServerAdmin(u.email),
    effective: effectivePermissions(u),
  }));
}
const oneUser = (id: number) => publicUsers("id = ?", id)[0];
function findUser(id: number): UserRow {
  const u = get<UserRow>("SELECT * FROM users WHERE id = ?", id);
  if (!u) throw notFound("User");
  return u;
}
const isRole = (v: unknown): v is UserRow["role"] => v === "admin" || v === "user";

router.get("/admin/users", (req, res) => res.json({ users: publicUsers(), pending: count("SELECT COUNT(*) n FROM users WHERE status = 'pending'") }));

router.post(
  "/admin/users",
  wrap((req, res) => {
    const b: Body = req.body ?? {};
    const email = String(b.email ?? "").trim().toLowerCase();
    const role = b.role ?? "user";
    if (!EMAIL_RE.test(email) || email.length > 254) throw bad("Enter a valid email address");
    if (!isRole(role)) throw bad("Role must be admin or user");
    if (get("SELECT id FROM users WHERE email = ?", email)) throw bad(`${email} is already in the list`);
    const r = run("INSERT INTO users (email, name, role, status) VALUES (?,?,?,'invited')", email, String(b.name ?? "").trim().slice(0, 120), isServerAdmin(email) ? "admin" : role);
    logActivity("access", `${email} added as ${role}`);
    res.status(201).json(oneUser(Number(r.lastInsertRowid)));
  }),
);

router.put(
  "/admin/users/:id",
  wrap((req, res) => {
    const u = findUser(idParam(req));
    const b: Body = req.body ?? {};
    const role = b.role ?? u.role;
    const status = b.status ?? u.status;
    if (!isRole(role)) throw bad("Role must be admin or user");
    // "invited" and "pending" are set by the system, never picked.
    if (status !== u.status && status !== "active" && status !== "suspended") throw bad("Status must be active or suspended");
    const permissions = b.permissions === undefined ? u.permissions : cleanPermissions(b.permissions);
    if (role !== u.role || status !== u.status) {
      if (principalOf(res).user?.id === u.id) throw bad("You can't change your own role or status. Ask another admin.");
      if (isServerAdmin(u.email)) throw bad("This admin is set on the server (VIREO_ADMIN_EMAILS) and can't be changed here.");
    }
    keepingAdminAccess(() => {
      run("UPDATE users SET role = ?, status = ?, permissions = ? WHERE id = ?", role, status, JSON.stringify(permissions), u.id);
      if (status === "suspended") run("DELETE FROM sessions WHERE user_id = ?", u.id);
    });
    if (status !== u.status) logActivity("access", `${u.email} ${status === "suspended" ? "suspended" : u.status === "pending" ? "approved" : "activated"}`);
    if (role !== u.role) logActivity("access", `${u.email} is now ${role === "admin" ? "an admin" : "a user"}`);
    if (JSON.stringify(permissions) !== JSON.stringify(u.permissions)) logActivity("access", `Permissions changed for ${u.email}`);
    res.json(oneUser(u.id));
  }),
);

router.post(
  "/admin/users/:id/sign-out",
  wrap((req, res) => {
    const u = findUser(idParam(req));
    const n = Number(run("DELETE FROM sessions WHERE user_id = ?", u.id).changes);
    logActivity("access", `${u.email} signed out of ${n} session${n === 1 ? "" : "s"}`);
    res.json({ ended: n });
  }),
);

router.delete(
  "/admin/users/:id",
  wrap((req, res) => {
    const u = findUser(idParam(req));
    if (principalOf(res).user?.id === u.id) throw bad("You can't delete your own account. Ask another admin.");
    if (isServerAdmin(u.email)) throw bad("This admin is set on the server (VIREO_ADMIN_EMAILS) and can't be deleted here.");
    keepingAdminAccess(() => run("DELETE FROM users WHERE id = ?", u.id));
    logActivity("access", `${u.email} deleted`);
    res.status(204).end();
  }),
);

// ------------------------------------------------------------------ permissions and areas
const access = () => ({ modules: MODULES, defaults: defaultPermissions(), modulesOff: modulesOff() });
router.get("/admin/access", (req, res) => res.json(access()));
router.put(
  "/admin/access",
  wrap((req, res) => {
    const before = modulesOff();
    saveAccess(req.body?.defaults, req.body?.modulesOff);
    const after = modulesOff();
    logActivity("access", "Default user permissions saved");
    for (const m of MODULES) if (before.includes(m.id) !== after.includes(m.id)) logActivity("access", `${m.label} switched ${after.includes(m.id) ? "off" : "on"} for the workspace`);
    res.json(access());
  }),
);

// ------------------------------------------------------------------ OAuth providers
/** The client secret never leaves the server. */
const publicProvider = (req: express.Request, { clientSecret, ...p }: Provider) => ({ ...p, hasSecret: !!clientSecret, callbackUrl: callbackUrl(req, p.id) });
function providerParam(req: express.Request): ProviderId {
  const id = req.params.id;
  if (!isProviderId(id)) throw notFound("Provider");
  return id;
}
router.get("/admin/providers", (req, res) => res.json(listProviders().map((p) => publicProvider(req, p))));
router.put(
  "/admin/providers/:id",
  wrap(async (req, res) => {
    const id = providerParam(req);
    const before = getProvider(id);
    const me = principalOf(res);
    const next = mergeProvider(id, req.body ?? {});
    // Checked before saving, so a typo can not break a sign-in that works.
    if (next.enabled) await checkProvider(next);
    const saved = keepingAdminAccess(() => {
      if (!next.enabled && me.session?.provider === id && !passwordLoginOn()) throw new HttpError(409, `You are signed in with ${next.label}. Sign in another way before turning it off.`);
      return storeProvider(next);
    });
    logActivity("access", `${saved.label} sign-in ${saved.enabled === before.enabled ? "settings changed" : saved.enabled ? "turned on" : "turned off"}`);
    res.json(publicProvider(req, saved));
  }),
);

// ------------------------------------------------------------------ settings
const settings = () => ({ settings: describeSettings(), passwordConfigured: passwordConfigured(), authEnabled: authEnabled() });
router.get("/admin/settings", (req, res) => res.json(settings()));
router.put(
  "/admin/settings",
  wrap((req, res) => {
    const values = req.body?.values;
    if (typeof values !== "object" || values === null || Array.isArray(values)) throw bad("Send the settings to change");
    // Proves OAuth works for an admin before the backup goes away.
    if (values.passwordLogin === false && principalOf(res).kind !== "user") throw bad("Sign in with OAuth as an admin first, then turn off the admin password.");
    const changed = keepingAdminAccess(() => saveSettings(values));
    if (changed.length) logActivity("settings", `Changed: ${changed.join(", ")}`);
    res.json(settings());
  }),
);
