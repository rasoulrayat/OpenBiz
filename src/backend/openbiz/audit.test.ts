import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createOpenBizRuntime, type OpenBizService } from "./service";
import { createTestClock } from "./test-fixture";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function fileRuntime(): { readonly runtime: OpenBizService; readonly databasePath: string } {
  const directory = mkdtempSync(join(tmpdir(), "openbiz-audit-"));
  const databasePath = join(directory, "openbiz.db");
  const clock = createTestClock("2026-12-09T10:00:00.000Z");
  const runtime = createOpenBizRuntime({ databasePath, now: () => clock.current });
  cleanups.push(() => {
    runtime.close();
    rmSync(directory, { recursive: true, force: true });
  });
  return { runtime, databasePath };
}

function appendInfo(runtime: OpenBizService, action: string): number {
  return runtime.audit.append({
    actorKind: "system",
    agentId: "agent-a",
    memberId: null,
    action,
    target: null,
    decision: "info",
    detail: { b: 2, a: [1, "x"] },
  }).seq;
}

describe("openbiz audit log", () => {
  it("rejects UPDATE and DELETE on audit rows", () => {
    const { runtime } = fileRuntime();
    appendInfo(runtime, "first");
    expect(() => runtime.store.db.exec("UPDATE audit_log SET action = 'changed'")).toThrow(/append-only/);
    expect(() => runtime.store.db.exec("DELETE FROM audit_log")).toThrow(/append-only/);
    expect(runtime.audit.list({ limit: 10 }).map((row) => row.action)).toEqual(["first"]);
  });

  it("links each row to the previous hash and verifies the chain", () => {
    const { runtime } = fileRuntime();
    expect(appendInfo(runtime, "one")).toBe(1);
    expect(appendInfo(runtime, "two")).toBe(2);
    const [second, first] = runtime.audit.list({ limit: 2 });
    expect(second?.prevHash).toBe(first?.hash);
    expect(first?.detailJson).toBe('{"a":[1,"x"],"b":2}');
    expect(runtime.audit.verifyChain()).toMatchObject({ ok: true, rows: 2, lastSeq: 2 });
  });

  it("detects a changed row after a second connection drops the trigger", () => {
    const { runtime, databasePath } = fileRuntime();
    appendInfo(runtime, "one");
    appendInfo(runtime, "two");
    appendInfo(runtime, "three");
    const attacker = new DatabaseSync(databasePath);
    try {
      attacker.exec("DROP TRIGGER audit_log_no_update");
      attacker.exec('UPDATE audit_log SET detail_json = \'{"a":"forged"}\' WHERE seq = 2');
    } finally {
      attacker.close();
    }
    expect(runtime.audit.verifyChain()).toEqual({ ok: false, rows: 2, firstBrokenSeq: 2, reason: "hash" });
  });

  it("detects a deleted middle row and a deleted last row", () => {
    const { runtime, databasePath } = fileRuntime();
    for (const action of ["one", "two", "three", "four"]) appendInfo(runtime, action);
    const attacker = new DatabaseSync(databasePath);
    try {
      attacker.exec("DROP TRIGGER audit_log_no_delete");
      attacker.exec("DELETE FROM audit_log WHERE seq = 4");
    } finally {
      attacker.close();
    }
    expect(runtime.audit.verifyChain()).toMatchObject({ ok: false, firstBrokenSeq: 4, reason: "truncated" });
    const second = new DatabaseSync(databasePath);
    try {
      second.exec("DELETE FROM audit_log WHERE seq = 2");
    } finally {
      second.close();
    }
    expect(runtime.audit.verifyChain()).toMatchObject({ ok: false, firstBrokenSeq: 2, reason: "gap" });
  });

  it("lists newest first with a sequence cursor and filters", () => {
    const { runtime } = fileRuntime();
    for (const action of ["a", "b", "a", "c"]) appendInfo(runtime, action);
    expect(runtime.audit.list({ limit: 2 }).map((row) => row.seq)).toEqual([4, 3]);
    expect(runtime.audit.list({ beforeSeq: 3 }).map((row) => row.seq)).toEqual([2, 1]);
    expect(runtime.audit.list({ filter: { action: "a" } }).map((row) => row.seq)).toEqual([3, 1]);
  });
});
