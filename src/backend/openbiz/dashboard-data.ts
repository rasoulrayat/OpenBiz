import type { AuditChainStatus, AuditRow } from "./audit";
import type { OpenBizMember } from "./contract";
import { OPENBIZ_MESSAGES } from "./messages";
import {
  type AgentRecord,
  isManagerRole,
  type LimitRecord,
  type LimitScope,
  type LimitSettings,
  type LimitWarning,
  type StopRecord,
  type StopScope,
} from "./policy";
import { rowNumber, rowOptionalText } from "./rows";
import type { ProposalDecisionResult, ProposalView } from "./sales";
import type { OpenBizService } from "./service";
import { type ModelPrice, type RunRecord, type UsageSummary, utcDayOf } from "./usage";

export const DASHBOARD_DEFAULT_AUDIT_ROWS = 50;

export type DashboardAccessReason = "role" | "grid_allow" | "grid_deny" | "default_deny" | "owner_mismatch";

export interface DashboardAccessCell {
  readonly memberId: string;
  readonly agentId: string;
  readonly allowed: boolean;
  readonly reason: DashboardAccessReason;
}

export interface DashboardAgent extends AgentRecord {
  readonly ownerName: string | null;
}

export interface DashboardSnapshot {
  readonly generatedAt: string;
  readonly utcDay: string;
  readonly members: readonly OpenBizMember[];
  readonly agents: readonly DashboardAgent[];
  readonly accessGrid: readonly DashboardAccessCell[];
  readonly limits: readonly LimitRecord[];
  readonly stops: readonly StopRecord[];
  readonly liveRuns: readonly RunRecord[];
  readonly spendToday: UsageSummary;
  readonly modelPrices: readonly ModelPrice[];
  readonly warnings: readonly LimitWarning[];
  readonly pendingProposals: readonly ProposalView[];
  readonly audit: readonly AuditRow[];
  readonly chain: AuditChainStatus;
}

export interface DashboardSnapshotOptions {
  readonly auditRows?: number;
}

export type DashboardResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: string; readonly message: string };

export type DashboardMutationResult = DashboardResult<null>;

function refuseNonManager(
  service: OpenBizService,
  actor: OpenBizMember,
  action: string,
): DashboardResult<never> | null {
  if (isManagerRole(actor.role)) return null;
  service.audit.append({
    actorKind: "member",
    agentId: null,
    memberId: actor.id,
    action: "dashboard.refused",
    target: action,
    decision: "deny",
    detail: { role: actor.role },
  });
  return { ok: false, code: "openbiz.admin_only", message: OPENBIZ_MESSAGES.adminOnly };
}

const DONE: DashboardMutationResult = { ok: true, value: null };

export function dashboardAccessGrid(service: OpenBizService): DashboardAccessCell[] {
  const explicit = new Map(
    service.policy.listAccess().map((record) => [`${record.memberId}|${record.agentId}`, record.allowed]),
  );
  const cells: DashboardAccessCell[] = [];
  for (const member of service.policy.listMembers()) {
    for (const agent of service.policy.listAgents()) {
      const grid = explicit.get(`${member.id}|${agent.agentId}`);
      const reason: DashboardAccessReason = isManagerRole(member.role)
        ? "role"
        : agent.ownerMemberId !== member.id
          ? "owner_mismatch"
          : grid === true
            ? "grid_allow"
            : grid === false
              ? "grid_deny"
              : "default_deny";
      cells.push({
        memberId: member.id,
        agentId: agent.agentId,
        allowed: reason === "role" || reason === "grid_allow",
        reason,
      });
    }
  }
  return cells;
}

export function dashboardSnapshot(
  service: OpenBizService,
  viewer: OpenBizMember,
  options: DashboardSnapshotOptions = {},
): DashboardResult<DashboardSnapshot> {
  const refused = refuseNonManager(service, viewer, "dashboard.snapshot");
  if (refused) return refused;
  const now = service.now();
  const utcDay = utcDayOf(now);
  const members = service.policy.listMembers();
  const names = new Map(members.map((member) => [member.id, member.name ?? null]));
  return {
    ok: true,
    value: {
      generatedAt: now.toISOString(),
      utcDay,
      members,
      agents: service.policy.listAgents().map((agent) => ({
        ...agent,
        ownerName: agent.ownerMemberId === null ? null : (names.get(agent.ownerMemberId) ?? null),
      })),
      accessGrid: dashboardAccessGrid(service),
      limits: service.policy.listLimits(),
      stops: service.policy.listStops(),
      liveRuns: service.usage.liveRuns(),
      spendToday: service.usage.summary({ utcDay }),
      modelPrices: service.usage.listModelPrices(),
      warnings: service.policy.listWarnings({ utcDay }),
      pendingProposals: service.sales.listProposals("pending"),
      audit: service.audit.list({ limit: options.auditRows ?? DASHBOARD_DEFAULT_AUDIT_ROWS }),
      chain: service.audit.verifyChain(),
    },
  };
}

export function dashboardSetAgentOwner(
  service: OpenBizService,
  actor: OpenBizMember,
  agentId: string,
  memberId: string | null,
): DashboardMutationResult {
  const refused = refuseNonManager(service, actor, "policy.agent_owner_set");
  if (refused) return refused;
  if (service.policy.ownerOf(agentId) !== memberId) {
    if (service.usage.liveRuns().some((run) => run.agentId === agentId))
      return { ok: false, code: "openbiz.busy", message: "Wait for this agent to finish before changing its owner." };
    for (const grant of service.policy.listAccess()) {
      if (grant.agentId === agentId && grant.allowed)
        service.policy.setAccess(grant.memberId, agentId, false, actor.id);
    }
  }
  service.policy.setAgentOwner(agentId, memberId, actor.id);
  return DONE;
}

export function dashboardSetAccess(
  service: OpenBizService,
  actor: OpenBizMember,
  memberId: string,
  agentId: string,
  allowed: boolean,
): DashboardMutationResult {
  const refused = refuseNonManager(service, actor, "policy.access_set");
  if (refused) return refused;
  if (allowed && service.policy.ownerOf(agentId) !== memberId)
    return { ok: false, code: "openbiz.owner_mismatch", message: OPENBIZ_MESSAGES.noAccess };
  service.policy.setAccess(memberId, agentId, allowed, actor.id);
  return DONE;
}

export function dashboardSetLimits(
  service: OpenBizService,
  actor: OpenBizMember,
  scope: LimitScope,
  targetId: string | null,
  limits: LimitSettings,
): DashboardMutationResult {
  const refused = refuseNonManager(service, actor, "policy.limits_set");
  if (refused) return refused;
  service.policy.setLimits(scope, targetId, limits, actor.id);
  return DONE;
}

export function dashboardSetStop(
  service: OpenBizService,
  actor: OpenBizMember,
  scope: StopScope,
  targetId: string | null,
  reason: string,
): DashboardMutationResult {
  const refused = refuseNonManager(service, actor, "policy.stop_set");
  if (refused) return refused;
  service.policy.setStop(scope, targetId, actor.id, reason);
  return DONE;
}

export function dashboardClearStop(
  service: OpenBizService,
  actor: OpenBizMember,
  scope: StopScope,
  targetId: string | null,
): DashboardMutationResult {
  const refused = refuseNonManager(service, actor, "policy.stop_cleared");
  if (refused) return refused;
  service.policy.clearStop(scope, targetId, actor.id);
  return DONE;
}

export function dashboardSetModelPrice(
  service: OpenBizService,
  actor: OpenBizMember,
  price: ModelPrice,
): DashboardMutationResult {
  const refused = refuseNonManager(service, actor, "usage.model_price_set");
  if (refused) return refused;
  const values = [price.inputUsdPerMtok, price.outputUsdPerMtok, price.cachedInputUsdPerMtok ?? 0];
  if (price.model.trim() === "" || values.some((value) => !Number.isFinite(value) || value < 0)) {
    return { ok: false, code: "openbiz.invalid_arguments", message: OPENBIZ_MESSAGES.invalidArguments };
  }
  service.usage.setModelPrice(price, actor.id);
  return DONE;
}

export function dashboardDecideProposal(
  service: OpenBizService,
  actor: OpenBizMember,
  proposalId: string,
  approve: boolean,
): ProposalDecisionResult {
  return service.sales.decideProposal(actor, proposalId, approve);
}

export interface DashboardTokenGroup {
  readonly key: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
}

export interface DashboardTokenTotals {
  readonly byMember: readonly DashboardTokenGroup[];
  readonly byAgent: readonly DashboardTokenGroup[];
  readonly byModel: readonly DashboardTokenGroup[];
}

const TOKEN_GROUP_COLUMNS = { byMember: "member_id", byAgent: "agent_id", byModel: "model" } as const;

export function dashboardTokenTotals(service: OpenBizService, utcDay: string): DashboardTokenTotals {
  const grouped = (column: (typeof TOKEN_GROUP_COLUMNS)[keyof typeof TOKEN_GROUP_COLUMNS]): DashboardTokenGroup[] =>
    service.store.db
      .prepare(
        `SELECT ${column} AS group_key, COALESCE(SUM(input_tokens), 0) AS input_tokens, COALESCE(SUM(output_tokens), 0) AS output_tokens, COALESCE(SUM(cached_input_tokens), 0) AS cached_input_tokens FROM runs WHERE utc_day = ? GROUP BY ${column} ORDER BY group_key`,
      )
      .all(utcDay)
      .map((row) => ({
        key: rowOptionalText(row, "group_key"),
        inputTokens: rowNumber(row, "input_tokens"),
        outputTokens: rowNumber(row, "output_tokens"),
        cachedInputTokens: rowNumber(row, "cached_input_tokens"),
      }));
  return {
    byMember: grouped(TOKEN_GROUP_COLUMNS.byMember),
    byAgent: grouped(TOKEN_GROUP_COLUMNS.byAgent),
    byModel: grouped(TOKEN_GROUP_COLUMNS.byModel),
  };
}
