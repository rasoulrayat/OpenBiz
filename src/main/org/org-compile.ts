import {
  normalizeOrgEmail,
  ORG_ROLE_ID_PREFIX,
  ORG_WILDCARD,
  type OrgAccessInput,
  type OrgAccessPlan,
  type OrgAgentLevel,
  type OrgHostMember,
  type OrgMcpLevel,
  type OrgMcpServerGrant,
  type OrgRoleGrant,
  type OrgTeam,
} from "./org-contract";

const ROLE_LIMIT = 100;
const DEFAULT_MCP: OrgMcpServerGrant = { agents: null, everyone: "use", roles: {} };

function levelFor<T extends string>(levels: Readonly<Record<string, T>>, id: string): T | undefined {
  if (Object.hasOwn(levels, id)) return levels[id];
  if (Object.hasOwn(levels, ORG_WILDCARD)) return levels[ORG_WILDCARD];
  return undefined;
}

function resolveLevels<T extends string>(
  levels: Readonly<Record<string, T>>,
  ids: readonly string[],
): Record<string, T> {
  const resolved: Record<string, T> = {};
  for (const id of ids) {
    const level = levelFor(levels, id);
    if (level !== undefined) resolved[id] = level;
  }
  return resolved;
}

function isOrgRoleId(id: string): boolean {
  return id.startsWith(ORG_ROLE_ID_PREFIX);
}

function copyRole(role: OrgRoleGrant): OrgRoleGrant {
  return { id: role.id, name: role.name, agents: { ...role.agents }, memberIds: [...role.memberIds] };
}

function hostMembersByEmail(hostMembers: readonly OrgHostMember[]): Map<string, string[]> {
  const byEmail = new Map<string, string[]>();
  for (const member of hostMembers) {
    if (member.email === null) continue;
    const email = normalizeOrgEmail(member.email);
    byEmail.set(email, [...(byEmail.get(email) ?? []), member.id]);
  }
  return byEmail;
}

function disabledEmails(input: OrgAccessInput): Set<string> {
  return new Set(
    input.config.members.filter((member) => member.disabled).map((member) => normalizeOrgEmail(member.email)),
  );
}

function teamMemberIds(team: OrgTeam, byEmail: Map<string, string[]>, disabled: Set<string>): string[] {
  const ids = new Set<string>();
  for (const rawEmail of team.memberEmails) {
    const email = normalizeOrgEmail(rawEmail);
    if (disabled.has(email)) continue;
    for (const id of byEmail.get(email) ?? []) ids.add(id);
  }
  return [...ids];
}

function compileRoles(input: OrgAccessInput): OrgRoleGrant[] {
  const byEmail = hostMembersByEmail(input.hostMembers);
  const disabled = disabledEmails(input);
  const local = input.currentRoles.filter((role) => !isOrgRoleId(role.id)).map(copyRole);
  const org = input.config.teams.map((team) => ({
    id: `${ORG_ROLE_ID_PREFIX}${team.id}`,
    name: team.name,
    agents: resolveLevels(team.agents, input.agentIds),
    memberIds: teamMemberIds(team, byEmail, disabled),
  }));
  const roles = [...local, ...org];
  if (roles.length > ROLE_LIMIT) throw new Error("Too many roles.");
  return roles;
}

function compileEveryone(input: OrgAccessInput): Record<string, OrgAgentLevel> {
  return { ...input.currentEveryone, ...resolveLevels(input.config.everyone.agents, input.agentIds) };
}

function currentServer(input: OrgAccessInput, serverId: string): OrgMcpServerGrant {
  const current = input.currentMcp[serverId] ?? DEFAULT_MCP;
  return {
    agents: current.agents === null ? null : [...current.agents],
    everyone: current.everyone,
    roles: { ...current.roles },
  };
}

function compileServer(input: OrgAccessInput, serverId: string): OrgMcpServerGrant {
  const server = currentServer(input, serverId);
  const roles: Record<string, OrgMcpLevel> = {};
  for (const [roleId, level] of Object.entries(server.roles)) if (!isOrgRoleId(roleId)) roles[roleId] = level;
  for (const team of input.config.teams) {
    const level = levelFor(team.mcpServers, serverId);
    if (level !== undefined) roles[`${ORG_ROLE_ID_PREFIX}${team.id}`] = level;
  }
  return {
    agents: server.agents,
    everyone: levelFor(input.config.everyone.mcpServers, serverId) ?? server.everyone,
    roles,
  };
}

function sameAccess(left: OrgMcpServerGrant, right: OrgMcpServerGrant): boolean {
  return canonicalServer(left) === canonicalServer(right);
}

function canonicalServer(server: OrgMcpServerGrant): string {
  return JSON.stringify({
    agents: server.agents === null ? null : [...server.agents].sort(),
    everyone: server.everyone,
    roles: Object.entries(server.roles).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  });
}

function compileMcp(input: OrgAccessInput): Record<string, OrgMcpServerGrant> {
  const plan: Record<string, OrgMcpServerGrant> = {};
  for (const serverId of input.mcpServerIds) {
    const next = compileServer(input, serverId);
    if (!sameAccess(next, currentServer(input, serverId))) plan[serverId] = next;
  }
  return plan;
}

function compileUnmatched(input: OrgAccessInput): string[] {
  const known = hostMembersByEmail(input.hostMembers);
  const unmatched = new Set<string>();
  for (const team of input.config.teams)
    for (const rawEmail of team.memberEmails) {
      const email = normalizeOrgEmail(rawEmail);
      if (!known.has(email)) unmatched.add(email);
    }
  return [...unmatched].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function compileOrgAccess(input: OrgAccessInput): OrgAccessPlan {
  return {
    everyone: compileEveryone(input),
    roles: compileRoles(input),
    mcp: compileMcp(input),
    unmatchedEmails: compileUnmatched(input),
  };
}
