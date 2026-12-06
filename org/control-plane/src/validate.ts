import {
  isOrgEmail,
  isOrgId,
  normalizeOrgEmail,
  ORG_AGENT_LEVELS,
  ORG_MCP_LEVELS,
  ORG_MEMBER_LIMIT,
  ORG_MEMBER_ROLES,
  ORG_PERMISSIONS,
  type OrgAccessGrants,
  type OrgAgentLevel,
  type OrgMcpLevel,
  type OrgMemberRole,
  type OrgPermission,
} from "../../../src/main/org/org-contract";
import { HttpError, type JsonObject } from "./http";

function oneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return typeof value === "string" && values.some((item) => item === value);
}

export function requireName(value: unknown, field = "name"): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 100)
    throw new HttpError(400, `${field} must be a non-empty string of at most 100 characters.`);
  return value.trim();
}

export function requireId(value: string, field: string): string {
  if (!isOrgId(value)) throw new HttpError(400, `${field} must match [a-z0-9][a-z0-9-]{0,59}.`);
  return value;
}

export function requireEmail(value: unknown, field = "email"): string {
  if (!isOrgEmail(value)) throw new HttpError(400, `${field} is not a valid email.`);
  return normalizeOrgEmail(value);
}

export function requireRole(value: unknown): OrgMemberRole {
  if (value === undefined) return "member";
  if (!oneOf(ORG_MEMBER_ROLES, value)) throw new HttpError(400, `role must be one of ${ORG_MEMBER_ROLES.join(", ")}.`);
  return value;
}

function levelMap<T extends string>(levels: readonly T[], value: unknown, field: string): Record<string, T> {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new HttpError(400, `${field} must be an object.`);
  const entries = Object.entries(value);
  if (entries.length > 1000) throw new HttpError(400, `${field} has too many entries.`);
  const result: Record<string, T> = {};
  for (const [key, level] of entries) {
    if (key.trim().length === 0 || key.length > 200) throw new HttpError(400, `${field} has an invalid key.`);
    if (!oneOf(levels, level)) throw new HttpError(400, `${field}.${key} must be one of ${levels.join(", ")}.`);
    result[key] = level;
  }
  return result;
}

export function requireGrants(body: JsonObject): OrgAccessGrants {
  return {
    agents: levelMap<OrgAgentLevel>(ORG_AGENT_LEVELS, body.agents, "agents"),
    mcpServers: levelMap<OrgMcpLevel>(ORG_MCP_LEVELS, body.mcpServers, "mcpServers"),
  };
}

export function requirePermissions(value: unknown): OrgPermission[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new HttpError(400, "permissions must be an array.");
  const result: OrgPermission[] = [];
  for (const permission of value) {
    if (!oneOf(ORG_PERMISSIONS, permission)) throw new HttpError(400, `Unknown permission: ${String(permission)}.`);
    result.push(permission);
  }
  return [...new Set(result)];
}

export function requireEmailList(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > ORG_MEMBER_LIMIT)
    throw new HttpError(400, "memberEmails must be an array.");
  return [...new Set(value.map((email) => requireEmail(email, "memberEmails entry")))];
}

const MODEL_PATTERN = /^[A-Za-z0-9._:/-]+(\/\*)?$/;

export function requireModels(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 200) throw new HttpError(400, "models must be an array of at most 200.");
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length > 200 || !(entry === "*" || MODEL_PATTERN.test(entry)))
      throw new HttpError(400, "models entries must be a model id, a prefix ending in /*, or *.");
    result.push(entry);
  }
  return [...new Set(result)];
}

export function requireTokenLimit(value: unknown): number | null | undefined {
  if (value === undefined || value === null) return value;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw new HttpError(400, "monthlyTokenLimit must be null or a non-negative integer.");
  return value;
}

export function requireApiKey(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 500)
    throw new HttpError(400, "apiKey must be a non-empty string of at most 500 characters.");
  return value.trim();
}
