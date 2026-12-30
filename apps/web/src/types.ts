// Shapes of the JSON the admin API returns. Table rows come from the shared
// @vireo/db row types (type-only, no server code reaches the browser bundle);
// computed responses (results, agents, analytics) are described here.
import type { Comparison } from "@vireo/core";
import type { AccessLevel, ActivityRow, ExperimentRow, ReviewDecisionRow, Role, UserRow } from "@vireo/db/types";

export type {
  AccountRow,
  ActivityRow,
  AudienceRow,
  AccessLevel,
  CampaignRow,
  CollectionRow,
  ExperienceVariation,
  JourneyRow,
  JourneyStatus,
  JourneyStep,
  ContentRow,
  ContentModelRow,
  ContentVersionRow,
  Env,
  EmailCampaignRow,
  EventRow,
  Experience,
  ExperimentMode,
  ExperimentRow,
  ExperimentStatus,
  FlagEnvironment,
  FlagRow,
  FlagRule,
  FlagVariable,
  KnowledgeRow,
  Metric,
  ModelField,
  OrderRow,
  OrderStatus,
  PageChange,
  PlanNoteRow,
  ProfileRow,
  PromotionRow,
  QuoteRow,
  Role,
  SavedReportRow,
  SiteActionRow,
  SiteMessageRow,
  Variation,
  WebhookDeliveryRow,
  WebhookRow,
  WorkflowRow,
  WorkflowRunRow,
} from "@vireo/db/types";
export type { Attributes, Condition, Json, Operator } from "@vireo/core";

// ---------------------------------------------------------------- auth
export interface AuthState {
  workspace?: string;
  /** False while the server runs without sign-in: hide everything about accounts. */
  signIn: boolean;
  authEnabled: boolean;
  authenticated: boolean;
  /** Sign-in buttons to show. */
  providers: { id: ProviderId; label: string }[];
  passwordLogin: boolean;
  /** id is null for the admin password and for local development without sign-in. */
  user: { id: number | null; name: string; email: string | null; avatar: string | null; role: Role } | null;
  permissions: Permissions | null;
  modulesOff: ModuleId[];
  expiresAt: number | null;
}

export type ProviderId = "google" | "microsoft" | "github" | "oidc";
export type ModuleId = "experiments" | "flags" | "personalization" | "audiences" | "planner" | "assets" | "content" | "commerce" | "customers" | "analytics" | "warehouse" | "readiness" | "agents" | "marketing" | "apps" | "review" | "automations" | "assistant" | "developers";
export type Permissions = Record<ModuleId, AccessLevel>;

export interface ModuleInfo {
  id: ModuleId;
  label: string;
  description: string;
  /** Used rather than edited: access is all or nothing. */
  tool?: boolean;
}

export interface AccountInfo {
  modules: ModuleInfo[];
  createdAt: string | null;
  providers: string[];
  sessions: { id: number; current: boolean; provider: string; ip: string | null; userAgent: string | null; createdAt: string; lastSeenAt: string }[];
}

// ---------------------------------------------------------------- admin console
export type AdminUser = Omit<UserRow, "permissions"> & { permissions: Partial<Permissions>; providers: string[]; sessions: number; locked: boolean; effective: Permissions };
export interface AdminUsers {
  users: AdminUser[];
  pending: number;
}
export interface AccessConfig {
  modules: ModuleInfo[];
  defaults: Permissions;
  modulesOff: ModuleId[];
}
export interface AdminProvider {
  id: ProviderId;
  label: string;
  enabled: boolean;
  clientId: string;
  hasSecret: boolean;
  issuer: string;
  source: "admin" | "server" | null;
  problem: string | null;
  callbackUrl: string;
}
export interface WorkspaceSetting {
  key: string;
  group: string;
  label: string;
  hint?: string;
  type: "text" | "number" | "boolean" | "select";
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  value: string | number | boolean;
  changed: boolean;
}
export interface AdminSettings {
  settings: WorkspaceSetting[];
  passwordConfigured: boolean;
  authEnabled: boolean;
}

// ---------------------------------------------------------------- experiments
export interface VariationResult extends Comparison {
  key: string;
  name: string;
  visitors: number;
  conversions: number;
  revenue: number;
}

export interface MetricResult {
  event: string;
  name: string;
  primary: boolean;
  variations: VariationResult[];
  recommendedSampleSize: number | null;
}

export interface Leader {
  status: "winner" | "baseline_wins" | "inconclusive";
  variation: string | null;
}

export type TimeseriesPoint = { date: string } & Record<string, number | string>;

/** Multivariate tests: how each option of each part did over every combination. */
export interface PartResult {
  part: string;
  options: (Comparison & { option: string; visitors: number; conversions: number })[];
}

export interface ExperimentResults {
  parts: PartResult[];
  totalVisitors: number;
  metrics: MetricResult[];
  leader: Leader | null;
  timeseries: TimeseriesPoint[];
}

export interface ExperimentSummary {
  visitors: number;
  leader: Leader | null;
  bestUplift: number | null;
  bestConfidence: number | null;
}

/** GET /experiments */
export type ExperimentListItem = ExperimentRow & { summary: ExperimentSummary };

/** GET /experiments/:id */
export type ExperimentDetail = ExperimentRow & { audience: import("@vireo/db/types").AudienceRow | null; results: ExperimentResults; money: MoneyResult[] | null; /** Visitors are not split the way they should be. */ uneven: boolean };
export interface MoneyResult { key: string; name: string; visitors: number; orders: number; revenue: number; aov: number | null; perVisitor: Comparison }
/** GET /experiments/:id/segments */
export interface SegmentResults {
  attributes: string[];
  by: string | null;
  segments: { value: string; visitors: number; variations: { variation: string; visitors: number; conversions: number; rate: number | null; uplift: number | null; confidence: number | null }[] }[];
}

export interface SimulationResult {
  simulated: number;
  assigned: number;
  trueRates: Record<string, number>;
}

// ---------------------------------------------------------------- dashboard + analytics
export interface DailyPoint {
  d: string;
  visitors: number;
  conversions: number;
  revenue?: number;
}

export interface Dashboard {
  counts: {
    experiments: number;
    running: number;
    flags: number;
    flagsOn: number;
    content: number;
    published: number;
    audiences: number;
    campaigns: number;
    visitors14d: number;
    winners: number;
  };
  /** The last 30 days next to the 30 before. Only areas this person can open; null when there is nothing to compare or show. */
  month: Partial<Record<"sales" | "orders" | "visitors" | "leads" | "adProfit", { now: number; before: number | null }>>;
  rating: { average: number | null; count: number } | null;
  /** Planned for the next 7 days, soonest first. */
  upcoming: { kind: "Post" | "Content" | "Plan"; title: string; at: string; to: string }[];
  running: ({ id: number; key: string; name: string } & ExperimentSummary)[];
  daily: DailyPoint[];
  activity: ActivityRow[];
}

export interface Breakdown {
  k: string;
  users: number;
  conversions: number;
}

export interface Analytics {
  days: number;
  daily: Required<DailyPoint>[];
  topEvents: { name: string; n: number; users: number }[];
  funnel: { step: string; users: number }[];
  byDevice: Breakdown[];
  byCountry: Breakdown[];
  bySource: Breakdown[];
}

// ---------------------------------------------------------------- agents
export type Severity = "critical" | "warning" | "good" | "info";

export interface Finding {
  severity: Severity;
  title: string;
  detail: string;
  recommendation: string;
}

export interface Report {
  summary: string;
  findings: Finding[];
  next_steps: string[];
  artifact?: { title: string; text: string };
}

export type ItemType = "experiment" | "flag" | "audience" | "content" | "campaign" | "plan";

export interface AgentAction {
  type: ItemType;
  id: number;
  label: string;
  link: string;
}

export type RunSource = "claude" | "offline";

export type Step =
  | { kind: "tool"; tool: string; write: boolean; input: unknown; ok: boolean; summary: string; result: string | null }
  | { kind: "thought"; text: string }
  | { kind: "delegate"; agent: string; agentName: string | undefined; task: string; summary: string; runId: number; source: RunSource };

export interface AgentRun {
  id: number;
  agent_id: string;
  agentName?: string;
  task: string;
  trigger: string;
  source: RunSource;
  model: string | null;
  note: string | null;
  report: Report;
  steps: Step[];
  actions: AgentAction[];
  duration_ms: number;
  created_at?: string;
}

/** GET /agents/runs: runs without their steps. */
export type AgentRunListItem = Omit<AgentRun, "steps"> & { stepCount: number };

export interface Agent {
  id: string;
  name: string;
  role: string;
  icon: string;
  color: string;
  description: string;
  capabilities: string[];
  tools: string[];
  starters: string[];
  delegates?: boolean;
  monitor?: boolean;
  /** Made in Agent Studio. */
  custom?: boolean;
}

export interface AgentUsage {
  claudeRunsToday: number;
  dailyLimit: number;
  maxConcurrent: number;
  activeClaudeRuns: number;
}

export interface SweepSummary {
  at: string;
  runIds: number[];
  trigger: string;
  runs: (Omit<AgentRun, "steps"> & { agentName?: string })[];
  counts: Record<Severity, number>;
}

// ---------------------------------------------------------------- AI assistant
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

export interface ResultSummary {
  headline: string;
  verdict: "ship_variation" | "keep_control" | "keep_running" | "inconclusive";
  insights: string[];
  next_steps: string[];
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ReadinessCheck {
  id: string;
  label: string;
  pass: boolean;
  weight: number;
  detail?: string;
  fix: string;
}

export interface ReadinessReport {
  url: string;
  title: string;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  checks: ReadinessCheck[];
  scannedAt: string;
}

// ---------------------------------------------------------------- review, automations, settings
export interface PendingItem {
  type: ItemType;
  id: number;
  title: string;
  status: string;
  detail: string | undefined;
  meta: string;
  link: string;
  pending: boolean;
  approveLabel: string;
  /** False when this person can see the draft but not change that area. */
  canDecide: boolean;
  runId: number;
  agentId: string;
  task: string;
  createdAt: string;
}

export interface ReviewQueue {
  pending: PendingItem[];
  recent: ReviewDecisionRow[];
}

export interface Automation {
  id: number;
  name: string;
  agent_id: string;
  agentName: string;
  task: string;
  cadence: string;
  use_ai: boolean;
  allow_writes: boolean;
  notify: boolean;
  enabled: boolean;
  last_run_id: number | null;
  last_run_at: string | null;
  next_run_at: string | null;
  created_at: string;
}

export interface SecurityCheck {
  id: string;
  label: string;
  ok: boolean;
  fix?: string;
}

export interface SecurityStatus {
  environment: "production" | "development";
  checks: SecurityCheck[];
  agentUsage: AgentUsage;
}

// ---------------------------------------------------------------- webhooks + audit
/** A webhook as GET /webhooks returns it: the secret is masked. */
export type PublicWebhook = Omit<import("@vireo/db/types").WebhookRow, "enabled"> & {
  enabled: boolean;
  deliveries: import("@vireo/db/types").WebhookDeliveryRow[];
};

export interface WebhookList {
  events: { id: string; label: string }[];
  webhooks: PublicWebhook[];
}

export interface DeliveryResult {
  ok: boolean;
  status: number | null;
  error: string | null;
  retrying?: boolean;
}

export interface AuditLog {
  kinds: { kind: string; n: number }[];
  entries: ActivityRow[];
}

// ---------------------------------------------------------------- planner, assets, commerce, customers, warehouse
export type Asset = Omit<import("@vireo/db/types").AssetRow, "approved"> & { approved: boolean; usable: boolean; url: string; uses: { type: "content" | "plan" | "product"; id: number; title: string }[] };

export type PlanStage = import("@vireo/db/types").PlanStage | "published";
export type PlanItem = Omit<import("@vireo/db/types").PlanItemRow, "stage"> & { stage: PlanStage; image: { url: string; alt: string } | null };
export type PlanDetail = PlanItem & { notes: import("@vireo/db/types").PlanNoteRow[] };

export type Product = Omit<import("@vireo/db/types").ProductRow, "active"> & { active: boolean; image: string | null };
export type Account = Omit<import("@vireo/db/types").AccountRow, "portal_hash"> & { portal: boolean; order_count: number; revenue: number };
/** A product as one business customer sees it. */
export type CatalogItem = Product & { listPrice: number; reason: "contract" | "discount" | "list" };

export interface CustomerList {
  total: number;
  profiles: (import("@vireo/db/types").ProfileRow & { ids: string[]; lastSeen: string | null; computed: { orders: number; lifetime_value: number } })[];
}
export interface AnonymousVisitor {
  user_id: string;
  events: number;
  last_seen: string;
  spent: number;
}
export interface CustomerView {
  profile: import("@vireo/db/types").ProfileRow | null;
  ids: string[];
  attributes: Record<string, unknown>;
  computed: { orders: number; lifetime_value: number };
  standing: Standing | null;
  reachable: "email" | "unsubscribed" | "unknown";
  emails: { name: string; clicked_at: string | null; at: string }[];
  audiences: { id: number; name: string }[];
  firstSeen: string | null;
  lastSeen: string | null;
  eventCount: number;
  events: import("@vireo/db/types").EventRow[];
}

// ---------------------------------------------------------------- lifecycles and company
export type Stage = "none" | "one" | "repeat" | "loyal";
export type Phase = "at_risk" | "recent" | "awareness" | "interest" | "considering" | "intent";
export type Zone = "engaged" | "cooling" | "win_back" | "lost";
export type Likelihood = "very_likely" | "likely" | "unlikely" | "very_unlikely";
export interface Rank { value: number; higherThan: number }
export interface Standing {
  stage: Stage;
  phase: Phase;
  zone: Zone;
  spend: "top" | "middle" | "none";
  likelihood: { level: Likelihood; reasons: string[] };
  usualGap: number | null;
  ranks: { lifetimeValue: Rank; orderValue: Rank; orders: Rank; buyers: number } | null;
}
export interface LifecycleReport {
  dimensions: string[];
  total: number;
  customers: number;
  topSpend: number | null;
  stages: { stage: Stage; customers: number; share: number; converted: number | null; days: number | null; revenue: number; orderValue: number | null; lifetimeValue: number; phases: Record<Phase, number> }[];
  zones: { zone: Zone; customers: number; revenue: number }[];
  split: { group: string; customers: number; stages: Record<Stage, number>; revenue: number }[];
  people: { userId: string; profileId: number | null; name: string | null; orders: number; spent: number; lastSeen: string; stage: Stage; phase: Phase; zone: Zone }[];
  segment: import("@vireo/core").Condition[] | null;
}
export type Horizon = "lifetimeRevenue" | "revenue" | "orderValue" | "ordersPerCustomer" | "visits" | "revenuePerVisit";
export type ImpactMetric = "newCustomers" | "newBuyers" | "newRepeat" | "newLoyal" | "churned" | "firstRate" | "repeatRate" | "loyalRate" | "returned";
export interface Compared<K extends string> { key: K; now: number | null; before: number | null }
export interface CompanyReport { now: { from: string; to: string }; before: { from: string; to: string }; horizon: Compared<Horizon>[]; impact: Compared<ImpactMetric>[] }
interface CampaignSide { customers: number; revenue: number; orders: number }
export interface MetricReport {
  metric: ImpactMetric;
  total: { now: number | null; before: number | null };
  customers: { now: number; before: number };
  horizon: Compared<Horizon>[];
  series: { x: string; now: number; before: number }[];
  campaigns: { campaign: string; medium: string; source: string; now: CampaignSide; before: CampaignSide }[];
  next: { name: string; why: string; customers: number; share: number; conditions: import("@vireo/core").Condition[] };
}
export type OpportunityLevel = "gem" | "marginal" | "average" | "below" | "poor";
export interface Opportunity { sku: string; name: string; viewers: number; sold: number; visibility: number; sales: number; level: OpportunityLevel; rank: number }
export type Journey = import("@vireo/db/types").JourneyRow & { active: number; done: number; exited: number; stats: { id: string; waiting: number; sent: number; clicks: number }[] };
export interface CampaignResults { goal: string; goals: string[]; experiences: { audience_id: number; versions: { key: string; visitors: number; reached: number; result: Comparison | null }[] }[] }

export interface FlagImpact {
  on: number;
  off: number;
  metrics: { event: string; on: number; off: number; result: Comparison }[];
}

export type WarehouseMetric = import("@vireo/db/types").WarehouseMetricRow & { rows: number; users: number };
export interface WarehouseResult {
  metric: WarehouseMetric;
  variations: (Comparison & { key: string; name: string; visitors: number; matched: number; total: number })[];
}

// ---------------------------------------------------------------- personalization
export type SiteMessage = import("@vireo/db/types").SiteMessageRow & { seen: number; clicked: number };
export interface Recommendations {
  algorithms: { key: string; label: string }[];
  products: { sku: string; name: string }[];
  visitors: string[];
  picks: { sku: string; why: string; product?: Product }[];
  proof: { viewers: number; purchases: number; stock: number | null };
}

// ---------------------------------------------------------------- explore
export interface FunnelGroup {
  group: string;
  steps: { event: string; users: number; fromStart: number; fromPrevious: number; medianMinutes: number | null }[];
}
export interface Cohort {
  week: string;
  users: number;
  back: (number | null)[];
}
export interface Paths {
  users: number;
  levels: { from: string; to: string; users: number }[][];
}
export interface SegmentRow {
  group: string;
  users: number;
  did: number;
  rate: number;
  value: number;
}
export type MetricAlert = Omit<import("@vireo/db/types").MetricAlertRow, "enabled"> & { enabled: boolean; now: { day: string; value: number; typical: number; change: number } | null };

// ---------------------------------------------------------------- content
export interface BrandCheck {
  score: number;
  issues: { severity: "warning" | "info"; text: string }[];
  words: number;
  wordsPerSentence: number;
}
export interface Block {
  kind: "hero" | "text" | "image" | "cards" | "button" | "quote" | "faq" | "products" | "video" | "divider" | "shared";
  items?: Record<string, string>[];
  style?: Partial<Record<"bg" | "color" | "align" | "space" | "width" | "layout" | "cols" | "hide", string>>;
  audience_id?: number;
  ref?: number;
  [field: string]: unknown;
}
/** How every page looks. */
export interface Design {
  brand: string;
  background: string;
  text: string;
  font: "modern" | "classic" | "friendly" | "technical";
  corners: number;
  logo: string;
  name: string;
  menu: { label: string; url: string }[];
  footer: string;
}

// ---------------------------------------------------------------- commerce
export type Promotion = Omit<import("@vireo/db/types").PromotionRow, "active"> & { active: boolean };
export type Quote = import("@vireo/db/types").QuoteRow & { account_name: string };

// ---------------------------------------------------------------- email
export type EmailCampaign = import("@vireo/db/types").EmailCampaignRow & {
  reach?: number;
  results: { version: "a" | "b"; subject: string; sent: number; clicks: number; test: Comparison | null }[];
};

// ---------------------------------------------------------------- agent studio
export interface Brand {
  voice: string;
  audience: string;
  banned: string[];
  preferred: { from: string; to: string }[];
}
export type Teammate = Omit<import("@vireo/db/types").CustomAgentRow, "id" | "created_at">;
export type CustomAgent = import("@vireo/db/types").CustomAgentRow & { agent_id: string };
export type Workflow = Omit<import("@vireo/db/types").WorkflowRow, "use_ai" | "allow_writes" | "enabled"> & { use_ai: boolean; allow_writes: boolean; enabled: boolean; last: import("@vireo/db/types").WorkflowRunRow | null };
export interface Studio {
  agents: CustomAgent[];
  teammates: Teammate[];
  all: Agent[];
  triggers: { id: string; label: string }[];
  workflows: Workflow[];
  brand: Brand;
  knowledge: import("@vireo/db/types").KnowledgeRow[];
  usage: {
    today: AgentUsage;
    agents: { agent_id: string; name: string; runs: number; claude: number; score: number | null; seconds: number }[];
    daily: { date: string; runs: number; claude: number }[];
  };
}

// ---------------------------------------------------------------- agent experience
export type SiteAction = Omit<import("@vireo/db/types").SiteActionRow, "enabled"> & { enabled: boolean };
export interface AgentExperience {
  bots: { bot: string; visits: number; errors: number; last: string; company?: string; purpose?: string }[];
  pages: { path: string; visits: number; bots: number; errors: number }[];
  daily: { date: string; visits: number }[];
  llms: string;
  actions: SiteAction[];
}
