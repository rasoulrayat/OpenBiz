import {
  currentPeriod,
  findGatewayCaller,
  type GatewayCaller,
  loadPolicy,
  PROVIDER,
  readProviderKey,
  recordUsage,
  touchKey,
  type UsageDelta,
  usedTokens,
} from "./gateway-store";
import { bearer, type Env, isJsonObject, type JsonObject } from "./http";
import { exactModels, hasPatterns, type MemberPolicy, modelAllowed } from "./policy";

const DEFAULT_BASE = "https://openrouter.ai/api/v1";

class GatewayError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly type: string,
    readonly code: string,
  ) {
    super(message);
  }
}

function errorResponse(error: GatewayError): Response {
  return new Response(JSON.stringify({ error: { message: error.message, type: error.type, code: error.code } }), {
    status: error.status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

interface Caller {
  identity: GatewayCaller;
  policy: MemberPolicy;
}

async function authenticate(request: Request, env: Env, ctx: ExecutionContext): Promise<Caller> {
  const token = bearer(request);
  const identity = token?.startsWith("obg_") ? await findGatewayCaller(env.DB, token) : null;
  if (!identity) throw new GatewayError(401, "Invalid gateway key.", "invalid_request_error", "invalid_api_key");
  const policy = await loadPolicy(env.DB, identity.orgId, identity.email);
  if (!policy?.active)
    throw new GatewayError(401, "This member is not active.", "invalid_request_error", "invalid_api_key");
  ctx.waitUntil(touchKey(env.DB, identity));
  return { identity, policy };
}

function upstreamBase(env: Env): string {
  return (env.OPENROUTER_BASE_URL ?? DEFAULT_BASE).replace(/\/+$/, "");
}

async function requireOrgKey(env: Env, orgId: string): Promise<string> {
  const key = await readProviderKey(env.DB, env.ORG_SECRETS_KEY, orgId, PROVIDER);
  if (!key)
    throw new GatewayError(
      503,
      "The organization has no model provider key.",
      "server_error",
      "provider_not_configured",
    );
  return key;
}

function ownedBy(id: string): string {
  const slash = id.indexOf("/");
  return slash > 0 ? id.slice(0, slash) : "openrouter";
}

function listResponse(ids: string[]): Response {
  const data = ids.map((id) => ({ id, object: "model", owned_by: ownedBy(id) }));
  return new Response(JSON.stringify({ object: "list", data }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

async function listModels(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const caller = await authenticate(request, env, ctx);
  const allowed = caller.policy.models;
  const ids = new Set(exactModels(allowed));
  if (hasPatterns(allowed)) {
    const apiKey = await requireOrgKey(env, caller.identity.orgId);
    let payload: unknown;
    try {
      const upstream = await fetch(`${upstreamBase(env)}/models`, { headers: { authorization: `Bearer ${apiKey}` } });
      if (!upstream.ok) throw new Error("upstream");
      payload = await upstream.json();
    } catch {
      throw new GatewayError(502, "The model provider is unavailable.", "server_error", "upstream_error");
    }
    const data = isJsonObject(payload) && Array.isArray(payload.data) ? payload.data : [];
    for (const item of data) {
      if (isJsonObject(item) && typeof item.id === "string" && modelAllowed(allowed, item.id)) ids.add(item.id);
    }
  }
  return listResponse([...ids].sort());
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function usageFrom(payload: unknown): UsageDelta | null {
  if (!isJsonObject(payload) || !isJsonObject(payload.usage)) return null;
  const usage = payload.usage;
  const cost = usage.cost;
  return {
    promptTokens: count(usage.prompt_tokens),
    completionTokens: count(usage.completion_tokens),
    costUsd: typeof cost === "number" && Number.isFinite(cost) && cost >= 0 ? cost : 0,
  };
}

function usageFromText(text: string): UsageDelta | null {
  try {
    return usageFrom(JSON.parse(text));
  } catch {
    return null;
  }
}

async function readStreamUsage(stream: ReadableStream<Uint8Array>): Promise<UsageDelta | null> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let pending = "";
  let found: UsageDelta | null = null;
  const consume = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data === "" || data === "[DONE]" || !data.includes('"usage"')) return;
    found = usageFromText(data) ?? found;
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      if (pending.length > 1_000_000) pending = "";
      for (const line of lines) consume(line);
    }
    consume(pending);
  } catch {
    return found;
  }
  return found;
}

async function parseRequestBody(request: Request): Promise<JsonObject> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new GatewayError(400, "Body must be valid JSON.", "invalid_request_error", "invalid_json");
  }
  if (!isJsonObject(body))
    throw new GatewayError(400, "Body must be a JSON object.", "invalid_request_error", "invalid_json");
  return body;
}

async function chatCompletions(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const caller = await authenticate(request, env, ctx);
  const apiKey = await requireOrgKey(env, caller.identity.orgId);
  const body = await parseRequestBody(request);
  const model = body.model;
  if (typeof model !== "string" || model.length === 0 || model.length > 200)
    throw new GatewayError(400, "model is required.", "invalid_request_error", "invalid_model");
  if (!modelAllowed(caller.policy.models, model))
    throw new GatewayError(
      403,
      `The model ${model} is not allowed for this member.`,
      "invalid_request_error",
      "model_not_allowed",
    );
  const limit = caller.policy.monthlyTokenLimit;
  if (limit !== null) {
    const used = await usedTokens(env.DB, caller.identity.orgId, caller.identity.email, currentPeriod());
    if (used >= limit)
      throw new GatewayError(429, "The monthly token limit is reached.", "insufficient_quota", "token_limit_reached");
  }
  const stream = body.stream === true;
  const options = isJsonObject(body.stream_options) ? body.stream_options : {};
  const forwarded: JsonObject = {
    ...body,
    ...(stream ? { stream_options: { ...options, include_usage: true } } : {}),
    ...(body.usage === undefined ? { usage: { include: true } } : {}),
  };
  let upstream: Response;
  try {
    upstream = await fetch(`${upstreamBase(env)}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
        "HTTP-Referer": new URL(request.url).origin,
        "X-Title": "OpenBot Org",
      },
      body: JSON.stringify(forwarded),
    });
  } catch {
    throw new GatewayError(502, "The model provider is unavailable.", "server_error", "upstream_error");
  }
  const headers = new Headers({ "cache-control": "no-store" });
  const contentType = upstream.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  if (stream && upstream.ok && upstream.body) {
    const [toClient, toParse] = upstream.body.tee();
    ctx.waitUntil(readStreamUsage(toParse).then((usage) => recordUsage(env.DB, caller.identity, model, usage)));
    return new Response(toClient, { status: upstream.status, headers });
  }
  const text = await upstream.text();
  if (upstream.ok) ctx.waitUntil(recordUsage(env.DB, caller.identity, model, usageFromText(text)));
  return new Response(text, { status: upstream.status, headers });
}

export async function handleGateway(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  path: string,
): Promise<Response> {
  try {
    if (path === "/llm/v1/models") {
      if (request.method !== "GET")
        throw new GatewayError(405, "Method not allowed.", "invalid_request_error", "method_not_allowed");
      return await listModels(request, env, ctx);
    }
    if (path === "/llm/v1/chat/completions") {
      if (request.method !== "POST")
        throw new GatewayError(405, "Method not allowed.", "invalid_request_error", "method_not_allowed");
      return await chatCompletions(request, env, ctx);
    }
    throw new GatewayError(404, "Not found.", "invalid_request_error", "not_found");
  } catch (error) {
    if (error instanceof GatewayError) return errorResponse(error);
    return errorResponse(new GatewayError(500, "Internal error.", "server_error", "internal_error"));
  }
}
