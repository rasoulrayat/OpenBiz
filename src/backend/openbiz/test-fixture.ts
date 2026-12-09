import { seedDemoData } from "./seed";
import { createOpenBizRuntime, type OpenBizService } from "./service";

export const TEST_REP_1 = "member-rep-1";
export const TEST_REP_2 = "member-rep-2";
export const TEST_MANAGER = "member-manager";
export const TEST_AGENT_REP_1 = "agent-rep-1";
export const TEST_AGENT_REP_2 = "agent-rep-2";
export const TEST_AGENT_MANAGER = "agent-manager";

export interface TestClock {
  current: Date;
  advance(milliseconds: number): void;
}

export interface TestRuntime {
  readonly runtime: OpenBizService;
  readonly clock: TestClock;
}

export function createTestClock(start: string): TestClock {
  const clock: TestClock = {
    current: new Date(start),
    advance: (milliseconds) => {
      clock.current = new Date(clock.current.getTime() + milliseconds);
    },
  };
  return clock;
}

export function createSeededTestRuntime(databasePath = ":memory:"): TestRuntime {
  const clock = createTestClock("2026-12-09T10:00:00.000Z");
  const runtime = createOpenBizRuntime({ databasePath, now: () => clock.current });
  seedDemoData(runtime, { rep1: TEST_REP_1, rep2: TEST_REP_2, manager: TEST_MANAGER });
  runtime.policy.setAgentOwner(TEST_AGENT_REP_1, TEST_REP_1, TEST_MANAGER);
  runtime.policy.setAgentOwner(TEST_AGENT_REP_2, TEST_REP_2, TEST_MANAGER);
  runtime.policy.setAgentOwner(TEST_AGENT_MANAGER, TEST_MANAGER, TEST_MANAGER);
  runtime.policy.setAccess(TEST_REP_1, TEST_AGENT_REP_1, true, TEST_MANAGER);
  runtime.policy.setAccess(TEST_REP_2, TEST_AGENT_REP_2, true, TEST_MANAGER);
  return { runtime, clock };
}
