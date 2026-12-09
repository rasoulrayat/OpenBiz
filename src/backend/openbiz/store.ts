import { DatabaseSync } from "node:sqlite";
import { withTransaction } from "../database/sqlite-transaction";
import { OPENBIZ_MESSAGES } from "./messages";

export interface OpenBizStore {
  readonly db: DatabaseSync;
  readonly databasePath: string;
  close(): void;
}

interface OpenBizSchemaStep {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

const AUDIT_SQL = `
CREATE TABLE IF NOT EXISTS audit_log (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_kind TEXT NOT NULL CHECK (actor_kind IN ('agent', 'member', 'system')),
  agent_id TEXT,
  member_id TEXT,
  action TEXT NOT NULL,
  target TEXT,
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny', 'info')),
  detail_json TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_log_agent ON audit_log(agent_id, seq);
CREATE INDEX IF NOT EXISTS audit_log_action ON audit_log(action, seq);
CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, '${OPENBIZ_MESSAGES.appendOnly}');
END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, '${OPENBIZ_MESSAGES.appendOnly}');
END;
`;

const POLICY_SQL = `
CREATE TABLE IF NOT EXISTS members (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  display_name TEXT,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agents (
  agent_id TEXT PRIMARY KEY,
  display_name TEXT,
  owner_member_id TEXT,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS agent_access (
  member_id TEXT NOT NULL,
  agent_id TEXT NOT NULL,
  allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (member_id, agent_id)
);
CREATE TABLE IF NOT EXISTS stops (
  scope TEXT NOT NULL CHECK (scope IN ('agent', 'member', 'all')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  set_by TEXT NOT NULL,
  set_at TEXT NOT NULL,
  PRIMARY KEY (scope, target_id)
);
CREATE TABLE IF NOT EXISTS limits (
  scope TEXT NOT NULL CHECK (scope IN ('default', 'agent', 'member')),
  target_id TEXT NOT NULL,
  runs_per_day INTEGER CHECK (runs_per_day IS NULL OR runs_per_day >= 0),
  parallel_runs INTEGER CHECK (parallel_runs IS NULL OR parallel_runs >= 0),
  daily_spend_usd REAL CHECK (daily_spend_usd IS NULL OR daily_spend_usd >= 0),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  PRIMARY KEY (scope, target_id)
);
CREATE TABLE IF NOT EXISTS limit_warnings (
  day TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('agent', 'member')),
  target_id TEXT NOT NULL,
  cap TEXT NOT NULL CHECK (cap IN ('runsPerDay', 'parallelRuns', 'dailySpendUsd')),
  used REAL NOT NULL,
  cap_value REAL NOT NULL,
  at TEXT NOT NULL,
  PRIMARY KEY (day, scope, target_id, cap)
);
`;

const USAGE_SQL = `
CREATE TABLE IF NOT EXISTS runs (
  run_id TEXT PRIMARY KEY,
  agent_id TEXT NOT NULL,
  member_id TEXT,
  model TEXT,
  started_at TEXT NOT NULL,
  utc_day TEXT NOT NULL,
  ended_at TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cached_input_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  priced INTEGER NOT NULL DEFAULT 1 CHECK (priced IN (0, 1)),
  cost_source TEXT CHECK (cost_source IS NULL OR cost_source IN ('estimate', 'price_table', 'unpriced'))
);
CREATE INDEX IF NOT EXISTS runs_agent_day ON runs(agent_id, utc_day);
CREATE INDEX IF NOT EXISTS runs_member_day ON runs(member_id, utc_day);
CREATE INDEX IF NOT EXISTS runs_live ON runs(agent_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS model_prices (
  model TEXT PRIMARY KEY,
  input_usd_per_mtok REAL NOT NULL CHECK (input_usd_per_mtok >= 0),
  output_usd_per_mtok REAL NOT NULL CHECK (output_usd_per_mtok >= 0),
  cached_input_usd_per_mtok REAL CHECK (cached_input_usd_per_mtok IS NULL OR cached_input_usd_per_mtok >= 0),
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
`;

const SALES_SQL = `
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  industry TEXT NOT NULL,
  city TEXT NOT NULL,
  owner_member_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS deals (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  title TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  currency TEXT NOT NULL,
  stage TEXT NOT NULL,
  owner_member_id TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS deals_owner ON deals(owner_member_id);
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  owner_member_id TEXT NOT NULL,
  source TEXT NOT NULL,
  text TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS leads_owner ON leads(owner_member_id);
CREATE TABLE IF NOT EXISTS deal_change_proposals (
  id TEXT PRIMARY KEY,
  deal_id TEXT NOT NULL REFERENCES deals(id),
  field TEXT NOT NULL CHECK (field IN ('stage', 'amount', 'title')),
  new_value TEXT NOT NULL,
  reason TEXT NOT NULL,
  proposed_by_agent TEXT NOT NULL,
  on_behalf_of_member TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at TEXT NOT NULL,
  decided_by_member TEXT,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS deal_change_proposals_status ON deal_change_proposals(status, created_at);
CREATE TABLE IF NOT EXISTS message_drafts (
  id TEXT PRIMARY KEY,
  deal_id TEXT NOT NULL REFERENCES deals(id),
  channel TEXT NOT NULL,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  created_by_agent TEXT NOT NULL,
  on_behalf_of_member TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft')),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS message_drafts_agent ON message_drafts(created_by_agent, created_at);
`;

const OPENBIZ_SCHEMA_STEPS: readonly OpenBizSchemaStep[] = [
  { version: 1, name: "audit", sql: AUDIT_SQL },
  { version: 2, name: "policy", sql: POLICY_SQL },
  { version: 3, name: "usage", sql: USAGE_SQL },
  { version: 4, name: "sales", sql: SALES_SQL },
];

function appliedVersions(db: DatabaseSync): Set<number> {
  const versions = new Set<number>();
  for (const row of db.prepare("SELECT version FROM openbiz_schema_versions").all()) {
    const version = row.version;
    if (typeof version === "number") versions.add(version);
  }
  return versions;
}

function applySchema(db: DatabaseSync): void {
  db.exec(
    "CREATE TABLE IF NOT EXISTS openbiz_schema_versions (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)",
  );
  const applied = appliedVersions(db);
  for (const step of OPENBIZ_SCHEMA_STEPS) {
    if (applied.has(step.version)) continue;
    withTransaction(db, () => {
      db.exec(step.sql);
      db.prepare("INSERT INTO openbiz_schema_versions (version, name, applied_at) VALUES (?, ?, ?)").run(
        step.version,
        step.name,
        new Date().toISOString(),
      );
    });
  }
}

export function openOpenBizStore(databasePath: string): OpenBizStore {
  const db = new DatabaseSync(databasePath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.exec("PRAGMA foreign_keys = ON");
    if (databasePath !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
    applySchema(db);
  } catch (error) {
    db.close();
    throw error;
  }
  let closed = false;
  return {
    db,
    databasePath,
    close: () => {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}
