import { isOrgEmail, normalizeOrgEmail } from "../../../src/main/org/org-contract";
import {
  currentPeriod,
  deviceKeyActive,
  issueDeviceKey,
  listMemberships,
  loadPolicy,
  PROVIDER,
  readProviderKey,
  usedTokens,
} from "./gateway-store";
import { bearer, type Env, HttpError, isJsonObject, type JsonObject, json, readBody } from "./http";
import { MEMBER_DEVICE_ID_PATTERN, type MemberProvisionModel, type MemberProvisionResponse } from "./member-contract";
import { exactModels, hasPatterns, type MemberPolicy, modelAllowed } from "./policy";

const DEFAULT_ACCOUNT = "https://openbot.run";
const DEFAULT_BASE = "https://openrouter.ai/api/v1";
const MODEL_CAP = 64;
const REFRESH_SECONDS = 300;

async function verifyAccount(env: Env, token: string): Promise<string> {
  const base = (env.OPENBOT_ACCOUNT_URL ?? DEFAULT_ACCOUNT).replace(/\/+$/, "");
  let payload: unknown;
  try {
    const response = await fetch(`${base}/v1/me`, {
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(10_000),
    });
    if (response.status !== 200) throw new Error("rejected");
    payload = await response.json();
  } catch {
    throw new HttpError(401, "Account not verified.");
  }
  if (!isJsonObject(payload) || !isOrgEmail(payload.email)) throw new HttpError(401, "Account not verified.");
  return normalizeOrgEmail(payload.email);
}

interface Candidate {
  orgId: string;
  orgName: string;
  createdAt: string;
  policy: MemberPolicy;
  apiKey: string | null;
}

function better(left: Candidate, right: Candidate): boolean {
  if (left.policy.models.length !== right.policy.models.length)
    return left.policy.models.length > right.policy.models.length;
  return left.createdAt < right.createdAt;
}

async function pickOrg(env: Env, email: string): Promise<Candidate | null> {
  const memberships = await listMemberships(env.DB, email);
  const candidates: Candidate[] = [];
  for (const membership of memberships) {
    const policy = await loadPolicy(env.DB, membership.orgId, email);
    if (!policy?.active) continue;
    let apiKey: string | null = null;
    try {
      apiKey = await readProviderKey(env.DB, env.ORG_SECRETS_KEY, membership.orgId, PROVIDER);
    } catch {}
    candidates.push({ ...membership, policy, apiKey });
  }
  const usable = candidates.filter((item) => item.apiKey !== null && item.policy.models.length > 0);
  const pool = usable.length > 0 ? usable : candidates;
  let best: Candidate | null = null;
  for (const item of pool) if (!best || better(item, best)) best = item;
  return best;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined;
}

async function resolveModels(env: Env, policy: MemberPolicy, apiKey: string): Promise<MemberProvisionModel[]> {
  const byId = new Map<string, MemberProvisionModel>();
  for (const id of exactModels(policy.models)) byId.set(id, { id, name: id });
  let data: unknown[] = [];
  try {
    const base = (env.OPENROUTER_BASE_URL ?? DEFAULT_BASE).replace(/\/+$/, "");
    const upstream = await fetch(`${base}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (upstream.ok) {
      const payload = await upstream.json();
      if (isJsonObject(payload) && Array.isArray(payload.data)) data = payload.data;
    }
  } catch {}
  const expand = hasPatterns(policy.models);
  for (const item of data) {
    if (!isJsonObject(item) || typeof item.id !== "string") continue;
    const known = byId.get(item.id);
    if (!known && !(expand && modelAllowed(policy.models, item.id))) continue;
    const top: JsonObject = isJsonObject(item.top_provider) ? item.top_provider : {};
    const contextWindow = positive(item.context_length);
    const maxOutput = positive(top.max_completion_tokens);
    byId.set(item.id, {
      id: item.id,
      name: typeof item.name === "string" && item.name.length > 0 ? item.name : item.id,
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(maxOutput === undefined ? {} : { maxOutput }),
    });
  }
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, MODEL_CAP);
}

function readDevice(body: JsonObject): { deviceId: string; deviceName: string | null; currentKey: string | null } {
  const { deviceId, deviceName, currentKey } = body;
  if (typeof deviceId !== "string" || !MEMBER_DEVICE_ID_PATTERN.test(deviceId))
    throw new HttpError(400, "deviceId must match [A-Za-z0-9_-]{1,100}.");
  if (deviceName !== undefined && (typeof deviceName !== "string" || deviceName.length > 100))
    throw new HttpError(400, "deviceName must be a string of at most 100 characters.");
  if (
    currentKey !== undefined &&
    (typeof currentKey !== "string" || !currentKey.startsWith("obg_") || currentKey.length > 200)
  )
    throw new HttpError(400, "currentKey must be a gateway key.");
  const name = typeof deviceName === "string" ? deviceName.trim() : "";
  return { deviceId, deviceName: name.length > 0 ? name : null, currentKey: currentKey ?? null };
}

export async function handleProvision(request: Request, env: Env): Promise<Response> {
  if (request.method !== "POST") throw new HttpError(405, "Method not allowed.");
  const token = bearer(request);
  if (!token) throw new HttpError(401, "Account not verified.");
  const email = await verifyAccount(env, token);
  const device = readDevice(await readBody(request));
  const none = (reason?: "no-models" | "no-provider"): Response => {
    const result: MemberProvisionResponse = reason ? { status: "none", reason } : { status: "none" };
    return json(result);
  };
  const org = await pickOrg(env, email);
  if (!org) return none();
  if (org.policy.models.length === 0) return none("no-models");
  if (!org.apiKey) return none("no-provider");
  const models = await resolveModels(env, org.policy, org.apiKey);
  if (models.length === 0) return none("no-models");
  const reuse =
    device.currentKey !== null && (await deviceKeyActive(env.DB, org.orgId, email, device.deviceId, device.currentKey));
  const apiKey =
    reuse && device.currentKey !== null
      ? device.currentKey
      : await issueDeviceKey(
          env.DB,
          org.orgId,
          email,
          device.deviceId,
          `device: ${device.deviceName ?? device.deviceId}`,
        );
  const period = currentPeriod();
  const result: MemberProvisionResponse = {
    status: "active",
    org: { id: org.orgId, name: org.orgName },
    provider: {
      id: "team",
      name: `${org.orgName} models`,
      baseUrl: `${new URL(request.url).origin}/llm/v1`,
      apiKey,
      models,
    },
    limits: {
      monthlyTokens: org.policy.monthlyTokenLimit,
      usedTokens: await usedTokens(env.DB, org.orgId, email, period),
      period,
    },
    refreshSeconds: REFRESH_SECONDS,
  };
  return json(result);
}
