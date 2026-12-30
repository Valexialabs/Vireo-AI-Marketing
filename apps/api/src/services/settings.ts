// Workspace settings an admin can change while the server is running. Each one
// starts from the server environment; a saved value overrides it until reset.
import { deleteSetting, getSetting, setSetting } from "@vireo/db";
import { config } from "../config.ts";
import { bad } from "../lib/http.ts";

interface Base {
  group: "Workspace" | "Sign-in" | "AI agents" | "Website help chat" | "Rate limits";
  label: string;
  hint?: string;
}
type TextDef = Base & { type: "text"; max: number; def: () => string; check?: (v: string) => string | null };
type NumberDef = Base & { type: "number"; min: number; max: number; def: () => number };
type BoolDef = Base & { type: "boolean"; def: () => boolean };
type SelectDef = Base & { type: "select"; options: readonly { value: string; label: string }[]; def: () => string };
type Def = TextDef | NumberDef | BoolDef | SelectDef;

const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;
export const parseDomains = (v: string): string[] => v.toLowerCase().split(/[\s,]+/).map((d) => d.replace(/^@/, "")).filter(Boolean);

const DEFS = {
  workspaceName: { group: "Workspace", label: "Workspace name", type: "text", max: 60, def: () => config.workspaceName, check: (v) => (v ? null : "Give the workspace a name") },
  companyName: { group: "Workspace", label: "Company name", hint: "Shown on the Privacy and Terms pages.", type: "text", max: 120, def: () => config.site.companyName },
  contactEmail: { group: "Workspace", label: "Contact email", hint: "Shown on the Privacy, Terms and Help pages.", type: "text", max: 200, def: () => config.site.contactEmail, check: (v) => (!v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : "Enter a valid contact email") },

  signupPolicy: {
    group: "Sign-in", label: "Who can join", type: "select", def: () => "approval",
    options: [
      { value: "invite", label: "Only people I add" },
      { value: "approval", label: "Anyone can ask, I approve" },
      { value: "open", label: "Anyone who signs in joins as a user" },
    ],
  },
  allowedDomains: {
    group: "Sign-in", label: "Allowed email domains", hint: "For people you have not added yourself. Separate with commas; empty means any domain.", type: "text", max: 1000, def: () => "",
    check: (v) => { const wrong = parseDomains(v).find((d) => !DOMAIN.test(d)); return wrong ? `"${wrong}" is not a valid domain` : null; },
  },
  sessionHours: { group: "Sign-in", label: "Hours before people must sign in again", hint: "Applies to new sign-ins.", type: "number", min: 1, max: 720, def: () => config.auth.sessionHours },
  passwordLogin: { group: "Sign-in", label: "Admin password as a backup sign-in", hint: "Turn off once OAuth works, so OAuth is the only way in.", type: "boolean", def: () => true },

  agentDailyLimit: { group: "AI agents", label: "Claude runs per day", hint: "After this, agents use the free offline playbooks.", type: "number", min: 0, max: 100_000, def: () => Number(process.env.VIREO_AGENT_DAILY_LIMIT || 200) },
  agentMaxConcurrent: { group: "AI agents", label: "Claude runs at the same time", type: "number", min: 0, max: 50, def: () => Number(process.env.VIREO_AGENT_MAX_CONCURRENT || 3) },
  sweepEnabled: { group: "AI agents", label: "Background health sweep", type: "boolean", def: () => true },
  sweepHours: { group: "AI agents", label: "Hours between sweeps", type: "number", min: 1, max: 168, def: () => config.agentSweepHours },
  sweepAI: { group: "AI agents", label: "Use Claude for sweeps", hint: "Billed. Off uses the free offline playbooks.", type: "boolean", def: () => config.agentSweepAI },

  supportChat: { group: "Website help chat", label: "Show the help chat", type: "boolean", def: () => config.supportChat.enabled },
  supportChatAI: { group: "Website help chat", label: "Answer with Claude", hint: "Billed. Off uses built-in answers.", type: "boolean", def: () => config.supportChat.useClaude },
  supportDailyLimit: { group: "Website help chat", label: "Claude answers per day", type: "number", min: 0, max: 100_000, def: () => config.supportChat.dailyClaudeLimit },

  // The floors keep an admin from locking everyone, themselves included, out of the app.
  rateSdk: { group: "Rate limits", label: "SDK requests per minute", hint: "Per IP address, like every limit here.", type: "number", min: 60, max: 1_000_000, def: () => config.rateLimits.sdk },
  rateGeneral: { group: "Rate limits", label: "Workspace requests per minute", type: "number", min: 120, max: 1_000_000, def: () => config.rateLimits.general },
  rateAI: { group: "Rate limits", label: "AI requests per minute", type: "number", min: 1, max: 10_000, def: () => config.rateLimits.ai },
  rateSupport: { group: "Rate limits", label: "Help chat messages per minute", type: "number", min: 1, max: 10_000, def: () => config.rateLimits.support },
} satisfies Record<string, Def>;

export type SettingKey = keyof typeof DEFS;
type ValueOf<K extends SettingKey> = ReturnType<(typeof DEFS)[K]["def"]>;
const defs: Record<string, Def> = DEFS;

/** The live value: what an admin saved, or the server default. */
export function setting<K extends SettingKey>(key: K): ValueOf<K> {
  const def: Def = DEFS[key];
  const raw = getSetting(`cfg.${key}`);
  const value = raw === null ? def.def() : def.type === "number" ? Number(raw) : def.type === "boolean" ? raw === "true" : raw;
  return value as ValueOf<K>;
}

export const describeSettings = () =>
  Object.entries(defs).map(([key, d]) => ({
    key,
    group: d.group,
    label: d.label,
    hint: d.hint,
    type: d.type,
    options: d.type === "select" ? d.options : undefined,
    min: d.type === "number" ? d.min : undefined,
    max: d.type === "number" ? d.max : undefined,
    value: setting(key as SettingKey),
    changed: getSetting(`cfg.${key}`) !== null,
  }));

function clean(key: string, d: Def, v: unknown): string | number | boolean {
  if (d.type === "boolean") {
    if (typeof v !== "boolean") throw bad(`${d.label}: choose on or off`);
    return v;
  }
  if (d.type === "number") {
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
    if (!Number.isInteger(n) || n < d.min || n > d.max) throw bad(`${d.label}: enter a whole number from ${d.min.toLocaleString("en")} to ${d.max.toLocaleString("en")}`);
    return n;
  }
  const s = String(v ?? "").trim();
  if (d.type === "select") {
    if (!d.options.some((o) => o.value === s)) throw bad(`${d.label}: pick one of the options`);
    return s;
  }
  if (s.length > d.max) throw bad(`${d.label}: use at most ${d.max} characters`);
  const problem = d.check?.(s);
  if (problem) throw bad(problem);
  return key === "allowedDomains" ? parseDomains(s).join(", ") : s;
}

/** Validate everything first, then save. A null value goes back to the server default. Returns the labels changed. */
export function saveSettings(values: Record<string, unknown>): string[] {
  const todo = Object.entries(values).map(([key, v]) => {
    const d = Object.hasOwn(defs, key) ? defs[key] : undefined;
    if (!d) throw bad(`Unknown setting: ${key}`);
    return { key, label: d.label, value: v === null ? null : clean(key, d, v) };
  });
  const changed: string[] = [];
  for (const { key, label, value } of todo) {
    const before = setting(key as SettingKey);
    if (value === null) deleteSetting(`cfg.${key}`);
    else if (value !== before) setSetting(`cfg.${key}`, value);
    if (setting(key as SettingKey) !== before) changed.push(label);
  }
  return changed;
}
