// Sessions and permission checks for the workspace API. A session is a random
// token in an HttpOnly cookie; only its hash is stored, so an admin can end it at
// any time. Role, status and permissions are read on every request, so changes
// apply at once. With sign-in switched off (VIREO_SIGN_IN) the API is open.
import { createHmac, scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { actorContext, get, run } from "@vireo/db";
import type { SessionRow, UserRow } from "@vireo/db";
import { config } from "../config.ts";
import { randomToken, sha256 } from "../services/crypto.ts";
import { setting } from "../services/settings.ts";
import { authEnabled, passwordLoginOn } from "../services/accounts.ts";
import { denial, effectivePermissions, needFor } from "../services/permissions.ts";
import type { Permissions } from "../services/permissions.ts";

export const COOKIE = "vireo_session";

/** Who is making the request. */
export interface Principal {
  /** "password": signed in with the admin password. "open": sign-in is switched off. */
  kind: "user" | "password" | "open";
  user: UserRow | null;
  session: SessionRow | null;
  name: string;
  isAdmin: boolean;
  permissions: Permissions;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${scryptSync(String(password), salt, 64).toString("hex")}`;
}

export function verifyPassword(password: unknown): boolean {
  const input = String(password ?? "");
  if (config.auth.passwordHash) {
    const [, saltHex = "", hashHex = ""] = config.auth.passwordHash.split("$");
    const expected = Buffer.from(hashHex, "hex");
    const actual = scryptSync(input, Buffer.from(saltHex, "hex"), expected.length);
    return timingSafeEqual(actual, expected);
  }
  if (config.auth.password) {
    // Compare digests so the comparison is constant-time regardless of length.
    const a = createHmac("sha256", "cmp").update(input).digest();
    const b = createHmac("sha256", "cmp").update(config.auth.password).digest();
    return timingSafeEqual(a, b);
  }
  return false;
}

export const cookieOptions = (req: Request) => ({ httpOnly: true, sameSite: "lax" as const, secure: config.isProduction || req.secure });

export function createSession(req: Request, res: Response, provider: string, userId: number | null): void {
  const token = randomToken();
  const now = Date.now();
  const ttl = setting("sessionHours") * 3600_000;
  run("DELETE FROM sessions WHERE expires_at <= ?", now);
  endSession(req); // signing in again replaces the old session
  run("INSERT INTO sessions (token_hash, user_id, provider, ip, user_agent, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?)", sha256(token), userId, provider, req.ip ?? null, (req.get("user-agent") ?? "").slice(0, 300), now, now + ttl);
  res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: ttl, path: "/" });
}

/** Delete the session this request came with, if any. */
export function endSession(req: Request): void {
  const token = readCookie(req, COOKIE);
  if (token) run("DELETE FROM sessions WHERE token_hash = ?", sha256(token));
}

export function clearSession(res: Response): void {
  res.clearCookie(COOKIE, { path: "/" });
}

export function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie || "";
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/** The person behind a request, or null when they need to sign in. */
export function getPrincipal(req: Request): Principal | null {
  if (!authEnabled()) return { kind: "open", user: null, session: null, name: "Workspace", isAdmin: true, permissions: effectivePermissions("admin") };
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const now = Date.now();
  const session = get<SessionRow>("SELECT * FROM sessions WHERE token_hash = ? AND expires_at > ?", sha256(token), now);
  if (!session) return null;
  let principal: Principal;
  if (session.user_id === null) {
    if (!passwordLoginOn()) return null; // switched off: existing password sessions end too
    principal = { kind: "password", user: null, session, name: "Admin (password)", isAdmin: true, permissions: effectivePermissions("admin") };
  } else {
    const user = get<UserRow>("SELECT * FROM users WHERE id = ?", session.user_id);
    if (!user || user.status !== "active") return null;
    principal = { kind: "user", user, session, name: user.name ? `${user.name} (${user.email})` : user.email, isAdmin: user.role === "admin", permissions: effectivePermissions(user) };
  }
  if (now - session.last_seen_at > 5 * 60_000) run("UPDATE sessions SET last_seen_at = ? WHERE id = ?", now, session.id);
  return principal;
}

/** The signed-in person, inside routes behind `authorize`. */
export const principalOf = (res: Response): Principal => res.locals.principal as Principal;

/** Protect the workspace API: require a session, then check the permission table. */
export function authorize(req: Request, res: Response, next: NextFunction): void {
  const p = getPrincipal(req);
  if (!p) {
    res.status(401).json({ error: "Sign in required", code: "AUTH_REQUIRED" });
    return;
  }
  const denied = denial(needFor(req.method, req.path), p.isAdmin, p.permissions);
  if (denied) {
    res.status(403).json({ error: denied, code: "FORBIDDEN" });
    return;
  }
  res.locals.principal = p;
  actorContext.run(p.name, next);
}
