import { INPUT_LIMITS } from "@openbot/contracts/input-limits";
import {
  CUSTOM_PROVIDER_LIMITS,
  type CustomProviderModel,
  isCustomProviderContextWindow,
  isCustomProviderMaxOutput,
} from "@openbot/contracts/ipc";
import { isDynamicRecord } from "@openbot/contracts/runtime-values";

export const ORG_MEMBER_PATH = "/v1/member/provision";
export const ORG_MEMBER_PROVIDER_ID = "team";
export const ORG_MEMBER_FALLBACK_PROVIDER_ID = "team-org";
export const ORG_MEMBER_DEFAULT_REFRESH_SECONDS = 300;
export const ORG_MEMBER_MIN_REFRESH_SECONDS = 60;
export const ORG_MEMBER_MAX_REFRESH_SECONDS = 3_600;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

export interface OrgMemberProvision {
  readonly status: "active";
  readonly org: { readonly id: string; readonly name: string };
  readonly provider: {
    readonly name: string;
    readonly baseUrl: string;
    readonly apiKey: string;
    readonly models: readonly CustomProviderModel[];
  };
  readonly refreshSeconds: number;
}

export interface OrgMemberNone {
  readonly status: "none";
}

export type OrgMemberResponse = OrgMemberProvision | OrgMemberNone;

function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max;
}

export function isOrgMemberBaseUrl(value: unknown): value is string {
  if (!text(value, CUSTOM_PROVIDER_LIMITS.baseUrl)) return false;
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password || parsed.hash) return false;
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname));
  } catch {
    return false;
  }
}

function decodeModel(value: unknown): CustomProviderModel | null {
  if (!isDynamicRecord(value) || !text(value.id, INPUT_LIMITS.identifier)) return null;
  const { id, name, contextWindow, maxOutput } = value;
  if (name !== undefined && !text(name, INPUT_LIMITS.modelName)) return null;
  if (contextWindow !== undefined && !isCustomProviderContextWindow(contextWindow)) return null;
  if (maxOutput !== undefined && !isCustomProviderMaxOutput(maxOutput)) return null;
  return {
    id,
    name: name === undefined ? id : name.trim(),
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(maxOutput !== undefined ? { maxOutput } : {}),
  };
}

export function clampRefreshSeconds(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return ORG_MEMBER_DEFAULT_REFRESH_SECONDS;
  return Math.min(ORG_MEMBER_MAX_REFRESH_SECONDS, Math.max(ORG_MEMBER_MIN_REFRESH_SECONDS, Math.floor(value)));
}

export function decodeOrgMemberResponse(value: unknown): OrgMemberResponse {
  if (!isDynamicRecord(value)) throw new Error("Invalid organization member response.");
  if (value.status === "none") {
    if (value.reason !== undefined && typeof value.reason !== "string") throw new Error("Invalid reason.");
    return { status: "none" };
  }
  if (value.status !== "active") throw new Error("Invalid organization member status.");
  const { org, provider } = value;
  if (!isDynamicRecord(org) || !text(org.id, INPUT_LIMITS.identifier) || !text(org.name, INPUT_LIMITS.agentName))
    throw new Error("Invalid organization.");
  if (
    !isDynamicRecord(provider) ||
    provider.id !== ORG_MEMBER_PROVIDER_ID ||
    !text(provider.name, INPUT_LIMITS.agentName) ||
    !isOrgMemberBaseUrl(provider.baseUrl) ||
    !text(provider.apiKey, CUSTOM_PROVIDER_LIMITS.apiKey) ||
    !Array.isArray(provider.models) ||
    provider.models.length === 0 ||
    provider.models.length > CUSTOM_PROVIDER_LIMITS.models
  )
    throw new Error("Invalid organization provider.");
  const decoded: CustomProviderModel[] = [];
  for (const raw of provider.models) {
    const model = decodeModel(raw);
    if (!model) throw new Error("Invalid organization model.");
    decoded.push(model);
  }
  if (new Set(decoded.map((model) => model.id)).size !== decoded.length) throw new Error("Duplicate model.");
  return {
    status: "active",
    org: { id: org.id, name: org.name.trim() },
    provider: { name: provider.name.trim(), baseUrl: provider.baseUrl, apiKey: provider.apiKey, models: decoded },
    refreshSeconds: clampRefreshSeconds(value.refreshSeconds),
  };
}
