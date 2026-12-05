export const ORG_CONFIG_VERSION = 1;
export const ORG_ROLE_ID_PREFIX = "org-";
export const ORG_WILDCARD = "*";
export const ORG_TEAM_LIMIT = 100;
export const ORG_MEMBER_LIMIT = 1000;
export const ORG_AUDIT_BATCH_LIMIT = 200;

export const ORG_AGENT_LEVELS = ["none", "view", "chat", "manage"] as const;
export type OrgAgentLevel = (typeof ORG_AGENT_LEVELS)[number];

export const ORG_MCP_LEVELS = ["none", "use", "manage"] as const;
export type OrgMcpLevel = (typeof ORG_MCP_LEVELS)[number];

export const ORG_MEMBER_ROLES = ["owner", "admin", "member"] as const;
export type OrgMemberRole = (typeof ORG_MEMBER_ROLES)[number];

export const ORG_PERMISSIONS = [
  "org.manage",
  "members.view",
  "members.invite",
  "members.manage",
  "teams.view",
  "teams.manage",
  "hosts.view",
  "hosts.manage",
  "access.manage",
  "audit.view",
] as const;
export type OrgPermission = (typeof ORG_PERMISSIONS)[number];

export interface OrgAccessGrants {
  agents: Record<string, OrgAgentLevel>;
  mcpServers: Record<string, OrgMcpLevel>;
}

export interface OrgMember {
  email: string;
  role: OrgMemberRole;
  disabled: boolean;
}

export interface OrgTeam extends OrgAccessGrants {
  id: string;
  name: string;
  memberEmails: string[];
  permissions: OrgPermission[];
}

export interface OrgHostConfig {
  version: typeof ORG_CONFIG_VERSION;
  orgId: string;
  orgName: string;
  hostId: string;
  revision: number;
  members: OrgMember[];
  everyone: OrgAccessGrants;
  teams: OrgTeam[];
}

export interface OrgAuditEvent {
  id: string;
  at: string;
  kind: string;
  actor: string | null;
  summary: string;
}

export interface OrgAuditUpload {
  events: OrgAuditEvent[];
}

export interface OrgAuditUploadResult {
  accepted: number;
}

export interface OrgHostMember {
  id: string;
  email: string | null;
}

export interface OrgRoleGrant {
  id: string;
  name: string;
  agents: Record<string, OrgAgentLevel>;
  memberIds: string[];
}

export interface OrgMcpServerGrant {
  agents: string[] | null;
  everyone: OrgMcpLevel;
  roles: Record<string, OrgMcpLevel>;
}

export interface OrgAccessInput {
  config: OrgHostConfig;
  hostMembers: readonly OrgHostMember[];
  agentIds: readonly string[];
  mcpServerIds: readonly string[];
  currentEveryone: Readonly<Record<string, OrgAgentLevel>>;
  currentRoles: readonly OrgRoleGrant[];
  currentMcp: Readonly<Record<string, OrgMcpServerGrant>>;
}

export interface OrgAccessPlan {
  everyone: Record<string, OrgAgentLevel>;
  roles: OrgRoleGrant[];
  mcp: Record<string, OrgMcpServerGrant>;
  unmatchedEmails: string[];
}

export const ORG_HTTP = {
  hostConfig: "/v1/host/config",
  hostAudit: "/v1/host/audit",
} as const;

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,59}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TEXT_LIMIT = 200;

interface OrgPayload {
  readonly [key: string]: unknown;
}

function isRecord(value: unknown): value is OrgPayload {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((candidate) => candidate === value);
}

function isText(value: unknown, limit = TEXT_LIMIT): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= limit;
}

export function isOrgId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

export function normalizeOrgEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isOrgEmail(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && EMAIL_PATTERN.test(value.trim());
}

function isLevelMap<T extends string>(levels: readonly T[], value: unknown): value is Record<string, T> {
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  return entries.length <= 1000 && entries.every(([key, level]) => isText(key) && isOneOf(levels, level));
}

function isGrants(value: unknown): value is OrgAccessGrants {
  return isRecord(value) && isLevelMap(ORG_AGENT_LEVELS, value.agents) && isLevelMap(ORG_MCP_LEVELS, value.mcpServers);
}

function isMember(value: unknown): value is OrgMember {
  return (
    isRecord(value) &&
    isOrgEmail(value.email) &&
    isOneOf(ORG_MEMBER_ROLES, value.role) &&
    typeof value.disabled === "boolean"
  );
}

function isTeam(value: unknown): value is OrgTeam {
  return (
    isRecord(value) &&
    isOrgId(value.id) &&
    isText(value.name, 100) &&
    Array.isArray(value.memberEmails) &&
    value.memberEmails.length <= ORG_MEMBER_LIMIT &&
    value.memberEmails.every(isOrgEmail) &&
    Array.isArray(value.permissions) &&
    value.permissions.every((permission) => isOneOf(ORG_PERMISSIONS, permission)) &&
    isGrants(value)
  );
}

export function decodeOrgHostConfig(value: unknown): OrgHostConfig {
  if (
    !isRecord(value) ||
    value.version !== ORG_CONFIG_VERSION ||
    !isOrgId(value.orgId) ||
    !isText(value.orgName, 100) ||
    !isOrgId(value.hostId) ||
    typeof value.revision !== "number" ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 0 ||
    !Array.isArray(value.members) ||
    value.members.length > ORG_MEMBER_LIMIT ||
    !value.members.every(isMember) ||
    !isGrants(value.everyone) ||
    !Array.isArray(value.teams) ||
    value.teams.length > ORG_TEAM_LIMIT ||
    !value.teams.every(isTeam) ||
    new Set(value.teams.map((team) => team.id)).size !== value.teams.length
  )
    throw new Error("Invalid organization config.");
  return {
    version: ORG_CONFIG_VERSION,
    orgId: value.orgId,
    orgName: value.orgName.trim(),
    hostId: value.hostId,
    revision: value.revision,
    members: value.members.map((member) => ({ ...member, email: normalizeOrgEmail(member.email) })),
    everyone: { agents: { ...value.everyone.agents }, mcpServers: { ...value.everyone.mcpServers } },
    teams: value.teams.map((team) => ({
      id: team.id,
      name: team.name.trim(),
      memberEmails: [...new Set(team.memberEmails.map(normalizeOrgEmail))],
      permissions: [...new Set(team.permissions)],
      agents: { ...team.agents },
      mcpServers: { ...team.mcpServers },
    })),
  };
}

function isAuditEvent(value: unknown): value is OrgAuditEvent {
  return (
    isRecord(value) &&
    isText(value.id, 100) &&
    isText(value.at, 40) &&
    !Number.isNaN(Date.parse(value.at)) &&
    isText(value.kind, 60) &&
    (value.actor === null || isText(value.actor)) &&
    isText(value.summary, 1000)
  );
}

export function decodeOrgAuditUpload(value: unknown): OrgAuditUpload {
  if (
    !isRecord(value) ||
    !Array.isArray(value.events) ||
    value.events.length > ORG_AUDIT_BATCH_LIMIT ||
    !value.events.every(isAuditEvent)
  )
    throw new Error("Invalid organization audit upload.");
  return { events: value.events.map((event) => ({ ...event })) };
}
