// The words used for lifecycle values on every page.
import type { Likelihood, Phase, Stage, Zone } from "../types.ts";

export const STAGE: Record<Stage, string> = { none: "No purchase", one: "1 purchase", repeat: "Repeat", loyal: "Loyal" };
export const STAGE_HINT: Record<Stage, string> = { none: "Visited, never ordered", one: "One order", repeat: "2 or 3 orders", loyal: "4 orders or more" };
export const PHASE: Record<Phase, string> = { at_risk: "At risk", recent: "Recent buyers", awareness: "Awareness", interest: "Interest", considering: "Considering", intent: "Intent" };
export const PHASE_HINT: Record<Phase, string> = {
  at_risk: "Not seen for more than 30 days", recent: "Bought in the last 30 days", awareness: "Only looked around", interest: "Opened a product or clicked a button", considering: "Looked at several products", intent: "Added to the cart, did not buy yet",
};
export const ZONE: Record<Zone, string> = { engaged: "Engaged", cooling: "Cooling off", win_back: "Win back", lost: "Lost" };
export const ZONE_HINT: Record<Zone, string> = { engaged: "Active at their usual rhythm", cooling: "Away longer than usual", win_back: "Away twice as long as usual", lost: "Away more than three times as long as usual" };
export const LIKELY: Record<Likelihood, string> = { very_likely: "Very likely", likely: "Likely", unlikely: "Unlikely", very_unlikely: "Very unlikely" };
export const SPEND = { top: "Top spenders", middle: "Other buyers", none: "Never spent" } as const;
