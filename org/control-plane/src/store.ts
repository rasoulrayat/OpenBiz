import {
  decodeOrgHostConfig,
  ORG_CONFIG_VERSION,
  ORG_MEMBER_LIMIT,
  ORG_TEAM_LIMIT,
  type OrgAccessGrants,
  type OrgAuditEvent,
  type OrgHostConfig,
  type OrgMember,
  type OrgMemberRole,
  type OrgTeam,
} from "../../../src/main/org/org-contract";
import { HttpError, randomHex, randomToken, sha256Hex } from "./http";

interface OrgRow {
  id: string;
  name: string;
  revision: number;
  created_at: string;
}

interface TeamRow {
  id: string;
  name: string;
  members: string;
  agents: string;
  mcp_servers: string;
  permissions: string;
}

interface MemberRow {
  email: string;
  role: OrgMemberRole;
  disabled: number;
}

interface EveryoneRow {
  agents: string;
  mcp_servers: string;
}

const bump = (db: D1Database, orgId: string) =>
  db.prepare("UPDATE orgs SET revision = revision + 1 WHERE id = ?").bind(orgId);

async function requireOrg(db: D1Database, orgId: string): Promise<OrgRow> {
  const org = await db
    .prepare("SELECT id, name, revision, created_at FROM orgs WHERE id = ?")
    .bind(orgId)
    .first<OrgRow>();
  if (!org) throw new HttpError(404, "Organization not found.");
  return org;
}

function toTeam(row: TeamRow): OrgTeam {
  return {
    id: row.id,
    name: row.name,
    memberEmails: JSON.parse(row.members),
    agents: JSON.parse(row.agents),
    mcpServers: JSON.parse(row.mcp_servers),
    permissions: JSON.parse(row.permissions),
  };
}

async function readParts(db: D1Database, orgId: string) {
  const [members, teams, everyone] = await Promise.all([
    db
      .prepare("SELECT email, role, disabled FROM members WHERE org_id = ? ORDER BY email")
      .bind(orgId)
      .all<MemberRow>(),
    db
      .prepare(
        "SELECT id, name, members, agents, mcp_servers, permissions FROM teams WHERE org_id = ? ORDER BY position, id",
      )
      .bind(orgId)
      .all<TeamRow>(),
    db.prepare("SELECT agents, mcp_servers FROM everyone_grants WHERE org_id = ?").bind(orgId).first<EveryoneRow>(),
  ]);
  const everyoneGrants: OrgAccessGrants = {
    agents: everyone ? JSON.parse(everyone.agents) : {},
    mcpServers: everyone ? JSON.parse(everyone.mcp_servers) : {},
  };
  return {
    members: members.results.map(
      (row): OrgMember => ({ email: row.email, role: row.role, disabled: row.disabled === 1 }),
    ),
    teams: teams.results.map(toTeam),
    everyone: everyoneGrants,
  };
}

export async function createOrg(db: D1Database, name: string) {
  const id = `org-${randomHex(5)}`;
  const createdAt = new Date().toISOString();
  await db.batch([
    db.prepare("INSERT INTO orgs (id, name, revision, created_at) VALUES (?, ?, 1, ?)").bind(id, name, createdAt),
    db.prepare("INSERT INTO everyone_grants (org_id) VALUES (?)").bind(id),
  ]);
  return { id, name, revision: 1, createdAt };
}

export async function listOrgs(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT o.id, o.name, o.revision, o.created_at,
        (SELECT COUNT(*) FROM members m WHERE m.org_id = o.id) AS member_count,
        (SELECT COUNT(*) FROM teams t WHERE t.org_id = o.id) AS team_count,
        (SELECT COUNT(*) FROM hosts h WHERE h.org_id = o.id) AS host_count
      FROM orgs o ORDER BY o.created_at DESC`,
    )
    .all<{
      id: string;
      name: string;
      revision: number;
      created_at: string;
      member_count: number;
      team_count: number;
      host_count: number;
    }>();
  return results.map((row) => ({
    id: row.id,
    name: row.name,
    revision: row.revision,
    createdAt: row.created_at,
    memberCount: row.member_count,
    teamCount: row.team_count,
    hostCount: row.host_count,
  }));
}

export async function readOrg(db: D1Database, orgId: string) {
  const org = await requireOrg(db, orgId);
  const parts = await readParts(db, orgId);
  const hosts = await db
    .prepare("SELECT id, name, created_at, last_seen_at FROM hosts WHERE org_id = ? ORDER BY created_at, id")
    .bind(orgId)
    .all<{ id: string; name: string; created_at: string; last_seen_at: string | null }>();
  const [teamExtras, memberExtras] = await Promise.all([
    db
      .prepare("SELECT id, models, monthly_token_limit FROM teams WHERE org_id = ?")
      .bind(orgId)
      .all<{ id: string; models: string; monthly_token_limit: number | null }>(),
    db
      .prepare("SELECT email, monthly_token_limit FROM members WHERE org_id = ?")
      .bind(orgId)
      .all<{ email: string; monthly_token_limit: number | null }>(),
  ]);
  const teamLimits = new Map(teamExtras.results.map((row) => [row.id, row]));
  const memberLimits = new Map(memberExtras.results.map((row) => [row.email, row.monthly_token_limit]));
  return {
    organization: { id: org.id, name: org.name, revision: org.revision, createdAt: org.created_at },
    members: parts.members.map((member) => ({
      ...member,
      monthlyTokenLimit: memberLimits.get(member.email) ?? null,
    })),
    everyone: parts.everyone,
    teams: parts.teams.map((team) => {
      const extra = teamLimits.get(team.id);
      return {
        ...team,
        models: extra ? JSON.parse(extra.models) : [],
        monthlyTokenLimit: extra?.monthly_token_limit ?? null,
      };
    }),
    hosts: hosts.results.map((host) => ({
      id: host.id,
      name: host.name,
      createdAt: host.created_at,
      lastSeenAt: host.last_seen_at,
    })),
  };
}

export async function putMember(
  db: D1Database,
  orgId: string,
  email: string,
  role: OrgMemberRole,
  disabled: boolean,
  monthlyTokenLimit: number | null | undefined,
) {
  await requireOrg(db, orgId);
  const existing = await db
    .prepare("SELECT 1 AS found FROM members WHERE org_id = ? AND email = ?")
    .bind(orgId, email)
    .first();
  if (!existing) {
    const count = await db
      .prepare("SELECT COUNT(*) AS total FROM members WHERE org_id = ?")
      .bind(orgId)
      .first<{ total: number }>();
    if ((count?.total ?? 0) >= ORG_MEMBER_LIMIT) throw new HttpError(409, "Member limit reached.");
  }
  await db.batch([
    db
      .prepare(
        "INSERT INTO members (org_id, email, role, disabled, monthly_token_limit) VALUES (?1, ?2, ?3, ?4, ?6) ON CONFLICT (org_id, email) DO UPDATE SET role = excluded.role, disabled = excluded.disabled, monthly_token_limit = CASE WHEN ?5 = 1 THEN excluded.monthly_token_limit ELSE members.monthly_token_limit END",
      )
      .bind(orgId, email, role, disabled ? 1 : 0, monthlyTokenLimit === undefined ? 0 : 1, monthlyTokenLimit ?? null),
    bump(db, orgId),
  ]);
  const stored = await db
    .prepare("SELECT monthly_token_limit FROM members WHERE org_id = ? AND email = ?")
    .bind(orgId, email)
    .first<{ monthly_token_limit: number | null }>();
  return { email, role, disabled, monthlyTokenLimit: stored?.monthly_token_limit ?? null };
}

export async function deleteMember(db: D1Database, orgId: string, email: string) {
  await requireOrg(db, orgId);
  const existing = await db
    .prepare("SELECT 1 AS found FROM members WHERE org_id = ? AND email = ?")
    .bind(orgId, email)
    .first();
  if (!existing) throw new HttpError(404, "Member not found.");
  const teams = await db
    .prepare("SELECT id, members FROM teams WHERE org_id = ?")
    .bind(orgId)
    .all<{ id: string; members: string }>();
  const statements = [
    db.prepare("DELETE FROM members WHERE org_id = ? AND email = ?").bind(orgId, email),
    db
      .prepare("UPDATE gateway_keys SET revoked_at = ? WHERE org_id = ? AND email = ? AND revoked_at IS NULL")
      .bind(new Date().toISOString(), orgId, email),
  ];
  for (const team of teams.results) {
    const emails: string[] = JSON.parse(team.members);
    if (emails.includes(email))
      statements.push(
        db
          .prepare("UPDATE teams SET members = ? WHERE org_id = ? AND id = ?")
          .bind(JSON.stringify(emails.filter((item) => item !== email)), orgId, team.id),
      );
  }
  statements.push(bump(db, orgId));
  await db.batch(statements);
}

export async function putEveryone(db: D1Database, orgId: string, grants: OrgAccessGrants) {
  await requireOrg(db, orgId);
  await db.batch([
    db
      .prepare(
        "INSERT INTO everyone_grants (org_id, agents, mcp_servers) VALUES (?, ?, ?) ON CONFLICT (org_id) DO UPDATE SET agents = excluded.agents, mcp_servers = excluded.mcp_servers",
      )
      .bind(orgId, JSON.stringify(grants.agents), JSON.stringify(grants.mcpServers)),
    bump(db, orgId),
  ]);
  return grants;
}

export async function putTeam(
  db: D1Database,
  orgId: string,
  team: OrgTeam,
  models: string[],
  monthlyTokenLimit: number | null,
) {
  await requireOrg(db, orgId);
  const members = await db.prepare("SELECT email FROM members WHERE org_id = ?").bind(orgId).all<{ email: string }>();
  const known = new Set(members.results.map((row) => row.email));
  const unknown = team.memberEmails.filter((email) => !known.has(email));
  if (unknown.length > 0) throw new HttpError(400, `Team members must be organization members: ${unknown.join(", ")}.`);
  const existing = await db
    .prepare("SELECT position FROM teams WHERE org_id = ? AND id = ?")
    .bind(orgId, team.id)
    .first<{ position: number }>();
  let position = existing?.position;
  if (position === undefined) {
    const stats = await db
      .prepare("SELECT COUNT(*) AS total, COALESCE(MAX(position), -1) AS last FROM teams WHERE org_id = ?")
      .bind(orgId)
      .first<{ total: number; last: number }>();
    if ((stats?.total ?? 0) >= ORG_TEAM_LIMIT) throw new HttpError(409, "Team limit reached.");
    position = (stats?.last ?? -1) + 1;
  }
  await db.batch([
    db
      .prepare(
        "INSERT INTO teams (org_id, id, name, position, members, agents, mcp_servers, permissions, models, monthly_token_limit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (org_id, id) DO UPDATE SET name = excluded.name, members = excluded.members, agents = excluded.agents, mcp_servers = excluded.mcp_servers, permissions = excluded.permissions, models = excluded.models, monthly_token_limit = excluded.monthly_token_limit",
      )
      .bind(
        orgId,
        team.id,
        team.name,
        position,
        JSON.stringify(team.memberEmails),
        JSON.stringify(team.agents),
        JSON.stringify(team.mcpServers),
        JSON.stringify(team.permissions),
        JSON.stringify(models),
        monthlyTokenLimit,
      ),
    bump(db, orgId),
  ]);
  return { ...team, models, monthlyTokenLimit };
}

export async function deleteTeam(db: D1Database, orgId: string, teamId: string) {
  await requireOrg(db, orgId);
  const existing = await db
    .prepare("SELECT 1 AS found FROM teams WHERE org_id = ? AND id = ?")
    .bind(orgId, teamId)
    .first();
  if (!existing) throw new HttpError(404, "Team not found.");
  await db.batch([db.prepare("DELETE FROM teams WHERE org_id = ? AND id = ?").bind(orgId, teamId), bump(db, orgId)]);
}

export async function createHost(db: D1Database, orgId: string, name: string) {
  await requireOrg(db, orgId);
  const id = `host-${randomHex(5)}`;
  const token = randomToken();
  const createdAt = new Date().toISOString();
  await db.batch([
    db
      .prepare("INSERT INTO hosts (org_id, id, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(orgId, id, name, await sha256Hex(token), createdAt),
    bump(db, orgId),
  ]);
  return { id, name, createdAt, token };
}

export async function deleteHost(db: D1Database, orgId: string, hostId: string) {
  await requireOrg(db, orgId);
  const existing = await db
    .prepare("SELECT 1 AS found FROM hosts WHERE org_id = ? AND id = ?")
    .bind(orgId, hostId)
    .first();
  if (!existing) throw new HttpError(404, "Host not found.");
  await db.batch([db.prepare("DELETE FROM hosts WHERE org_id = ? AND id = ?").bind(orgId, hostId), bump(db, orgId)]);
}

export async function readAudit(db: D1Database, orgId: string, limit: number, hostId: string | null) {
  await requireOrg(db, orgId);
  const rows = await db
    .prepare(
      "SELECT host_id, event_id, at, kind, actor, summary, received_at FROM audit_events WHERE org_id = ?1 AND (?2 IS NULL OR host_id = ?2) ORDER BY at DESC, event_id LIMIT ?3",
    )
    .bind(orgId, hostId, limit)
    .all<{
      host_id: string;
      event_id: string;
      at: string;
      kind: string;
      actor: string | null;
      summary: string;
      received_at: string;
    }>();
  return rows.results.map((row) => ({
    hostId: row.host_id,
    id: row.event_id,
    at: row.at,
    kind: row.kind,
    actor: row.actor,
    summary: row.summary,
    receivedAt: row.received_at,
  }));
}

export async function hostConfig(db: D1Database, orgId: string, hostId: string): Promise<OrgHostConfig> {
  const org = await requireOrg(db, orgId);
  await db
    .prepare("UPDATE hosts SET last_seen_at = ? WHERE org_id = ? AND id = ?")
    .bind(new Date().toISOString(), orgId, hostId)
    .run();
  const parts = await readParts(db, orgId);
  try {
    return decodeOrgHostConfig({
      version: ORG_CONFIG_VERSION,
      orgId,
      orgName: org.name,
      hostId,
      revision: org.revision,
      ...parts,
    });
  } catch {
    throw new HttpError(500, "Stored organization data is invalid.");
  }
}

export async function insertAudit(
  db: D1Database,
  orgId: string,
  hostId: string,
  events: OrgAuditEvent[],
): Promise<number> {
  if (events.length === 0) return 0;
  const receivedAt = new Date().toISOString();
  const results = await db.batch(
    events.map((event) =>
      db
        .prepare(
          "INSERT OR IGNORE INTO audit_events (org_id, host_id, event_id, at, kind, actor, summary, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(orgId, hostId, event.id, event.at, event.kind, event.actor, event.summary, receivedAt),
    ),
  );
  return results.reduce((total, result) => total + (result.meta.changes ?? 0), 0);
}
