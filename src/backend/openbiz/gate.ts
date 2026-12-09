import type { AuditLog } from "./audit";
import { OPENBIZ_TOOL_NAMESPACE, type OpenBizDecision, type OpenBizToolCall } from "./contract";
import { firstDenyRule, OWNED_AGENT_DENY_RULES } from "./gate-rules";
import { OPENBIZ_MESSAGES } from "./messages";
import type { OpenBizPolicy } from "./policy";
import { isOpenBizSalesTool } from "./sales";

export const ARGUMENT_PREVIEW_MAX_CHARS = 500;
const ARGUMENT_STRING_MAX_CHARS = 200;
const REDACTED = "[redacted]";
const SECRET_KEY_PATTERN =
  /(token|secret|password|passwd|passphrase|api[_-]?key|authorization|cookie|credential|private[_-]?key|session)/i;
const SECRET_VALUE_PATTERN =
  /(sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|xox[abprs]-[A-Za-z0-9-]{8,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|Bearer\s+[A-Za-z0-9._~+/=-]{8,}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})/g;

function redactString(value: string): string {
  const redacted = value.replace(SECRET_VALUE_PATTERN, REDACTED);
  return redacted.length > ARGUMENT_STRING_MAX_CHARS ? `${redacted.slice(0, ARGUMENT_STRING_MAX_CHARS)}...` : redacted;
}

export function argumentPreview(rawArguments: unknown): string {
  let serialized: string | undefined;
  try {
    serialized = JSON.stringify(rawArguments, (key, value: unknown) => {
      if (key !== "" && SECRET_KEY_PATTERN.test(key)) return REDACTED;
      if (typeof value === "string") return redactString(value);
      if (typeof value === "bigint") return value.toString();
      return value;
    });
  } catch {
    return "[unserializable]";
  }
  if (serialized === undefined) return "";
  return serialized.length > ARGUMENT_PREVIEW_MAX_CHARS
    ? `${serialized.slice(0, ARGUMENT_PREVIEW_MAX_CHARS)}...`
    : serialized;
}

export interface ToolGateOptions {
  readonly audit: AuditLog;
  readonly policy: OpenBizPolicy;
}

export interface ToolGateVerdict {
  readonly decision: OpenBizDecision;
  readonly auditSeq: number;
}

export class ToolGate {
  readonly #options: ToolGateOptions;

  constructor(options: ToolGateOptions) {
    this.#options = options;
  }

  #evaluate(call: OpenBizToolCall, ownerId: string | null): OpenBizDecision {
    const stop = this.#options.policy.stopFor(call.agentId, null);
    if (stop !== null) return { allow: false, code: "openbiz.stopped", message: OPENBIZ_MESSAGES.stopped };
    if (call.namespace === OPENBIZ_TOOL_NAMESPACE) {
      return isOpenBizSalesTool(call.tool)
        ? { allow: true }
        : { allow: false, code: "openbiz.unknown_tool", message: OPENBIZ_MESSAGES.unknownOpenBizTool };
    }
    if (ownerId === null) return { allow: true };
    const rule = firstDenyRule(OWNED_AGENT_DENY_RULES, call.namespace, call.tool);
    return rule === null ? { allow: true } : { allow: false, code: rule.code, message: rule.message };
  }

  decide(call: OpenBizToolCall): ToolGateVerdict {
    const ownerId = this.#options.policy.ownerOf(call.agentId);
    const decision = this.#evaluate(call, ownerId);
    const row = this.#options.audit.append({
      actorKind: "agent",
      agentId: call.agentId,
      memberId: ownerId,
      action: "gate.tool_call",
      target: `${call.namespace}.${call.tool}`,
      decision: decision.allow ? "allow" : "deny",
      detail: {
        threadId: call.threadId,
        code: decision.allow ? null : decision.code,
        arguments: argumentPreview(call.arguments),
      },
    });
    return { decision, auditSeq: row.seq };
  }
}
