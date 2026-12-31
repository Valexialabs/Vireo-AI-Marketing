// Row types for every table, as returned by all()/get() after JSON columns are parsed.
import type { AudienceRule, Condition, Json } from "@vireo/core";

export type Env = "development" | "production";
export type ExperimentStatus = "draft" | "running" | "paused" | "concluded";
export type PublishStatus = "draft" | "published" | "scheduled" | "archived";
export type CampaignStatus = "draft" | "running" | "paused";

export interface AudienceRow extends AudienceRule {
  id: number;
  name: string;
  description: string;
  conditions: Condition[];
  created_at: string;
}

export interface Variation {
  key: string;
  name: string;
  weight: number;
  payload?: Record<string, Json>;
  /** Edits the browser SDK makes to the page, no developer needed. */
  changes?: PageChange[];
  /** Multivariate tests: which option of each part this combination uses. */
  combo?: Record<string, string>;
  /** Split-URL tests: the page on the same website these visitors are sent to. */
  redirect?: string;
  /** Why autopilot took this version out of the test. Its visitors see the normal page again. */
  stopped?: string;
}

/** Rules for a test that finishes by itself. */
export interface Autopilot {
  /** Per version, before a winner or loser is called. */
  min_visitors: number;
  /** Days before a winner is called, so weekdays and weekends both count. */
  min_days: number;
  /** Show the winner to everyone afterwards. */
  rollout: boolean;
  /** Stop a version as soon as this event clearly falls by at least max_drop percent. */
  guard: { event: string; max_drop: number } | null;
}

export interface PageChange {
  selector: string;
  kind: "text" | "hide" | "color" | "background" | "image" | "link" | "card";
  /** The new text, colour or address. For a card: its settings as JSON. */
  value: string;
}

export type ExperimentMode = "ab" | "bandit" | "multivariate";

export interface Metric {
  event: string;
  name?: string;
  primary?: boolean;
}

export interface ExperimentRow {
  id: number;
  key: string;
  name: string;
  hypothesis: string;
  page_url: string;
  status: ExperimentStatus;
  traffic_allocation: number;
  audience_id: number | null;
  variations: Variation[];
  metrics: Metric[];
  winner: string | null;
  /** ab: fixed split. bandit: traffic moves to what works. multivariate: combinations of parts. */
  mode: ExperimentMode;
  /** sequential: safe to check at any time. fixed: only valid at the planned sample size. */
  stats: "fixed" | "sequential";
  /** Tests in the same group never share a visitor; each owns a slice of 0-100. */
  group_name: string;
  group_from: number;
  group_size: number;
  autopilot: Autopilot | null;
  /** 1: the test is over and everyone in its audience gets the winner. */
  rollout: number;
  created_at: string;
  started_at: string | null;
  ended_at: string | null;
}

export interface FlagVariable {
  key: string;
  type: "string" | "number" | "boolean" | "json";
  default: Json;
}

export interface FlagRule {
  id?: string;
  audience_id?: number | string | null;
  rollout?: number;
  enabled?: boolean;
  variables?: Record<string, Json>;
}

export interface FlagEnvironment {
  enabled: boolean;
  rollout: number;
  rules: FlagRule[];
}

export interface FlagRow {
  id: number;
  key: string;
  name: string;
  description: string;
  variables: FlagVariable[];
  environments: Partial<Record<Env, FlagEnvironment>>;
  owner: string;
  archived: number;
  /** Planned production rollouts, earliest first. */
  schedule: { at: string; rollout: number }[];
  /** Switch production off when this event falls by more than max_drop percent. */
  guardrail: { event: string; max_drop: number } | null;
  created_at: string;
  updated_at: string;
}

export type ContentFields = Record<string, Json>;

export interface ContentRow {
  id: number;
  type: string;
  title: string;
  slug: string;
  fields: ContentFields;
  status: PublishStatus;
  version: number;
  publish_at: string | null;
  language: string;
  /** The item this one translates. */
  translation_of: number | null;
  /** The version visitors see while newer changes are a draft. Null: the current one. */
  live_version: number | null;
  rev: number;
  /** 1 while the current version is one the page editor keeps saving into. */
  autosaved: number;
  author: string;
  updated_at: string;
}

export interface ContentVersionRow {
  id: number;
  content_id: number;
  version: number;
  title: string;
  fields: ContentFields;
  created_at: string;
}

export interface ExperienceVariation {
  key: string;
  name: string;
  content_id: number;
  weight: number;
}
export interface Experience {
  audience_id: number;
  /** The first variation, or the only one. */
  content_id: number;
  name?: string;
  paused?: boolean;
  /** Two or more: visitors of this audience are split between them. */
  variations?: ExperienceVariation[];
}

export interface CampaignRow {
  id: number;
  key: string;
  name: string;
  status: CampaignStatus;
  experiences: Experience[];
  fallback_content_id: number | null;
  /** Percent of matching visitors who keep the normal page, to measure the effect. */
  holdback: number;
  created_at: string;
}

export interface MessageSettings {
  headline: string;
  body: string;
  button: string;
  url: string;
  delay: number;
  every_days: number;
  /** Pop-ups: in the middle of the page, or a card that slides in at the side. */
  position?: "middle" | "side";
  /** Bars that count: down to a real end date, up to the amount for free delivery, or through several rewards. */
  widget?: "countdown" | "shipping" | "rewards" | "signup" | "spin" | "products";
  steps?: { at: number; text: string }[];
  ends_at?: string;
  goal?: number;
  currency?: string;
  /** Pop-ups that collect a contact: what to ask, the text next to the box to agree, and the thank-you with its code. */
  ask?: "email" | "phone" | "both";
  agree?: string;
  thanks?: string;
  code?: string;
  /** The wheel. The chance decides on the server; visitors only get the texts. */
  prizes?: { text: string; code?: string; chance?: number }[];
  /** Product offers: how to pick them, how many, and whether they wait for something to go in the cart. */
  pick?: "together" | "similar" | "for_you" | "popular";
  count?: number;
  after_cart?: boolean;
}
export interface CollectionRow {
  id: number;
  name: string;
  skus: string[];
  created_at: string;
}
export interface JourneyStep {
  id: string;
  name: string;
  channel: "message" | "email" | "webhook";
  /** Days after the step before it, or after joining. */
  wait_days: number;
  headline: string;
  body: string;
  button: string;
  url: string;
  style: "side" | "middle" | "bar";
}
export type JourneyStatus = "draft" | "live" | "paused" | "completed";
export interface JourneyRow {
  id: number;
  name: string;
  tags: string[];
  status: JourneyStatus;
  audience_id: number | null;
  starts_at: string | null;
  ends_at: string | null;
  /** Reaching this event ends the journey for that person. Empty: nobody leaves early. */
  exit_event: string;
  steps: JourneyStep[];
  created_at: string;
  updated_at: string;
}
export interface SiteMessageRow {
  id: number;
  key: string;
  name: string;
  kind: "popup" | "bar" | "social_proof";
  trigger: "load" | "delay" | "scroll" | "exit";
  audience_id: number | null;
  settings: MessageSettings;
  holdback: number;
  status: CampaignStatus;
  created_at: string;
}

export interface SavedReportRow {
  id: number;
  name: string;
  kind: "funnel" | "retention" | "paths" | "segments";
  config: Record<string, Json>;
  created_at: string;
}

export interface MetricAlertRow {
  id: number;
  name: string;
  event: string;
  direction: "drop" | "rise";
  percent: number;
  enabled: number;
  last_day: string | null;
  last_message: string | null;
  created_at: string;
}

export interface ModelField {
  key: string;
  label: string;
  type: "text" | "long_text" | "number" | "date" | "image" | "choice";
  required: boolean;
  options?: string[];
}
export interface ContentModelRow {
  id: number;
  key: string;
  name: string;
  fields: ModelField[];
  created_at: string;
}

export interface CustomAgentRow {
  id: number;
  name: string;
  role: string;
  description: string;
  base_agent: string;
  instructions: string;
  starter: string;
  created_at: string;
}

export interface WorkflowRow {
  id: number;
  name: string;
  /** manual, hourly, daily, weekly or on:<activity kind> */
  trigger: string;
  steps: { agent_id: string; task: string }[];
  use_ai: number;
  allow_writes: number;
  enabled: number;
  next_run_at: string | null;
  created_at: string;
}
export interface WorkflowRunRow {
  id: number;
  workflow_id: number;
  started_by: string;
  status: "running" | "done" | "failed";
  results: { agent_id: string; agentName: string; run_id: number | null; summary: string; ok: boolean }[];
  created_at: string;
  ended_at: string | null;
}

export interface KnowledgeRow {
  id: number;
  title: string;
  body: string;
  updated_at: string;
}

export interface SiteActionRow {
  id: number;
  key: string;
  description: string;
  kind: "open" | "click" | "search_products";
  target: string;
  enabled: number;
  created_at: string;
}

export interface PromotionRow {
  id: number;
  code: string;
  name: string;
  kind: "percent" | "amount";
  value: number;
  min_total: number;
  category: string;
  starts_on: string | null;
  ends_on: string | null;
  max_uses: number | null;
  uses: number;
  active: number;
  created_at: string;
}

export interface QuoteRow {
  id: number;
  account_id: number;
  lines: OrderLine[];
  total: number;
  message: string;
  status: "requested" | "sent" | "accepted" | "declined";
  valid_until: string | null;
  order_id: number | null;
  created_at: string;
}

export interface EmailCampaignRow {
  id: number;
  name: string;
  subject_a: string;
  subject_b: string;
  body: string;
  link: string;
  audience_id: number | null;
  status: "draft" | "ready";
  created_at: string;
  ready_at: string | null;
}

export interface EventRow {
  id: number;
  ts: string;
  user_id: string;
  type: "impression" | "conversion" | "event";
  name: string;
  experiment_key: string | null;
  variation_key: string | null;
  value: number | null;
  attributes: Record<string, Json>;
}

export interface ActivityRow {
  id: number;
  ts: string;
  kind: string;
  message: string;
  /** Who did it; null for background jobs and entries from before user accounts. */
  actor: string | null;
}

export type Role = "admin" | "user";
export type UserStatus = "invited" | "pending" | "active" | "suspended";
export type AccessLevel = "none" | "view" | "edit";

export interface UserRow {
  id: number;
  email: string;
  name: string;
  avatar_url: string | null;
  role: Role;
  status: UserStatus;
  /** Per-person overrides of the default user permissions, by module id. */
  permissions: Record<string, AccessLevel>;
  created_at: string;
  last_login_at: string | null;
}

export interface SessionRow {
  id: number;
  token_hash: string;
  /** Null for the admin password sign-in, which has no user account. */
  user_id: number | null;
  provider: string;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
  last_seen_at: number;
  expires_at: number;
}

export interface ReviewDecisionRow {
  id: number;
  item_type: string;
  item_id: number;
  decision: "approve" | "reject";
  note: string | null;
  run_id: number | null;
  decided_at: string;
}

export interface AutomationRow {
  id: number;
  name: string;
  agent_id: string;
  task: string;
  cadence: string;
  use_ai: number;
  allow_writes: number;
  notify: number;
  enabled: number;
  last_run_id: number | null;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
}

export interface WebhookRow {
  id: number;
  name: string;
  url: string;
  format: "json" | "slack";
  events: string[];
  secret: string;
  enabled: number;
  created_at: string;
}

export interface WebhookDeliveryRow {
  id: number;
  webhook_id: number;
  event: string;
  status: number | null;
  ok: number;
  attempts: number;
  error: string | null;
  duration_ms: number | null;
  created_at: string;
}

export type AssetKind = "image" | "video" | "document";
export interface AssetRow {
  id: number;
  /** Random part of the public file address. */
  file_key: string;
  name: string;
  kind: AssetKind;
  mime: string;
  size: number;
  alt: string;
  tags: string[];
  approved: number;
  /** Last day it may be used, for example when a photo licence ends. */
  expires_on: string | null;
  created_at: string;
}

export type PlanStage = "idea" | "writing" | "review" | "approved";
export interface PlanItemRow {
  id: number;
  title: string;
  campaign: string;
  type: string;
  channel: string;
  owner: string;
  due_date: string | null;
  stage: PlanStage;
  brief: string;
  headline: string;
  body: string;
  asset_id: number | null;
  /** The CMS item made from this one, once it was sent there. */
  content_id: number | null;
  created_at: string;
  updated_at: string;
}
export interface PlanNoteRow {
  id: number;
  item_id: number;
  kind: "comment" | "submitted" | "approved" | "changes" | "sent";
  text: string;
  actor: string | null;
  created_at: string;
}

export interface ProductRow {
  id: number;
  sku: string;
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  active: number;
  asset_id: number | null;
  created_at: string;
}
export interface AccountRow {
  id: number;
  code: string;
  name: string;
  email: string;
  /** Percent off list price, 0-100. */
  discount: number;
  /** Products this customer may order; null means all of them. */
  product_ids: number[] | null;
  /** Contract prices by product id; they win over the discount. */
  prices: Record<string, number>;
  /** Orders above this total wait for approval; null means never. */
  approval_limit: number | null;
  /** Hash of the secret in their self-service link; null when there is none. */
  portal_hash: string | null;
  created_at: string;
}
export interface OrderLine {
  product_id: number;
  sku: string;
  name: string;
  quantity: number;
  price: number;
}
export type OrderStatus = "awaiting_approval" | "confirmed" | "shipped" | "cancelled";
export interface OrderRow {
  id: number;
  account_id: number | null;
  account_name: string;
  account_code: string;
  po_number: string;
  lines: OrderLine[];
  /** Amount a promotion took off; the total already includes it. */
  discount: number;
  promo_code: string;
  total: number;
  status: OrderStatus;
  created_at: string;
}

export interface ProfileRow {
  id: number;
  name: string;
  email: string;
  traits: Record<string, string>;
  created_at: string;
}

export interface WarehouseMetricRow {
  id: number;
  name: string;
  /** conversion: did it happen for this visitor. value: average amount per visitor. */
  kind: "conversion" | "value";
  source: string;
  updated_at: string;
}

/** Payload of the bus "activity" event. */
export interface ActivityEvent {
  id: number;
  kind: string;
  message: string;
  data: unknown;
  ts: string;
}

/** One piece of work in a growth app. The shape of `result` is AppResult in @vireo/ai. */
export interface AppProjectRow {
  id: number;
  app_id: string;
  name: string;
  input: Record<string, string>;
  result: unknown;
  status: "running" | "done" | "failed";
  steps: string[];
  source: "claude" | "offline" | null;
  note: string | null;
  repeat: "off" | "daily" | "weekly";
  next_run_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
}

// ------------------------------------------------------------------ marketing tools
export interface LinkRow { id: number; code: string; name: string; url: string; utm_source: string; utm_medium: string; utm_campaign: string; active: number; created_at: string }
export interface FormField { key: string; label: string; type: "text" | "long_text" | "phone" | "choice"; required: boolean; options?: string[] }
export interface FormRow { id: number; slug: string; name: string; kind: "lead" | "survey"; title: string; intro: string; fields: FormField[]; button: string; thanks: string; reward_code: string; active: number; created_at: string }
export interface FormEntryRow { id: number; form_id: number; profile_id: number | null; answers: Record<string, string>; score: number | null; consent: number; source: string; created_at: string }
export interface ReviewRow { id: number; product_id: number | null; name: string; email: string; rating: number; title: string; body: string; status: "pending" | "published" | "hidden"; origin: "website" | "import"; reply: string; created_at: string }
export interface RewardRow { id: number; name: string; cost: number; kind: "percent" | "amount"; value: number; active: number }
export interface SpendRow { id: number; day: string; channel: string; campaign: string; amount: number; clicks: number; impressions: number }
export interface PriceWatchRow { id: number; name: string; url: string; product_id: number | null; price: number | null; currency: string; error: string | null; checked_at: string | null; created_at: string }
export interface SocialPostRow { id: number; channel: string; text: string; link: string; asset_id: number | null; status: "draft" | "planned" | "posted"; post_at: string | null; posted_url: string; reminded: number; created_at: string }
export interface MessageEntryRow { id: number; message_id: number; user_id: string; email: string; phone: string; prize: string; code: string; consent: number; created_at: string }
export interface VisitorContactRow { user_id: string; name: string; email: string; phone: string; consent: number; updated_at: string }
export interface ShopLine { name: string; quantity: number; price: number | null }
export interface ShopOrderRow { id: number; ref: string; ordered_on: string; delivered_on: string | null; payment: "cod" | "prepaid" | "unknown"; total: number; name: string; email: string; phone: string; pincode: string; courier: string; lines: ShopLine[]; status: "open" | "shipped" | "delivered" | "came_back" | "cancelled"; confirmed: number; tracking: string; shipped_on: string | null; /** Why the courier could not hand it over. Empty: nothing went wrong. */ problem: string; /** The day we last wrote to the customer about the parcel. */ asked_on: string | null; /** Was cash on delivery, and paid online later. */ paid: number }
export interface ReturnRow { id: number; order_id: number; lines: ShopLine[]; amount: number; /** Extra percent promised for store credit. */ bonus: number; /** Taken off a refund. Nothing for an exchange or store credit. */ fee: number; reason: string; note: string; wants: "exchange" | "credit" | "refund"; status: "requested" | "approved" | "declined" | "done"; code: string; created_at: string }
