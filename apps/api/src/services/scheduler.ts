// Background jobs: scheduled content publishing, the agent health sweep and
// automations. Each job is guarded so a slow run never overlaps the next tick.
import { runSweep } from "@vireo/ai";
import { publishScheduled } from "../routes/content.ts";
import { runDueAutomations } from "./automations.ts";
import { isModuleOn } from "./permissions.ts";
import { setting } from "./settings.ts";
import { applyRolloutPlans, checkGuardrails, rebalanceBandits, runAutopilot } from "./experimentation.ts";
import { runDueWorkflows } from "./workflows.ts";
import { runDueApps } from "./growthApps.ts";
import { runJourneys } from "./journeys.ts";
import { checkAlerts } from "../routes/explore.ts";
import { syncLoyalty } from "../routes/loyalty.ts";
import { checkPrices } from "../routes/priceWatch.ts";
import { remindPosts } from "../routes/social.ts";

const timers: NodeJS.Timeout[] = [];
function every(ms: number, name: string, fn: () => unknown, { immediateAfter }: { immediateAfter?: number } = {}): void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (e) {
      console.error(`[job:${name}]`, e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  };
  timers.push(setInterval(tick, ms));
  if (immediateAfter != null) timers.push(setTimeout(tick, immediateAfter));
}

export function startScheduler(): void {
  every(30_000, "publish-scheduled", publishScheduled);
  every(60_000, "automations", () => (isModuleOn("automations") ? runDueAutomations() : undefined), { immediateAfter: 10_000 });
  every(60_000, "workflows", () => (isModuleOn("automations") ? runDueWorkflows() : undefined), { immediateAfter: 15_000 });
  every(60_000, "growth-apps", runDueApps, { immediateAfter: 18_000 });
  every(60_000, "rollout-plans", () => applyRolloutPlans(), { immediateAfter: 5_000 });
  every(60_000, "journeys", () => (isModuleOn("customers") ? runJourneys() : undefined), { immediateAfter: 12_000 });
  every(5 * 60_000, "guardrails", checkGuardrails, { immediateAfter: 20_000 });
  every(5 * 60_000, "autopilot", () => runAutopilot(), { immediateAfter: 28_000 });
  every(3600_000, "bandits", rebalanceBandits, { immediateAfter: 25_000 });
  every(3600_000, "alerts", checkAlerts, { immediateAfter: 30_000 });
  every(60_000, "social-reminders", () => (isModuleOn("marketing") ? remindPosts() : undefined), { immediateAfter: 14_000 });
  every(10 * 60_000, "loyalty", () => (isModuleOn("customers") ? syncLoyalty() : undefined), { immediateAfter: 22_000 });
  every(10 * 60_000, "price-watch", () => (isModuleOn("marketing") ? checkPrices() : undefined), { immediateAfter: 40_000 });
  // Checked each minute so a change in the admin console applies without a restart.
  let lastSweep = 0;
  const sweep = () => {
    if (!isModuleOn("agents") || !setting("sweepEnabled") || Date.now() - lastSweep < setting("sweepHours") * 3600_000) return;
    lastSweep = Date.now();
    return runSweep({ useAI: setting("sweepAI"), trigger: "schedule" });
  };
  every(60_000, "agent-sweep", sweep, { immediateAfter: 3_000 });
  for (const t of timers) t.unref();
}

export function stopScheduler(): void {
  for (const t of timers.splice(0)) clearInterval(t);
}
