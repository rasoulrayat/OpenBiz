export type OpenBizRole = "owner" | "admin" | "member";

export interface OpenBizMember {
  readonly id: string;
  readonly role: OpenBizRole;
  readonly name?: string;
}

export interface OpenBizActor {
  readonly agentId: string;
  readonly member: OpenBizMember | null;
}

export type OpenBizDecision =
  | { readonly allow: true }
  | { readonly allow: false; readonly code: string; readonly message: string };

export interface OpenBizToolCall {
  readonly agentId: string;
  readonly threadId: string | null;
  readonly namespace: string;
  readonly tool: string;
  readonly arguments: unknown;
}

export interface OpenBizNamedToolResult {
  readonly handled: true;
  readonly ok: boolean;
  readonly result: unknown;
}

export interface OpenBizRunStart {
  readonly runId: string;
  readonly agentId: string;
  readonly memberId: string | null;
  readonly model: string | null;
  readonly startedAt: string;
}

export interface OpenBizRunEnd {
  readonly runId: string;
  readonly agentId: string;
  readonly model: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly estimatedCostUsd: number | null;
  readonly endedAt: string;
}

export interface OpenBizRuntime {
  recordSideUsage(run: OpenBizRunEnd): void;
  visibleAgentIds(memberId: string): ReadonlySet<string>;
  ownerOf(agentId: string): string | null;
  decideToolCall(call: OpenBizToolCall): OpenBizDecision;
  runNamedTool(call: OpenBizToolCall): OpenBizNamedToolResult | null;
  turnHold(agentId: string, senderMemberId: string | null, senderAgentId?: string | null): string | null;
  mayMemberUseAgent(member: OpenBizMember, agentId: string): OpenBizDecision;
  runStarted(run: OpenBizRunStart): void;
  runEnded(run: OpenBizRunEnd): void;
}

export const OPENBIZ_TOOL_NAMESPACE = "openbiz";

export const OPENBIZ_HOLD_STOPPED = "openbiz-stopped";
export const OPENBIZ_HOLD_LIMIT = "openbiz-limit";
