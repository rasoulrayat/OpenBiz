import { afterEach, describe, expect, it } from "vitest";
import type { OpenBizService } from "./service";
import { createSeededTestRuntime, TEST_AGENT_REP_1, TEST_AGENT_REP_2, TEST_MANAGER, TEST_REP_1 } from "./test-fixture";

const opened: OpenBizService[] = [];

afterEach(() => {
  for (const runtime of opened.splice(0)) runtime.close();
});

describe("openbiz usage ledger", () => {
  it("prices runs from the model price table, prefers an estimate, and flags unknown models", () => {
    const { runtime, clock } = createSeededTestRuntime();
    opened.push(runtime);
    runtime.usage.setModelPrice(
      { model: "test-model-a", inputUsdPerMtok: 3, outputUsdPerMtok: 15, cachedInputUsdPerMtok: 0.3 },
      TEST_MANAGER,
    );
    const at = clock.current.toISOString();
    runtime.runStarted({
      runId: "r-1",
      agentId: TEST_AGENT_REP_1,
      memberId: null,
      model: "test-model-a",
      startedAt: at,
    });
    runtime.runStarted({
      runId: "r-2",
      agentId: TEST_AGENT_REP_2,
      memberId: null,
      model: "test-model-b",
      startedAt: at,
    });
    runtime.runStarted({
      runId: "r-3",
      agentId: TEST_AGENT_REP_1,
      memberId: null,
      model: "test-model-b",
      startedAt: at,
    });
    runtime.runStarted({
      runId: "r-4",
      agentId: TEST_AGENT_REP_1,
      memberId: null,
      model: "test-model-a",
      startedAt: at,
    });
    expect(runtime.usage.liveRuns().map((run) => run.runId)).toEqual(["r-1", "r-2", "r-3", "r-4"]);
    const ended = { inputTokens: 1_000_000, outputTokens: 100_000, cachedInputTokens: 2_000_000, endedAt: at };
    runtime.runEnded({
      ...ended,
      runId: "r-1",
      agentId: TEST_AGENT_REP_1,
      model: "test-model-a",
      estimatedCostUsd: null,
    });
    runtime.runEnded({
      ...ended,
      runId: "r-2",
      agentId: TEST_AGENT_REP_2,
      model: "test-model-b",
      estimatedCostUsd: null,
    });
    runtime.runEnded({
      ...ended,
      runId: "r-3",
      agentId: TEST_AGENT_REP_1,
      model: "test-model-b",
      estimatedCostUsd: 0.5,
    });
    expect(runtime.usage.run("r-1")).toMatchObject({ priced: true, memberId: TEST_REP_1 });
    expect(runtime.usage.run("r-1")?.costUsd).toBeCloseTo(5.1);
    expect(runtime.usage.run("r-2")).toMatchObject({ costUsd: 0, priced: false });
    expect(runtime.usage.run("r-3")).toMatchObject({ costUsd: 0.5, priced: true });
    expect(runtime.usage.liveRuns().map((run) => run.runId)).toEqual(["r-4"]);
    const summary = runtime.usage.summary({ utcDay: "2026-12-09" });
    expect(summary.totalRuns).toBe(4);
    expect(summary.totalCostUsd).toBeCloseTo(5.6);
    expect(summary.byAgent.find((group) => group.key === TEST_AGENT_REP_1)).toMatchObject({ runs: 3, liveRuns: 1 });
    expect(summary.byModel.find((group) => group.key === "test-model-b")).toMatchObject({ runs: 2, unpricedRuns: 1 });
    expect(summary.byMember.find((group) => group.key === TEST_REP_1)?.costUsd).toBeCloseTo(5.6);
    expect(runtime.usage.summary({ utcDay: "2026-12-10" }).totalRuns).toBe(0);
  });
});
