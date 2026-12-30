// Audience targeting: evaluate condition lists against visitor attributes.
import type { Attributes, AudienceRule, Condition, Operator } from "./types.ts";

export const OPERATORS: readonly Operator[] = ["equals", "not_equals", "contains", "not_contains", "gt", "lt", "in", "exists"];

function test(cond: Condition, attrs: Attributes | null | undefined): boolean {
  const actual = attrs?.[cond.attribute];
  const expected = cond.value;
  switch (cond.operator) {
    case "equals":
      return String(actual ?? "").toLowerCase() === String(expected ?? "").toLowerCase();
    case "not_equals":
      return String(actual ?? "").toLowerCase() !== String(expected ?? "").toLowerCase();
    case "contains":
      return String(actual ?? "").toLowerCase().includes(String(expected ?? "").toLowerCase());
    case "not_contains":
      return !String(actual ?? "").toLowerCase().includes(String(expected ?? "").toLowerCase());
    case "gt":
      return Number(actual) > Number(expected);
    case "lt":
      return Number(actual) < Number(expected);
    case "in":
      return String(expected ?? "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .includes(String(actual ?? "").toLowerCase());
    case "exists":
      return actual !== undefined && actual !== null && actual !== "";
    default:
      return false;
  }
}

/** True when the visitor matches the audience; no audience means everyone. */
export function matchesAudience(audience: AudienceRule | null | undefined, attrs: Attributes | null | undefined): boolean {
  if (!audience) return true; // no audience = everyone
  const conds = audience.conditions || [];
  if (!conds.length) return true;
  return audience.match === "any" ? conds.some((c) => test(c, attrs)) : conds.every((c) => test(c, attrs));
}
