import { type AuditJson, AuditLog } from "./audit";
import {
  OPENBIZ_HOLD_LIMIT,
  OPENBIZ_HOLD_STOPPED,
  OPENBIZ_TOOL_NAMESPACE,
  type OpenBizDecision,
  type OpenBizMember,
  type OpenBizNamedToolResult,
  type OpenBizRunEnd,
  type OpenBizRunStart,
  type OpenBizRuntime,
  type OpenBizToolCall,
} from "./contract";
import { ToolGate, type ToolGateVerdict } from "./gate";
import { OPENBIZ_MESSAGES } from "./messages";
import { OpenBizPolicy } from "./policy";
import { SalesDesk } from "./sales";
import { type OpenBizStore, openOpenBizStore } from "./store";
import { UsageLedger } from "./usage";

export const OPENBIZ_HOLD_NO_ACCESS = "openbiz-no-access";
export const REPEATED_DENIAL_AUDIT_INTERVAL_MS = 60_000;

export type OpenBizHold = typeof OPENBIZ_HOLD_STOPPED | typeof OPENBIZ_HOLD_LIMIT | typeof OPENBIZ_HOLD_NO_ACCESS;

export interface OpenBizRuntimeOptions {
  readonly databasePath: string;
  readonly now?: () => Date;
}

export interface OpenBizService extends OpenBizRuntime {
  readonly store: OpenBizStore;
  readonly audit: AuditLog;
  readonly policy: OpenBizPolicy;
  readonly usage: UsageLedger;
  readonly sales: SalesDesk;
  readonly gate: ToolGate;
  readonly now: () => Date;
  decideToolCallWithEvidence(call: OpenBizToolCall): ToolGateVerdict;
  turnHold(agentId: string, senderMemberId: string | null, senderAgentId?: string | null): OpenBizHold | null;
  close(): void;
}

export function createOpenBizRuntime(options: OpenBizRuntimeOptions): OpenBizService {
  const now = options.now ?? (() => new Date());
  const store = openOpenBizStore(options.databasePath);
  const audit = new AuditLog({ db: store.db, now });
  const usage = new UsageLedger({ db: store.db, audit, now });
  const policy = new OpenBizPolicy({ db: store.db, audit, usage, now });
  const sales = new SalesDesk({ db: store.db, audit, policy, now });
  const gate = new ToolGate({ audit, policy });
  const lastDenialAudit = new Map<string, number>();

  const auditRepeatedDenial = (
    agentId: string,
    memberId: string | null,
    action: string,
    reason: string,
    detail: AuditJson,
  ): void => {
    const key = `${agentId}|${memberId ?? ""}|${action}|${reason}`;
    const at = now().getTime();
    const previous = lastDenialAudit.get(key);
    if (previous !== undefined && at - previous < REPEATED_DENIAL_AUDIT_INTERVAL_MS) return;
    lastDenialAudit.set(key, at);
    audit.append({ actorKind: "system", agentId, memberId, action, target: agentId, decision: "deny", detail });
  };

  const resolveHold = (
    agentId: string,
    senderMemberId: string | null,
    senderAgentId: string | null = null,
  ): OpenBizHold | null => {
    const stop = policy.stopFor(agentId, senderMemberId);
    if (stop !== null) {
      auditRepeatedDenial(agentId, senderMemberId, "turn.hold", OPENBIZ_HOLD_STOPPED, {
        hold: OPENBIZ_HOLD_STOPPED,
        stopScope: stop.scope,
        stopTarget: stop.targetId,
      });
      return OPENBIZ_HOLD_STOPPED;
    }
    if (senderMemberId !== null) {
      const sender = policy.member(senderMemberId);
      const access = sender === null ? null : policy.mayMemberUseAgent(sender, agentId);
      if (access === null || !access.allow) {
        auditRepeatedDenial(agentId, senderMemberId, "turn.hold", OPENBIZ_HOLD_NO_ACCESS, {
          hold: OPENBIZ_HOLD_NO_ACCESS,
          knownMember: sender !== null,
        });
        return OPENBIZ_HOLD_NO_ACCESS;
      }
    }
    if (senderAgentId !== null && senderAgentId !== agentId && policy.ownerOf(agentId) !== null) {
      const senderOwnerId = policy.ownerOf(senderAgentId);
      const senderOwner = senderOwnerId === null ? null : policy.member(senderOwnerId);
      if (senderOwner === null || !policy.mayMemberUseAgent(senderOwner, agentId).allow) {
        auditRepeatedDenial(agentId, senderOwnerId, "turn.hold", OPENBIZ_HOLD_NO_ACCESS, {
          hold: OPENBIZ_HOLD_NO_ACCESS,
          senderAgentId,
        });
        return OPENBIZ_HOLD_NO_ACCESS;
      }
    }
    const breach = policy.checkLimits(agentId, senderMemberId ?? policy.ownerOf(agentId), now());
    if (breach !== null) {
      auditRepeatedDenial(agentId, senderMemberId, "turn.hold", OPENBIZ_HOLD_LIMIT, {
        hold: OPENBIZ_HOLD_LIMIT,
        scope: breach.scope,
        targetId: breach.targetId,
        cap: breach.cap,
        limit: breach.limit,
        used: breach.used,
      });
      return OPENBIZ_HOLD_LIMIT;
    }
    return null;
  };

  const ownerOf = (agentId: string): string | null => policy.ownerOf(agentId);

  const decideToolCallWithEvidence = (call: OpenBizToolCall): ToolGateVerdict => gate.decide(call);

  const decideToolCall = (call: OpenBizToolCall): OpenBizDecision => gate.decide(call).decision;

  const runNamedTool = (call: OpenBizToolCall): OpenBizNamedToolResult | null => {
    if (call.namespace !== OPENBIZ_TOOL_NAMESPACE) return null;
    if (policy.stopFor(call.agentId, null) !== null) {
      return {
        handled: true,
        ok: false,
        result: { error: { code: "openbiz.stopped", message: OPENBIZ_MESSAGES.stopped } },
      };
    }
    const outcome = sales.runAction(call.agentId, call.tool, call.arguments);
    return outcome.ok
      ? { handled: true, ok: true, result: outcome.data }
      : { handled: true, ok: false, result: { error: outcome.error } };
  };

  const mayMemberUseAgent = (member: OpenBizMember, agentId: string): OpenBizDecision => {
    const decision = policy.mayMemberUseAgent(member, agentId);
    if (!decision.allow) {
      auditRepeatedDenial(agentId, member.id, "access.denied", decision.code, { role: member.role });
    }
    return decision;
  };

  const runStarted = (run: OpenBizRunStart): void => {
    const memberId = run.memberId ?? policy.ownerOf(run.agentId);
    usage.runStarted({ ...run, memberId });
    policy.checkLimits(run.agentId, memberId, now());
  };

  const runEnded = (run: OpenBizRunEnd): void => {
    usage.runEnded(run);
    const stored = usage.run(run.runId);
    policy.checkLimits(run.agentId, stored?.memberId ?? policy.ownerOf(run.agentId), now());
  };

  return {
    store,
    visibleAgentIds: (memberId) => policy.visibleAgentIds(memberId),
    recordSideUsage: (run) => {
      const memberId = policy.ownerOf(run.agentId);
      if (usage.recordSideUsage(run, memberId)) policy.checkLimits(run.agentId, memberId, now());
    },
    audit,
    policy,
    usage,
    sales,
    gate,
    now,
    ownerOf,
    decideToolCall,
    decideToolCallWithEvidence,
    runNamedTool,
    turnHold: resolveHold,
    mayMemberUseAgent,
    runStarted,
    runEnded,
    close: () => store.close(),
  };
}
