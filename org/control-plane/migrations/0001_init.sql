CREATE TABLE orgs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE members (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  disabled INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, email)
);

CREATE TABLE teams (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  position INTEGER NOT NULL,
  members TEXT NOT NULL DEFAULT '[]',
  agents TEXT NOT NULL DEFAULT '{}',
  mcp_servers TEXT NOT NULL DEFAULT '{}',
  permissions TEXT NOT NULL DEFAULT '[]',
  PRIMARY KEY (org_id, id)
);

CREATE TABLE everyone_grants (
  org_id TEXT PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  agents TEXT NOT NULL DEFAULT '{}',
  mcp_servers TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE hosts (
  org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_seen_at TEXT,
  PRIMARY KEY (org_id, id)
);

CREATE TABLE audit_events (
  org_id TEXT NOT NULL,
  host_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  at TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT,
  summary TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (org_id, host_id, event_id)
);

CREATE INDEX audit_events_org_at ON audit_events (org_id, at DESC);
