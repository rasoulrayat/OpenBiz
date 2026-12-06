import { HttpError, randomHex, randomToken, sha256Hex } from "./http";
import { type MemberPolicy, type PolicyTeam, resolvePolicy } from "./policy";
import { openSecret, sealSecret } from "./secrets";

export const PROVIDER = "openrouter";

export function currentPeriod(): string {
  return new Date().toISOString().slice(0, 7);
}

async function requireOrgExists(db: D1Database, orgId: string): Promise<void> {
  const org = await db.prepare("SELECT 1 AS found FROM orgs WHERE id = ?").bind(orgId).first();
  if (!org) throw new HttpError(404, "Organization not found.");
}

const bump = (db: D1Database, orgId: string) =>
  db.prepare("UPDATE orgs SET revision = revision + 1 WHERE id = ?").bind(orgId);

interface PolicyMemberRow {
  email: string;
  disabled: number;
  monthly_token_limit: number | null;
}

interface PolicyTeamRow {
  members: string;
  models: string;
  monthly_token_limit: number | null;
}

function toPolicyTeam(row: PolicyTeamRow): PolicyTeam {
  return {
    memberEmails: JSON.parse(row.members),
    models: JSON.parse(row.models),
    monthlyTokenLimit: row.monthly_token_limit,
  };
}

export async function loadTeams(db: D1Database, orgId: string): Promise<PolicyTeam[]> {
  const teams = await db
    .prepare("SELECT members, models, monthly_token_limit FROM teams WHERE org_id = ?")
    .bind(orgId)
    .all<PolicyTeamRow>();
  return teams.results.map(toPolicyTeam);
}

export async function loadPolicy(db: D1Database, orgId: string, email: string): Promise<MemberPolicy | null> {
  const member = await db
    .prepare("SELECT email, disabled, monthly_token_limit FROM members WHERE org_id = ? AND email = ?")
    .bind(orgId, email)
    .first<PolicyMemberRow>();
  if (!member) return null;
  return resolvePolicy(
    email,
    { disabled: member.disabled === 1, monthlyTokenLimit: member.monthly_token_limit },
    await loadTeams(db, orgId),
  );
}

export async function putProviderKey(
  db: D1Database,
  secret: string | undefined,
  orgId: string,
  provider: string,
  apiKey: string,
) {
  await requireOrgExists(db, orgId);
  const sealed = await sealSecret(secret, orgId, provider, apiKey);
  const updatedAt = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "INSERT INTO provider_keys (org_id, provider, ciphertext, iv, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (org_id, provider) DO UPDATE SET ciphertext = excluded.ciphertext, iv = excluded.iv, updated_at = excluded.updated_at",
      )
      .bind(orgId, provider, sealed.ciphertext, sealed.iv, updatedAt),
    bump(db, orgId),
  ]);
  return { provider, configured: true, updatedAt };
}

export async function listProviders(db: D1Database, orgId: string) {
  await requireOrgExists(db, orgId);
  const rows = await db
    .prepare("SELECT provider, updated_at FROM provider_keys WHERE org_id = ? ORDER BY provider")
    .bind(orgId)
    .all<{ provider: string; updated_at: string }>();
  return rows.results.map((row) => ({ provider: row.provider, configured: true, updatedAt: row.updated_at }));
}

export async function deleteProviderKey(db: D1Database, orgId: string, provider: string) {
  await requireOrgExists(db, orgId);
  const existing = await db
    .prepare("SELECT 1 AS found FROM provider_keys WHERE org_id = ? AND provider = ?")
    .bind(orgId, provider)
    .first();
  if (!existing) throw new HttpError(404, "Provider key not found.");
  await db.batch([
    db.prepare("DELETE FROM provider_keys WHERE org_id = ? AND provider = ?").bind(orgId, provider),
    bump(db, orgId),
  ]);
}

export async function readProviderKey(
  db: D1Database,
  secret: string | undefined,
  orgId: string,
  provider: string,
): Promise<string | null> {
  const row = await db
    .prepare("SELECT ciphertext, iv FROM provider_keys WHERE org_id = ? AND provider = ?")
    .bind(orgId, provider)
    .first<{ ciphertext: string; iv: string }>();
  if (!row) return null;
  return openSecret(secret, orgId, provider, row);
}

export async function createGatewayKey(db: D1Database, orgId: string, email: string, label: string, origin: string) {
  await requireOrgExists(db, orgId);
  const member = await db
    .prepare("SELECT 1 AS found FROM members WHERE org_id = ? AND email = ?")
    .bind(orgId, email)
    .first();
  if (!member) throw new HttpError(404, "Member not found.");
  const id = `gk-${randomHex(5)}`;
  const key = `obg_${randomToken()}`;
  await db.batch([
    db
      .prepare("INSERT INTO gateway_keys (id, org_id, email, label, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(id, orgId, email, label, await sha256Hex(key), new Date().toISOString()),
    bump(db, orgId),
  ]);
  return { id, email, label, key, baseUrl: `${origin}/llm/v1` };
}

export async function listGatewayKeys(db: D1Database, orgId: string) {
  await requireOrgExists(db, orgId);
  const rows = await db
    .prepare(
      "SELECT id, email, label, created_at, last_used_at, revoked_at FROM gateway_keys WHERE org_id = ? ORDER BY created_at, id",
    )
    .bind(orgId)
    .all<{
      id: string;
      email: string;
      label: string;
      created_at: string;
      last_used_at: string | null;
      revoked_at: string | null;
    }>();
  return rows.results.map((row) => ({
    id: row.id,
    email: row.email,
    label: row.label,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
  }));
}

export async function revokeGatewayKey(db: D1Database, orgId: string, keyId: string) {
  await requireOrgExists(db, orgId);
  const existing = await db
    .prepare("SELECT revoked_at FROM gateway_keys WHERE org_id = ? AND id = ?")
    .bind(orgId, keyId)
    .first<{ revoked_at: string | null }>();
  if (!existing) throw new HttpError(404, "Gateway key not found.");
  if (existing.revoked_at) return;
  await db.batch([
    db
      .prepare("UPDATE gateway_keys SET revoked_at = ? WHERE org_id = ? AND id = ?")
      .bind(new Date().toISOString(), orgId, keyId),
    bump(db, orgId),
  ]);
}

export interface GatewayCaller {
  orgId: string;
  email: string;
  keyId: string;
}

export async function findGatewayCaller(db: D1Database, token: string): Promise<GatewayCaller | null> {
  const row = await db
    .prepare("SELECT id, org_id, email FROM gateway_keys WHERE token_hash = ? AND revoked_at IS NULL")
    .bind(await sha256Hex(token))
    .first<{ id: string; org_id: string; email: string }>();
  return row ? { orgId: row.org_id, email: row.email, keyId: row.id } : null;
}

export async function usedTokens(db: D1Database, orgId: string, email: string, period: string): Promise<number> {
  const row = await db
    .prepare(
      "SELECT COALESCE(SUM(prompt_tokens + completion_tokens), 0) AS used FROM gateway_usage WHERE org_id = ? AND email = ? AND period = ?",
    )
    .bind(orgId, email, period)
    .first<{ used: number }>();
  return row?.used ?? 0;
}

export interface UsageDelta {
  promptTokens: number;
  completionTokens: number;
  costUsd: number;
}

export async function recordUsage(
  db: D1Database,
  caller: GatewayCaller,
  model: string,
  delta: UsageDelta | null,
): Promise<void> {
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "INSERT INTO gateway_usage (org_id, email, period, model, requests, prompt_tokens, completion_tokens, cost_usd) VALUES (?, ?, ?, ?, 1, ?, ?, ?) ON CONFLICT (org_id, email, period, model) DO UPDATE SET requests = requests + 1, prompt_tokens = prompt_tokens + excluded.prompt_tokens, completion_tokens = completion_tokens + excluded.completion_tokens, cost_usd = cost_usd + excluded.cost_usd",
      )
      .bind(
        caller.orgId,
        caller.email,
        currentPeriod(),
        model,
        delta?.promptTokens ?? 0,
        delta?.completionTokens ?? 0,
        delta?.costUsd ?? 0,
      ),
    db
      .prepare("UPDATE gateway_keys SET last_used_at = ? WHERE org_id = ? AND id = ?")
      .bind(now, caller.orgId, caller.keyId),
  ]);
}

export async function touchKey(db: D1Database, caller: GatewayCaller): Promise<void> {
  await db
    .prepare("UPDATE gateway_keys SET last_used_at = ? WHERE org_id = ? AND id = ?")
    .bind(new Date().toISOString(), caller.orgId, caller.keyId)
    .run();
}

export async function readUsage(db: D1Database, orgId: string, period: string) {
  await requireOrgExists(db, orgId);
  const [members, teams, usage] = await Promise.all([
    db
      .prepare("SELECT email, disabled, monthly_token_limit FROM members WHERE org_id = ? ORDER BY email")
      .bind(orgId)
      .all<PolicyMemberRow>(),
    loadTeams(db, orgId),
    db
      .prepare(
        "SELECT email, model, requests, prompt_tokens, completion_tokens, cost_usd FROM gateway_usage WHERE org_id = ? AND period = ? ORDER BY email, model",
      )
      .bind(orgId, period)
      .all<{
        email: string;
        model: string;
        requests: number;
        prompt_tokens: number;
        completion_tokens: number;
        cost_usd: number;
      }>(),
  ]);
  const emails = [...new Set([...members.results.map((row) => row.email), ...usage.results.map((row) => row.email)])];
  const memberByEmail = new Map(members.results.map((row) => [row.email, row]));
  return {
    period,
    members: emails.map((email) => {
      const row = memberByEmail.get(email);
      const policy = row
        ? resolvePolicy(email, { disabled: row.disabled === 1, monthlyTokenLimit: row.monthly_token_limit }, teams)
        : null;
      const models = usage.results
        .filter((item) => item.email === email)
        .map((item) => ({
          model: item.model,
          requests: item.requests,
          promptTokens: item.prompt_tokens,
          completionTokens: item.completion_tokens,
          costUsd: item.cost_usd,
        }));
      return {
        email,
        disabled: row ? row.disabled === 1 : null,
        limit: policy?.monthlyTokenLimit ?? null,
        used: models.reduce((total, item) => total + item.promptTokens + item.completionTokens, 0),
        allowedModels: policy?.models ?? [],
        models,
      };
    }),
  };
}

export async function issueDeviceKey(
  db: D1Database,
  orgId: string,
  email: string,
  deviceId: string,
  label: string,
): Promise<string> {
  const id = `gk-${randomHex(5)}`;
  const key = `obg_${randomToken()}`;
  const now = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        "UPDATE gateway_keys SET revoked_at = COALESCE(revoked_at, ?), device_id = NULL WHERE org_id = ? AND email = ? AND device_id = ?",
      )
      .bind(now, orgId, email, deviceId),
    db
      .prepare(
        "INSERT INTO gateway_keys (id, org_id, email, label, token_hash, created_at, device_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(id, orgId, email, label, await sha256Hex(key), now, deviceId),
    bump(db, orgId),
  ]);
  return key;
}

export interface MembershipRow {
  orgId: string;
  orgName: string;
  createdAt: string;
}

export async function listMemberships(db: D1Database, email: string): Promise<MembershipRow[]> {
  const rows = await db
    .prepare(
      "SELECT o.id AS id, o.name AS name, o.created_at AS created_at FROM members m JOIN orgs o ON o.id = m.org_id WHERE m.email = ? AND m.disabled = 0",
    )
    .bind(email)
    .all<{ id: string; name: string; created_at: string }>();
  return rows.results.map((row) => ({ orgId: row.id, orgName: row.name, createdAt: row.created_at }));
}

export async function deviceKeyActive(
  db: D1Database,
  orgId: string,
  email: string,
  deviceId: string,
  key: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT 1 AS found FROM gateway_keys WHERE token_hash = ? AND org_id = ? AND email = ? AND device_id = ? AND revoked_at IS NULL",
    )
    .bind(await sha256Hex(key), orgId, email, deviceId)
    .first();
  return row !== null;
}
