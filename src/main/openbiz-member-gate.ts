import type { OpenBizRole } from "../backend/openbiz/contract";
import { openBizRuntime } from "../backend/openbiz/runtime";
import { HttpError } from "./team-api/http-error";

const accessListeners = new Set<() => void>();

export function watchOpenBizAccess(listener: () => void): () => void {
  accessListeners.add(listener);
  return () => accessListeners.delete(listener);
}

export function notifyOpenBizAccess(): void {
  for (const listener of accessListeners) listener();
}

export function openBizVisibleAgents(member: OpenBizGateMember): ReadonlySet<string> | undefined {
  return member.role === "member" ? openBizRuntime()?.visibleAgentIds(member.id) : undefined;
}

export interface OpenBizGateMember {
  readonly id: string;
  readonly role: OpenBizRole;
}

export function requireOpenBizAgentUse(member: OpenBizGateMember, agentId: string): void {
  const decision = openBizRuntime()?.mayMemberUseAgent({ id: member.id, role: member.role }, agentId);
  if (decision && !decision.allow) throw new HttpError(403, decision.message);
}
