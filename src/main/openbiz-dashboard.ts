import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import { z } from "zod";
import type { OpenBizMember } from "../backend/openbiz/contract";
import {
  dashboardClearStop,
  dashboardDecideProposal,
  dashboardSetAccess,
  dashboardSetAgentOwner,
  dashboardSetLimits,
  dashboardSetModelPrice,
  dashboardSetStop,
  dashboardSnapshot,
  dashboardTokenTotals,
} from "../backend/openbiz/dashboard-data";
import type { StopScope } from "../backend/openbiz/policy";
import { seedDemoData } from "../backend/openbiz/seed";
import type { OpenBizService } from "../backend/openbiz/service";
import { openBizDashboardPage } from "./openbiz-dashboard-page";
import { notifyOpenBizAccess } from "./openbiz-member-gate";

export const OPENBIZ_DASHBOARD_DEFAULT_PORT = 3180;
export const OPENBIZ_DASHBOARD_TOKEN_FILE = "dashboard-token.txt";
export const OPENBIZ_CSRF_HEADER = "x-openbiz-csrf";

const LOOPBACK = "127.0.0.1";
const SESSION_COOKIE = "openbiz_session";
const BODY_LIMIT_BYTES = 64 * 1024;
const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const AUDIT_ROWS = 200;
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const MAX_MONEY = 1_000_000;
const MAX_COUNT = 1_000_000;

export interface OpenBizDashboardLogger {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface OpenBizDashboardHooks {
  readonly actor: () => OpenBizMember;
  readonly refresh: () => void;
  readonly stopSet: (scope: StopScope, targetId: string | null) => Promise<void>;
  readonly policyChanged: () => void;
  readonly createInvite?: ((role: "admin" | "member") => Promise<string>) | undefined;
}

export interface OpenBizDashboardOptions {
  readonly service: OpenBizService;
  readonly stateDirectory: string;
  readonly port: number;
  readonly allowDemoSeed: boolean;
  readonly hooks: OpenBizDashboardHooks;
  readonly logger: OpenBizDashboardLogger;
}

export interface OpenBizDashboard {
  readonly url: string;
  readonly baseUrl: string;
  readonly tokenPath: string;
  close(): Promise<void>;
}

interface DashboardSession {
  readonly csrf: string;
  readonly expiresAt: number;
}

interface Reply {
  readonly status: number;
  readonly body: unknown;
}

class RequestRefused extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const memberOrAgentId = z.string().min(1).max(128);
const nullableId = memberOrAgentId.nullable();
const count = z.number().int().min(0).max(MAX_COUNT).nullable();
const money = z.number().min(0).max(MAX_MONEY);
const stopScope = z.enum(["agent", "member", "all"]);

const ownerBody = z.strictObject({ agentId: memberOrAgentId, memberId: nullableId });
const accessBody = z.strictObject({ memberId: memberOrAgentId, agentId: memberOrAgentId, allowed: z.boolean() });
const limitsBody = z.strictObject({
  scope: z.enum(["default", "agent", "member"]),
  targetId: nullableId,
  runsPerDay: count,
  parallelRuns: count,
  dailySpendUsd: money.nullable(),
});
const stopBody = z.strictObject({ scope: stopScope, targetId: nullableId, reason: z.string().max(500) });
const clearStopBody = z.strictObject({ scope: stopScope, targetId: nullableId });
const priceBody = z.strictObject({
  model: z.string().trim().min(1).max(200),
  inputUsdPerMtok: money,
  outputUsdPerMtok: money,
  cachedInputUsdPerMtok: money.nullable(),
});
const proposalBody = z.strictObject({ proposalId: z.string().min(1).max(100), approve: z.boolean() });
const seedId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const inviteBody = z.strictObject({ role: z.enum(["admin", "member"]) });

const seedBody = z
  .strictObject({ rep1: seedId, rep2: seedId, manager: seedId })
  .refine((ids) => new Set([ids.rep1, ids.rep2, ids.manager]).size === 3);

export function openBizDashboardToken(stateDirectory: string): { readonly token: string; readonly path: string } {
  mkdirSync(stateDirectory, { recursive: true, mode: 0o700 });
  const path = join(stateDirectory, OPENBIZ_DASHBOARD_TOKEN_FILE);
  if (existsSync(path)) {
    const stored = readFileSync(path, "utf8").trim();
    if (TOKEN_PATTERN.test(stored)) return { token: stored, path };
  }
  const token = randomBytes(32).toString("hex");
  writeFileSync(path, `${token}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
  return { token, path };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}

function sameSecret(offered: string, expected: string): boolean {
  return timingSafeEqual(digest(offered), digest(expected));
}

function cookieValue(request: IncomingMessage, name: string): string | null {
  for (const part of (request.headers.cookie ?? "").split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() === name) return part.slice(separator + 1).trim();
  }
  return null;
}

function headerText(request: IncomingMessage, name: string): string | null {
  const value = request.headers[name];
  return typeof value === "string" ? value : null;
}

const COMMON_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
};

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  response.writeHead(status, {
    ...COMMON_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  response.end(text);
}

function sendText(response: ServerResponse, status: number, text: string): void {
  response.writeHead(status, {
    ...COMMON_HEADERS,
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
  });
  response.end(text);
}

function readBody(request: IncomingMessage): Promise<string> {
  const declared = Number(headerText(request, "content-length") ?? "0");
  if (Number.isFinite(declared) && declared > BODY_LIMIT_BYTES) {
    request.resume();
    return Promise.reject(new RequestRefused(413, "Request too large"));
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_LIMIT_BYTES) tooLarge = true;
      if (!tooLarge) chunks.push(chunk);
    });
    request.on("end", () =>
      tooLarge ? reject(new RequestRefused(413, "Request too large")) : resolve(Buffer.concat(chunks).toString("utf8")),
    );
    request.on("error", () => reject(new RequestRefused(400, "Bad request")));
  });
}

function parseBody<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new RequestRefused(400, "Bad request");
  return parsed.data;
}

function refusal(code: string): Reply {
  return { status: 409, body: { error: "Refused", code } };
}

const DONE: Reply = { status: 200, body: { ok: true } };

export async function startOpenBizDashboard(options: OpenBizDashboardOptions): Promise<OpenBizDashboard | null> {
  const { service, hooks, logger, port } = options;
  const { token, path: tokenPath } = openBizDashboardToken(options.stateDirectory);
  const allowedHosts = new Set([`${LOOPBACK}:${port}`, `localhost:${port}`]);
  const sessions = new Map<string, DashboardSession>();

  const createSession = (): { readonly id: string } => {
    const id = randomBytes(32).toString("hex");
    const now = Date.now();
    for (const [key, session] of sessions) if (session.expiresAt <= now) sessions.delete(key);
    sessions.set(digest(id).toString("hex"), {
      csrf: randomBytes(32).toString("hex"),
      expiresAt: now + SESSION_TTL_MS,
    });
    return { id };
  };

  const sessionOf = (request: IncomingMessage): DashboardSession | null => {
    const id = cookieValue(request, SESSION_COOKIE);
    if (id === null || !TOKEN_PATTERN.test(id)) return null;
    const session = sessions.get(digest(id).toString("hex"));
    if (!session || session.expiresAt <= Date.now()) return null;
    return session;
  };

  const knownMember = (id: string | null): boolean =>
    id === null || service.policy.listMembers().some((member) => member.id === id);
  const knownAgent = (id: string): boolean => service.policy.listAgents().some((agent) => agent.agentId === id);

  const requireTarget = (scope: string, targetId: string | null, global: string): void => {
    if (scope === global ? targetId !== null : targetId === null) throw new RequestRefused(400, "Bad request");
    if (scope === "agent" && targetId !== null && !knownAgent(targetId)) throw new RequestRefused(400, "Bad request");
    if (scope === "member" && !knownMember(targetId)) throw new RequestRefused(400, "Bad request");
  };

  const snapshot = (): Reply => {
    hooks.refresh();
    const actor = hooks.actor();
    const result = dashboardSnapshot(service, actor, { auditRows: AUDIT_ROWS });
    if (!result.ok) return { status: 403, body: { error: "Refused", code: result.code } };
    return {
      status: 200,
      body: {
        ...result.value,
        tokensToday: dashboardTokenTotals(service, result.value.utcDay),
        actor,
        demoSeed: options.allowDemoSeed,
      },
    };
  };

  const mutations: Record<string, (raw: unknown, actor: OpenBizMember) => Promise<Reply>> = {
    "/api/owner": async (raw, actor) => {
      const body = parseBody(ownerBody, raw);
      if (!knownAgent(body.agentId) || !knownMember(body.memberId)) throw new RequestRefused(400, "Bad request");
      const result = dashboardSetAgentOwner(service, actor, body.agentId, body.memberId);
      if (!result.ok) return refusal(result.code);
      notifyOpenBizAccess();
      hooks.policyChanged();
      return DONE;
    },
    "/api/access": async (raw, actor) => {
      const body = parseBody(accessBody, raw);
      if (!knownAgent(body.agentId) || !knownMember(body.memberId)) throw new RequestRefused(400, "Bad request");
      const result = dashboardSetAccess(service, actor, body.memberId, body.agentId, body.allowed);
      if (!result.ok) return refusal(result.code);
      notifyOpenBizAccess();
      hooks.policyChanged();
      return DONE;
    },
    "/api/limits": async (raw, actor) => {
      const body = parseBody(limitsBody, raw);
      requireTarget(body.scope, body.targetId, "default");
      const result = dashboardSetLimits(service, actor, body.scope, body.targetId, {
        runsPerDay: body.runsPerDay,
        parallelRuns: body.parallelRuns,
        dailySpendUsd: body.dailySpendUsd,
      });
      if (!result.ok) return refusal(result.code);
      hooks.policyChanged();
      return DONE;
    },
    "/api/stop": async (raw, actor) => {
      const body = parseBody(stopBody, raw);
      requireTarget(body.scope, body.targetId, "all");
      const reason = body.reason.trim() || "Stopped from the OpenBiz dashboard";
      const result = dashboardSetStop(service, actor, body.scope, body.targetId, reason);
      if (!result.ok) return refusal(result.code);
      await hooks.stopSet(body.scope, body.targetId);
      return DONE;
    },
    "/api/stop/clear": async (raw, actor) => {
      const body = parseBody(clearStopBody, raw);
      if (body.scope === "all" ? body.targetId !== null : body.targetId === null) {
        throw new RequestRefused(400, "Bad request");
      }
      const result = dashboardClearStop(service, actor, body.scope, body.targetId);
      if (!result.ok) return refusal(result.code);
      hooks.policyChanged();
      return DONE;
    },
    "/api/price": async (raw, actor) => {
      const result = dashboardSetModelPrice(service, actor, parseBody(priceBody, raw));
      if (!result.ok) return refusal(result.code);
      hooks.policyChanged();
      return DONE;
    },
    "/api/proposal": async (raw, actor) => {
      const body = parseBody(proposalBody, raw);
      const result = dashboardDecideProposal(service, actor, body.proposalId, body.approve);
      return result.ok ? { status: 200, body: { ok: true, proposal: result.proposal } } : refusal(result.error.code);
    },
  };
  if (options.allowDemoSeed) {
    mutations["/api/seed-demo"] = async (raw, actor) => {
      const body = parseBody(seedBody, raw);
      if (actor.role !== "owner" && actor.role !== "admin") return refusal("openbiz.admin_only");
      const summary = seedDemoData(service, body);
      hooks.refresh();
      hooks.policyChanged();
      return { status: 200, body: { ok: true, summary } };
    };
    const createInvite = hooks.createInvite;
    if (createInvite) {
      mutations["/api/test-invite"] = async (raw, actor) => {
        const body = parseBody(inviteBody, raw);
        if (actor.role !== "owner") return refusal("openbiz.admin_only");
        const inviteToken = await createInvite(body.role);
        return { status: 200, body: { ok: true, inviteToken } };
      };
    }
  }

  const handleApi = async (
    request: IncomingMessage,
    pathname: string,
    session: DashboardSession,
    host: string,
  ): Promise<Reply> => {
    if (request.method === "GET" && pathname === "/api/session") {
      return { status: 200, body: { csrf: session.csrf, actor: hooks.actor(), demoSeed: options.allowDemoSeed } };
    }
    if (request.method === "GET" && pathname === "/api/snapshot") return snapshot();
    const mutation = mutations[pathname];
    if (!mutation) return { status: 404, body: { error: "Not found" } };
    if (request.method !== "POST") return { status: 405, body: { error: "Method not allowed" } };
    if (headerText(request, "origin") !== `http://${host}`) return { status: 403, body: { error: "Forbidden" } };
    const csrf = headerText(request, OPENBIZ_CSRF_HEADER);
    if (csrf === null || !sameSecret(csrf, session.csrf)) return { status: 403, body: { error: "Forbidden" } };
    const contentType = headerText(request, "content-type") ?? "";
    if (!contentType.toLowerCase().startsWith("application/json")) {
      return { status: 415, body: { error: "Unsupported media type" } };
    }
    const text = await readBody(request);
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new RequestRefused(400, "Bad request");
    }
    hooks.refresh();
    return mutation(raw, hooks.actor());
  };

  const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const host = headerText(request, "host") ?? "";
    if (!allowedHosts.has(host)) {
      sendText(response, 421, "Misdirected request");
      return;
    }
    const url = new URL(request.url ?? "/", `http://${host}`);
    if (request.method === "GET" && url.pathname === "/") {
      const offered = url.searchParams.get("token");
      if (offered !== null) {
        if (!sameSecret(offered, token)) {
          sendText(response, 401, "The access key is not valid.");
          return;
        }
        const session = createSession();
        response.writeHead(303, {
          ...COMMON_HEADERS,
          Location: "/",
          "Set-Cookie": `${SESSION_COOKIE}=${session.id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL_MS / 1000}`,
        });
        response.end();
        return;
      }
      if (!sessionOf(request)) {
        sendText(response, 401, "Open the dashboard with the link that contains the access key.");
        return;
      }
      const nonce = randomBytes(18).toString("base64");
      const page = openBizDashboardPage(nonce);
      response.writeHead(200, {
        ...COMMON_HEADERS,
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": Buffer.byteLength(page),
        "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
      });
      response.end(page);
      return;
    }
    if (!url.pathname.startsWith("/api/")) {
      sendText(response, 404, "Not found");
      return;
    }
    const session = sessionOf(request);
    if (!session) {
      sendJson(response, 401, { error: "Unauthorized" });
      return;
    }
    const reply = await handleApi(request, url.pathname, session, host);
    sendJson(response, reply.status, reply.body);
  };

  const server = createServer((request, response) => {
    handle(request, response).catch((error: unknown) => {
      if (error instanceof RequestRefused) {
        if (!response.headersSent) sendJson(response, error.status, { error: error.message });
        return;
      }
      logger.error(`OpenBiz dashboard request failed: ${error instanceof Error ? error.message : "unknown error"}`);
      if (!response.headersSent) sendJson(response, 500, { error: "Internal error" });
    });
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, LOOPBACK, () => {
        server.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "unknown";
    logger.error(
      code === "EADDRINUSE"
        ? `OpenBiz dashboard did not start: port ${port} on ${LOOPBACK} is in use. Free the port or set OPENBIZ_DASHBOARD_PORT to another port.`
        : `OpenBiz dashboard did not start on ${LOOPBACK}:${port} (${code}).`,
    );
    return null;
  }
  server.on("error", (error) => logger.error(`OpenBiz dashboard server error: ${error.message}`));

  const baseUrl = `http://${LOOPBACK}:${port}/`;
  logger.info(`OpenBiz dashboard listens on ${baseUrl}. Open it with ?token= and the key in ${tokenPath}.`);
  return {
    url: `${baseUrl}?token=${token}`,
    baseUrl,
    tokenPath,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
