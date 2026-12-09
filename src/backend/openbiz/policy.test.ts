import { afterEach, describe, expect, it } from "vitest";
import { OPENBIZ_HOLD_LIMIT, OPENBIZ_HOLD_STOPPED } from "./contract";
import { OPENBIZ_HOLD_NO_ACCESS, type OpenBizService } from "./service";
import {
  createSeededTestRuntime,
  TEST_AGENT_MANAGER,
  TEST_AGENT_REP_1,
  TEST_AGENT_REP_2,
  TEST_MANAGER,
  TEST_REP_1,
  TEST_REP_2,
  type TestRuntime,
} from "./test-fixture";

const opened: OpenBizService[] = [];

afterEach(() => {
  for (const runtime of opened.splice(0)) runtime.close();
});

function seeded(): TestRuntime {
  const test = createSeededTestRuntime();
  opened.push(test.runtime);
  return test;
}

function startRun(test: TestRuntime, runId: string, agentId: string): void {
  test.runtime.runStarted({
    runId,
    agentId,
    memberId: null,
    model: "test-model",
    startedAt: test.clock.current.toISOString(),
  });
}

function endRun(test: TestRuntime, runId: string, agentId: string, estimatedCostUsd: number | null): void {
  test.runtime.runEnded({
    runId,
    agentId,
    model: "test-model",
    inputTokens: 10,
    outputTokens: 10,
    cachedInputTokens: 0,
    estimatedCostUsd,
    endedAt: test.clock.current.toISOString(),
  });
}

describe("openbiz access grid", () => {
  it("denies role member by default and always allows owner and admin", () => {
    const { runtime } = seeded();
    expect(runtime.mayMemberUseAgent({ id: TEST_REP_1, role: "member" }, TEST_AGENT_REP_2)).toMatchObject({
      allow: false,
      code: "openbiz.no_access",
    });
    expect(runtime.mayMemberUseAgent({ id: TEST_REP_1, role: "member" }, TEST_AGENT_REP_1)).toEqual({ allow: true });
    expect(runtime.mayMemberUseAgent({ id: TEST_MANAGER, role: "admin" }, TEST_AGENT_REP_2)).toEqual({ allow: true });
    expect(runtime.mayMemberUseAgent({ id: "member-boss", role: "owner" }, "agent-any")).toEqual({ allow: true });
    runtime.policy.setAccess(TEST_REP_1, TEST_AGENT_REP_1, false, TEST_MANAGER);
    expect(runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBe(OPENBIZ_HOLD_NO_ACCESS);
    expect(runtime.turnHold(TEST_AGENT_REP_2, TEST_REP_1)).toBe(OPENBIZ_HOLD_NO_ACCESS);
    expect(runtime.turnHold(TEST_AGENT_REP_2, "member-unknown")).toBe(OPENBIZ_HOLD_NO_ACCESS);
    expect(runtime.turnHold(TEST_AGENT_REP_2, TEST_REP_2)).toBeNull();
    expect(runtime.turnHold(TEST_AGENT_REP_2, null)).toBeNull();
  });

  it("holds a message that another owner's agent sends to an owned agent", () => {
    const { runtime } = seeded();
    expect(runtime.turnHold(TEST_AGENT_REP_2, null, TEST_AGENT_REP_1)).toBe(OPENBIZ_HOLD_NO_ACCESS);
    expect(runtime.turnHold(TEST_AGENT_REP_2, null, "agent-without-owner")).toBe(OPENBIZ_HOLD_NO_ACCESS);
    expect(runtime.turnHold(TEST_AGENT_REP_2, null, TEST_AGENT_REP_2)).toBeNull();
    expect(runtime.turnHold(TEST_AGENT_REP_2, null, TEST_AGENT_MANAGER)).toBeNull();
  });

  it("writes one hold audit row per agent and reason each minute", () => {
    const test = seeded();
    const holds = () => test.runtime.audit.list({ filter: { action: "turn.hold" } }).length;
    test.runtime.turnHold(TEST_AGENT_REP_2, TEST_REP_1);
    test.runtime.turnHold(TEST_AGENT_REP_2, TEST_REP_1);
    expect(holds()).toBe(1);
    test.clock.advance(61_000);
    test.runtime.turnHold(TEST_AGENT_REP_2, TEST_REP_1);
    expect(holds()).toBe(2);
  });
});

describe("openbiz stop switch", () => {
  it("stops one agent, one member's agents, or all agents", () => {
    const { runtime } = seeded();
    runtime.policy.setStop("agent", TEST_AGENT_REP_1, TEST_MANAGER, "test");
    expect(runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBe(OPENBIZ_HOLD_STOPPED);
    expect(runtime.turnHold(TEST_AGENT_REP_2, TEST_REP_2)).toBeNull();
    runtime.policy.clearStop("agent", TEST_AGENT_REP_1, TEST_MANAGER);
    expect(runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();

    runtime.policy.setStop("member", TEST_REP_2, TEST_MANAGER, "test");
    expect(runtime.turnHold(TEST_AGENT_REP_2, null)).toBe(OPENBIZ_HOLD_STOPPED);
    expect(runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();
    runtime.policy.clearStop("member", TEST_REP_2, TEST_MANAGER);

    runtime.policy.setStop("all", null, TEST_MANAGER, "incident");
    expect(runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBe(OPENBIZ_HOLD_STOPPED);
    expect(runtime.turnHold("agent-unbound", null)).toBe(OPENBIZ_HOLD_STOPPED);
    expect(
      runtime.decideToolCall({
        agentId: "agent-unbound",
        threadId: null,
        namespace: "openbiz",
        tool: "list_deals",
        arguments: {},
      }),
    ).toMatchObject({ allow: false, code: "openbiz.stopped" });
    runtime.policy.clearStop("all", null, TEST_MANAGER);
    expect(runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();
  });
});

describe("openbiz limits", () => {
  it("holds when runs per day reach the cap and warns once at 80 percent", () => {
    const test = seeded();
    test.runtime.policy.setLimits(
      "agent",
      TEST_AGENT_REP_1,
      { runsPerDay: 5, parallelRuns: null, dailySpendUsd: null },
      TEST_MANAGER,
    );
    for (let run = 1; run <= 4; run += 1) {
      startRun(test, `run-${run}`, TEST_AGENT_REP_1);
      endRun(test, `run-${run}`, TEST_AGENT_REP_1, 0);
    }
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();
    expect(test.runtime.policy.listWarnings()).toHaveLength(1);
    expect(test.runtime.policy.listWarnings()[0]).toMatchObject({ scope: "agent", cap: "runsPerDay", capValue: 5 });
    expect(test.runtime.audit.list({ filter: { action: "limit.warning" } })).toHaveLength(1);
    startRun(test, "run-5", TEST_AGENT_REP_1);
    endRun(test, "run-5", TEST_AGENT_REP_1, 0);
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBe(OPENBIZ_HOLD_LIMIT);
    expect(test.runtime.policy.checkLimits(TEST_AGENT_REP_1, TEST_REP_1, test.clock.current)).toMatchObject({
      cap: "runsPerDay",
      limit: 5,
      used: 5,
    });
    expect(test.runtime.audit.list({ filter: { action: "limit.warning" } })).toHaveLength(1);
    test.clock.advance(24 * 60 * 60 * 1000);
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();
  });

  it("holds while parallel runs are at the cap", () => {
    const test = seeded();
    test.runtime.policy.setLimits(
      "member",
      TEST_REP_1,
      { runsPerDay: null, parallelRuns: 1, dailySpendUsd: null },
      TEST_MANAGER,
    );
    startRun(test, "live-1", TEST_AGENT_REP_1);
    expect(test.runtime.usage.liveRuns().map((run) => run.memberId)).toEqual([TEST_REP_1]);
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBe(OPENBIZ_HOLD_LIMIT);
    endRun(test, "live-1", TEST_AGENT_REP_1, 0);
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();
  });

  it("holds when daily spend reaches the cap, with the global default as fallback", () => {
    const test = seeded();
    test.runtime.policy.setLimits(
      "default",
      null,
      { runsPerDay: null, parallelRuns: null, dailySpendUsd: 1 },
      TEST_MANAGER,
    );
    test.runtime.policy.setLimits(
      "agent",
      TEST_AGENT_REP_2,
      { runsPerDay: null, parallelRuns: null, dailySpendUsd: null },
      TEST_MANAGER,
    );
    test.runtime.policy.setLimits(
      "member",
      TEST_REP_2,
      { runsPerDay: null, parallelRuns: null, dailySpendUsd: null },
      TEST_MANAGER,
    );
    startRun(test, "spend-1", TEST_AGENT_REP_1);
    endRun(test, "spend-1", TEST_AGENT_REP_1, 0.85);
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBeNull();
    expect(
      test.runtime.policy
        .listWarnings()
        .map((warning) => `${warning.scope}:${warning.cap}`)
        .sort(),
    ).toEqual(["agent:dailySpendUsd", "member:dailySpendUsd"]);
    startRun(test, "spend-2", TEST_AGENT_REP_1);
    endRun(test, "spend-2", TEST_AGENT_REP_1, 0.2);
    expect(test.runtime.turnHold(TEST_AGENT_REP_1, TEST_REP_1)).toBe(OPENBIZ_HOLD_LIMIT);
    startRun(test, "spend-3", TEST_AGENT_REP_2);
    endRun(test, "spend-3", TEST_AGENT_REP_2, 5);
    expect(test.runtime.turnHold(TEST_AGENT_REP_2, TEST_REP_2)).toBeNull();
    expect(test.runtime.policy.listWarnings()).toHaveLength(2);
  });
});
