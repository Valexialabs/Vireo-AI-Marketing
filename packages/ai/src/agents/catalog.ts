// The Vireo agent team. Each agent has a role, a toolset, suggested tasks and
// an offline playbook: a rules engine that uses the same tools, so every agent
// still works (with less judgement) when Claude is not configured.
import type { AgentDef, Finding, PublicAgent, Report, Severity, ToolResult } from "./types.ts";

type MetricEvent = "purchase" | "signup" | "add_to_cart" | "cta_click";
type ExperimentSummary = ToolResult<"list_experiments">[number];
type Segment = ToolResult<"segment_breakdown">["segments"][number];
const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, good: 2, info: 3 };

const pct = (x: number | null | undefined, d = 1): string => (x == null || Number.isNaN(x) ? "n/a" : `${(x * 100).toFixed(d)}%`);
const signed = (x: number | null | undefined): string => (x == null ? "n/a" : `${x >= 0 ? "+" : ""}${pct(x)}`);
const num = (x: number | null | undefined): string => (x == null ? "n/a" : Number(x).toLocaleString());
const ROLLOUT_STEPS = [1, 5, 10, 25, 50, 100];
const wantsCreate = (task: string): boolean => /\b(create|draft|set ?up|build|make|add|launch)\b/i.test(task || "");

const METRIC_RULES: [RegExp, MetricEvent][] = [
  [/revenue|purchase|order|checkout|sale|buy|aov/i, "purchase"],
  [/sign ?up|trial|lead|register|demo|plan/i, "signup"],
  [/cart|basket/i, "add_to_cart"],
];
const pickMetric = (text: string): MetricEvent => METRIC_RULES.find(([re]) => re.test(text))?.[1] || "cta_click";
const pickPage = (text: string): string => {
  const path = String(text).match(/(?:^|\s)(\/[a-z0-9\-_/]*)/i)?.[1];
  if (path) return path;
  if (/pricing|plan/i.test(text)) return "/pricing";
  if (/checkout|cart/i.test(text)) return "/cart";
  if (/product|pdp/i.test(text)) return "/product";
  if (/sign ?up|register/i.test(text)) return "/signup";
  return "/";
};
const VARIATION_LIBRARY: Record<MetricEvent, [string, string][]> = {
  purchase: [["Delivery date promise", "Show an estimated delivery date and free-returns line next to the buy button."], ["Trust badges at checkout", "Add payment-security badges and a short review quote above the pay button."]],
  signup: [["Outcome-led plan cards", "Rewrite plan cards around the result each plan delivers, highlight the most popular plan."], ["Risk reversal", "Add 'No card needed, cancel anytime' under every signup button."]],
  add_to_cart: [["Sticky add-to-cart", "Keep the add-to-cart button visible while scrolling on mobile."], ["Social proof near CTA", "Show 'x people bought this today' next to the button."]],
  cta_click: [["Benefit headline", "Replace the feature headline with the single biggest customer outcome."], ["Specific CTA label", "Change the button to say exactly what happens next."]],
};

export const AGENTS: AgentDef[] = [
  // ---------------------------------------------------------------- copilot
  {
    id: "copilot",
    name: "Vireo Copilot",
    role: "Orchestrator",
    icon: "sparkle",
    color: "#145238",
    description: "Your lead agent. Understands any request, hands it to the right specialist (or several) and combines their answers into one plan.",
    capabilities: ["Routes work to the right specialist", "Runs several agents for broad questions", "Writes a single combined briefing"],
    tools: ["get_workspace_overview"],
    delegates: true,
    starters: ["Give me a weekly briefing on my workspace", "What should my team focus on this week?", "We want more paid signups. Plan the next steps.", "Is anything broken or risky right now?"],
    prompt: `You lead a team of specialist agents. Decide which specialists the request needs, delegate focused tasks to them
with delegate_to_agent (you may delegate to several, one task each), then combine what they found into one prioritised plan.
Do not repeat every detail the specialists gave; synthesise.`,
    offline: async (task, t) => {
      const routes: [RegExp, string][] = [
        [/result|winner|win|significan|how is .* doing|analy[sz]e (my )?test/i, "results_analyst"],
        [/srm|qa|broken|health|stale test|overlap/i, "experiment_qa"],
        [/flag|rollout|release|feature/i, "release_guardian"],
        [/personali[sz]|segment|audience|target/i, "personalization_strategist"],
        [/write|copy|banner|email|article|landing/i, "content_writer"],
        [/review content|content qa|typo|cms/i, "content_qa"],
        [/traffic|anomal|metric|analytics|trend|drop|spike/i, "analytics_insights"],
        [/seo|geo|ai search|llms\.txt|crawler|readiness|https?:\/\//i, "geo_optimizer"],
        [/roadmap|backlog|priorit|what (should|to) test|ideas/i, "roadmap_planner"],
        [/design|new (test|experiment)|a\/b test for/i, "experiment_designer"],
        [/content plan|calendar|campaign plan|editorial|deadline|overdue/i, "campaign_planner"],
        [/stock|inventory|wholesale|b2b|commerce|purchase order/i, "commerce_analyst"],
      ];
      let picks = [...new Set(routes.filter(([re]) => re.test(task)).map(([, id]) => id))].slice(0, 3);
      if (!picks.length) picks = ["results_analyst", "experiment_qa", "release_guardian", "analytics_insights"];
      const reports: { id: string; report: Report }[] = [];
      for (const id of picks) reports.push({ id, report: await t.delegate(id, task) });
      const findings: Finding[] = reports.flatMap(({ id, report }) => (report.findings || []).map((f) => ({ ...f, title: `[${t.agentName(id)}] ${f.title}` })));
      findings.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
      return {
        summary: `I asked ${reports.map((r) => t.agentName(r.id)).join(", ")}. ${reports.map((r) => r.report.summary).join(" ")}`,
        findings: findings.slice(0, 12),
        next_steps: [...new Set(reports.flatMap((r) => r.report.next_steps || []))].slice(0, 6),
      };
    },
  },

  // ------------------------------------------------------ experiment designer
  {
    id: "experiment_designer",
    name: "Experiment Designer",
    role: "Experimentation",
    icon: "flask",
    color: "#3b82f6",
    description: "Turns a business goal into a ready-to-run A/B test: hypothesis, variations, metrics, target audience, sample size and run time. Saves it as a draft.",
    capabilities: ["Writes a testable hypothesis", "Picks primary and guardrail metrics", "Calculates sample size and run time", "Creates the draft experiment"],
    tools: ["get_workspace_overview", "list_experiments", "list_audiences", "get_baseline_rate", "calculate_sample_size", "create_draft_experiment"],
    starters: ["Design a test to increase paid plan signups on /pricing", "Design a checkout test to lift purchases on mobile", "Design a homepage test to get more CTA clicks"],
    prompt: `Design one rigorous A/B test for the goal. Check what is already running on the same page so tests don't collide,
look up the real baseline rate, size the test for a 10% relative lift (or a lift the user names), and pick a primary metric plus
1-2 guardrail metrics from events that are actually tracked. Create it with create_draft_experiment when creating is allowed.`,
    offline: async (task, t) => {
      const metric = pickMetric(task);
      const page = pickPage(task);
      const base = t.call("get_baseline_rate", { event: metric });
      const rate = base?.baselineRate || 0.05;
      const size = t.call("calculate_sample_size", { baseline_rate: rate, mde: 0.1, variations: 3 });
      const running = (t.call("list_experiments", { status: "running" }) || []).filter((e) => e.page === page);
      const audiences = t.call("list_audiences", {}) || [];
      const aud = /mobile|phone/i.test(task) ? audiences.find((a) => /mobile/i.test(a.name)) : /enterprise/i.test(task) ? audiences.find((a) => /enterprise/i.test(a.name)) : null;
      const ideas = VARIATION_LIBRARY[metric];
      const guardrails: string[] = ({ purchase: ["add_to_cart"], signup: ["cta_click"], add_to_cart: ["purchase"], cta_click: ["signup", "purchase"] } satisfies Record<MetricEvent, string[]>)[metric];
      const name = `${page === "/" ? "Homepage" : page} — ${metric.replace(/_/g, " ")} lift`;
      const hypothesis = `If we ${ideas[0][1].charAt(0).toLowerCase()}${ideas[0][1].slice(1, -1)}, then ${metric.replace(/_/g, " ")} will rise by at least 10%, because it removes doubt at the moment of decision.`;
      let created: ToolResult<"create_draft_experiment"> | null = null;
      if (t.allowWrites) {
        created = t.call("create_draft_experiment", {
          name, hypothesis, page_url: page,
          variations: [{ name: "Control", description: "Current experience" }, ...ideas.map(([n, d]) => ({ name: n, description: d }))],
          metrics: [metric, ...guardrails], ...(aud ? { audience_id: aud.id } : {}),
        });
      }
      return {
        summary: `${created ? "Drafted" : "Designed"} "${name}": 3 arms, primary metric ${metric}, baseline ${pct(rate)}. It needs ${num(size?.perVariation)} visitors per arm, about ${size?.estimatedDays ?? "?"} days at current traffic.`,
        findings: [
          { severity: "info", title: "Hypothesis", detail: hypothesis, recommendation: "Keep the hypothesis visible to the team so the result is judged against it." },
          { severity: (size?.estimatedDays ?? 0) > 42 ? "warning" : "good", title: `Sample size: ${num(size?.perVariation)} per variation`, detail: `Baseline ${pct(rate)} on ${metric}, detecting a 10% relative lift at 95% confidence and 80% power. Estimated ${size?.estimatedDays ?? "?"} days with ${num(size?.avgDailyVisitors)} visitors a day.`, recommendation: (size?.estimatedDays ?? 0) > 42 ? "Drop to 2 arms or test a bolder change (a bigger expected lift needs fewer visitors)." : "Run for at least one full week even if significance comes sooner." },
          ...(running.length ? [{ severity: "warning" as const, title: `${running.length} test(s) already running on ${page}`, detail: running.map((e) => e.name).join(", "), recommendation: "Wait for them to finish, or split traffic so visitors only see one test." }] : []),
          ...(aud ? [{ severity: "info" as const, title: `Targeted at "${aud.name}"`, detail: "Only this audience will be bucketed.", recommendation: "Check the audience is large enough for the sample size." }] : []),
        ],
        next_steps: [created ? "Open the draft, check the variation payloads and start it." : "Allow drafts to have me create this experiment.", "Wire the variation payloads in your site with the Vireo SDK.", `Track ${[metric, ...guardrails].join(", ")} events if any are missing.`],
      };
    },
  },

  // ---------------------------------------------------------- results analyst
  {
    id: "results_analyst",
    name: "Results Analyst",
    role: "Experimentation",
    icon: "chart",
    color: "#8b5cf6",
    description: "Reads every running test like a statistician: calls winners only when the evidence is there, checks data quality, and says exactly what to do with each test.",
    capabilities: ["Calls winners at 95% confidence", "Checks sample ratio mismatch", "Estimates days left for each test", "Recommends ship, stop or keep running"],
    tools: ["list_experiments", "get_experiment_results", "check_sample_ratio", "get_baseline_rate", "segment_breakdown"],
    starters: ["Which experiments should I act on this week?", "Analyze the homepage hero test", "Are any of my test results untrustworthy?"],
    prompt: `Review experiment results honestly. For each test you look at, check the sample ratio first: if there is a mismatch,
the result cannot be trusted no matter what it shows. Call a winner only at 95% confidence or more; otherwise say how much more
traffic is needed. Mention segments only when a breakdown shows something material. Give each test one clear action.`,
    offline: async (task, t) => {
      let exps = t.call("list_experiments", { status: "running" }) || [];
      const named = exps.filter((e) => task.toLowerCase().includes(e.key.replace(/_/g, " ")) || task.toLowerCase().includes(e.name.toLowerCase().split(" ").slice(0, 2).join(" ")));
      if (named.length) exps = named;
      const findings: Finding[] = [];
      let winners = 0, waiting = 0, broken = 0;
      for (const e of exps) {
        const r = t.call("get_experiment_results", { experiment: e.key });
        const srm = t.call("check_sample_ratio", { experiment: e.key });
        const primary = r?.metrics.find((m) => m.primary) || r?.metrics[0];
        if (!r || !primary) continue;
        if (srm?.mismatch) {
          broken++;
          findings.push({ severity: "critical", title: `${e.name}: sample ratio mismatch`, detail: `Traffic split is off (p=${srm.pValue}): ${srm.variations.map((v) => `${v.variation} ${num(v.observed)} vs ${num(v.expected)} expected`).join("; ")}.`, recommendation: "Pause and check for redirects, bot traffic or bucketing bugs before trusting any number." });
          continue;
        }
        if (r.totalVisitors === 0) {
          broken++;
          findings.push({ severity: "critical", title: `${e.name}: no traffic`, detail: "Running but nobody has been bucketed.", recommendation: "Check the SDK is installed on the page and the audience isn't too narrow." });
          continue;
        }
        const best = primary.variations.slice(1).sort((a, b) => (b.uplift ?? -9) - (a.uplift ?? -9))[0];
        if (r.leader?.status === "winner") {
          winners++;
          const leaderKey = r.leader.variation;
          const w = primary.variations.find((v) => v.variation === leaderKey);
          if (w) findings.push({ severity: "good", title: `${e.name}: ${w.variation} wins`, detail: `${signed(w.uplift)} on ${primary.event} at ${pct(w.confidence)} confidence (95% CI ${w.ci95 ? `${signed(w.ci95[0])} to ${signed(w.ci95[1])}` : "n/a"}), ${num(r.totalVisitors)} visitors.`, recommendation: "Conclude the test and roll the winner out to everyone behind a feature flag." });
        } else if (r.leader?.status === "baseline_wins") {
          findings.push({ severity: "warning", title: `${e.name}: control wins`, detail: `Every variation is significantly worse on ${primary.event}.`, recommendation: "Conclude the test, keep the control, and write down why the hypothesis failed." });
        } else {
          waiting++;
          const need = primary.recommendedSampleSizePerVariation;
          const minVis = Math.min(...primary.variations.map((v) => v.visitors));
          const daily = t.call("get_baseline_rate", { event: primary.event })?.avgDailyVisitors || 0;
          const days = need && daily ? Math.ceil(((need - minVis) * primary.variations.length) / daily) : null;
          findings.push({ severity: "info", title: `${e.name}: no winner yet`, detail: `Best arm ${best?.variation ?? "n/a"} at ${signed(best?.uplift)} (${pct(best?.confidence)} confidence). Smallest arm has ${num(minVis)} of ${num(need)} visitors needed.`, recommendation: days && days > 0 ? `Keep it running about ${days} more days; don't stop early on a promising trend.` : "It has enough traffic and no meaningful difference: conclude it as inconclusive and test something bolder." });
        }
      }
      return {
        summary: exps.length ? `Reviewed ${exps.length} running experiment(s): ${winners} with a winner, ${waiting} still collecting data, ${broken} with data problems.` : "No experiments are running right now.",
        findings,
        next_steps: winners ? ["Ship the winning variations and conclude those tests.", "Queue follow-up tests that build on each winning idea."] : ["Let running tests reach their sample size.", "Ask the Roadmap Planner for the next tests to queue."],
      };
    },
  },

  // ------------------------------------------------------------ experiment QA
  {
    id: "experiment_qa",
    name: "Experiment QA Monitor",
    role: "Monitoring",
    icon: "check",
    color: "#e5484d",
    monitor: true,
    description: "Watches every experiment for problems that quietly ruin results: broken traffic splits, tests with no traffic, tests left running too long, collisions on the same page.",
    capabilities: ["Sample ratio mismatch checks", "Detects stalled and zombie tests", "Finds colliding tests on one page", "Flags missing guardrail metrics"],
    tools: ["list_experiments", "check_sample_ratio", "get_experiment_results"],
    starters: ["Run a full QA check on all experiments", "Are any tests colliding?", "Which tests are running too long?"],
    prompt: `You are a QA monitor. Check every experiment for: sample ratio mismatch, running with no traffic, running longer than
4 weeks, a winner that hasn't been shipped, two running tests on the same page with overlapping audiences, drafts that have sat
for over a week, and tests with only one metric (no guardrail). Report each problem once, most severe first.`,
    offline: async (task, t) => {
      const exps = t.call("list_experiments", { status: "any" }) || [];
      const running = exps.filter((e) => e.status === "running");
      const findings: Finding[] = [];
      for (const e of running) {
        const srm = t.call("check_sample_ratio", { experiment: e.key });
        if (srm?.mismatch) findings.push({ severity: "critical", title: `SRM in ${e.name}`, detail: `p=${srm.pValue}; split ${srm.variations.map((v) => `${v.variation} ${pct(v.share)}`).join(" / ")} vs configured weights.`, recommendation: "Pause the test and investigate bucketing before using its results." });
        if (e.visitors === 0) findings.push({ severity: "critical", title: `${e.name} has no traffic`, detail: "Running with zero visitors.", recommendation: "Check the SDK and audience targeting." });
        if ((e.daysRunning ?? 0) > 28) findings.push({ severity: "warning", title: `${e.name} running ${e.daysRunning} days`, detail: "Long tests pick up novelty decay and seasonal noise.", recommendation: "Make a call: conclude it as is." });
        if (e.leader === "winner" && (e.daysRunning ?? 0) >= 7) findings.push({ severity: "info", title: `${e.name} has an unshipped winner`, detail: `Significant winner after ${e.daysRunning} days.`, recommendation: "Conclude it to free up traffic for the next test." });
        if (e.metrics.length < 2) findings.push({ severity: "info", title: `${e.name} has no guardrail metric`, detail: `Only ${e.metrics[0]} is tracked.`, recommendation: "Add a downstream metric (e.g. purchase) so a 'win' can't hide a loss." });
      }
      const byPage: Record<string, ExperimentSummary[]> = {};
      for (const e of running) (byPage[e.page || "?"] ||= []).push(e);
      for (const [page, list] of Object.entries(byPage)) {
        if (list.length > 1 && list.filter((e) => !e.audienceId).length > 1) findings.push({ severity: "warning", title: `${list.length} tests collide on ${page}`, detail: list.map((e) => e.name).join(", "), recommendation: "Give them separate audiences or run them one after another." });
      }
      for (const e of exps.filter((x) => x.status === "draft" && x.daysSinceCreated > 7)) findings.push({ severity: "info", title: `Draft "${e.name}" idle ${e.daysSinceCreated} days`, detail: "Never started.", recommendation: "Start it or delete it to keep the backlog honest." });
      const crit = findings.filter((f) => f.severity === "critical").length;
      return {
        summary: `Checked ${exps.length} experiments (${running.length} running). ${crit ? `${crit} critical problem(s) need attention.` : "No critical problems."} ${findings.length - crit} other note(s).`,
        findings: findings.length ? findings : [{ severity: "good", title: "All experiments look healthy", detail: "No SRM, collisions or stalled tests.", recommendation: "No action needed." }],
        next_steps: crit ? ["Fix critical problems before reading any results."] : ["Re-run this check after launching new tests."],
      };
    },
  },

  // --------------------------------------------------------- release guardian
  {
    id: "release_guardian",
    name: "Release Guardian",
    role: "Feature flags",
    icon: "flag",
    color: "#f5a524",
    monitor: true,
    description: "Keeps feature flags safe and tidy: plans staged rollouts, spots flags that are finished and should be removed, and catches broken targeting rules.",
    capabilities: ["Staged rollout plans (1% → 100%)", "Finds stale and dead flags", "Catches rules pointing at deleted audiences", "Creates new flags safely (off in production)"],
    tools: ["list_flags", "get_flag", "list_audiences", "get_daily_metrics", "create_flag"],
    starters: ["Audit all my feature flags", "Plan the rollout of new_checkout to 100%", "Which flags can we delete?"],
    prompt: `You manage feature-flag risk. Flags fully rolled out for weeks are tech debt: recommend removing the flag and its dead
code. Flags off everywhere are dead. For rollouts, use stages 1% → 5% → 10% → 25% → 50% → 100% with a hold time and a metric to
watch at each stage, and say what should trigger a rollback. Rules pointing at deleted audiences are critical.`,
    offline: async (task, t) => {
      const flags = t.call("list_flags", {}) || [];
      const findings: Finding[] = [];
      const next: string[] = [];
      for (const f of flags) {
        if (f.brokenRules.length) findings.push({ severity: "critical", title: `${f.key}: broken targeting rule`, detail: `Rules ${f.brokenRules.join(", ")} point at an audience that no longer exists.`, recommendation: "Fix or remove the rule; it currently matches nobody." });
        if (f.state === "fully_rolled_out") findings.push({ severity: (f.daysSinceChange ?? 0) > 30 ? "warning" : "info", title: `${f.key} is fully rolled out`, detail: `On for 100% of production for ${f.daysSinceChange} day(s).`, recommendation: "Once stable for 2 weeks, remove the flag and the old code path." });
        if (f.state === "off_everywhere") findings.push({ severity: "warning", title: `${f.key} is off everywhere`, detail: "Dead flag.", recommendation: "Delete the flag and any code behind it." });
        if (f.state === "dev_only") findings.push({ severity: (f.daysSinceChange ?? 0) > 14 ? "warning" : "info", title: `${f.key} is only on in development`, detail: `Built but not released (${f.daysSinceChange} days since change).`, recommendation: "Start a 1% production rollout or decide to drop it." });
        if (f.state === "rolling_out") {
          const stage = ROLLOUT_STEPS.find((s) => s > (f.productionRollout ?? 0)) || 100;
          findings.push({ severity: "info", title: `${f.key} at ${f.productionRollout}%`, detail: "Mid-rollout.", recommendation: `Next stage: ${stage}% after 48 hours with no rise in errors or drop in conversion.` });
        }
        if (f.state === "targeted_only") findings.push({ severity: "info", title: `${f.key} only on for targeted audiences`, detail: `${f.productionRules} rule(s), 0% general rollout.`, recommendation: "Begin a general rollout once the targeted group looks healthy." });
      }
      const target = flags.find((f) => task.toLowerCase().includes(f.key) || task.toLowerCase().includes(f.name.toLowerCase()));
      if (target) {
        const from = target.productionEnabled ? (target.productionRollout ?? 0) : 0;
        const stages = ROLLOUT_STEPS.filter((s) => s > from);
        next.push(...stages.map((s, i) => `Stage ${i + 1}: set ${target.key} to ${s}% in production, hold ${s < 25 ? "24h" : "48h"}, watch purchase rate and errors.`));
        next.push("Roll back to the previous stage if purchase rate drops more than 5% or errors rise.");
      }
      const m = task.match(/create (?:a )?(?:feature )?flag (?:for|called|named) ["']?([^"'.]+)["']?/i);
      if (m && t.allowWrites) {
        const r = t.call("create_flag", { name: m[1].trim(), description: `Created by Release Guardian from: ${task}` });
        if (r) findings.push({ severity: "good", title: `Created flag ${r.key}`, detail: "On in development, off in production.", recommendation: "Wrap the new code path with this flag, then plan a rollout." });
      }
      return {
        summary: `Audited ${flags.length} flags: ${flags.filter((f) => f.state === "fully_rolled_out").length} fully rolled out, ${flags.filter((f) => f.state === "rolling_out").length} mid-rollout, ${flags.filter((f) => ["off_everywhere", "dev_only"].includes(f.state)).length} not released.${target ? ` Rollout plan for ${target.key} below.` : ""}`,
        findings,
        next_steps: next.length ? next : ["Remove finished flags to cut tech debt.", "Advance mid-rollout flags one stage at a time."],
      };
    },
  },

  // ----------------------------------------------- personalization strategist
  {
    id: "personalization_strategist",
    name: "Personalization Strategist",
    role: "Personalization",
    icon: "target",
    color: "#7ccf1f",
    description: "Mines your experiment data for segments that respond differently, then proposes audiences and personalized experiences for them.",
    capabilities: ["Segment analysis by device, source, plan, country", "Finds hidden winners in segments", "Creates audiences", "Drafts personalization campaigns"],
    tools: ["list_experiments", "segment_breakdown", "get_segment_conversion", "list_audiences", "list_content", "list_campaigns", "create_audience", "create_campaign_draft"],
    starters: ["Find segments that respond differently to our tests", "Which visitors should we personalize for first?", "Create an audience for our best-converting traffic source"],
    prompt: `Find personalization opportunities grounded in data. Use segment_breakdown on experiments with traffic and
get_segment_conversion for overall behaviour. A segment insight needs enough visitors (a few hundred per arm) and at least 90%
confidence; otherwise call it a hypothesis. Propose concrete audience + content pairings. When creating is allowed and the user
asks for it, create the audience and a draft campaign.`,
    offline: async (task, t) => {
      const exps = (t.call("list_experiments", { status: "any" }) || []).filter((e) => e.visitors > 300);
      const ops: { exp: ExperimentSummary; attr: string; s: Segment; score: number }[] = [];
      for (const e of exps.slice(0, 4)) {
        for (const attr of ["device", "source", "plan", "returning"]) {
          const b = t.call("segment_breakdown", { experiment: e.key, attribute: attr });
          for (const s of b?.segments || []) {
            if (s.visitors >= 300 && (s.bestConfidence ?? 0) >= 0.9 && Math.abs(s.bestUplift ?? 0) >= 0.1) ops.push({ exp: e, attr, s, score: s.visitors * Math.abs(s.bestUplift ?? 0) });
          }
        }
      }
      ops.sort((a, b) => b.score - a.score);
      const conv = t.call("get_segment_conversion", { event: "purchase", attribute: "source" });
      const best = conv?.segments.filter((s) => s.visitors > 200).sort((a, b) => b.rate - a.rate)[0];
      const worst = conv?.segments.filter((s) => s.visitors > 200).sort((a, b) => a.rate - b.rate)[0];
      const findings: Finding[] = ops.slice(0, 5).map(({ exp, attr, s }): Finding => ({
        severity: (s.bestUplift ?? 0) > 0 ? "good" : "warning",
        title: `${attr} = ${s.value}: ${s.bestVariation} ${signed(s.bestUplift)} in ${exp.name}`,
        detail: `${num(s.visitors)} visitors, ${pct(s.bestConfidence)} confidence.`,
        recommendation: (s.bestUplift ?? 0) > 0 ? `Serve the "${s.bestVariation}" experience to ${attr} = ${s.value} visitors as a personalization campaign.` : `This segment reacts badly; keep it on control.`,
      }));
      if (best && worst && best.value !== worst.value) findings.push({ severity: "info", title: `Traffic source gap: ${best.value} converts at ${pct(best.rate)}, ${worst.value} at ${pct(worst.rate)}`, detail: `Overall purchase rate ${pct(conv?.overallRate)}.`, recommendation: `Build a tailored landing experience for ${worst.value} visitors that mirrors the message they clicked.` });
      if (wantsCreate(task) && t.allowWrites) {
        const top = ops[0];
        const attr = top ? top.attr : "source";
        const val = top ? top.s.value : best?.value;
        if (val) {
          const r = t.call("create_audience", { name: `${attr} = ${val}`, description: "Created by Personalization Strategist from segment analysis", match: "all", conditions: [{ attribute: attr, operator: "equals", value: String(val) }] });
          if (r) findings.push({ severity: "good", title: r.created ? `Created audience "${attr} = ${val}"` : `Audience "${attr} = ${val}" already exists`, detail: `Audience id ${r.id}.`, recommendation: "Pair it with a content item in a personalization campaign." });
        }
      }
      return {
        summary: ops.length ? `Found ${ops.length} segment(s) where a variation behaves very differently; top ${Math.min(5, ops.length)} below.` : "No segment differs strongly enough yet to justify personalization; more traffic is needed.",
        findings,
        next_steps: ["Turn the strongest segment into an audience and a campaign.", "Run a confirmatory test inside that segment before rolling it out widely."],
      };
    },
  },

  // ---------------------------------------------------------- content writer
  {
    id: "content_writer",
    name: "Content Studio Writer",
    role: "Content",
    icon: "doc",
    color: "#0ea5e9",
    description: "Writes on-brand banners, landing pages, articles and emails from a short brief, matched to the voice of your published content, and saves them as CMS drafts.",
    capabilities: ["Matches your existing brand voice", "Banners, pages, articles, emails", "Headline alternatives for A/B tests", "Saves drafts to the CMS"],
    tools: ["list_content", "get_content", "list_audiences", "create_content_draft"],
    starters: ["Write a banner for our holiday sale: 20% off all plans until Dec 31", "Draft a welcome email for new trial users", "Write a landing page for enterprise buyers"],
    prompt: `Write marketing content from the brief. First read 2-3 published items to match the brand voice and CTA style.
Write a specific, benefit-led headline (under 70 characters), tight body copy and a clear CTA with a real path. Save it with
create_content_draft when creating is allowed, then give 2-3 alternative headlines in your report for an A/B test.`,
    offline: async (task, t) => {
      const type = /email/i.test(task) ? "email" : /article|blog|post/i.test(task) ? "article" : /landing|page/i.test(task) ? "page" : "banner";
      const pub = (t.call("list_content", { status: "published" }) || []).slice(0, 3);
      const brief = task.replace(/^(please\s+)?(write|draft|create)\s+(an?\s+)?/i, "").replace(/\s+/g, " ").trim();
      const topic = brief.replace(/^(banner|email|article|landing page|page)\s+(for|about)\s+/i, "");
      const offer = topic.match(/\d+%\s*off[^.,:;]*/i)?.[0];
      const headline = (offer ? `${offer.charAt(0).toUpperCase()}${offer.slice(1)}` : topic.charAt(0).toUpperCase() + topic.slice(1)).slice(0, 68);
      const cta = /trial|signup|sign up/i.test(task) ? ["Start your free trial", "/signup"] : /enterprise|demo|sales/i.test(task) ? ["Talk to sales", "/contact"] : /sale|off|deal|offer/i.test(task) ? ["Claim the offer", "/pricing"] : ["Learn more", "/"];
      const body = {
        banner: `${topic.charAt(0).toUpperCase() + topic.slice(1)}. Don't miss it.`,
        email: `Hi there,\n\n${topic.charAt(0).toUpperCase() + topic.slice(1)}.\n\nHere's how to get the most from it in your first week: pick one page to improve, launch a test, and watch results arrive in real time.\n\nThe Vireo team`,
        article: `${topic.charAt(0).toUpperCase() + topic.slice(1)}.\n\nIn this guide we cover why it matters, the three steps that make the biggest difference, and how to measure the result with an experiment so you know it worked.`,
        page: `${topic.charAt(0).toUpperCase() + topic.slice(1)}. Everything you need, in one place, with results you can measure from day one.`,
      }[type];
      let created: ToolResult<"create_content_draft"> | null = null;
      if (t.allowWrites) created = t.call("create_content_draft", { type, title: `${headline} (${type})`, headline, body, cta_label: cta[0], cta_url: cta[1] });
      return {
        summary: `${created ? "Saved a draft" : "Wrote a"} ${type}: "${headline}". Voice matched to ${pub.length} published item(s).`,
        findings: [
          { severity: "info", title: "Headline", detail: headline, recommendation: "Keep it under 70 characters and lead with the benefit." },
          { severity: "info", title: "Body", detail: body, recommendation: "Edit for specifics: numbers and outcomes beat adjectives." },
          { severity: "info", title: `CTA: ${cta[0]} → ${cta[1]}`, detail: "Matches the action the brief asks for.", recommendation: "Make sure the target page exists." },
          ...(created?.issues || []).map((i) => ({ severity: i.severity, title: "Quality check", detail: i.issue, recommendation: "Fix before publishing." })),
        ],
        next_steps: [`A/B test headline alternatives: "${headline}" vs "Last chance: ${headline.charAt(0).toLowerCase()}${headline.slice(1)}" vs "Why teams love it: ${headline.charAt(0).toLowerCase()}${headline.slice(1)}".`, created ? "Review the draft in Content and publish it." : "Allow drafts to save this to the CMS."],
      };
    },
  },

  // ------------------------------------------------------------- content QA
  {
    id: "content_qa",
    name: "Content QA Editor",
    role: "Monitoring",
    icon: "book",
    color: "#14b8a6",
    monitor: true,
    description: "Reviews every CMS item before and after it goes live: placeholder text, broken or missing CTAs, overlong headlines, thin articles, stale drafts and missed schedules.",
    capabilities: ["Catches placeholder text on live pages", "Checks CTAs and links", "Headline length and thin-content checks", "Finds stale drafts and missed schedules"],
    tools: ["list_content", "get_content", "list_campaigns"],
    starters: ["Review all content for problems", "Is anything embarrassing live right now?", "Which drafts are stuck?"],
    prompt: `Review CMS content like a meticulous editor. list_content already runs automatic checks; confirm them, then read
the most important items with get_content and add editorial judgement (clarity, specificity, CTA strength, consistency with other
items). Problems on published content come first.`,
    offline: async (task, t) => {
      const items = t.call("list_content", { status: "any" }) || [];
      const order = SEVERITY_ORDER;
      const findings: Finding[] = items
        .filter((c) => c.issues.length)
        .map((c) => {
          const top = [...c.issues].sort((a, b) => order[a.severity] - order[b.severity])[0];
          return { severity: top.severity, title: `${c.title} (${c.status})`, detail: c.issues.map((i) => i.issue).join(" "), recommendation: c.status === "published" ? "Fix now; visitors can see this." : "Fix before publishing." };
        })
        .sort((a, b) => order[a.severity] - order[b.severity]);
      return {
        summary: `Reviewed ${items.length} content items: ${findings.length} with issues (${findings.filter((f) => f.severity === "critical").length} critical).`,
        findings: findings.length ? findings : [{ severity: "good", title: "All content passes checks", detail: "No placeholder text, broken CTAs or stale drafts.", recommendation: "No action needed." }],
        next_steps: ["Fix published items first, then drafts.", "Ask the Content Studio Writer to rewrite weak items."],
      };
    },
  },

  // ------------------------------------------------------- analytics insights
  {
    id: "analytics_insights",
    name: "Insights Analyst",
    role: "Analytics",
    icon: "zap",
    color: "#f97316",
    monitor: true,
    description: "Watches your traffic and conversions every day, flags anomalies the moment they happen, and explains which segments are driving changes.",
    capabilities: ["Daily anomaly detection", "Week-over-week trends", "Segment conversion analysis", "Plain-English explanations"],
    tools: ["get_daily_metrics", "get_segment_conversion", "get_workspace_overview"],
    starters: ["What changed in my metrics this week?", "Which traffic sources convert best?", "Are there any anomalies in yesterday's data?"],
    prompt: `Explain what is happening in the data. Start with get_daily_metrics (it flags anomalies), compare the latest week with
the week before, then use get_segment_conversion to find which segments drive the change. Separate real signals from noise.`,
    offline: async (task, t) => {
      const d = t.call("get_daily_metrics", { days: 14 });
      const s = d?.series || [];
      const findings: Finding[] = (d?.anomalies || []).map((a): Finding => ({ severity: a.direction === "drop" ? (Math.abs(a.zScore ?? 0) >= 3 ? "critical" : "warning") : "info", title: `${a.metric} ${a.direction} on ${a.date}`, detail: `${num(a.value)} vs a typical ${num(a.typical)} (z=${a.zScore}).`, recommendation: a.direction === "drop" ? "Check for tracking breaks, outages or a campaign that stopped." : "Find the source of the spike: a campaign, a bot or a real win." }));
      if (s.length >= 8) {
        const half = Math.floor(s.length / 2);
        type Key = "visitors" | "purchasers" | "revenue";
        const sum = (arr: typeof s, k: Key) => arr.reduce((x, r) => x + r[k], 0);
        for (const k of ["visitors", "purchasers", "revenue"] as const) {
          const a = sum(s.slice(0, half), k), b = sum(s.slice(half), k);
          if (a > 0) {
            const ch = (b - a) / a;
            findings.push({ severity: Math.abs(ch) < 0.1 ? "info" : ch > 0 ? "good" : "warning", title: `${k} ${signed(ch)} (last ${s.length - half} days vs previous ${half})`, detail: `${num(Math.round(b))} vs ${num(Math.round(a))}.`, recommendation: Math.abs(ch) < 0.1 ? "Within normal variation." : ch > 0 ? "Find out what drove the rise and double down." : "Break the drop down by source and device." });
          }
        }
      }
      for (const attr of ["source", "device"]) {
        const c = t.call("get_segment_conversion", { event: "purchase", attribute: attr });
        const segs = (c?.segments || []).filter((x) => x.visitors > 150);
        if (segs.length > 1) {
          const hi = segs.reduce((a, b) => (b.rate > a.rate ? b : a));
          const lo = segs.reduce((a, b) => (b.rate < a.rate ? b : a));
          findings.push({ severity: "info", title: `Purchase rate by ${attr}: ${hi.value} ${pct(hi.rate)} best, ${lo.value} ${pct(lo.rate)} worst`, detail: `Overall ${pct(c?.overallRate)}.`, recommendation: `Investigate the ${lo.value} experience; it converts ${signed(lo.vsOverall)} vs average.` });
        }
      }
      return {
        summary: `${s.length} full days analysed. ${d?.anomalies?.length ? `${d.anomalies.length} anomaly(ies) in the latest day.` : "No anomalies in the latest day."}`,
        findings,
        next_steps: ["Set up a test for the worst-converting segment.", "Re-check tomorrow; one day is not a trend."],
      };
    },
  },

  // ------------------------------------------------------------ GEO optimizer
  {
    id: "geo_optimizer",
    name: "AI Search Optimizer",
    role: "AI search (GEO)",
    icon: "globe",
    color: "#6366f1",
    description: "Makes your site easy for ChatGPT, Claude, Perplexity and other AI agents to read and recommend: audits pages, prioritises fixes and drafts your llms.txt.",
    capabilities: ["AI-readiness audit of any URL", "Prioritised fix list", "Drafts llms.txt from your content", "Structured data advice"],
    tools: ["audit_url", "list_content"],
    starters: ["Audit https://www.anthropic.com for AI search readiness", "Draft an llms.txt from our published content", "How do we get recommended by AI assistants?"],
    prompt: `Improve how AI agents and AI search engines read the site. If the user gives a URL, audit it and turn failed checks into a
prioritised fix list (highest weight first) with concrete examples. Draft an llms.txt from the published content when useful and
put it in the report's artifact field.`,
    offline: async (task, t) => {
      const url = task.match(/https?:\/\/[^\s)]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s)]*)?/i)?.[0];
      const findings: Finding[] = [];
      let summary: string;
      if (url) {
        const r = await t.callAsync("audit_url", { url });
        if (r) {
          summary = `${r.url} scores ${r.score}/100 (grade ${r.grade}). ${r.failed.length} check(s) failed.`;
          findings.push(...r.failed.sort((a, b) => b.weight - a.weight).map((c): Finding => ({ severity: c.weight >= 14 ? "critical" : c.weight >= 8 ? "warning" : "info", title: c.check, detail: c.detail || "Failed", recommendation: c.fix })));
          if (r.passed.length) findings.push({ severity: "good", title: `${r.passed.length} checks passed`, detail: r.passed.join(", "), recommendation: "Keep these in place." });
        } else summary = `Could not scan ${url}: ${t.lastError()}`;
      } else summary = "No URL given, so I drafted an llms.txt from your published content.";
      const pub = t.call("list_content", { status: "published" }) || [];
      const artifact = {
        title: "llms.txt (draft)",
        text: `# Vireo\n\n> Digital experience platform: experimentation, feature flags, personalization and content in one place.\n\n## Key pages\n${pub.map((c) => `- [${c.headline || c.title}](/${c.slug}): ${c.type}`).join("\n")}\n\n## Docs\n- [Guide](/guide): how the platform works\n- [Developers](/app/developers): SDK and API`,
      };
      return { summary, findings, next_steps: ["Publish the llms.txt at your site root.", "Add JSON-LD (Organization, Product, FAQPage) to key pages.", "Allow GPTBot, ClaudeBot and PerplexityBot in robots.txt if you want AI referrals."], artifact };
    },
  },

  // ----------------------------------------------------------- roadmap planner
  {
    id: "roadmap_planner",
    name: "Roadmap Planner",
    role: "Strategy",
    icon: "target",
    color: "#ec4899",
    description: "Builds a prioritised experimentation roadmap with ICE scores (impact, confidence, ease) based on your traffic, past winners and weak spots, and can queue the top ideas as drafts.",
    capabilities: ["ICE-scored test backlog", "Learns from past winners", "Avoids pages with tests already running", "Queues top ideas as draft experiments"],
    tools: ["get_workspace_overview", "list_experiments", "get_baseline_rate", "get_segment_conversion", "calculate_sample_size", "create_draft_experiment"],
    starters: ["Build our experimentation roadmap for next quarter", "What are the 5 highest-impact tests we could run?", "Create drafts for our top 3 test ideas"],
    prompt: `Build an evidence-based test roadmap. Look at what has run and what won, baseline rates of key events, segment weak spots
and traffic. Score each idea on ICE (1-10 each) and explain the score. Prefer pages without a running test. Create drafts for the
top ideas only when the user asks and creating is allowed.`,
    offline: async (task, t) => {
      const exps = t.call("list_experiments", { status: "any" }) || [];
      const busy = new Set(exps.filter((e) => e.status === "running").map((e) => e.page));
      const winners = exps.filter((e) => e.winner || e.leader === "winner");
      const dev = t.call("get_segment_conversion", { event: "purchase", attribute: "device" });
      const weakDevice = (dev?.segments || []).sort((a, b) => a.rate - b.rate)[0];
      const ideas = [
        { name: "Delivery-date promise at checkout", page: "/cart", metric: "purchase", impact: 8, ease: 7, why: "Purchase is the money metric and checkout doubt is the top abandonment cause." },
        { name: "Outcome-led pricing plan cards", page: "/pricing", metric: "signup", impact: 8, ease: 6, why: "Pricing is the last step before signup." },
        { name: `${weakDevice ? weakDevice.value.charAt(0).toUpperCase() + weakDevice.value.slice(1) : "Mobile"} checkout simplification`, page: "/cart", metric: "purchase", impact: 7, ease: 5, why: weakDevice ? `${weakDevice.value} converts at ${pct(weakDevice.rate)}, the lowest of any device.` : "Mobile usually converts worst." },
        { name: "Follow-up on the winning homepage headline", page: "/", metric: "signup", impact: 6, ease: 8, why: winners.length ? `Builds on ${winners.length} past winner(s); the same insight may work downstream.` : "Headline tests are cheap to run." },
        { name: "Social proof beside add-to-cart", page: "/product", metric: "add_to_cart", impact: 6, ease: 8, why: "Proof at the decision point is a reliable lever." },
        { name: "Exit-intent free-shipping reminder", page: "/cart", metric: "purchase", impact: 5, ease: 7, why: "The free-shipping banner flag is already live, so this is cheap to build." },
      ].map((i) => {
        const conf = (winners.some((w) => w.page === i.page) ? 8 : 6) + (i.metric === "purchase" ? 0 : 1);
        const ease = busy.has(i.page) ? i.ease - 2 : i.ease;
        return { ...i, confidence: conf, ease, ice: Math.round(((i.impact + conf + ease) / 3) * 10) / 10, busy: busy.has(i.page) };
      }).sort((a, b) => b.ice - a.ice);
      const created: string[] = [];
      if (wantsCreate(task) && t.allowWrites) {
        for (const i of ideas.slice(0, 3)) {
          const lib = VARIATION_LIBRARY[i.metric as MetricEvent];
          const r = t.call("create_draft_experiment", { name: i.name, hypothesis: `If we run "${i.name}", then ${i.metric.replace(/_/g, " ")} will rise, because ${i.why.charAt(0).toLowerCase()}${i.why.slice(1)}`, page_url: i.page, variations: [{ name: "Control", description: "Current experience" }, { name: lib[0][0], description: lib[0][1] }], metrics: [i.metric] });
          if (r) created.push(r.key);
        }
      }
      return {
        summary: `Ranked ${ideas.length} test ideas by ICE score.${created.length ? ` Created ${created.length} draft(s): ${created.join(", ")}.` : ""}`,
        findings: ideas.map((i, n) => ({ severity: n < 2 ? "good" : "info", title: `#${n + 1} ${i.name} (ICE ${i.ice})`, detail: `${i.page} · ${i.metric} · impact ${i.impact}, confidence ${i.confidence}, ease ${i.ease}. ${i.why}`, recommendation: i.busy ? "A test is already running on this page; queue it next." : "Ready to run now." })),
        next_steps: [created.length ? "Review the drafts and start the top one." : "Ask me to create drafts for the top ideas.", "Revisit the roadmap every two weeks as results arrive."],
      };
    },
  },

  // -------------------------------------------------------- campaign planner
  {
    id: "campaign_planner",
    name: "Campaign Planner",
    role: "Content planning",
    icon: "calendar",
    color: "#0f766e",
    description: "Keeps the content plan moving: finds late and stuck items, and turns a campaign idea into briefs the team can write from.",
    capabilities: ["Finds overdue and stuck work", "Turns one idea into a set of briefs", "Reuses images you already have"],
    tools: ["list_plan_items", "list_assets", "list_content", "create_plan_item"],
    starters: ["What in our content plan is late or stuck?", "Plan a summer sale campaign", "Create briefs for a loyalty programme launch"],
    prompt: `Look after the content plan. Report what is overdue, what waits for a review and what has no owner or date. When asked to plan
a campaign, propose a small set of items (usually a page, a banner and an email) with specific briefs: audience, message, one action.
Check existing plan items and content first so you do not repeat them. Save them with create_plan_item when creating is allowed.`,
    offline: async (task, t) => {
      const items = t.call("list_plan_items", {}) || [];
      const open = items.filter((i) => i.stage !== "published");
      const late = open.filter((i) => i.overdue);
      const waiting = open.filter((i) => i.stage === "review");
      const ready = open.filter((i) => i.stage === "approved" && !i.inCms);
      const topic = task.match(/\b(?:plan|briefs? for|campaign for)\s+(?:an?\s+|the\s+)?(.+?)(?:\s+(?:campaign|launch))?[.!?]*$/i)?.[1]?.trim();
      const wantsPlan = /^(please\s+)?(plan|create|draft|add|build|make)\b/i.test(task) && !!topic;
      const name = topic ? topic.charAt(0).toUpperCase() + topic.slice(1) : "";
      const due = (days: number): string => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
      const briefs = !wantsPlan ? [] : [
        { title: `${name}: landing page`, type: "page", channel: "Website", due_date: due(14), brief: `Explain ${topic} in one screen: what it is, who it is for and why now. One action: the main button.` },
        { title: `${name}: homepage banner`, type: "banner", channel: "Website", due_date: due(16), brief: `One line about ${topic} and a link to the landing page. Under 70 characters.` },
        { title: `${name}: email to customers`, type: "email", channel: "Email", due_date: due(18), brief: `Tell existing customers about ${topic} before everyone else. Link to the landing page.` },
      ];
      let created = 0;
      if (t.allowWrites) for (const b of briefs) if (t.call("create_plan_item", { ...b, campaign: name })) created++;
      const list = (xs: typeof items): string => xs.slice(0, 5).map((i) => `${i.title}${i.dueDate ? ` (due ${i.dueDate})` : ""}`).join(", ");
      return {
        summary: `${briefs.length ? `${created ? "Added" : "Outlined"} ${briefs.length} briefs for ${topic}. ` : ""}The plan has ${open.length} open item(s): ${late.length} overdue, ${waiting.length} waiting for review, ${ready.length} ready for the CMS.`,
        findings: [
          ...briefs.map((b) => ({ severity: "info" as const, title: b.title, detail: b.brief, recommendation: `Finish by ${b.due_date}.` })),
          ...(late.length ? [{ severity: "warning" as const, title: `${late.length} item(s) overdue`, detail: list(late), recommendation: "Finish them or move the date, so the plan stays believable." }] : []),
          ...(waiting.length ? [{ severity: "warning" as const, title: `${waiting.length} item(s) waiting for review`, detail: list(waiting), recommendation: "Approve them or ask for changes in the Content planner." }] : []),
          ...(ready.length ? [{ severity: "good" as const, title: `${ready.length} approved item(s) not in the CMS yet`, detail: list(ready), recommendation: "Click Send to CMS on each one." }] : []),
          ...(!late.length && !waiting.length && !ready.length && !briefs.length ? [{ severity: "good" as const, title: "Nothing is stuck", detail: "No item is late or waiting.", recommendation: "Add the next campaign while there is room." }] : []),
        ],
        next_steps: [briefs.length ? (created ? "Give each brief an owner in the Content planner." : "Allow drafts to add these to the plan.") : "Ask me to plan your next campaign.", ...(waiting.length ? ["Clear the review column first."] : [])],
      };
    },
  },

  // -------------------------------------------------------- commerce analyst
  {
    id: "commerce_analyst",
    name: "Commerce Analyst",
    role: "Commerce",
    icon: "cart",
    color: "#b45309",
    description: "Watches products, business customers and orders: what is running out, which orders wait for approval, and who buys the most.",
    capabilities: ["Low-stock and sold-out alerts", "Orders waiting for approval", "Checks waiting orders against stock", "Best customers by revenue"],
    tools: ["get_commerce_overview", "get_daily_metrics"],
    starters: ["What needs attention in our store?", "Which products are running out of stock?", "Who are our best business customers?"],
    monitor: true,
    prompt: `Review the store. Report sold-out and low-stock products, orders waiting for approval (and whether stock covers them) and which
business customers bring the most revenue. You cannot change prices, stock or orders; recommend what a person should do.`,
    offline: async (_task, t) => {
      const c = t.call("get_commerce_overview", {});
      if (!c || (!c.products.length && !c.customers.length)) return { summary: "There are no products or business customers in Commerce yet.", findings: [], next_steps: ["Add your products in Commerce."] };
      const out = c.products.filter((p) => p.stock === 0);
      const low = c.products.filter((p) => p.stock > 0 && p.stock <= 10);
      const stock = new Map(c.products.map((p) => [p.sku, p.stock]));
      const short = c.waitingForApproval.filter((o) => o.items.some((i) => (stock.get(i.sku) ?? 0) < i.quantity));
      const best = c.customers.filter((x) => x.revenue > 0).slice(0, 3);
      return {
        summary: `${c.products.length} products on sale: ${out.length} sold out, ${low.length} running low. ${c.waitingForApproval.length} order(s) waiting for approval.`,
        findings: [
          ...(short.length ? [{ severity: "critical" as const, title: "Waiting orders need more stock than you have", detail: short.map((o) => `#${o.order} ${o.customer}`).join(", "), recommendation: "Restock before approving, or agree a smaller order." }] : []),
          ...(out.length ? [{ severity: "warning" as const, title: `${out.length} product(s) sold out`, detail: out.map((p) => p.name).join(", "), recommendation: "Restock them or take them off sale." }] : []),
          ...(low.length ? [{ severity: "warning" as const, title: `${low.length} product(s) running low`, detail: low.map((p) => `${p.name} (${p.stock} left)`).join(", "), recommendation: "Reorder now." }] : []),
          ...(c.waitingForApproval.length ? [{ severity: "warning" as const, title: `${c.waitingForApproval.length} order(s) waiting for approval`, detail: c.waitingForApproval.map((o) => `#${o.order} ${o.customer}, $${num(o.total)}`).join("; "), recommendation: "Open Commerce > Orders and approve or cancel them." }] : []),
          ...(best.length ? [{ severity: "info" as const, title: "Best business customers", detail: best.map((x) => `${x.name}: $${num(x.revenue)}`).join("; "), recommendation: "Check their prices and catalogue are up to date." }] : []),
        ],
        next_steps: [...(c.waitingForApproval.length ? ["Decide on the waiting orders."] : []), ...(out.length || low.length ? ["Reorder the products that are low or sold out."] : []), "Run me weekly from Automations."],
      };
    },
  },
];

export const AGENT_MAP = new Map<string, AgentDef>(AGENTS.map((a) => [a.id, a]));

/** Public description of the agents for the UI. */
export function publicAgents(): PublicAgent[] {
  return [...AGENT_MAP.values()].map(({ offline, prompt, ...a }) => a);
}
