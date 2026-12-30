// Shared domain types used across every Vireo package.

/** Free-form JSON value as stored in the database. */
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** Visitor attributes sent by the SDK (country, device, plan, ...). */
export type Attributes = Record<string, unknown>;

export type Operator = "equals" | "not_equals" | "contains" | "not_contains" | "gt" | "lt" | "in" | "exists";

export interface Condition {
  attribute: string;
  operator: Operator;
  value?: string | number | null;
}

export interface AudienceRule {
  conditions: Condition[];
  match: "all" | "any";
}

export interface WeightedVariation {
  key: string;
  weight: number;
}

/** Visitors and conversions for one variation. */
export interface Counts {
  visitors: number;
  conversions: number;
}

export interface Comparison {
  rate: number;
  uplift: number | null;
  pValue: number | null;
  confidence: number | null;
  probabilityToBeat: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  significant: boolean;
}
