// The customer data platform: one profile per customer, however many devices or
// ids they use, and the facts that profile adds to personalization decisions.
import { all, get } from "@vireo/db";
import type { ProfileRow } from "@vireo/db";
import type { Attributes } from "@vireo/core";
import { factsOf, lifecycleAttributes, recentAttributes } from "./lifecycle.ts";

export const profileOf = (userId: string): ProfileRow | undefined =>
  get<ProfileRow>("SELECT p.* FROM profiles p JOIN profile_ids i ON i.profile_id = p.id WHERE i.user_id = ?", userId);

export const idsOf = (profileId: number): string[] =>
  all<{ user_id: string }>("SELECT user_id FROM profile_ids WHERE profile_id = ? ORDER BY user_id", profileId).map((r) => r.user_id);

/** Facts worked out from what these visitor ids did. */
export function computedTraits(userIds: string[]): { orders: number; lifetime_value: number } {
  if (!userIds.length) return { orders: 0, lifetime_value: 0 };
  const r = get<{ n: number; v: number | null }>(`SELECT COUNT(*) n, SUM(value) v FROM events WHERE type = 'event' AND name = 'purchase' AND user_id IN (${userIds.map(() => "?").join(",")})`, ...userIds);
  return { orders: r?.n ?? 0, lifetime_value: Math.round((r?.v ?? 0) * 100) / 100 };
}

/**
 * Attributes to decide with: what the page sent, plus what we know about this customer.
 * The profile wins, because the company recorded it and the page only guesses.
 */
export function enrich(userId: string, attrs: Attributes): Attributes {
  const p = profileOf(userId);
  return p ? { ...attrs, ...behaviour(idsOf(p.id)), ...computedTraits(idsOf(p.id)), ...p.traits } : { ...attrs, ...behaviour([userId]) };
}

/** Attributes worked out live from what the visitor did, ready to use in any audience. */
export const BEHAVIOUR = {
  visits_7d: "Page views in the last 7 days",
  days_since_visit: "Days since the visit before this one",
  cart_abandoned: "true when they added to the cart in the last 7 days and did not buy afterwards",
  favorite_category: "Product category they look at most",
  lifecycle_stage: "none, one, repeat (2 or 3 orders) or loyal (4 or more)",
  lifecycle_phase: "at_risk, recent, awareness, interest, considering or intent",
  spend_group: "top (the 20% who spent most), middle or none",
  winback_zone: "engaged, cooling, win_back or lost",
  order_likelihood: "very_likely, likely, unlikely or very_unlikely",
  days_since_order: "Days since their last order",
} as const;

export function behaviour(userIds: string[]): Attributes {
  const f = factsOf(userIds);
  if (!f) return {}; // never seen before
  const favorite = get<{ category: string }>(
    `SELECT p.category FROM events e JOIN products p ON p.sku = json_extract(e.attributes, '$.sku')
     WHERE e.type = 'event' AND p.category != '' AND e.user_id IN (${userIds.map(() => "?").join(",")}) GROUP BY p.category ORDER BY COUNT(*) DESC, p.category LIMIT 1`,
    ...userIds,
  );
  return { ...recentAttributes(f), ...lifecycleAttributes(f), ...(favorite ? { favorite_category: favorite.category } : {}) };
}
