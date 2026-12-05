import {
  type AgentAccessChange,
  type AgentAccessRole,
  type AgentSummary,
  type ServerAuditLog,
  type ServerAuditName,
  serverAuditName,
  type TeamMemberSummary,
} from "@openbot/contracts/ipc";
import { createOpenBotLogger, toLogValue } from "@openbot/logging";
import { Effect, Fiber, Schema } from "effect";
import type { AgentAccessState } from "../agent-access-store";
import { auditBatches, newAuditEntries, toOrgAuditEvent } from "./org-audit-upload";
import { compileOrgAccess } from "./org-compile";
import {
  decodeOrgHostConfig,
  ORG_HTTP,
  type OrgAccessPlan,
  type OrgAuditUpload,
  type OrgHostConfig,
  type OrgHostMember,
  type OrgMcpServerGrant,
  type OrgRoleGrant,
} from "./org-contract";
import { type OrgSyncSettings, readOrgSyncSettings } from "./org-sync-settings";

const logger = createOpenBotLogger("org-sync");

export const ORG_SYNC_INTERVAL_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
const UPLOADED_MEMORY = 2_000;

export const ORG_AUDIT_ACTOR: ServerAuditName = serverAuditName("org", "Organization");

export class OrgSyncHttpError extends Schema.TaggedError<OrgSyncHttpError>()("OrgSyncHttpError", {
  status: Schema.Number,
}) {}

export class OrgSyncFailure extends Schema.TaggedError<OrgSyncFailure>()("OrgSyncFailure", {
  cause: Schema.Defect(),
}) {}

export type OrgSyncFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface OrgSyncAgentAccess {
  get(serverId: string): AgentAccessState;
  set(
    serverId: string,
    change: AgentAccessChange,
    shown: ReadonlySet<string>,
    existing: ReadonlySet<string>,
    actor: ServerAuditName | null,
  ): Effect.Effect<unknown, unknown>;
}

export interface OrgSyncMcpAccess {
  revision(): number;
  get(mcpServerId: string): OrgMcpServerGrant;
  set(
    change: { revision: number; mcpServerId: string; access: OrgMcpServerGrant },
    existing: ReadonlySet<string>,
  ): Effect.Effect<unknown, unknown>;
}

export interface OrgSyncAudit {
  read(serverId: string): ServerAuditLog;
}

export interface OrgSyncDependencies {
  settings: OrgSyncSettings;
  fetch: OrgSyncFetch;
  agentAccess: OrgSyncAgentAccess;
  mcpAccess: OrgSyncMcpAccess;
  audit: OrgSyncAudit;
  serverId: () => string | null;
  listMembers: () => readonly Pick<TeamMemberSummary, "id" | "email">[];
  listAgents: () => readonly Pick<AgentSummary, "id">[];
  listMcpServerIds: () => readonly string[];
}

export type OrgSyncOutcome = "inert" | "unchanged" | "applied";

interface OrgSyncState {
  fingerprint: string | null;
  uploaded: Set<string>;
}

function request(deps: OrgSyncDependencies, path: string, init: RequestInit) {
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await deps.fetch(`${deps.settings.url}${path}`, {
        ...init,
        headers: { ...init.headers, authorization: `Bearer ${deps.settings.token}` },
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new OrgSyncHttpError({ status: response.status });
      }
      return response;
    },
    catch: (cause) => (cause instanceof OrgSyncHttpError ? cause : new OrgSyncFailure({ cause })),
  });
}

const fetchConfig = (deps: OrgSyncDependencies) =>
  request(deps, ORG_HTTP.hostConfig, { method: "GET", headers: { accept: "application/json" } }).pipe(
    Effect.flatMap((response) =>
      Effect.tryPromise({
        try: async () => decodeOrgHostConfig(await response.json()),
        catch: (cause) => new OrgSyncFailure({ cause }),
      }),
    ),
  );

const postAudit = (deps: OrgSyncDependencies, upload: OrgAuditUpload) =>
  request(deps, ORG_HTTP.hostAudit, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(upload),
  }).pipe(Effect.flatMap((response) => Effect.promise(() => response.body?.cancel() ?? Promise.resolve())));

function fingerprintOf(
  config: OrgHostConfig,
  agentIds: readonly string[],
  mcpServerIds: readonly string[],
  members: readonly OrgHostMember[],
): string {
  return JSON.stringify([
    config.revision,
    [...agentIds].sort(),
    [...mcpServerIds].sort(),
    members.map((member) => [member.id, member.email]).sort(),
  ]);
}

function currentGrants(deps: OrgSyncDependencies, serverId: string, mcpServerIds: readonly string[]) {
  const state = deps.agentAccess.get(serverId);
  const currentRoles: OrgRoleGrant[] = state.roles.map((role: AgentAccessRole) => ({
    id: role.id,
    name: role.name,
    agents: { ...role.agents },
    memberIds: [...role.memberIds],
  }));
  const currentMcp: Record<string, OrgMcpServerGrant> = {};
  for (const id of mcpServerIds) currentMcp[id] = deps.mcpAccess.get(id);
  return { state, currentRoles, currentMcp };
}

function applyPlan(
  deps: OrgSyncDependencies,
  serverId: string,
  state: AgentAccessState,
  plan: OrgAccessPlan,
  currentMcp: Readonly<Record<string, OrgMcpServerGrant>>,
  agentIds: ReadonlySet<string>,
  mcpServerIds: ReadonlySet<string>,
) {
  return Effect.gen(function* () {
    const sameAgents = JSON.stringify([plan.everyone, plan.roles]) === JSON.stringify([state.everyone, state.roles]);
    if (!sameAgents)
      yield* deps.agentAccess.set(
        serverId,
        { revision: state.revision, everyone: plan.everyone, roles: plan.roles },
        agentIds,
        agentIds,
        ORG_AUDIT_ACTOR,
      );
    for (const [mcpServerId, access] of Object.entries(plan.mcp)) {
      if (JSON.stringify(access) === JSON.stringify(currentMcp[mcpServerId])) continue;
      yield* deps.mcpAccess.set({ revision: deps.mcpAccess.revision(), mcpServerId, access }, mcpServerIds);
    }
  });
}

function uploadAudit(deps: OrgSyncDependencies, serverId: string, state: OrgSyncState) {
  return Effect.gen(function* () {
    const fresh = newAuditEntries(deps.audit.read(serverId).entries, state.uploaded);
    for (const batch of auditBatches(fresh.map(toOrgAuditEvent))) {
      yield* postAudit(deps, { events: batch });
      for (const event of batch) state.uploaded.add(event.id);
      while (state.uploaded.size > UPLOADED_MEMORY) {
        const oldest = state.uploaded.values().next();
        if (oldest.done) break;
        state.uploaded.delete(oldest.value);
      }
    }
  });
}

function syncWith(deps: OrgSyncDependencies, state: OrgSyncState) {
  return Effect.gen(function* () {
    const serverId = deps.serverId();
    if (!serverId) return "inert" as const;
    const config = yield* fetchConfig(deps);
    const agentIds = deps.listAgents().map((agent) => agent.id);
    const mcpServerIds = deps.listMcpServerIds();
    const hostMembers: OrgHostMember[] = deps.listMembers().map((member) => ({ id: member.id, email: member.email }));
    const fingerprint = fingerprintOf(config, agentIds, mcpServerIds, hostMembers);
    let outcome: OrgSyncOutcome = "unchanged";
    if (fingerprint !== state.fingerprint) {
      const { state: access, currentRoles, currentMcp } = currentGrants(deps, serverId, mcpServerIds);
      const plan = compileOrgAccess({
        config,
        hostMembers,
        agentIds,
        mcpServerIds,
        currentEveryone: access.everyone,
        currentRoles,
        currentMcp,
      });
      yield* applyPlan(deps, serverId, access, plan, currentMcp, new Set(agentIds), new Set(mcpServerIds)).pipe(
        Effect.mapError((cause) => new OrgSyncFailure({ cause })),
      );
      state.fingerprint = fingerprint;
      outcome = "applied";
    }
    yield* uploadAudit(deps, serverId, state);
    return outcome;
  });
}

export interface OrgSync {
  readonly syncOnce: Effect.Effect<OrgSyncOutcome, OrgSyncHttpError | OrgSyncFailure>;
  readonly start: () => void;
  readonly stop: () => Promise<void>;
}

export function createOrgSync(deps: OrgSyncDependencies, intervalMs = ORG_SYNC_INTERVAL_MS): OrgSync {
  const state: OrgSyncState = { fingerprint: null, uploaded: new Set() };
  const syncOnce = Effect.suspend(() => syncWith(deps, state));
  const tick = syncOnce.pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.warn(
          error._tag === "OrgSyncHttpError"
            ? `The organization sync was refused with status ${error.status}.`
            : "The organization sync failed; it retries on the next tick.",
          error._tag === "OrgSyncHttpError" ? undefined : toLogValue(error),
        ),
      ),
    ),
  );
  let fiber: Fiber.Fiber<never> | null = null;
  return {
    syncOnce,
    start: () => {
      if (fiber) return;
      fiber = Effect.runFork(Effect.forever(tick.pipe(Effect.andThen(Effect.sleep(intervalMs)))));
    },
    stop: async () => {
      const running = fiber;
      fiber = null;
      if (running) await Effect.runPromise(Fiber.interrupt(running));
    },
  };
}

export function startOrgSync(
  options: Omit<OrgSyncDependencies, "settings"> & { env: Readonly<Record<string, string | undefined>> },
): OrgSync | null {
  const { env, ...rest } = options;
  const settings = readOrgSyncSettings(env);
  if (!settings) return null;
  const sync = createOrgSync({ ...rest, settings });
  sync.start();
  return sync;
}
