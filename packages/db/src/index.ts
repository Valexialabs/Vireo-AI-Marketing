// SQLite persistence using Node's built-in node:sqlite (no native deps).
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue, StatementResultingChanges } from "node:sqlite";
import { AsyncLocalStorage } from "node:async_hooks";
import { EventEmitter } from "node:events";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ActivityEvent, ContentRow, ContentVersionRow } from "./types.ts";

export type * from "./types.ts";

/** A row whose shape the caller has not described (aggregates, ad-hoc selects). */
export type Row = Record<string, any>;
export type Param = SQLInputValue;

const here = path.dirname(fileURLToPath(import.meta.url));
// Default: <repo>/data. In containers set VIREO_DATA_DIR to a mounted volume.
const dataDir = process.env.VIREO_DATA_DIR || path.resolve(here, "..", "..", "..", "data");
mkdirSync(dataDir, { recursive: true });
export const DB_PATH: string = process.env.VIREO_DB || path.join(dataDir, "vireo.db");

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");

/** In-process event bus: "activity" fires for every audit-log entry, "agent.run" for every agent run. */
export const bus = new EventEmitter();
bus.setMaxListeners(50);

/** Name of the signed-in person behind the current request; written to the audit log. */
export const actorContext = new AsyncLocalStorage<string>();

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audiences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  match TEXT NOT NULL DEFAULT 'all',
  conditions TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  hypothesis TEXT DEFAULT '',
  page_url TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  traffic_allocation INTEGER NOT NULL DEFAULT 100,
  audience_id INTEGER REFERENCES audiences(id) ON DELETE SET NULL,
  variations TEXT NOT NULL DEFAULT '[]',
  metrics TEXT NOT NULL DEFAULT '[]',
  winner TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  started_at TEXT,
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS flags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  variables TEXT NOT NULL DEFAULT '[]',
  environments TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS content (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL DEFAULT 'page',
  title TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  fields TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'draft',
  version INTEGER NOT NULL DEFAULT 1,
  publish_at TEXT,
  author TEXT DEFAULT 'You',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS content_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  content_id INTEGER NOT NULL REFERENCES content(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  fields TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  experiences TEXT NOT NULL DEFAULT '[]',
  fallback_content_id INTEGER REFERENCES content(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  experiment_key TEXT,
  variation_key TEXT,
  value REAL,
  attributes TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_events_exp ON events(experiment_key, type, name);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);
CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id, experiment_key, type);
CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agent_id TEXT NOT NULL,
  task TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'manual',
  source TEXT NOT NULL,
  model TEXT,
  note TEXT,
  report TEXT NOT NULL DEFAULT '{}',
  steps TEXT NOT NULL DEFAULT '[]',
  actions TEXT NOT NULL DEFAULT '[]',
  duration_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_runs ON agent_runs(agent_id, id);
CREATE TABLE IF NOT EXISTS review_decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_type TEXT NOT NULL,
  item_id INTEGER NOT NULL,
  decision TEXT NOT NULL,
  note TEXT,
  run_id INTEGER,
  decided_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(item_type, item_id)
);
CREATE TABLE IF NOT EXISTS automations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  task TEXT NOT NULL,
  cadence TEXT NOT NULL DEFAULT 'daily',
  use_ai INTEGER NOT NULL DEFAULT 1,
  allow_writes INTEGER NOT NULL DEFAULT 0,
  notify INTEGER NOT NULL DEFAULT 1,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_run_id INTEGER,
  last_run_at TEXT,
  next_run_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS webhooks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  format TEXT NOT NULL DEFAULT 'json',
  events TEXT NOT NULL DEFAULT '["*"]',
  secret TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  status INTEGER,
  ok INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 1,
  error TEXT,
  duration_ms INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_deliveries ON webhook_deliveries(webhook_id, id);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  actor TEXT
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('invited','pending','active','suspended')),
  permissions TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS user_identities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  subject TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(provider, subject)
);
CREATE INDEX IF NOT EXISTS idx_identities_user ON user_identities(user_id);
CREATE TABLE IF NOT EXISTS sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  token_hash TEXT NOT NULL UNIQUE,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS oauth_providers (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  client_id TEXT NOT NULL DEFAULT '',
  client_secret TEXT NOT NULL DEFAULT '',
  issuer TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS assets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('image','video','document')),
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  alt TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- File bytes live in their own table so listing assets stays fast and database backups include them.
CREATE TABLE IF NOT EXISTS asset_files (
  asset_id INTEGER PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE,
  bytes BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS plan_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  campaign TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'page',
  channel TEXT NOT NULL DEFAULT 'Website',
  owner TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  stage TEXT NOT NULL DEFAULT 'idea' CHECK (stage IN ('idea','writing','review','approved')),
  brief TEXT NOT NULL DEFAULT '',
  headline TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
  content_id INTEGER REFERENCES content(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS plan_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL REFERENCES plan_items(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  actor TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_plan_notes ON plan_notes(item_id, id);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT '',
  price REAL NOT NULL,
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  active INTEGER NOT NULL DEFAULT 1,
  asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Business customers. product_ids is their catalogue ("null" means every product); prices holds contract prices by product id.
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  discount REAL NOT NULL DEFAULT 0,
  product_ids TEXT NOT NULL DEFAULT 'null',
  prices TEXT NOT NULL DEFAULT '{}',
  approval_limit REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
  account_name TEXT NOT NULL,
  account_code TEXT NOT NULL,
  po_number TEXT NOT NULL DEFAULT '',
  lines TEXT NOT NULL,
  total REAL NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('awaiting_approval','confirmed','shipped','cancelled')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Known customers. Every visitor id a person uses (phone, laptop, order account) points at one profile.
CREATE TABLE IF NOT EXISTS profiles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  traits TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS profile_ids (
  user_id TEXT PRIMARY KEY,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_profile_ids ON profile_ids(profile_id);
-- First time a visitor met a partly rolled out flag. mixed = they saw it both on and off, so they are left out of the comparison.
CREATE TABLE IF NOT EXISTS flag_exposures (
  flag_key TEXT NOT NULL,
  user_id TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  mixed INTEGER NOT NULL DEFAULT 0,
  first_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (flag_key, user_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS warehouse_metrics (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('conversion','value')),
  source TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS warehouse_rows (
  metric_id INTEGER NOT NULL REFERENCES warehouse_metrics(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  ts TEXT,
  value REAL NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS idx_warehouse_rows ON warehouse_rows(metric_id, user_id);
-- Pop-ups, bars and social proof shown on the website by the browser SDK.
CREATE TABLE IF NOT EXISTS site_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('popup','bar','social_proof')),
  trigger TEXT NOT NULL DEFAULT 'load' CHECK (trigger IN ('load','delay','scroll','exit')),
  audience_id INTEGER REFERENCES audiences(id) ON DELETE SET NULL,
  settings TEXT NOT NULL DEFAULT '{}',
  holdback INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS saved_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('funnel','retention','paths','segments')),
  config TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS metric_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  event TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('drop','rise')),
  percent REAL NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_day TEXT,
  last_message TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS content_models (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  fields TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS custom_agents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  base_agent TEXT NOT NULL,
  instructions TEXT NOT NULL,
  starter TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- A workflow is a list of agent tasks; each one can read the report of the one before.
CREATE TABLE IF NOT EXISTS workflows (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  trigger TEXT NOT NULL DEFAULT 'manual',
  steps TEXT NOT NULL DEFAULT '[]',
  use_ai INTEGER NOT NULL DEFAULT 1,
  allow_writes INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  next_run_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS workflow_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workflow_id INTEGER NOT NULL REFERENCES workflows(id) ON DELETE CASCADE,
  started_by TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  results TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ended_at TEXT
);
CREATE TABLE IF NOT EXISTS knowledge (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS bot_visits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT NOT NULL,
  bot TEXT NOT NULL,
  path TEXT NOT NULL,
  status INTEGER,
  UNIQUE(ts, bot, path)
);
-- Things AI agents may do on the website (WebMCP).
CREATE TABLE IF NOT EXISTS site_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('open','click','search_products')),
  target TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS promotions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('percent','amount')),
  value REAL NOT NULL,
  min_total REAL NOT NULL DEFAULT 0,
  category TEXT NOT NULL DEFAULT '',
  starts_on TEXT,
  ends_on TEXT,
  max_uses INTEGER,
  uses INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS quotes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  lines TEXT NOT NULL,
  total REAL NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','sent','accepted','declined')),
  valid_until TEXT,
  order_id INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS email_campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  subject_a TEXT NOT NULL,
  subject_b TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  link TEXT NOT NULL,
  audience_id INTEGER REFERENCES audiences(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','ready')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  ready_at TEXT
);
CREATE TABLE IF NOT EXISTS email_recipients (
  token TEXT PRIMARY KEY,
  email_id INTEGER NOT NULL REFERENCES email_campaigns(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  clicked_at TEXT,
  UNIQUE(email_id, profile_id)
);
CREATE INDEX IF NOT EXISTS idx_events_name ON events(name, type, ts);
-- Hand-picked products that a page or website can show together.
CREATE TABLE IF NOT EXISTS collections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  skus TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Journeys: several messages to the same person, days apart, until they do what you hoped for.
CREATE TABLE IF NOT EXISTS journeys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','live','paused','completed')),
  audience_id INTEGER REFERENCES audiences(id) ON DELETE SET NULL,
  starts_at TEXT,
  ends_at TEXT,
  exit_event TEXT NOT NULL DEFAULT 'purchase',
  steps TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- member is the customer: p12 for profile 12, v... for a visitor without a name.
CREATE TABLE IF NOT EXISTS journey_members (
  journey_id INTEGER NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  member TEXT NOT NULL,
  step INTEGER NOT NULL DEFAULT 0,
  due_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','done','exited')),
  joined_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  PRIMARY KEY (journey_id, member)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_journey_due ON journey_members(status, due_at);
CREATE TABLE IF NOT EXISTS journey_touches (
  token TEXT PRIMARY KEY,
  journey_id INTEGER NOT NULL REFERENCES journeys(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL,
  member TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  clicked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_journey_touches ON journey_touches(journey_id, step_id);
-- Growth apps: one project is one piece of work in an app (what the person filled in, and what the agent made of it).
CREATE TABLE IF NOT EXISTS app_projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  app_id TEXT NOT NULL,
  name TEXT NOT NULL,
  input TEXT NOT NULL DEFAULT '{}',
  result TEXT NOT NULL DEFAULT 'null',
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','failed')),
  steps TEXT NOT NULL DEFAULT '[]',
  source TEXT,
  note TEXT,
  repeat TEXT NOT NULL DEFAULT 'off' CHECK (repeat IN ('off','daily','weekly')),
  next_run_at TEXT,
  created_by TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_app_projects ON app_projects(app_id, id);
-- Every time an app ran: its main number (for the trend) and whether it used Claude (for the daily limit).
CREATE TABLE IF NOT EXISTS app_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER REFERENCES app_projects(id) ON DELETE SET NULL,
  source TEXT NOT NULL,
  metric REAL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_app_runs ON app_runs(project_id, id);

-- Marketing tools: short campaign links and their clicks. visitor is a code that changes every day, never an address.
CREATE TABLE IF NOT EXISTS links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS link_clicks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  visitor TEXT NOT NULL,
  scan INTEGER NOT NULL DEFAULT 0,
  device TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_link_clicks ON link_clicks(link_id, ts);
CREATE TABLE IF NOT EXISTS forms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('lead','survey')),
  title TEXT NOT NULL,
  intro TEXT NOT NULL DEFAULT '',
  fields TEXT NOT NULL DEFAULT '[]',
  button TEXT NOT NULL DEFAULT 'Send',
  thanks TEXT NOT NULL DEFAULT 'Thank you!',
  reward_code TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS form_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  form_id INTEGER NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  profile_id INTEGER REFERENCES profiles(id) ON DELETE SET NULL,
  answers TEXT NOT NULL DEFAULT '{}',
  score INTEGER,
  consent INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_form_entries ON form_entries(form_id, id);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  title TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','published','hidden')),
  origin TEXT NOT NULL DEFAULT 'website' CHECK (origin IN ('website','import')),
  reply TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_reviews ON reviews(status, product_id);
-- Loyalty: every change in points is one line. ref makes sure an order or a referral never counts twice.
CREATE TABLE IF NOT EXISTS loyalty_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  profile_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_loyalty_points ON loyalty_points(profile_id);
CREATE TABLE IF NOT EXISTS loyalty_rewards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  cost INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('percent','amount')),
  value REAL NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS referral_codes (
  profile_id INTEGER PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
  code TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  friend_id INTEGER NOT NULL UNIQUE REFERENCES profiles(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'joined' CHECK (status IN ('joined','bought')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS ad_spend (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  day TEXT NOT NULL,
  channel TEXT NOT NULL,
  campaign TEXT NOT NULL DEFAULT '',
  amount REAL NOT NULL,
  clicks INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  UNIQUE (day, channel, campaign)
);
CREATE TABLE IF NOT EXISTS price_watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  url TEXT NOT NULL UNIQUE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  price REAL,
  currency TEXT NOT NULL DEFAULT '',
  error TEXT,
  checked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TABLE IF NOT EXISTS price_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id INTEGER NOT NULL REFERENCES price_watches(id) ON DELETE CASCADE,
  price REAL NOT NULL,
  ts TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_price_points ON price_points(watch_id, id);
CREATE TABLE IF NOT EXISTS social_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  text TEXT NOT NULL,
  link TEXT NOT NULL DEFAULT '',
  asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','planned','posted')),
  post_at TEXT,
  posted_url TEXT NOT NULL DEFAULT '',
  reminded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_social_posts ON social_posts(status, post_at);
-- Orders brought in from another shop system, so loading a file twice changes nothing.
CREATE TABLE IF NOT EXISTS imported_orders (
  ref TEXT PRIMARY KEY,
  event_id INTEGER
);
-- Shop orders on their way to customers, from the shop's and the courier's files.
CREATE TABLE IF NOT EXISTS shop_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT NOT NULL UNIQUE COLLATE NOCASE,
  ordered_on TEXT NOT NULL,
  delivered_on TEXT,
  payment TEXT NOT NULL DEFAULT 'unknown' CHECK (payment IN ('cod','prepaid','unknown')),
  total REAL NOT NULL DEFAULT 0,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  phone TEXT NOT NULL DEFAULT '',
  pincode TEXT NOT NULL DEFAULT '',
  courier TEXT NOT NULL DEFAULT '',
  lines TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','shipped','delivered','came_back','cancelled')),
  confirmed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_shop_orders ON shop_orders(status, ordered_on);
CREATE TABLE IF NOT EXISTS return_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
  lines TEXT NOT NULL DEFAULT '[]',
  amount REAL NOT NULL,
  bonus REAL NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  wants TEXT NOT NULL CHECK (wants IN ('exchange','credit','refund')),
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','declined','done')),
  code TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_return_requests ON return_requests(order_id);
-- People who signed up in a pop-up or spun the wheel, with what they got. One go per person.
CREATE TABLE IF NOT EXISTS message_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id INTEGER NOT NULL REFERENCES site_messages(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  phone TEXT NOT NULL DEFAULT '',
  prize TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL DEFAULT '',
  consent INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_message_entries ON message_entries(message_id, user_id);
-- How to reach a visitor who told us so on this website. Never joined to an existing profile: anyone can type any address.
CREATE TABLE IF NOT EXISTS visitor_contacts (
  user_id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
  phone TEXT NOT NULL DEFAULT '',
  consent INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- Left carts somebody wrote about. who: p12 for a profile, v… for a visitor.
CREATE TABLE IF NOT EXISTS cart_followups (
  who TEXT PRIMARY KEY,
  contacted_at TEXT NOT NULL
);
`);

/** Add a column to a table made by an earlier version. */
function addColumn(table: string, column: string, type: string): void {
  if (!(db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

// Databases created before user accounts existed have no actor column on the audit log.
addColumn("activity", "actor", "TEXT");
// Tests: kind (ab, bandit, multivariate), how results are judged, and a group whose tests never overlap.
addColumn("experiments", "mode", "TEXT NOT NULL DEFAULT 'ab'");
addColumn("experiments", "stats", "TEXT NOT NULL DEFAULT 'fixed'");
addColumn("experiments", "group_name", "TEXT NOT NULL DEFAULT ''");
addColumn("experiments", "group_from", "INTEGER NOT NULL DEFAULT 0");
addColumn("experiments", "group_size", "INTEGER NOT NULL DEFAULT 100");
// Tests that finish by themselves, and winners shown to everyone.
addColumn("experiments", "autopilot", "TEXT NOT NULL DEFAULT 'null'");
addColumn("experiments", "rollout", "INTEGER NOT NULL DEFAULT 0");
addColumn("flags", "owner", "TEXT NOT NULL DEFAULT ''");
addColumn("flags", "archived", "INTEGER NOT NULL DEFAULT 0");
addColumn("flags", "schedule", "TEXT NOT NULL DEFAULT '[]'");
addColumn("flags", "guardrail", "TEXT NOT NULL DEFAULT 'null'");
addColumn("campaigns", "holdback", "INTEGER NOT NULL DEFAULT 0");
addColumn("content", "language", "TEXT NOT NULL DEFAULT 'en'");
addColumn("content", "translation_of", "INTEGER REFERENCES content(id) ON DELETE SET NULL");
// The version visitors see. Empty: the current one. Later changes stay a draft until they are published.
addColumn("content", "live_version", "INTEGER");
// Goes up with every save, so two people can't overwrite each other in the page editor.
addColumn("content", "rev", "INTEGER NOT NULL DEFAULT 0");
addColumn("content", "autosaved", "INTEGER NOT NULL DEFAULT 0");
addColumn("assets", "approved", "INTEGER NOT NULL DEFAULT 1");
addColumn("assets", "expires_on", "TEXT");
addColumn("agent_runs", "score", "INTEGER");
addColumn("accounts", "portal_hash", "TEXT");
addColumn("orders", "discount", "REAL NOT NULL DEFAULT 0");
addColumn("orders", "promo_code", "TEXT NOT NULL DEFAULT ''");
// Parcels on their way: the courier's number, what went wrong, when we last wrote, and orders paid online after all.
addColumn("shop_orders", "tracking", "TEXT NOT NULL DEFAULT ''");
addColumn("shop_orders", "shipped_on", "TEXT");
addColumn("shop_orders", "problem", "TEXT NOT NULL DEFAULT ''");
addColumn("shop_orders", "asked_on", "TEXT");
addColumn("shop_orders", "paid", "INTEGER NOT NULL DEFAULT 0");
addColumn("return_requests", "fee", "REAL NOT NULL DEFAULT 0");

const JSON_COLS = new Set(["conditions", "variations", "metrics", "variables", "environments", "fields", "experiences", "attributes", "report", "steps", "actions", "events", "permissions", "tags", "product_ids", "prices", "lines", "traits", "settings", "config", "schedule", "guardrail", "autopilot", "results", "skus", "input", "result", "answers"]);

/** Parse JSON columns on a row. */
export function hydrate<T = Row>(row: Record<string, unknown> | undefined): T | undefined {
  if (!row) return undefined;
  const out: Record<string, unknown> = { ...row };
  for (const k of Object.keys(out)) {
    if (JSON_COLS.has(k) && typeof out[k] === "string") {
      try {
        out[k] = JSON.parse(out[k] as string);
      } catch {
        /* leave as string */
      }
    }
  }
  return out as T;
}

/** All rows of a query, JSON columns parsed. */
export const all = <T = Row>(sql: string, ...params: Param[]): T[] => db.prepare(sql).all(...params).map((r) => hydrate<T>(r) as T);
/** First row of a query, or undefined. */
export const get = <T = Row>(sql: string, ...params: Param[]): T | undefined => hydrate<T>(db.prepare(sql).get(...params));
/** The `n` column of the first row, e.g. count("SELECT COUNT(*) n FROM flags"). */
export const count = (sql: string, ...params: Param[]): number => Number((db.prepare(sql).get(...params) as { n?: number } | undefined)?.n ?? 0);
/** Run a write statement. */
export const run = (sql: string, ...params: Param[]): StatementResultingChanges => db.prepare(sql).run(...params);

/** A content item as visitors see it: its published version, or nothing when it is not published. */
export function liveContent(c: ContentRow): ContentRow | undefined {
  if (c.status !== "published") return undefined;
  if (c.live_version === null || c.live_version === c.version) return c;
  const v = get<ContentVersionRow>("SELECT * FROM content_versions WHERE content_id = ? AND version = ?", c.id, c.live_version);
  return v ? { ...c, title: v.title, fields: v.fields, version: v.version } : c;
}

export function tx<T>(fn: () => T): T {
  db.exec("BEGIN");
  try {
    const r = fn();
    db.exec("COMMIT");
    return r;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function logActivity(kind: string, message: string, data: unknown = null): void {
  const r = run("INSERT INTO activity (kind, message, actor) VALUES (?, ?, ?)", kind, message, actorContext.getStore() ?? null);
  const event: ActivityEvent = { id: Number(r.lastInsertRowid), kind, message, data, ts: new Date().toISOString() };
  bus.emit("activity", event);
}

export function closeDb(): void {
  try {
    db.close();
  } catch {
    /* already closed */
  }
}

export function getSetting(key: string): string | null;
export function getSetting<F>(key: string, fallback: F): string | F;
export function getSetting(key: string, fallback: unknown = null): unknown {
  const r = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return r ? r.value : fallback;
}
export function deleteSetting(key: string): void {
  run("DELETE FROM settings WHERE key = ?", key);
}
export function setSetting(key: string, value: string | number | boolean): void {
  run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, String(value));
}
