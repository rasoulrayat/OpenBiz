import {
  type OpenBizMemberDto,
  parseOpenBizAccessInput,
  parseOpenBizClearStopInput,
  parseOpenBizLimitsInput,
  parseOpenBizOwnerInput,
  parseOpenBizPriceInput,
  parseOpenBizProposalInput,
  parseOpenBizStopInput,
} from "@openbot/contracts/ipc";
import type { OpenBizMember } from "../../backend/openbiz/contract";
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
} from "../../backend/openbiz/dashboard-data";
import { openBizHostControls } from "../openbiz-host";
import { notifyOpenBizAccess } from "../openbiz-member-gate";
import { handler, payloadHandler } from "./define-ipc-group";

const NOT_RUNNING = "OpenBiz is not running on this computer. Start OpenBiz so its control room is available.";
const AUDIT_ROWS = 200;

function memberWithName(member: OpenBizMember): OpenBizMemberDto {
  return { id: member.id, role: member.role, name: member.name ?? null };
}

function controls() {
  const found = openBizHostControls();
  if (found === null) throw new Error(NOT_RUNNING);
  return found;
}

function requireOk(result: { readonly ok: boolean; readonly message?: string; readonly code?: string }): void {
  if (!result.ok) throw new Error(result.message ?? result.code ?? "OpenBiz refused the change.");
}

export function openBizIpcHandlers() {
  return {
    openbiz: {
      status: handler(() => {
        const found = openBizHostControls();
        return { available: found !== null, dashboardUrl: found?.dashboardUrl ?? null };
      }),
      snapshot: handler(() => {
        const host = controls();
        host.refresh();
        const actor = host.actor();
        const result = dashboardSnapshot(host.service, actor, { auditRows: AUDIT_ROWS });
        if (!result.ok) throw new Error(result.message);
        const value = result.value;
        return {
          generatedAt: value.generatedAt,
          utcDay: value.utcDay,
          actor: memberWithName(actor),
          members: value.members.map(memberWithName),
          agents: value.agents,
          accessGrid: value.accessGrid,
          limits: value.limits,
          stops: value.stops,
          liveRuns: value.liveRuns,
          spendToday: value.spendToday,
          tokensToday: dashboardTokenTotals(host.service, value.utcDay),
          modelPrices: value.modelPrices,
          pendingProposals: value.pendingProposals,
          audit: value.audit,
          chainOk: value.chain.ok,
          chainRows: value.chain.rows,
          chainFirstBrokenSeq: value.chain.ok ? null : value.chain.firstBrokenSeq,
          dashboardUrl: host.dashboardUrl,
        };
      }),
      setLimits: payloadHandler(parseOpenBizLimitsInput, (input) => {
        const host = controls();
        host.refresh();
        const result = dashboardSetLimits(host.service, host.actor(), input.scope, input.targetId, {
          runsPerDay: input.runsPerDay,
          parallelRuns: input.parallelRuns,
          dailySpendUsd: input.dailySpendUsd,
        });
        requireOk(result);
        host.policyChanged();
      }),
      setStop: payloadHandler(parseOpenBizStopInput, async (input) => {
        const host = controls();
        host.refresh();
        const reason = input.reason.trim() || "Stopped from OpenBiz Settings";
        const result = dashboardSetStop(host.service, host.actor(), input.scope, input.targetId, reason);
        requireOk(result);
        await host.stopSet(input.scope, input.targetId);
      }),
      clearStop: payloadHandler(parseOpenBizClearStopInput, (input) => {
        const host = controls();
        host.refresh();
        const result = dashboardClearStop(host.service, host.actor(), input.scope, input.targetId);
        requireOk(result);
        host.policyChanged();
      }),
      setAccess: payloadHandler(parseOpenBizAccessInput, (input) => {
        const host = controls();
        host.refresh();
        const result = dashboardSetAccess(host.service, host.actor(), input.memberId, input.agentId, input.allowed);
        requireOk(result);
        notifyOpenBizAccess();
        host.policyChanged();
      }),
      setOwner: payloadHandler(parseOpenBizOwnerInput, (input) => {
        const host = controls();
        host.refresh();
        const result = dashboardSetAgentOwner(host.service, host.actor(), input.agentId, input.memberId);
        requireOk(result);
        notifyOpenBizAccess();
        host.policyChanged();
      }),
      setPrice: payloadHandler(parseOpenBizPriceInput, (input) => {
        const host = controls();
        host.refresh();
        const result = dashboardSetModelPrice(host.service, host.actor(), input);
        requireOk(result);
        host.policyChanged();
      }),
      decideProposal: payloadHandler(parseOpenBizProposalInput, (input) => {
        const host = controls();
        host.refresh();
        const result = dashboardDecideProposal(host.service, host.actor(), input.proposalId, input.approve);
        if (!result.ok) throw new Error(result.error.message);
        return result.proposal;
      }),
    },
  };
}
