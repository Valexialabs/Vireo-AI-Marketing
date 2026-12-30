// Vireo Agent: AI features powered by Claude. When no Claude credentials are
// configured (or the call fails), every feature falls back to a built-in
// rules engine so the platform still works offline. Responses carry
// `source: "claude" | "offline"` so the UI can say which one answered.
import Anthropic from "@anthropic-ai/sdk";
import type { ExperimentRow } from "@vireo/db";
import type { ExperimentResults } from "@vireo/engine";
import { brandPrompt } from "./brand.ts";

type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type Effort = "low" | "medium" | "high" | "xhigh" | "max";
type JsonSchema = Record<string, unknown>;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface Ai {
  source: "claude" | "offline";
  model?: string;
  note?: string;
}

export interface TestIdea {
  title: string;
  hypothesis: string;
  variations: string[];
  primary_metric: string;
  impact: "high" | "medium" | "low";
  effort: "high" | "medium" | "low";
}

export interface CopyVariation {
  text: string;
  angle: string;
}

export type Verdict = "ship_variation" | "keep_control" | "keep_running" | "inconclusive";

export interface ResultSummary {
  headline: string;
  verdict: Verdict;
  insights: string[];
  next_steps: string[];
}

/** Live workspace numbers passed to chat. */
export interface ChatContext {
  runningExperiments?: { name: string; visitors: number; leader: string | null }[];
  flags?: number;
  [key: string]: unknown;
}

interface CallOptions {
  prompt: string;
  schema?: JsonSchema;
  history?: MessageParam[];
  effort?: Effort;
  maxTokens?: number;
  /** Replaces the default Vireo Agent system prompt. */
  system?: string;
}

export const MODEL = process.env.VIREO_AI_MODEL || "claude-opus-5-5";
let client: Anthropic | null = null;
function getClient(): Anthropic {
  if (!client) client = new Anthropic(); // ANTHROPIC_API_KEY or an `ant auth login` profile
  return client;
}

const SYSTEM = `You are Vireo Agent, the AI teammate inside Vireo, a digital experience platform
for experimentation (A/B tests), feature flags, personalization, content management and analytics.
You help marketers and product teams decide what to test, write on-brand copy, and read results honestly.
Be specific and practical. Never overstate statistical evidence: an inconclusive test is inconclusive.`;

/**
 * Call Claude and return parsed JSON matching `schema`, or plain text when no schema.
 * Throws on failure so callers can fall back.
 */
export async function callClaude<T>(opts: CallOptions & { schema: JsonSchema }): Promise<T>;
export async function callClaude(opts: CallOptions & { schema?: undefined }): Promise<string>;
export async function callClaude({ prompt, schema, history = [], effort = "low", maxTokens = 16000, system = SYSTEM + brandPrompt() }: CallOptions): Promise<unknown> {
  const response = await getClient().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    system,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default", // if a safety classifier declines, the API retries on a suitable fallback model
    messages: [...history, { role: "user", content: prompt }],
    output_config: schema ? { effort, format: { type: "json_schema", schema } } : { effort },
  });
  if (response.stop_reason === "refusal") {
    const why = (response.stop_details?.type === "refusal" && response.stop_details.explanation) || "the request was declined";
    throw new Error(`Claude declined: ${why}`);
  }
  const text = response.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("");
  if (!schema) return text;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Claude returned output that was not valid JSON");
  }
}

export interface Research {
  text: string;
  /** Pages the search really returned. Anything else Claude names is not a source. */
  sources: { url: string; title: string }[];
}
/** Let Claude search the web and write down what it found, with the pages it used. */
export async function researchWeb(prompt: string, { maxSearches = 6, system = "You are a careful market researcher. Report only what you found in the search results, with the address of each page. Say so when you found nothing." }: { maxSearches?: number; system?: string } = {}): Promise<Research> {
  const messages: MessageParam[] = [{ role: "user", content: prompt }];
  const sources = new Map<string, string>();
  let text = "";
  for (let turn = 0; turn < 4; turn++) {
    const response = await getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages,
      tools: [{ type: "web_search_20260318", name: "web_search", max_uses: maxSearches }],
      output_config: { effort: "low" },
    });
    if (response.stop_reason === "refusal") throw new Error("Claude declined this research");
    for (const b of response.content) {
      if (b.type === "text") text += b.text;
      // A failed search holds an error object instead of a list.
      else if (b.type === "web_search_tool_result" && Array.isArray(b.content)) for (const r of b.content) sources.set(r.url, r.title);
    }
    if (response.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: response.content });
  }
  return { text: text.trim(), sources: [...sources].map(([url, title]) => ({ url, title })) };
}

export async function withFallback<T extends object>(claudeFn: () => Promise<T>, offlineFn: () => T): Promise<Ai & T> {
  try {
    const data = await claudeFn();
    return { source: "claude" as const, model: MODEL, ...data };
  } catch (err) {
    const data = offlineFn();
    return { source: "offline" as const, note: describeError(err), ...data };
  }
}

export function describeError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "Claude credentials are invalid; showing built-in suggestions.";
  if (err instanceof Anthropic.RateLimitError) return "Claude is rate limited right now; showing built-in suggestions.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach Claude; showing built-in suggestions.";
  if (err instanceof Anthropic.APIError) {
    if (/credit balance/i.test(err.message)) return "Your Anthropic account is out of credits (add credits at platform.claude.com); showing built-in suggestions.";
    return `Claude API error (${err.status}); showing built-in suggestions.`;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/api key|apiKey|authentication|credentials/i.test(msg)) return "No Claude credentials configured; showing built-in suggestions.";
  return `${msg}; showing built-in suggestions.`;
}

// ---------------------------------------------------------------- test ideas
const IDEAS_SCHEMA = {
  type: "object",
  properties: {
    ideas: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          hypothesis: { type: "string" },
          variations: { type: "array", items: { type: "string" } },
          primary_metric: { type: "string" },
          impact: { type: "string", enum: ["high", "medium", "low"] },
          effort: { type: "string", enum: ["high", "medium", "low"] },
        },
        required: ["title", "hypothesis", "variations", "primary_metric", "impact", "effort"],
        additionalProperties: false,
      },
    },
  },
  required: ["ideas"],
  additionalProperties: false,
};

export function generateIdeas({ page = "homepage", goal = "increase conversions", context = "" }: { page?: string; goal?: string; context?: string }) {
  const prompt = `Suggest 5 high-value A/B test ideas.
Page or surface: ${page}
Business goal: ${goal}
Extra context: ${context || "none"}
Each idea needs a clear "If we..., then..., because..." hypothesis, 1-3 concrete variation descriptions
(the control is implied), a primary metric event name in snake_case, and impact/effort ratings.`;
  return withFallback(
    () => callClaude<{ ideas: TestIdea[] }>({ prompt, schema: IDEAS_SCHEMA }),
    () => ({ ideas: offlineIdeas(page, goal) }),
  );
}

function offlineIdeas(page: string, goal: string): TestIdea[] {
  const metric = /revenue|sale|purchase|order/i.test(goal) ? "purchase" : /sign|lead|demo|trial/i.test(goal) ? "signup" : "cta_click";
  return [
    {
      title: `Benefit-led headline on the ${page}`,
      hypothesis: `If we replace the feature-led headline with the single biggest customer outcome, then ${metric} will rise, because visitors decide in seconds whether the page is for them.`,
      variations: ["Outcome headline with a number (e.g. 'Ship 2x faster')", "Question headline that names the pain"],
      primary_metric: metric,
      impact: "high",
      effort: "low",
    },
    {
      title: "Social proof next to the primary CTA",
      hypothesis: `If we place customer logos and a short quote beside the main call to action, then ${metric} will rise, because proof at the moment of decision reduces risk.`,
      variations: ["Logo strip under the CTA", "One-line testimonial with headshot"],
      primary_metric: metric,
      impact: "medium",
      effort: "low",
    },
    {
      title: "Shorter form / fewer steps",
      hypothesis: `If we cut optional fields and steps, then completion will rise, because every extra field adds friction.`,
      variations: ["Email-only first step", "Progressive profiling after signup"],
      primary_metric: metric,
      impact: "high",
      effort: "medium",
    },
    {
      title: "Urgency and clarity on the CTA button",
      hypothesis: `If the button says exactly what happens next, then clicks will rise, because specific labels set expectations.`,
      variations: ["'Start my free trial'", "'Get my personalized demo'"],
      primary_metric: "cta_click",
      impact: "medium",
      effort: "low",
    },
    {
      title: "Personalized hero by traffic source",
      hypothesis: `If visitors from ads see the message from the ad they clicked, then ${metric} will rise, because message match keeps intent high.`,
      variations: ["Hero copy matched to campaign keyword", "Hero image matched to industry"],
      primary_metric: metric,
      impact: "high",
      effort: "medium",
    },
  ];
}

// ------------------------------------------------------------- copy variants
const COPY_SCHEMA = {
  type: "object",
  properties: {
    variations: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, angle: { type: "string" } },
        required: ["text", "angle"],
        additionalProperties: false,
      },
    },
  },
  required: ["variations"],
  additionalProperties: false,
};

export function generateCopy({ text, tone = "confident", count = 4, audience = "" }: { text: string; tone?: string; count?: number; audience?: string }) {
  const n = Math.min(8, Math.max(1, Number(count) || 4));
  const prompt = `Write ${n} alternative versions of this marketing copy for an A/B test.
Original: """${text}"""
Tone: ${tone}
Audience: ${audience || "general"}
Keep roughly the same length. Each variation should take a different persuasion angle; name the angle.`;
  return withFallback(
    () => callClaude<{ variations: CopyVariation[] }>({ prompt, schema: COPY_SCHEMA }),
    () => ({ variations: offlineCopy(text, n) }),
  );
}

function offlineCopy(text: string, n: number): CopyVariation[] {
  const core = String(text || "").replace(/[.!?]+$/, "").trim() || "Grow faster";
  const options = [
    { text: `${core} — in minutes, not months.`, angle: "speed" },
    { text: `Join 10,000+ teams who ${core.charAt(0).toLowerCase()}${core.slice(1)}.`, angle: "social proof" },
    { text: `Still struggling? ${core}, without the guesswork.`, angle: "pain point" },
    { text: `${core}. Free for 14 days, no card needed.`, angle: "risk reversal" },
    { text: `The smarter way to ${core.charAt(0).toLowerCase()}${core.slice(1)}.`, angle: "differentiation" },
    { text: `${core} — and see results this week.`, angle: "outcome" },
    { text: `Ready when you are: ${core.toLowerCase()}.`, angle: "invitation" },
    { text: `Don't miss out — ${core.toLowerCase()} today.`, angle: "urgency" },
  ];
  return options.slice(0, n);
}

// ---------------------------------------------------------- result summaries
const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    headline: { type: "string" },
    verdict: { type: "string", enum: ["ship_variation", "keep_control", "keep_running", "inconclusive"] },
    insights: { type: "array", items: { type: "string" } },
    next_steps: { type: "array", items: { type: "string" } },
  },
  required: ["headline", "verdict", "insights", "next_steps"],
  additionalProperties: false,
};

export function summarizeExperiment(exp: ExperimentRow, results: ExperimentResults) {
  const compact = {
    name: exp.name,
    hypothesis: exp.hypothesis,
    status: exp.status,
    totalVisitors: results.totalVisitors,
    leader: results.leader,
    metrics: results.metrics.map((m) => ({
      metric: m.name,
      primary: m.primary,
      recommendedSampleSizePerVariation: m.recommendedSampleSize,
      variations: m.variations.map((v) => ({
        variation: v.name,
        visitors: v.visitors,
        conversions: v.conversions,
        rate: round(v.rate),
        uplift: round(v.uplift),
        confidence: round(v.confidence),
        ci95: v.ciLow == null ? null : [round(v.ciLow), round(v.ciHigh)],
      })),
    })),
  };
  const prompt = `Summarize these A/B test results for a busy marketing lead.
Results JSON: ${JSON.stringify(compact)}
Give a one-line headline, a verdict, 3-4 insights grounded in the numbers, and 2-3 next steps.
Significance threshold is 95% confidence.`;
  return withFallback(
    () => callClaude<ResultSummary>({ prompt, schema: SUMMARY_SCHEMA, effort: "medium" }),
    () => offlineSummary(exp, results),
  );
}

function round(x: number | null): number | null {
  return x == null ? null : Math.round(x * 10000) / 10000;
}
const pct = (x: number | null | undefined): string => (x == null ? "n/a" : `${(x * 100).toFixed(1)}%`);

function offlineSummary(exp: ExperimentRow, results: ExperimentResults): ResultSummary {
  const primary = results.metrics.find((m) => m.primary) || results.metrics[0];
  if (!primary || results.totalVisitors === 0) {
    return {
      headline: `${exp.name} has no traffic yet.`,
      verdict: "keep_running",
      insights: ["No visitors have been bucketed into this experiment."],
      next_steps: ["Start the experiment and install the SDK, or run the traffic simulator."],
    };
  }
  const base = primary.variations[0]!;
  const best = primary.variations.slice(1).sort((a, b) => (b.uplift ?? -9) - (a.uplift ?? -9))[0];
  const insights = [
    `${results.totalVisitors.toLocaleString()} visitors so far; control converts at ${pct(base.rate)} on ${primary.name}.`,
  ];
  if (best) insights.push(`${best.name} converts at ${pct(best.rate)} (${(best.uplift ?? 0) >= 0 ? "+" : ""}${pct(best.uplift)} vs control) with ${pct(best.confidence)} confidence.`);
  if (primary.recommendedSampleSize) {
    const minVis = Math.min(...primary.variations.map((v) => v.visitors));
    insights.push(`To detect a 10% lift you need about ${primary.recommendedSampleSize.toLocaleString()} visitors per variation; the smallest arm has ${minVis.toLocaleString()}.`);
  }
  let verdict: Verdict = "inconclusive";
  let headline = `No clear winner yet in ${exp.name}.`;
  if (results.leader?.status === "winner") {
    verdict = "ship_variation";
    const winner = results.leader.variation;
    const w = primary.variations.find((v) => v.key === winner);
    headline = w ? `${w.name} wins: ${pct(w.uplift)} lift on ${primary.name} at ${pct(w.confidence)} confidence.` : headline;
  } else if (results.leader?.status === "baseline_wins") {
    verdict = "keep_control";
    headline = `Control beats every variation on ${primary.name}.`;
  } else if (primary.recommendedSampleSize && Math.min(...primary.variations.map((v) => v.visitors)) < primary.recommendedSampleSize) {
    verdict = "keep_running";
    headline = `${exp.name} needs more traffic before calling it.`;
  }
  const next_steps =
    verdict === "ship_variation"
      ? ["Roll the winning variation out to 100% with a feature flag.", "Watch secondary metrics for a week after rollout.", "Queue a follow-up test that builds on the winning idea."]
      : verdict === "keep_control"
        ? ["Conclude the test and keep the control.", "Write down why the hypothesis failed and try a bolder variation."]
        : ["Keep the experiment running until each arm reaches the recommended sample size.", "Avoid peeking-driven decisions; check again in a few days."];
  return { headline, verdict, insights, next_steps };
}

// -------------------------------------------------------------------- chat
export async function chat({ message, history = [], context = {} }: { message: string; history?: unknown; context?: ChatContext }): Promise<Ai & { reply: string }> {
  const safeHistory: ChatTurn[] = (Array.isArray(history) ? history : [])
    .filter((m): m is ChatTurn => (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content.trim() !== "")
    .slice(-12);
  // Claude requires the conversation to start with a user turn.
  while (safeHistory.length && safeHistory[0]?.role !== "user") safeHistory.shift();
  const prompt = `Workspace snapshot (live data from Vireo): ${JSON.stringify(context)}

User: ${message}`;
  try {
    const reply = await callClaude({ prompt, history: safeHistory, effort: "low" });
    return { source: "claude", model: MODEL, reply };
  } catch (err) {
    return { source: "offline", note: describeError(err), reply: offlineChat(message, context) };
  }
}

function offlineChat(message: string, ctx: ChatContext): string {
  const m = String(message || "").toLowerCase();
  if (/running|experiment|test/.test(m) && ctx.runningExperiments) {
    const list = ctx.runningExperiments.map((e) => `• ${e.name} — ${e.visitors} visitors, ${e.leader}`).join("\n");
    return list ? `Here's what's running right now:\n${list}\n\nOpen any experiment and click "Summarize with AI" for a full readout.` : "No experiments are running. Create one under Experiments, or ask me for test ideas.";
  }
  if (/flag|rollout|feature/.test(m)) return `You have ${ctx.flags ?? 0} feature flags. A safe pattern: enable in development, then roll out to 5% → 25% → 100% in production while watching your metrics.`;
  if (/idea|what should|suggest/.test(m)) return "Try the Test Ideas tab: tell me the page and goal and I'll draft hypotheses, variations and metrics you can turn into an experiment in one click.";
  if (/sample|how long|traffic/.test(m)) return "Rule of thumb: at a 5% baseline conversion rate you need roughly 31,000 visitors per variation to detect a 10% relative lift at 95% confidence and 80% power. Vireo shows the recommended sample size on every results page.";
  return "I'm running in offline mode (no Claude credentials configured), so my answers are limited. I can still list running experiments, explain flags and sample sizes, and generate test ideas and copy with built-in templates. Set ANTHROPIC_API_KEY or run `ant auth login` to enable full AI answers.";
}
