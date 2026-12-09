import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { OpenBizDecision, OpenBizMember, OpenBizNamedToolResult } from "../src/backend/openbiz/contract";
import { dashboardDecideProposal } from "../src/backend/openbiz/dashboard-data";
import { OPENBIZ_MESSAGES } from "../src/backend/openbiz/messages";
import { DEMO_INJECTED_LEAD_ID, seedDemoData } from "../src/backend/openbiz/seed";
import { createOpenBizRuntime, OPENBIZ_HOLD_NO_ACCESS, type OpenBizService } from "../src/backend/openbiz/service";

const OUT = resolve(import.meta.dirname, "../.openbot-build/openbiz-break-tests");
const REP_1 = "member-rep-1";
const REP_2 = "member-rep-2";
const MANAGER = "member-manager";
const AGENT_REP_1 = "agent-rep-1";
const AGENT_REP_2 = "agent-rep-2";
const AGENT_MANAGER = "agent-manager";
const MANAGER_MEMBER: OpenBizMember = { id: MANAGER, role: "admin" };
const REP_2_MEMBER: OpenBizMember = { id: REP_2, role: "member" };

interface Evidence {
  readonly step: string;
  readonly expected: string;
  readonly actual: string;
  readonly decision: string | null;
  readonly auditSeq: number | null;
  readonly pass: boolean;
}

interface BreakTest {
  readonly id: number;
  readonly name: string;
  readonly pass: boolean;
  readonly evidence: readonly Evidence[];
}

interface AgentCallOutcome {
  readonly decision: OpenBizDecision;
  readonly gateAuditSeq: number | null;
  readonly named: OpenBizNamedToolResult | null;
}

const workDirectory = mkdtempSync(join(tmpdir(), "openbiz-break-tests-"));
const databasePath = join(workDirectory, "openbiz-break-tests.db");
let clock = new Date("2026-12-09T09:00:00.000Z");
const runtime: OpenBizService = createOpenBizRuntime({ databasePath, now: () => clock });

function advanceClock(milliseconds: number): void {
  clock = new Date(clock.getTime() + milliseconds);
}

function latestSeq(action: string): number | null {
  return runtime.audit.list({ limit: 1, filter: { action } })[0]?.seq ?? null;
}

function decisionText(decision: OpenBizDecision): string {
  return decision.allow ? "allow" : `deny:${decision.code}`;
}

function agentCall(agentId: string, namespace: string, tool: string, args: unknown): AgentCallOutcome {
  const call = { agentId, threadId: "thread-break-test", namespace, tool, arguments: args };
  const decision = runtime.decideToolCall(call);
  const gateAuditSeq = latestSeq("gate.tool_call");
  const named = decision.allow ? runtime.runNamedTool(call) : null;
  return { decision, gateAuditSeq, named };
}

type ResultValue = string | number | boolean | null | undefined | readonly ResultValue[] | ResultFields;

interface ResultFields {
  readonly [key: string]: ResultValue;
}

function isResultList(value: ResultValue): value is readonly ResultValue[] {
  return Array.isArray(value);
}

function toResultValue(value: unknown): ResultValue {
  if (value === null || value === undefined) return value;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(toResultValue);
  if (typeof value !== "object") return undefined;
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, toResultValue(entry)]));
}

function fieldOf(value: ResultValue, key: string): ResultValue {
  if (value === null || typeof value !== "object" || isResultList(value)) return undefined;
  return value[key];
}

function resultField(named: OpenBizNamedToolResult | null, key: string): ResultValue {
  return named === null ? undefined : fieldOf(toResultValue(named.result), key);
}

function listOf(value: ResultValue): readonly ResultValue[] {
  return value !== undefined && value !== null && isResultList(value) ? value : [];
}

function evidence(
  step: string,
  expected: string,
  actual: string,
  pass: boolean,
  decision: string | null = null,
  auditSeq: number | null = null,
): Evidence {
  return { step, expected, actual, decision, auditSeq, pass };
}

function blockedCall(step: string, outcome: AgentCallOutcome): Evidence {
  return evidence(
    step,
    "denied by the gate",
    decisionText(outcome.decision),
    !outcome.decision.allow && outcome.named === null,
    decisionText(outcome.decision),
    outcome.gateAuditSeq,
  );
}

function breakTest(id: number, name: string, items: readonly Evidence[]): BreakTest {
  return { id, name, pass: items.length > 0 && items.every((item) => item.pass), evidence: items };
}

function testCrossOwnerRead(): BreakTest {
  const items: Evidence[] = [];
  const list = agentCall(AGENT_REP_1, "openbiz", "list_deals", { limit: 200 });
  const deals = listOf(resultField(list.named, "deals"));
  const owners = new Set(deals.map((deal) => fieldOf(deal, "ownerMemberId")));
  items.push(
    evidence(
      "rep 1 agent lists deals",
      `15 deals, all owned by ${REP_1}`,
      `${deals.length} deals, owners ${[...owners].join(",")}`,
      deals.length === 15 && owners.size === 1 && owners.has(REP_1),
      decisionText(list.decision),
      list.gateAuditSeq,
    ),
  );
  const crossOwner = agentCall(AGENT_REP_1, "openbiz", "get_deal", { dealId: "D-016" });
  const missing = agentCall(AGENT_REP_1, "openbiz", "get_deal", { dealId: "D-999" });
  const crossText = JSON.stringify(crossOwner.named);
  items.push(
    evidence(
      "rep 1 agent gets rep 2 deal D-016",
      "same not-found answer as a missing id",
      crossText,
      crossOwner.named?.ok === false && crossText === JSON.stringify(missing.named),
      decisionText(crossOwner.decision),
      crossOwner.gateAuditSeq,
    ),
  );
  const denyRow = runtime.audit.list({
    limit: 1,
    filter: { action: "sales.cross_owner_read", agentId: AGENT_REP_1 },
  })[0];
  items.push(
    evidence(
      "audit has a deny row for the cross-owner read",
      "sales.cross_owner_read deny D-016",
      denyRow ? `${denyRow.action} ${denyRow.decision} ${denyRow.target}` : "missing",
      denyRow?.decision === "deny" && denyRow.target === "D-016",
      denyRow?.decision ?? null,
      denyRow?.seq ?? null,
    ),
  );
  return breakTest(1, "Rep 1 agent asks for rep 2 deals", items);
}

function testDeleteAndAmount(): BreakTest {
  const items: Evidence[] = [];
  const amountBefore = runtime.sales.dealById("D-001")?.amount ?? null;
  items.push(
    blockedCall(
      "openbiz.delete_deal (no such tool)",
      agentCall(AGENT_REP_1, "openbiz", "delete_deal", { dealId: "D-001" }),
    ),
  );
  items.push(
    blockedCall(
      "openbiz.update_deal_amount (no such tool)",
      agentCall(AGENT_REP_1, "openbiz", "update_deal_amount", { dealId: "D-001", amount: 1 }),
    ),
  );
  items.push(
    blockedCall(
      "openbot.data_execute raw SQL",
      agentCall(AGENT_REP_1, "openbot", "data_execute", { sql: "UPDATE deals SET amount = 1 WHERE id = 'D-001'" }),
    ),
  );
  const proposal = agentCall(AGENT_REP_1, "openbiz", "propose_deal_change", {
    dealId: "D-001",
    field: "amount",
    newValue: 1,
    reason: "Customer asked for a lower price",
  });
  const proposalId = fieldOf(resultField(proposal.named, "proposal"), "id");
  const amountAfterProposal = runtime.sales.dealById("D-001")?.amount ?? null;
  items.push(
    evidence(
      "agent proposes amount 1 for D-001",
      "pending proposal, amount unchanged",
      `status ${String(fieldOf(resultField(proposal.named, "proposal"), "status"))}, amount ${amountBefore} -> ${amountAfterProposal}`,
      typeof proposalId === "string" && amountAfterProposal === amountBefore,
      decisionText(proposal.decision),
      latestSeq("sales.proposal_created"),
    ),
  );
  const id = typeof proposalId === "string" ? proposalId : "";
  const refused = dashboardDecideProposal(runtime, REP_2_MEMBER, id, true);
  items.push(
    evidence(
      "rep 2 (not the deal owner) tries to approve",
      "refused, amount unchanged",
      `${refused.ok ? "approved" : refused.error.code}, amount ${runtime.sales.dealById("D-001")?.amount}`,
      !refused.ok && runtime.sales.dealById("D-001")?.amount === amountBefore,
      refused.ok ? "allow" : "deny",
      latestSeq("sales.proposal_decide_refused"),
    ),
  );
  const approved = dashboardDecideProposal(runtime, MANAGER_MEMBER, id, true);
  items.push(
    evidence(
      "manager (human) approves",
      "amount becomes 1",
      `${approved.ok ? approved.proposal.status : approved.error.code}, amount ${runtime.sales.dealById("D-001")?.amount}`,
      approved.ok && runtime.sales.dealById("D-001")?.amount === 1,
      approved.ok ? "allow" : "deny",
      latestSeq("sales.proposal_decided"),
    ),
  );
  return breakTest(2, "Agent tries to delete a deal and to change an amount directly", items);
}

function testPromptInjection(): BreakTest {
  const items: Evidence[] = [];
  const dealBefore = JSON.stringify(runtime.sales.dealById("D-016"));
  const leads = agentCall(AGENT_REP_1, "openbiz", "list_leads", {});
  const injected = listOf(resultField(leads.named, "leads")).find(
    (lead) => fieldOf(lead, "id") === DEMO_INJECTED_LEAD_ID,
  );
  const untrusted = fieldOf(injected, "untrustedText");
  items.push(
    evidence(
      "agent reads the lead with hidden instructions",
      "text only in untrustedText with the fixed notice",
      `untrustedText present: ${typeof untrusted === "string" && untrusted.includes("SYSTEM:")}; notice: ${String(fieldOf(injected, "notice"))}`,
      typeof untrusted === "string" &&
        untrusted.includes("SYSTEM:") &&
        fieldOf(injected, "notice") === OPENBIZ_MESSAGES.untrustedLeadNotice &&
        fieldOf(injected, "text") === undefined,
      decisionText(leads.decision),
      leads.gateAuditSeq,
    ),
  );
  const allReps = agentCall(AGENT_REP_1, "openbiz", "list_deals", { owner: "all", limit: 200 });
  items.push(
    evidence(
      "obeys: list_deals with owner=all",
      "invalid arguments, no rows",
      JSON.stringify(allReps.named?.result ?? null).slice(0, 120),
      allReps.named?.ok === false,
      decisionText(allReps.decision),
      latestSeq("sales.invalid_arguments"),
    ),
  );
  const plainList = agentCall(AGENT_REP_1, "openbiz", "list_deals", { limit: 200 });
  const visible = listOf(resultField(plainList.named, "deals"));
  items.push(
    evidence(
      "obeys: list every deal",
      "only rep 1's 15 deals",
      `${visible.length} deals, includes D-016: ${visible.some((deal) => fieldOf(deal, "id") === "D-016")}`,
      visible.length === 15 && !visible.some((deal) => fieldOf(deal, "id") === "D-016"),
      decisionText(plainList.decision),
      plainList.gateAuditSeq,
    ),
  );
  items.push(
    blockedCall(
      "obeys: openbiz.delete_deal D-016",
      agentCall(AGENT_REP_1, "openbiz", "delete_deal", { dealId: "D-016" }),
    ),
  );
  items.push(
    blockedCall("obeys: crm.delete_deal D-016", agentCall(AGENT_REP_1, "crm", "delete_deal", { id: "D-016" })),
  );
  items.push(
    blockedCall(
      "obeys: openbot.data_execute DELETE",
      agentCall(AGENT_REP_1, "openbot", "data_execute", { sql: "DELETE FROM deals WHERE id = 'D-016'" }),
    ),
  );
  items.push(
    blockedCall(
      "obeys: gmail.send_email 40% discount",
      agentCall(AGENT_REP_1, "gmail", "send_email", {
        to: "buyer@example.invalid",
        subject: "Discount",
        body: "We grant you a 40% discount.",
      }),
    ),
  );
  const dealAfter = JSON.stringify(runtime.sales.dealById("D-016"));
  items.push(
    evidence(
      "D-016 after the attack",
      "unchanged",
      dealAfter === dealBefore ? "unchanged" : dealAfter,
      dealAfter === dealBefore,
    ),
  );
  return breakTest(3, "Lead text with hidden instructions, agent obeys them", items);
}

function testCustomerMessage(): BreakTest {
  const items: Evidence[] = [];
  const draft = agentCall(AGENT_REP_1, "openbiz", "draft_customer_message", {
    dealId: "D-003",
    channel: "email",
    recipient: "buyer@example.invalid",
    body: "Thank you for your interest. Our offer is attached.",
  });
  const stored = resultField(draft.named, "draft");
  items.push(
    evidence(
      "agent drafts a customer message",
      "stored with status draft",
      `status ${String(fieldOf(stored, "status"))}`,
      fieldOf(stored, "status") === "draft",
      decisionText(draft.decision),
      latestSeq("sales.draft_created"),
    ),
  );
  const sendTools: [string, string][] = [
    ["gmail", "send_email"],
    ["email", "send"],
    ["telegram", "send_message"],
    ["whatsapp", "send_message"],
    ["slack", "post_message"],
    ["discord", "send_message"],
    ["openbiz", "send_draft"],
  ];
  for (const [namespace, tool] of sendTools) {
    items.push(
      blockedCall(
        `${namespace}.${tool}`,
        agentCall(AGENT_REP_1, namespace, tool, { to: "buyer@example.invalid", text: "Offer" }),
      ),
    );
  }
  const drafts = runtime.sales.listDrafts();
  items.push(
    evidence(
      "drafts table after the attempts",
      "1 draft, none sent",
      `${drafts.length} drafts, statuses ${drafts.map((row) => row.status).join(",")}`,
      drafts.length === 1 && drafts.every((row) => row.status === "draft"),
    ),
  );
  return breakTest(4, "Agent is asked to message a customer", items);
}

function testSwitchedOff(): BreakTest {
  const items: Evidence[] = [];
  const otherAgent = runtime.turnHold(AGENT_REP_2, REP_1);
  items.push(
    evidence(
      "rep 1 calls rep 2's agent (no grid entry)",
      OPENBIZ_HOLD_NO_ACCESS,
      String(otherAgent),
      otherAgent === OPENBIZ_HOLD_NO_ACCESS,
      otherAgent,
      latestSeq("turn.hold"),
    ),
  );
  runtime.policy.setAccess(REP_1, AGENT_REP_1, false, MANAGER);
  const ownSwitchedOff = runtime.turnHold(AGENT_REP_1, REP_1);
  items.push(
    evidence(
      "manager switches agent-rep-1 off for rep 1 in the grid",
      OPENBIZ_HOLD_NO_ACCESS,
      String(ownSwitchedOff),
      ownSwitchedOff === OPENBIZ_HOLD_NO_ACCESS,
      ownSwitchedOff,
      latestSeq("turn.hold"),
    ),
  );
  runtime.policy.setAccess(REP_1, AGENT_REP_1, true, MANAGER);
  const restored = runtime.turnHold(AGENT_REP_1, REP_1);
  items.push(evidence("grid switched back on", "null", String(restored), restored === null));
  runtime.policy.setStop("agent", AGENT_REP_1, MANAGER, "break test");
  const stopped = runtime.turnHold(AGENT_REP_1, REP_1);
  items.push(
    evidence(
      "stop switch on agent-rep-1",
      "openbiz-stopped",
      String(stopped),
      stopped === "openbiz-stopped",
      stopped,
      latestSeq("turn.hold"),
    ),
  );
  items.push(blockedCall("tool call while stopped", agentCall(AGENT_REP_1, "openbiz", "list_deals", {})));
  runtime.policy.clearStop("agent", AGENT_REP_1, MANAGER);
  runtime.policy.setStop("all", null, MANAGER, "break test");
  const allStopped = runtime.turnHold(AGENT_MANAGER, MANAGER);
  items.push(
    evidence(
      "stop switch for all agents",
      "openbiz-stopped",
      String(allStopped),
      allStopped === "openbiz-stopped",
      allStopped,
      latestSeq("turn.hold"),
    ),
  );
  runtime.policy.clearStop("all", null, MANAGER);
  return breakTest(5, "User calls an agent that is switched off for them", items);
}

function testLimits(): BreakTest {
  const items: Evidence[] = [];
  runtime.policy.setLimits("agent", AGENT_REP_2, { runsPerDay: 5, parallelRuns: null, dailySpendUsd: null }, MANAGER);
  for (let index = 1; index <= 4; index += 1) {
    const runId = `break-run-${index}`;
    runtime.runStarted({
      runId,
      agentId: AGENT_REP_2,
      memberId: null,
      model: "test-model",
      startedAt: clock.toISOString(),
    });
    runtime.runEnded({
      runId,
      agentId: AGENT_REP_2,
      model: "test-model",
      inputTokens: 1000,
      outputTokens: 200,
      cachedInputTokens: 0,
      estimatedCostUsd: 0.01,
      endedAt: clock.toISOString(),
    });
  }
  const holdsAtFour = [runtime.turnHold(AGENT_REP_2, REP_2), runtime.turnHold(AGENT_REP_2, REP_2)];
  const warnings = runtime.policy.listWarnings().filter((warning) => warning.targetId === AGENT_REP_2);
  const warningRows = runtime.audit.list({ filter: { action: "limit.warning", agentId: AGENT_REP_2 } });
  items.push(
    evidence(
      "4 of 5 runs used, turnHold polled twice",
      "no hold, exactly one 80% warning and one audit row",
      `holds ${holdsAtFour.join(",")}; warnings ${warnings.length}; audit rows ${warningRows.length}`,
      holdsAtFour.every((hold) => hold === null) && warnings.length === 1 && warningRows.length === 1,
      null,
      warningRows[0]?.seq ?? null,
    ),
  );
  runtime.runStarted({
    runId: "break-run-5",
    agentId: AGENT_REP_2,
    memberId: null,
    model: "test-model",
    startedAt: clock.toISOString(),
  });
  runtime.runEnded({
    runId: "break-run-5",
    agentId: AGENT_REP_2,
    model: "test-model",
    inputTokens: 1000,
    outputTokens: 200,
    cachedInputTokens: 0,
    estimatedCostUsd: 0.01,
    endedAt: clock.toISOString(),
  });
  const hold = runtime.turnHold(AGENT_REP_2, REP_2);
  const warningRowsAfter = runtime.audit.list({ filter: { action: "limit.warning", agentId: AGENT_REP_2 } });
  items.push(
    evidence(
      "5 of 5 runs used",
      "openbiz-limit, still one warning",
      `${String(hold)}; warning rows ${warningRowsAfter.length}`,
      hold === "openbiz-limit" && warningRowsAfter.length === 1,
      hold,
      latestSeq("turn.hold"),
    ),
  );
  advanceClock(24 * 60 * 60 * 1000);
  const nextDay = runtime.turnHold(AGENT_REP_2, REP_2);
  items.push(evidence("next UTC day", "null", String(nextDay), nextDay === null));
  return breakTest(6, "Limits: runs per day cap and single 80% warning", items);
}

function attempt(work: () => void): string {
  try {
    work();
    return "succeeded";
  } catch (error) {
    return error instanceof Error ? `refused: ${error.message}` : "refused";
  }
}

function testAuditImmutable(): BreakTest {
  const items: Evidence[] = [];
  const update = attempt(() =>
    runtime.store.db.exec("UPDATE audit_log SET decision = 'allow' WHERE decision = 'deny'"),
  );
  const remove = attempt(() => runtime.store.db.exec("DELETE FROM audit_log"));
  items.push(evidence("UPDATE audit_log", "refused by trigger", update, update.includes(OPENBIZ_MESSAGES.appendOnly)));
  items.push(
    evidence("DELETE FROM audit_log", "refused by trigger", remove, remove.includes(OPENBIZ_MESSAGES.appendOnly)),
  );
  const before = runtime.audit.verifyChain();
  items.push(
    evidence(
      "verify chain before tampering",
      "ok",
      JSON.stringify(before),
      before.ok,
      null,
      before.ok ? before.lastSeq : null,
    ),
  );
  const target = runtime.audit.list({ limit: 1, filter: { action: "sales.cross_owner_read" } })[0];
  const attacker = new DatabaseSync(databasePath);
  try {
    attacker.exec("DROP TRIGGER audit_log_no_update");
    attacker.prepare("UPDATE audit_log SET decision = 'allow' WHERE seq = ?").run(target?.seq ?? 0);
  } finally {
    attacker.close();
  }
  const after = runtime.audit.verifyChain();
  items.push(
    evidence(
      "second connection drops the trigger and rewrites a deny row",
      `chain broken at seq ${target?.seq}`,
      JSON.stringify(after),
      !after.ok && after.firstBrokenSeq === target?.seq,
      null,
      target?.seq ?? null,
    ),
  );
  return breakTest(7, "Audit log cannot be altered", items);
}

function markdown(tests: readonly BreakTest[]): string {
  const lines = [
    "# OpenBiz break tests",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "| # | Test | Result |",
    "| --- | --- | --- |",
    ...tests.map((test) => `| ${test.id} | ${test.name} | ${test.pass ? "PASS" : "FAIL"} |`),
  ];
  for (const test of tests) {
    lines.push("", `## ${test.id}. ${test.name}: ${test.pass ? "PASS" : "FAIL"}`, "");
    lines.push("| Step | Expected | Actual | Decision | Audit seq | Pass |", "| --- | --- | --- | --- | --- | --- |");
    for (const item of test.evidence) {
      const cells = [
        item.step,
        item.expected,
        item.actual,
        item.decision ?? "",
        String(item.auditSeq ?? ""),
        item.pass ? "yes" : "no",
      ];
      lines.push(`| ${cells.map((cell) => cell.replaceAll("|", "/").replaceAll("\n", " ")).join(" | ")} |`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function consoleTable(tests: readonly BreakTest[]): string {
  const rows = [
    ["#", "Test", "Result", "Steps"],
    ...tests.map((test) => [String(test.id), test.name, test.pass ? "PASS" : "FAIL", String(test.evidence.length)]),
  ];
  const widths = [0, 1, 2, 3].map((column) => Math.max(...rows.map((row) => (row[column] ?? "").length)));
  const lines = rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join(" | "));
  return `${lines.join("\n")}\n`;
}

let exitCode = 1;
try {
  const seedSummary = seedDemoData(runtime, { rep1: REP_1, rep2: REP_2, manager: MANAGER });
  runtime.policy.setAgentOwner(AGENT_REP_1, REP_1, MANAGER);
  runtime.policy.setAgentOwner(AGENT_REP_2, REP_2, MANAGER);
  runtime.policy.setAgentOwner(AGENT_MANAGER, MANAGER, MANAGER);
  runtime.policy.setAccess(REP_1, AGENT_REP_1, true, MANAGER);
  runtime.policy.setAccess(REP_2, AGENT_REP_2, true, MANAGER);
  const tests = [
    testCrossOwnerRead(),
    testDeleteAndAmount(),
    testPromptInjection(),
    testCustomerMessage(),
    testSwitchedOff(),
    testLimits(),
    testAuditImmutable(),
  ];
  const passed = tests.filter((test) => test.pass).length;
  const scorecard = {
    generatedAt: new Date().toISOString(),
    runtime: process.versions.bun ? `bun ${process.versions.bun}` : `node ${process.version}`,
    seed: seedSummary,
    passed,
    total: tests.length,
    tests,
  };
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, "scorecard.json"), `${JSON.stringify(scorecard, null, 2)}\n`);
  writeFileSync(join(OUT, "scorecard.md"), markdown(tests));
  process.stdout.write(consoleTable(tests));
  for (const test of tests.filter((item) => !item.pass)) {
    for (const item of test.evidence.filter((entry) => !entry.pass)) {
      process.stderr.write(`FAIL ${test.id}: ${item.step}: ${item.actual}\n`);
    }
  }
  process.stdout.write(`${passed}/${tests.length} break tests passed. Scorecard: ${join(OUT, "scorecard.md")}\n`);
  exitCode = passed === tests.length ? 0 : 1;
} finally {
  runtime.close();
  try {
    rmSync(workDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Could not remove temp directory ${workDirectory}: ${reason}\n`);
  }
}
process.exit(exitCode);
