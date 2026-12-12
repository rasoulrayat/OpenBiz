import type { AgentUsage } from "../database/agent-usage";
import { OPENBIZ_TOOL_NAMESPACE } from "./contract";
import { openBizRuntime } from "./runtime";

export type OpenBizToolOutcome =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly message: string };

const NO_AGENT_MESSAGE = "OpenBiz could not identify the calling agent, so the call was refused.";
const NO_TOOL_MESSAGE = "This OpenBiz tool is not available.";

export function openBizToolCall(
  agentId: string | null | undefined,
  threadId: string | null,
  call: { readonly namespace: string | null; readonly tool: string; readonly arguments: unknown },
): OpenBizToolOutcome | null {
  const runtime = openBizRuntime();
  if (!runtime) return null;
  if (!agentId) {
    return call.namespace === OPENBIZ_TOOL_NAMESPACE ? { ok: false, message: NO_AGENT_MESSAGE } : null;
  }
  const request = {
    agentId,
    threadId,
    namespace: call.namespace ?? "openbot",
    tool: call.tool,
    arguments: call.arguments,
  };
  const decision = runtime.decideToolCall(request);
  if (!decision.allow) return { ok: false, message: decision.message };
  if (call.namespace !== OPENBIZ_TOOL_NAMESPACE) return null;
  const named = runtime.runNamedTool(request);
  if (!named) return { ok: false, message: NO_TOOL_MESSAGE };
  return named.ok
    ? { ok: true, value: named.result }
    : { ok: false, message: typeof named.result === "string" ? named.result : JSON.stringify(named.result) };
}

export function openBizHiddenToolName(argumentsValue: unknown): string {
  if (typeof argumentsValue !== "object" || argumentsValue === null || !("name" in argumentsValue)) return "unknown";
  const name = argumentsValue.name;
  return typeof name === "string" && name.length > 0 ? name.slice(0, 200) : "unknown";
}

export function openBizTurnHold(
  agentId: string,
  senderMemberId: string | null,
  senderAgentId: string | null = null,
): string | null {
  return openBizRuntime()?.turnHold(agentId, senderMemberId, senderAgentId) ?? null;
}

export function openBizRunStarted(
  agentId: string,
  turnId: string,
  memberId: string | null,
  model: string | null,
): void {
  openBizRuntime()?.runStarted({ runId: turnId, agentId, memberId, model, startedAt: new Date().toISOString() });
}

export interface OpenBizTurnModelUsage {
  readonly uncachedInput: number | null;
  readonly cachedInput: number | null;
  readonly cacheCreation: number | null;
  readonly output: number | null;
}

export function openBizSideUsage(usage: AgentUsage, session?: { id: string; createdAt: string }): void {
  const runtime = openBizRuntime();
  if (!runtime) return;
  const since = session?.createdAt ?? new Date().toISOString().slice(0, 10);
  for (const record of usage.openBizSideUsage(since, session?.id)) {
    const { tokens } = record;
    runtime.recordSideUsage({
      runId: `side:${record.agentId}:${record.recordId}`,
      agentId: record.agentId,
      model: record.model,
      endedAt: record.occurredAt,
      inputTokens: (tokens.uncachedInput ?? 0) + (tokens.cacheCreation ?? 0),
      cachedInputTokens: tokens.cachedInput ?? 0,
      outputTokens: tokens.output ?? 0,
      estimatedCostUsd: record.estimatedCostUsd,
    });
  }
}

export function openBizRunEnded(
  agentId: string,
  turnId: string,
  model: string | null,
  usage: readonly OpenBizTurnModelUsage[],
  estimatedCostUsd: number | null,
): void {
  const runtime = openBizRuntime();
  if (!runtime) return;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedInputTokens = 0;
  for (const entry of usage) {
    inputTokens += (entry.uncachedInput ?? 0) + (entry.cacheCreation ?? 0);
    outputTokens += entry.output ?? 0;
    cachedInputTokens += entry.cachedInput ?? 0;
  }
  runtime.runEnded({
    runId: turnId,
    agentId,
    model,
    inputTokens,
    outputTokens,
    cachedInputTokens,
    estimatedCostUsd,
    endedAt: new Date().toISOString(),
  });
}
