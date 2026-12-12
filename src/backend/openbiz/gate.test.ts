import { afterEach, describe, expect, it } from "vitest";
import type { OpenBizMember, OpenBizToolCall } from "./contract";
import { dashboardSetAccess, dashboardSetStop, dashboardSnapshot } from "./dashboard-data";
import { ARGUMENT_PREVIEW_MAX_CHARS, argumentPreview } from "./gate";
import type { OpenBizService } from "./service";
import { createSeededTestRuntime, TEST_AGENT_REP_1, TEST_MANAGER, TEST_REP_1 } from "./test-fixture";

const opened: OpenBizService[] = [];

afterEach(() => {
  for (const runtime of opened.splice(0)) runtime.close();
});

function seeded(): OpenBizService {
  const { runtime } = createSeededTestRuntime();
  opened.push(runtime);
  return runtime;
}

function call(agentId: string, namespace: string, tool: string, args: unknown = {}): OpenBizToolCall {
  return { agentId, threadId: "thread-1", namespace, tool, arguments: args };
}

describe("openbiz tool gate", () => {
  it("denies risky tools for owned agents and allows them for agents without an owner", () => {
    const runtime = seeded();
    const denied: [string, string, string][] = [
      ["openbot", "update_profile", "openbiz.profile_edit_denied"],
      ["gmail", "send_email", "openbiz.outbound_send_denied"],
      ["telegram", "send_message", "openbiz.outbound_send_denied"],
      ["slack", "post_message", "openbiz.outbound_send_denied"],
      ["openbot", "data_query", "openbiz.raw_data_denied"],
      ["openbot", "data_execute", "openbiz.raw_data_denied"],
      ["crm", "delete_deal", "openbiz.destructive_denied"],
    ];
    for (const [namespace, tool, code] of denied) {
      expect(runtime.decideToolCall(call(TEST_AGENT_REP_1, namespace, tool))).toMatchObject({ allow: false, code });
      expect(runtime.decideToolCall(call("agent-unbound", namespace, tool))).toEqual({ allow: true });
    }
    expect(runtime.decideToolCall(call(TEST_AGENT_REP_1, "openbot", "remember"))).toEqual({ allow: true });
  });

  it("allows known openbiz tools and denies unknown ones for every agent", () => {
    const runtime = seeded();
    expect(runtime.decideToolCall(call(TEST_AGENT_REP_1, "openbiz", "list_deals"))).toEqual({ allow: true });
    expect(runtime.decideToolCall(call("agent-unbound", "openbiz", "delete_deal"))).toMatchObject({
      allow: false,
      code: "openbiz.unknown_tool",
    });
    expect(runtime.runNamedTool(call(TEST_AGENT_REP_1, "openbot", "list_deals"))).toBeNull();
    expect(runtime.runNamedTool(call(TEST_AGENT_REP_1, "openbiz", "list_deals"))).toMatchObject({
      handled: true,
      ok: true,
    });
  });

  it("audits every decision with a redacted, bounded argument preview", () => {
    const runtime = seeded();
    const verdict = runtime.decideToolCallWithEvidence(
      call(TEST_AGENT_REP_1, "gmail", "send_email", {
        to: "buyer@example.invalid",
        apiKey: "test-placeholder-value",
        body: `Use sk-testplaceholder000000 now ${"y".repeat(2000)}`,
      }),
    );
    runtime.decideToolCall(call(TEST_AGENT_REP_1, "openbiz", "list_deals"));
    const [allowRow, denyRow] = runtime.audit.list({ filter: { action: "gate.tool_call" }, limit: 2 });
    expect(allowRow).toMatchObject({ decision: "allow", target: "openbiz.list_deals", memberId: TEST_REP_1 });
    expect(denyRow).toMatchObject({ seq: verdict.auditSeq, decision: "deny", target: "gmail.send_email" });
    const preview = argumentPreview({ apiKey: "test-placeholder-value", body: "sk-testplaceholder000000" });
    expect(preview).toBe('{"apiKey":"[redacted]","body":"[redacted]"}');
    expect(denyRow?.detailJson).not.toContain("test-placeholder-value");
    expect(denyRow?.detailJson).not.toContain("sk-testplaceholder");
    expect(argumentPreview({ items: Array.from({ length: 200 }, () => "z".repeat(50)) }).length).toBeLessThanOrEqual(
      ARGUMENT_PREVIEW_MAX_CHARS + 3,
    );
  });
});

describe("openbiz dashboard data", () => {
  it("refuses admin actions for role member and audits admin changes", () => {
    const runtime = seeded();
    const rep: OpenBizMember = { id: TEST_REP_1, role: "member" };
    const manager: OpenBizMember = { id: TEST_MANAGER, role: "admin" };
    expect(dashboardSnapshot(runtime, rep)).toMatchObject({ ok: false, code: "openbiz.admin_only" });
    expect(dashboardSetStop(runtime, rep, "all", null, "x")).toMatchObject({ ok: false });
    expect(runtime.policy.listStops()).toEqual([]);
    expect(runtime.audit.list({ filter: { action: "dashboard.refused" } })).toHaveLength(2);
    expect(dashboardSetAccess(runtime, manager, TEST_REP_1, "agent-rep-2", true)).toMatchObject({
      ok: false,
      code: "openbiz.owner_mismatch",
    });
    // A grant saved before the ownership check must not open another rep's data.
    runtime.policy.setAccess(TEST_REP_1, "agent-rep-2", true, TEST_MANAGER);
    expect(runtime.mayMemberUseAgent(rep, "agent-rep-2").allow).toBe(false);
    expect(runtime.turnHold("agent-rep-2", TEST_REP_1)).toBe("openbiz-no-access");
    expect(dashboardSetAccess(runtime, manager, TEST_REP_1, TEST_AGENT_REP_1, true)).toEqual({ ok: true, value: null });
    const snapshot = dashboardSnapshot(runtime, manager, { auditRows: 5 });
    if (!snapshot.ok) throw new Error("expected a snapshot");
    expect(snapshot.value.members).toHaveLength(3);
    expect(snapshot.value.agents.find((agent) => agent.agentId === TEST_AGENT_REP_1)?.ownerName).toBe("Test Rep One");
    expect(snapshot.value.accessGrid).toContainEqual({
      memberId: TEST_REP_1,
      agentId: "agent-rep-2",
      allowed: false,
      reason: "owner_mismatch",
    });
    expect(snapshot.value.accessGrid).toContainEqual({
      memberId: "member-rep-2",
      agentId: "agent-manager",
      allowed: false,
      reason: "owner_mismatch",
    });
    expect(snapshot.value.audit).toHaveLength(5);
    expect(snapshot.value.chain.ok).toBe(true);
  });
});
