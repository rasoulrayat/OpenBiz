import { isDynamicRecord } from "./runtime-values";

export type OpenBizRole = "owner" | "admin" | "member";
export type OpenBizLimitScope = "default" | "agent" | "member";
export type OpenBizStopScope = "agent" | "member" | "all";
export type OpenBizAccessReason = "role" | "grid_allow" | "grid_deny" | "default_deny" | "owner_mismatch";

export interface OpenBizMemberDto {
  readonly id: string;
  readonly role: OpenBizRole;
  readonly name: string | null;
}

export interface OpenBizAgentDto {
  readonly agentId: string;
  readonly displayName: string | null;
  readonly ownerMemberId: string | null;
  readonly ownerName: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface OpenBizAccessCellDto {
  readonly memberId: string;
  readonly agentId: string;
  readonly allowed: boolean;
  readonly reason: OpenBizAccessReason;
}

export interface OpenBizLimitDto {
  readonly scope: OpenBizLimitScope;
  readonly targetId: string | null;
  readonly runsPerDay: number | null;
  readonly parallelRuns: number | null;
  readonly dailySpendUsd: number | null;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface OpenBizStopDto {
  readonly scope: OpenBizStopScope;
  readonly targetId: string | null;
  readonly reason: string;
  readonly setBy: string;
  readonly setAt: string;
}

export interface OpenBizRunDto {
  readonly runId: string;
  readonly agentId: string;
  readonly memberId: string | null;
  readonly model: string | null;
  readonly startedAt: string;
  readonly utcDay: string;
  readonly endedAt: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly costUsd: number;
  readonly priced: boolean;
}

export interface OpenBizUsageGroupDto {
  readonly key: string | null;
  readonly runs: number;
  readonly liveRuns: number;
  readonly costUsd: number;
  readonly unpricedRuns: number;
}

export interface OpenBizUsageSummaryDto {
  readonly utcDay: string;
  readonly totalRuns: number;
  readonly totalCostUsd: number;
  readonly byMember: readonly OpenBizUsageGroupDto[];
  readonly byAgent: readonly OpenBizUsageGroupDto[];
  readonly byModel: readonly OpenBizUsageGroupDto[];
}

export interface OpenBizTokenGroupDto {
  readonly key: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
}

export interface OpenBizModelPriceDto {
  readonly model: string;
  readonly inputUsdPerMtok: number;
  readonly outputUsdPerMtok: number;
  readonly cachedInputUsdPerMtok: number | null;
}

export interface OpenBizProposalDto {
  readonly id: string;
  readonly dealId: string;
  readonly field: string;
  readonly newValue: string;
  readonly reason: string;
  readonly proposedByAgent: string;
  readonly onBehalfOfMember: string;
  readonly status: string;
  readonly createdAt: string;
  readonly decidedByMember: string | null;
  readonly decidedAt: string | null;
}

export interface OpenBizAuditRowDto {
  readonly seq: number;
  readonly at: string;
  readonly actorKind: string;
  readonly agentId: string | null;
  readonly memberId: string | null;
  readonly action: string;
  readonly target: string | null;
  readonly decision: string;
  readonly detailJson: string;
  readonly prevHash: string;
  readonly hash: string;
}

export interface OpenBizSnapshotDto {
  readonly generatedAt: string;
  readonly utcDay: string;
  readonly actor: OpenBizMemberDto;
  readonly members: readonly OpenBizMemberDto[];
  readonly agents: readonly OpenBizAgentDto[];
  readonly accessGrid: readonly OpenBizAccessCellDto[];
  readonly limits: readonly OpenBizLimitDto[];
  readonly stops: readonly OpenBizStopDto[];
  readonly liveRuns: readonly OpenBizRunDto[];
  readonly spendToday: OpenBizUsageSummaryDto;
  readonly tokensToday: {
    readonly byMember: readonly OpenBizTokenGroupDto[];
    readonly byAgent: readonly OpenBizTokenGroupDto[];
    readonly byModel: readonly OpenBizTokenGroupDto[];
  };
  readonly modelPrices: readonly OpenBizModelPriceDto[];
  readonly pendingProposals: readonly OpenBizProposalDto[];
  readonly audit: readonly OpenBizAuditRowDto[];
  readonly chainOk: boolean;
  readonly chainRows: number;
  readonly chainFirstBrokenSeq: number | null;
  readonly dashboardUrl: string | null;
}

export interface OpenBizStatusDto {
  readonly available: boolean;
  readonly dashboardUrl: string | null;
}

export interface OpenBizLimitsInput {
  readonly scope: OpenBizLimitScope;
  readonly targetId: string | null;
  readonly runsPerDay: number | null;
  readonly parallelRuns: number | null;
  readonly dailySpendUsd: number | null;
}

export interface OpenBizStopInput {
  readonly scope: OpenBizStopScope;
  readonly targetId: string | null;
  readonly reason: string;
}

export interface OpenBizClearStopInput {
  readonly scope: OpenBizStopScope;
  readonly targetId: string | null;
}

export interface OpenBizAccessInput {
  readonly memberId: string;
  readonly agentId: string;
  readonly allowed: boolean;
}

export interface OpenBizOwnerInput {
  readonly agentId: string;
  readonly memberId: string | null;
}

export interface OpenBizPriceInput {
  readonly model: string;
  readonly inputUsdPerMtok: number;
  readonly outputUsdPerMtok: number;
  readonly cachedInputUsdPerMtok: number | null;
}

export interface OpenBizProposalInput {
  readonly proposalId: string;
  readonly approve: boolean;
}

const INVALID = "Invalid OpenBiz data.";
const MAX_ID = 128;
const MAX_MONEY = 1_000_000;
const MAX_COUNT = 1_000_000;

function invalid(): never {
  throw new Error(INVALID);
}

function isRecordArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function text(value: unknown, max = 4_000): string {
  if (typeof value !== "string" || value.length > max) invalid();
  return value;
}

function idText(value: unknown): string {
  if (typeof value !== "string" || value.length < 1 || value.length > MAX_ID) invalid();
  return value;
}

function nullableId(value: unknown): string | null {
  return value === null ? null : idText(value);
}

function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) invalid();
  return value;
}

function count(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > MAX_COUNT) invalid();
  return value;
}

function money(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_MONEY) invalid();
  return value;
}

function oneOf<Choices extends string>(value: unknown, choices: readonly Choices[]): Choices {
  if (typeof value !== "string" || !choices.includes(value as Choices)) invalid();
  return value as Choices;
}

function boolean(value: unknown): boolean {
  if (typeof value !== "boolean") invalid();
  return value;
}

function member(value: unknown): OpenBizMemberDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    id: idText(value.id),
    role: oneOf(value.role, ["owner", "admin", "member"]),
    name: value.name === null || typeof value.name === "string" ? value.name : invalid(),
  };
}

function agent(value: unknown): OpenBizAgentDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    agentId: idText(value.agentId),
    displayName: value.displayName === null || typeof value.displayName === "string" ? value.displayName : invalid(),
    ownerMemberId: nullableId(value.ownerMemberId),
    ownerName: value.ownerName === null || typeof value.ownerName === "string" ? value.ownerName : invalid(),
    updatedAt: text(value.updatedAt, 64),
    updatedBy: text(value.updatedBy, MAX_ID),
  };
}

function accessCell(value: unknown): OpenBizAccessCellDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    memberId: idText(value.memberId),
    agentId: idText(value.agentId),
    allowed: boolean(value.allowed),
    reason: oneOf(value.reason, ["role", "grid_allow", "grid_deny", "default_deny", "owner_mismatch"]),
  };
}

function limit(value: unknown): OpenBizLimitDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    scope: oneOf(value.scope, ["default", "agent", "member"]),
    targetId: nullableId(value.targetId),
    runsPerDay: count(value.runsPerDay),
    parallelRuns: count(value.parallelRuns),
    dailySpendUsd: money(value.dailySpendUsd),
    updatedAt: text(value.updatedAt, 64),
    updatedBy: text(value.updatedBy, MAX_ID),
  };
}

function stop(value: unknown): OpenBizStopDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    scope: oneOf(value.scope, ["agent", "member", "all"]),
    targetId: nullableId(value.targetId),
    reason: text(value.reason, 500),
    setBy: text(value.setBy, MAX_ID),
    setAt: text(value.setAt, 64),
  };
}

function run(value: unknown): OpenBizRunDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    runId: text(value.runId, 256),
    agentId: idText(value.agentId),
    memberId: nullableId(value.memberId),
    model: value.model === null || typeof value.model === "string" ? value.model : invalid(),
    startedAt: text(value.startedAt, 64),
    utcDay: text(value.utcDay, 16),
    endedAt: value.endedAt === null || typeof value.endedAt === "string" ? value.endedAt : invalid(),
    inputTokens: number(value.inputTokens),
    outputTokens: number(value.outputTokens),
    cachedInputTokens: number(value.cachedInputTokens),
    costUsd: number(value.costUsd),
    priced: boolean(value.priced),
  };
}

function usageGroup(value: unknown): OpenBizUsageGroupDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    key: value.key === null || typeof value.key === "string" ? value.key : invalid(),
    runs: number(value.runs),
    liveRuns: number(value.liveRuns),
    costUsd: number(value.costUsd),
    unpricedRuns: number(value.unpricedRuns),
  };
}

function usageSummary(value: unknown): OpenBizUsageSummaryDto {
  if (!isDynamicRecord(value)) invalid();
  if (!isRecordArray(value.byMember) || !isRecordArray(value.byAgent) || !isRecordArray(value.byModel)) invalid();
  return {
    utcDay: text(value.utcDay, 16),
    totalRuns: number(value.totalRuns),
    totalCostUsd: number(value.totalCostUsd),
    byMember: value.byMember.map(usageGroup),
    byAgent: value.byAgent.map(usageGroup),
    byModel: value.byModel.map(usageGroup),
  };
}

function tokenGroup(value: unknown): OpenBizTokenGroupDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    key: value.key === null || typeof value.key === "string" ? value.key : invalid(),
    inputTokens: number(value.inputTokens),
    outputTokens: number(value.outputTokens),
    cachedInputTokens: number(value.cachedInputTokens),
  };
}

function modelPrice(value: unknown): OpenBizModelPriceDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    model: text(value.model, 200),
    inputUsdPerMtok: money(value.inputUsdPerMtok) ?? invalid(),
    outputUsdPerMtok: money(value.outputUsdPerMtok) ?? invalid(),
    cachedInputUsdPerMtok: money(value.cachedInputUsdPerMtok),
  };
}

function proposal(value: unknown): OpenBizProposalDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    id: text(value.id, 100),
    dealId: text(value.dealId, 256),
    field: text(value.field, 256),
    newValue: text(value.newValue, 1_000),
    reason: text(value.reason, 500),
    proposedByAgent: idText(value.proposedByAgent),
    onBehalfOfMember: idText(value.onBehalfOfMember),
    status: text(value.status, 32),
    createdAt: text(value.createdAt, 64),
    decidedByMember: nullableId(value.decidedByMember),
    decidedAt: value.decidedAt === null || typeof value.decidedAt === "string" ? value.decidedAt : invalid(),
  };
}

function auditRow(value: unknown): OpenBizAuditRowDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    seq: number(value.seq),
    at: text(value.at, 64),
    actorKind: text(value.actorKind, 64),
    agentId: nullableId(value.agentId),
    memberId: nullableId(value.memberId),
    action: text(value.action, 256),
    target: value.target === null || typeof value.target === "string" ? value.target : invalid(),
    decision: text(value.decision, 32),
    detailJson: text(value.detailJson, 4_000),
    prevHash: text(value.prevHash, 128),
    hash: text(value.hash, 128),
  };
}

function rows<Value>(value: unknown, decode: (row: unknown) => Value): readonly Value[] {
  if (!isRecordArray(value)) invalid();
  return value.map(decode);
}

export function decodeOpenBizSnapshot(value: unknown): OpenBizSnapshotDto {
  if (!isDynamicRecord(value)) invalid();
  if (!isDynamicRecord(value.tokensToday)) invalid();
  return {
    generatedAt: text(value.generatedAt, 64),
    utcDay: text(value.utcDay, 16),
    actor: member(value.actor),
    members: rows(value.members, member),
    agents: rows(value.agents, agent),
    accessGrid: rows(value.accessGrid, accessCell),
    limits: rows(value.limits, limit),
    stops: rows(value.stops, stop),
    liveRuns: rows(value.liveRuns, run),
    spendToday: usageSummary(value.spendToday),
    tokensToday: {
      byMember: rows(value.tokensToday.byMember, tokenGroup),
      byAgent: rows(value.tokensToday.byAgent, tokenGroup),
      byModel: rows(value.tokensToday.byModel, tokenGroup),
    },
    modelPrices: rows(value.modelPrices, modelPrice),
    pendingProposals: rows(value.pendingProposals, proposal),
    audit: rows(value.audit, auditRow),
    chainOk: boolean(value.chainOk),
    chainRows: number(value.chainRows),
    chainFirstBrokenSeq: value.chainFirstBrokenSeq === null ? null : number(value.chainFirstBrokenSeq),
    dashboardUrl: value.dashboardUrl === null || typeof value.dashboardUrl === "string" ? value.dashboardUrl : invalid(),
  };
}

export function decodeOpenBizStatus(value: unknown): OpenBizStatusDto {
  if (!isDynamicRecord(value)) invalid();
  return {
    available: boolean(value.available),
    dashboardUrl: value.dashboardUrl === null || typeof value.dashboardUrl === "string" ? value.dashboardUrl : invalid(),
  };
}

export function decodeOpenBizProposal(value: unknown): OpenBizProposalDto {
  return proposal(value);
}

export function parseOpenBizLimitsInput(value: unknown): OpenBizLimitsInput {
  if (!isDynamicRecord(value)) invalid();
  const scope = oneOf(value.scope, ["default", "agent", "member"]);
  const targetId = nullableId(value.targetId);
  if (scope === "default" ? targetId !== null : targetId === null) invalid();
  return {
    scope,
    targetId,
    runsPerDay: count(value.runsPerDay),
    parallelRuns: count(value.parallelRuns),
    dailySpendUsd: money(value.dailySpendUsd),
  };
}

export function parseOpenBizStopInput(value: unknown): OpenBizStopInput {
  if (!isDynamicRecord(value)) invalid();
  const scope = oneOf(value.scope, ["agent", "member", "all"]);
  const targetId = nullableId(value.targetId);
  if (scope === "all" ? targetId !== null : targetId === null) invalid();
  return { scope, targetId, reason: text(value.reason, 500) };
}

export function parseOpenBizClearStopInput(value: unknown): OpenBizClearStopInput {
  if (!isDynamicRecord(value)) invalid();
  const scope = oneOf(value.scope, ["agent", "member", "all"]);
  const targetId = nullableId(value.targetId);
  if (scope === "all" ? targetId !== null : targetId === null) invalid();
  return { scope, targetId };
}

export function parseOpenBizAccessInput(value: unknown): OpenBizAccessInput {
  if (!isDynamicRecord(value)) invalid();
  return { memberId: idText(value.memberId), agentId: idText(value.agentId), allowed: boolean(value.allowed) };
}

export function parseOpenBizOwnerInput(value: unknown): OpenBizOwnerInput {
  if (!isDynamicRecord(value)) invalid();
  return { agentId: idText(value.agentId), memberId: nullableId(value.memberId) };
}

export function parseOpenBizPriceInput(value: unknown): OpenBizPriceInput {
  if (!isDynamicRecord(value)) invalid();
  const model = text(value.model, 200).trim();
  if (model === "") invalid();
  return {
    model,
    inputUsdPerMtok: money(value.inputUsdPerMtok) ?? invalid(),
    outputUsdPerMtok: money(value.outputUsdPerMtok) ?? invalid(),
    cachedInputUsdPerMtok: money(value.cachedInputUsdPerMtok),
  };
}

export function parseOpenBizProposalInput(value: unknown): OpenBizProposalInput {
  if (!isDynamicRecord(value)) invalid();
  return { proposalId: text(value.proposalId, 100), approve: boolean(value.approve) };
}
