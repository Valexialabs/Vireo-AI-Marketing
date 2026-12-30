// User accounts: who may sign in, and the rules that keep at least one admin able to.
import { count, get, run, tx } from "@vireo/db";
import type { UserRow } from "@vireo/db";
import { config } from "../config.ts";
import { HttpError } from "../lib/http.ts";
import { parseDomains, setting } from "./settings.ts";
import { usableProviders } from "./oauth.ts";
import type { Profile, ProviderId } from "./oauth.ts";

export const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]+$/;
const MAX_PENDING = 500;

/** Admins named in VIREO_ADMIN_EMAILS. The app cannot demote, suspend or delete them. */
export const isServerAdmin = (email: string): boolean => config.adminEmails.includes(email.toLowerCase());

export const passwordConfigured = (): boolean => Boolean(config.auth.password || config.auth.passwordHash);
/** VIREO_FORCE_PASSWORD_LOGIN is the way back in if OAuth breaks while the password is switched off. */
export const passwordLoginOn = (): boolean => passwordConfigured() && (config.forcePasswordLogin || setting("passwordLogin"));

/** VIREO_SIGN_IN switches sign-in as a whole. When it is on, production always requires it; development once any way to sign in is set up. */
export const authEnabled = (): boolean => config.signIn && (config.isProduction || passwordConfigured() || usableProviders().length > 0);

export const adminCanSignIn = (): boolean =>
  passwordLoginOn() || (usableProviders().length > 0 && (config.adminEmails.length > 0 || count("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND status IN ('active','invited')") > 0));

/** Run a change to users, providers or sign-in settings; undo it if it would leave no admin able to sign in. */
export function keepingAdminAccess<T>(change: () => T): T {
  const before = authEnabled();
  return tx(() => {
    const result = change();
    if ((before || authEnabled()) && !adminCanSignIn()) throw new HttpError(409, "This would leave no admin able to sign in. Add an admin in Users first, or keep another sign-in method on.");
    return result;
  });
}

export type SignInError = "unverified" | "not_invited" | "domain" | "pending" | "suspended";

/** Match an OAuth profile to an account, creating one when the sign-up policy allows it. */
export function resolveUser(provider: ProviderId, profile: Profile): { user: UserRow; isNew: boolean } | { error: SignInError; user?: UserRow; isNew?: boolean } {
  const byId = (id: number | bigint): UserRow => get<UserRow>("SELECT * FROM users WHERE id = ?", id)!;
  return tx(() => {
    let user = get<UserRow>("SELECT u.* FROM users u JOIN user_identities i ON i.user_id = u.id WHERE i.provider = ? AND i.subject = ?", provider, profile.subject);
    let isNew = false;
    if (!user) {
      // Matching and joining are both by email, so the provider must have verified it.
      if (!profile.emailVerified || !EMAIL_RE.test(profile.email)) return { error: "unverified" as const };
      user = get<UserRow>("SELECT * FROM users WHERE email = ?", profile.email);
      if (!user) {
        const admin = isServerAdmin(profile.email);
        const policy = setting("signupPolicy");
        if (!admin) {
          if (policy === "invite") return { error: "not_invited" as const };
          const domains = parseDomains(setting("allowedDomains"));
          if (domains.length && !domains.includes(profile.email.split("@")[1]!)) return { error: "domain" as const };
          if (policy !== "open" && count("SELECT COUNT(*) n FROM users WHERE status = 'pending'") >= MAX_PENDING) return { error: "not_invited" as const };
        }
        user = byId(run("INSERT INTO users (email, name, role, status) VALUES (?,?,?,?)", profile.email, profile.name, admin ? "admin" : "user", admin || policy === "open" ? "active" : "pending").lastInsertRowid);
        isNew = true;
      }
      run("INSERT INTO user_identities (user_id, provider, subject) VALUES (?,?,?)", user.id, provider, profile.subject);
    }
    if (isServerAdmin(user.email)) run("UPDATE users SET role='admin', status='active' WHERE id=?", user.id);
    else if (user.status === "invited") run("UPDATE users SET status='active' WHERE id=?", user.id);
    run("UPDATE users SET name = CASE WHEN name = '' THEN ? ELSE name END, avatar_url = COALESCE(?, avatar_url) WHERE id = ?", profile.name, profile.avatar, user.id);
    user = byId(user.id);
    if (user.status === "pending" || user.status === "suspended") return { error: user.status, user, isNew };
    run("UPDATE users SET last_login_at = ? WHERE id = ?", new Date().toISOString(), user.id);
    return { user, isNew };
  });
}
