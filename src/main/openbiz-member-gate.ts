import type { OpenBizRole } from "../backend/openbiz/contract";
import { openBizRuntime } from "../backend/openbiz/runtime";
import { HttpError } from "./team-api/http-error";

export interface OpenBizGateMember {
  readonly id: string;
  readonly role: OpenBizRole;
}

export function requireOpenBizAgentUse(member: OpenBizGateMember, agentId: string): void {
  const decision = openBizRuntime()?.mayMemberUseAgent({ id: member.id, role: member.role }, agentId);
  if (decision && !decision.allow) throw new HttpError(403, decision.message);
}
