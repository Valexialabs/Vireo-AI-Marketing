// Runtime configuration, read once from the environment and validated at boot.
// In production the server refuses to start without the security settings.
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const env = process.env;
const bool = (v: string | undefined, d = false): boolean => (v == null || v === "" ? d : ["1", "true", "yes", "on"].includes(String(v).toLowerCase()));
const int = (v: string | undefined, d: number): number => (v == null || v === "" || Number.isNaN(Number(v)) ? d : Number(v));

const isProduction = env.NODE_ENV === "production";
const provider = (name: string) => ({ clientId: (env[`VIREO_${name}_CLIENT_ID`] || "").trim(), clientSecret: (env[`VIREO_${name}_CLIENT_SECRET`] || "").trim(), issuer: "", label: "" });

export const config = {
  isProduction,
  port: int(env.PORT, 4600),
  host: env.HOST || (isProduction ? "0.0.0.0" : "127.0.0.1"),
  // Number of reverse proxies in front of the app (for correct client IPs and HTTPS detection).
  trustProxy: int(env.TRUST_PROXY, isProduction ? 1 : 0),
  // Where the built web app lives; served by the API in production.
  webDist: env.VIREO_WEB_DIST || path.resolve(here, "..", "..", "web", "dist"),
  /**
   * Is sign-in used at all? Off by default on your own computer: everyone who can reach the
   * server is an admin. A production server keeps it on unless VIREO_SIGN_IN=false is set.
   */
  signIn: bool(env.VIREO_SIGN_IN, isProduction),
  auth: {
    // Either a plain password (dev convenience) or a scrypt hash from `npm run hash-password`.
    password: env.VIREO_ADMIN_PASSWORD || "",
    passwordHash: env.VIREO_ADMIN_PASSWORD_HASH || "",
    sessionSecret: env.VIREO_SESSION_SECRET || "",
    sessionHours: int(env.VIREO_SESSION_HOURS, 12),
  },
  /** OAuth 2.0 sign-in. Providers can also be set up in the app, which then wins over these. */
  oauth: {
    google: provider("GOOGLE"),
    microsoft: { ...provider("MICROSOFT"), issuer: (env.VIREO_MICROSOFT_TENANT || "").trim() },
    github: provider("GITHUB"),
    oidc: { ...provider("OIDC"), issuer: (env.VIREO_OIDC_ISSUER || "").trim().replace(/\/$/, ""), label: (env.VIREO_OIDC_NAME || "").trim().slice(0, 40) },
  },
  /** Let the company SSO server live on a private network (production blocks that by default). */
  oauthAllowPrivate: bool(env.VIREO_OIDC_ALLOW_PRIVATE),
  /** These people are always active admins once they sign in with OAuth. */
  adminEmails: (env.VIREO_ADMIN_EMAILS || "").toLowerCase().split(",").map((s) => s.trim()).filter(Boolean),
  /** Recovery: allow the admin password even when it is switched off in the app. */
  forcePasswordLogin: bool(env.VIREO_FORCE_PASSWORD_LOGIN),
  // Extra origins allowed to call the admin API from a browser (comma-separated).
  allowedOrigins: (env.VIREO_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
  agentSweepAI: bool(env.VIREO_AGENT_SWEEP_AI),
  agentSweepHours: int(env.VIREO_AGENT_SWEEP_HOURS, 6),
  // Load the sample workspace on first start when the database is empty (VIREO_SEED_DEMO is the old name).
  seedSampleData: bool(env.VIREO_SEED_SAMPLE_DATA ?? env.VIREO_SEED_DEMO, true),
  // Shown in the app header; set it to your company or site name.
  workspaceName: (env.VIREO_WORKSPACE_NAME || "My workspace").slice(0, 60),
  // Background jobs (scheduled publishing, automations, agent sweep). When you run several
  // copies of the server, leave this on for exactly one and set VIREO_JOBS=false on the rest.
  runJobs: bool(env.VIREO_JOBS, true),
  /** Requests per minute per IP. Raise the SDK limit behind a CDN or for load tests. */
  rateLimits: {
    sdk: Number(env.VIREO_RATE_LIMIT_SDK) || 1200,
    general: Number(env.VIREO_RATE_LIMIT_GENERAL) || 600,
    ai: Number(env.VIREO_RATE_LIMIT_AI) || 30,
    /** The public website chat, per visitor. */
    support: Number(env.VIREO_RATE_LIMIT_SUPPORT) || 10,
  },
  /** Website help chat: answer with Claude (when credentials exist) up to this many messages a day, then built-in answers. */
  supportChat: {
    enabled: bool(env.VIREO_SUPPORT_CHAT, true),
    useClaude: bool(env.VIREO_SUPPORT_CHAT_AI, true),
    dailyClaudeLimit: Number(env.VIREO_SUPPORT_CHAT_DAILY_LIMIT) || 300,
  },
  /** Bearer token for /api/metrics (Prometheus). Unset: open in dev, off in production. */
  metricsToken: env.VIREO_METRICS_TOKEN || "",
  // Public site details shown on the Privacy, Terms and Help pages.
  site: {
    companyName: (env.VIREO_COMPANY_NAME || "").slice(0, 120),
    contactEmail: (env.VIREO_CONTACT_EMAIL || "").slice(0, 200),
    publicUrl: (env.VIREO_PUBLIC_URL || "").replace(/\/$/, ""),
  },
};

/** Throw with a readable list if the configuration is unsafe to run. */
export function validateConfig(): void {
  const problems: string[] = [];
  if (isProduction && config.signIn) {
    if (config.auth.password && !config.auth.passwordHash) problems.push("Use VIREO_ADMIN_PASSWORD_HASH instead of a plain VIREO_ADMIN_PASSWORD in production.");
    if (config.auth.sessionSecret.length < 32) problems.push("Set VIREO_SESSION_SECRET to a random string of at least 32 characters (e.g. `openssl rand -hex 32`).");
  }
  if (config.auth.passwordHash && !/^scrypt\$[0-9a-f]+\$[0-9a-f]+$/.test(config.auth.passwordHash)) problems.push("VIREO_ADMIN_PASSWORD_HASH is not a valid hash; generate one with `npm run hash-password`.");
  if (problems.length) {
    throw Object.assign(new Error(`Invalid configuration:\n  - ${problems.join("\n  - ")}`), { code: "CONFIG" });
  }
}
