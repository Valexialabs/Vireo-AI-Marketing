// Workspace settings: security posture, AI usage and the audit log.
import express from "express";
import { all, db } from "@vireo/db";
import type { ActivityRow } from "@vireo/db";
import { agentUsageToday } from "@vireo/ai";
import { config } from "../config.ts";
import { authEnabled, passwordLoginOn } from "../services/accounts.ts";
import { usableProviders } from "../services/oauth.ts";

export const router = express.Router();

router.get("/settings/security", (req, res) => {
  const claude = Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  res.json({
    environment: config.isProduction ? "production" : "development",
    checks: [
      { id: "auth", label: "Sign-in required", ok: authEnabled(), fix: "Turn on an OAuth provider in Users & access > OAuth sign-in." },
      { id: "oauth", label: "OAuth 2.0 sign-in with PKCE", ok: usableProviders().length > 0, fix: "Turn on Google, Microsoft, GitHub or your company SSO in Users & access > OAuth sign-in." },
      { id: "hash", label: "Shared admin password off, or stored as a scrypt hash", ok: !passwordLoginOn() || !!config.auth.passwordHash, fix: "Use VIREO_ADMIN_PASSWORD_HASH instead of VIREO_ADMIN_PASSWORD." },
      { id: "secret", label: "Server secret set (encrypts OAuth client secrets)", ok: config.auth.sessionSecret.length >= 32, fix: "Set VIREO_SESSION_SECRET (openssl rand -hex 32)." },
      { id: "https", label: "Served over HTTPS", ok: req.secure, fix: "Put the app behind a TLS-terminating proxy and set TRUST_PROXY=1." },
      { id: "headers", label: "Security headers and CSP", ok: true },
      { id: "ratelimit", label: "Rate limits on sign-in, SDK, AI and agents", ok: true },
      { id: "csrf", label: "Cross-site write protection", ok: true },
      { id: "ssrf", label: "URL scans and webhooks blocked from private networks", ok: config.isProduction, fix: "Enforced automatically when NODE_ENV=production." },
      { id: "claude", label: "Claude credentials configured", ok: claude, fix: "Set ANTHROPIC_API_KEY (agents fall back to offline playbooks without it)." },
    ],
    agentUsage: agentUsageToday(),
  });
});

const auditWhere = (q: Record<string, unknown>): { sql: string; params: string[] } => {
  const where: string[] = [];
  const params: string[] = [];
  if (q.kind) {
    where.push("kind = ?");
    params.push(String(q.kind));
  }
  if (q.q) {
    where.push("(message LIKE ? OR actor LIKE ?)");
    const like = `%${String(q.q).slice(0, 100)}%`;
    params.push(like, like);
  }
  return { sql: where.length ? `WHERE ${where.join(" AND ")}` : "", params };
};

router.get("/audit", (req, res) => {
  const { sql, params } = auditWhere(req.query);
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  res.json({
    kinds: db.prepare("SELECT kind, COUNT(*) n FROM activity GROUP BY kind ORDER BY n DESC").all(),
    entries: all<ActivityRow>(`SELECT * FROM activity ${sql} ORDER BY id DESC LIMIT ?`, ...params, limit),
  });
});

router.get("/audit/export.csv", (req, res) => {
  const { sql, params } = auditWhere(req.query);
  const rows = all<ActivityRow>(`SELECT * FROM activity ${sql} ORDER BY id DESC LIMIT 10000`, ...params);
  // Names come from outside; a leading quote stops spreadsheets from running them as formulas.
  const esc = (v: unknown): string => `"${String(v ?? "").replace(/^(?=[=+\-@\t\r])/, "'").replace(/"/g, '""')}"`;
  res.type("text/csv").attachment("vireo-audit-log.csv").send(["ts,kind,message,who", ...rows.map((r) => [r.ts, r.kind, r.message, r.actor ?? "System"].map(esc).join(","))].join("\n"));
});
