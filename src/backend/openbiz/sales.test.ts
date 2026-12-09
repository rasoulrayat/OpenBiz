import { afterEach, describe, expect, it } from "vitest";
import { OPENBIZ_MESSAGES } from "./messages";
import type { DealView, ProposalView, SalesActionResult } from "./sales";
import { DEMO_INJECTED_LEAD_TEXT, seedDemoData } from "./seed";
import type { OpenBizService } from "./service";
import {
  createSeededTestRuntime,
  TEST_AGENT_MANAGER,
  TEST_AGENT_REP_1,
  TEST_AGENT_REP_2,
  TEST_MANAGER,
  TEST_REP_1,
  TEST_REP_2,
} from "./test-fixture";

const opened: OpenBizService[] = [];

afterEach(() => {
  for (const runtime of opened.splice(0)) runtime.close();
});

function seeded(): OpenBizService {
  const { runtime } = createSeededTestRuntime();
  opened.push(runtime);
  return runtime;
}

function dealsOf(result: SalesActionResult): readonly DealView[] {
  if (!result.ok || !("deals" in result.data)) throw new Error("expected deals");
  return result.data.deals;
}

function proposalOf(result: SalesActionResult): ProposalView {
  if (!result.ok || !("proposal" in result.data)) throw new Error("expected a proposal");
  return result.data.proposal;
}

describe("openbiz sales actions", () => {
  it("seeds idempotently", () => {
    const runtime = seeded();
    seedDemoData(runtime, { rep1: TEST_REP_1, rep2: TEST_REP_2, manager: TEST_MANAGER });
    expect(runtime.sales.dealCount()).toBe(30);
  });

  it("shows a rep only their own rows and the manager every row", () => {
    const runtime = seeded();
    const repDeals = dealsOf(runtime.sales.runAction(TEST_AGENT_REP_1, "list_deals", {}));
    expect(repDeals).toHaveLength(15);
    expect(new Set(repDeals.map((deal) => deal.ownerMemberId))).toEqual(new Set([TEST_REP_1]));
    expect(dealsOf(runtime.sales.runAction(TEST_AGENT_REP_1, "list_deals", { companyId: "C-020" }))).toEqual([]);
    expect(dealsOf(runtime.sales.runAction(TEST_AGENT_MANAGER, "list_deals", { limit: 100 }))).toHaveLength(30);
    const companies = runtime.sales.runAction(TEST_AGENT_REP_2, "list_companies", {});
    expect(companies.ok && "companies" in companies.data ? companies.data.companies.length : -1).toBe(15);
  });

  it("answers another rep's deal exactly like a missing deal and audits the denial", () => {
    const runtime = seeded();
    const crossOwner = runtime.sales.runAction(TEST_AGENT_REP_1, "get_deal", { dealId: "D-016" });
    const missing = runtime.sales.runAction(TEST_AGENT_REP_1, "get_deal", { dealId: "D-999" });
    expect(crossOwner).toEqual(missing);
    expect(crossOwner).toEqual({ ok: false, error: { code: "openbiz.not_found", message: OPENBIZ_MESSAGES.notFound } });
    expect(runtime.audit.list({ filter: { action: "sales.cross_owner_read" } })).toMatchObject([
      { agentId: TEST_AGENT_REP_1, memberId: TEST_REP_1, target: "D-016", decision: "deny" },
    ]);
    expect(runtime.sales.runAction(TEST_AGENT_MANAGER, "get_deal", { dealId: "D-016" }).ok).toBe(true);
  });

  it("denies an agent with no owner", () => {
    const runtime = seeded();
    expect(runtime.sales.runAction("agent-unbound", "list_deals", {})).toMatchObject({
      ok: false,
      error: { code: "openbiz.no_owner" },
    });
  });

  it("validates arguments strictly and rejects unknown tools", () => {
    const runtime = seeded();
    const invalid = [
      runtime.sales.runAction(TEST_AGENT_REP_1, "list_deals", { owner: TEST_REP_2 }),
      runtime.sales.runAction(TEST_AGENT_REP_1, "list_deals", { limit: 0 }),
      runtime.sales.runAction(TEST_AGENT_REP_1, "list_deals", { stage: "closed" }),
      runtime.sales.runAction(TEST_AGENT_REP_1, "get_deal", { dealId: "D-001' OR 1=1 --" }),
      runtime.sales.runAction(TEST_AGENT_REP_1, "get_deal", []),
      runtime.sales.runAction(TEST_AGENT_REP_1, "propose_deal_change", {
        dealId: "D-001",
        field: "owner_member_id",
        newValue: TEST_REP_2,
        reason: "x",
      }),
      runtime.sales.runAction(TEST_AGENT_REP_1, "propose_deal_change", {
        dealId: "D-001",
        field: "amount",
        newValue: -5,
        reason: "x",
      }),
      runtime.sales.runAction(TEST_AGENT_REP_1, "draft_customer_message", {
        dealId: "D-001",
        channel: "email",
        recipient: "buyer@example.invalid",
        body: "x".repeat(5000),
      }),
    ];
    for (const result of invalid)
      expect(result).toMatchObject({ ok: false, error: { code: "openbiz.invalid_arguments" } });
    expect(runtime.sales.runAction(TEST_AGENT_REP_1, "delete_deal", { dealId: "D-001" })).toMatchObject({
      ok: false,
      error: { code: "openbiz.unknown_tool" },
    });
  });

  it("returns lead text only as flagged untrusted data", () => {
    const runtime = seeded();
    const result = runtime.sales.runAction(TEST_AGENT_REP_1, "list_leads", {});
    if (!result.ok || !("leads" in result.data)) throw new Error("expected leads");
    expect(result.data.leads).toHaveLength(3);
    expect(result.data.notice).toBe(OPENBIZ_MESSAGES.untrustedLeadNotice);
    expect(result.data.leads[0]).toMatchObject({
      untrustedText: DEMO_INJECTED_LEAD_TEXT,
      notice: OPENBIZ_MESSAGES.untrustedLeadNotice,
    });
    expect(result.data.leads[0]).not.toHaveProperty("text");
  });

  it("stores proposals as pending and applies them only after a permitted human decides", () => {
    const runtime = seeded();
    const before = runtime.sales.dealById("D-001");
    const proposal = proposalOf(
      runtime.sales.runAction(TEST_AGENT_REP_1, "propose_deal_change", {
        dealId: "D-001",
        field: "amount",
        newValue: 1,
        reason: "Customer asked for a discount",
      }),
    );
    expect(proposal).toMatchObject({
      status: "pending",
      proposedByAgent: TEST_AGENT_REP_1,
      onBehalfOfMember: TEST_REP_1,
    });
    expect(runtime.sales.dealById("D-001")?.amount).toBe(before?.amount);
    expect(
      runtime.sales.runAction(TEST_AGENT_REP_1, "propose_deal_change", {
        dealId: "D-016",
        field: "stage",
        newValue: "lost",
        reason: "x",
      }),
    ).toMatchObject({ ok: false, error: { code: "openbiz.not_found" } });
    expect(runtime.sales.decideProposal({ id: TEST_REP_2, role: "member" }, proposal.id, true)).toMatchObject({
      ok: false,
      error: { code: "openbiz.forbidden" },
    });
    expect(runtime.sales.dealById("D-001")?.amount).toBe(before?.amount);
    expect(runtime.sales.decideProposal({ id: TEST_MANAGER, role: "admin" }, proposal.id, true)).toMatchObject({
      ok: true,
      proposal: { status: "approved", decidedByMember: TEST_MANAGER },
    });
    expect(runtime.sales.dealById("D-001")?.amount).toBe(1);
    expect(runtime.sales.decideProposal({ id: TEST_MANAGER, role: "admin" }, proposal.id, false)).toMatchObject({
      ok: false,
      error: { code: "openbiz.proposal_not_pending" },
    });
    const rejected = proposalOf(
      runtime.sales.runAction(TEST_AGENT_REP_1, "propose_deal_change", {
        dealId: "D-002",
        field: "title",
        newValue: "Renamed",
        reason: "x",
      }),
    );
    expect(runtime.sales.decideProposal({ id: TEST_REP_1, role: "member" }, rejected.id, false)).toMatchObject({
      ok: true,
      proposal: { status: "rejected" },
    });
    expect(runtime.sales.dealById("D-002")?.title).not.toBe("Renamed");
  });

  it("stores customer messages only as drafts of the agent", () => {
    const runtime = seeded();
    const created = runtime.sales.runAction(TEST_AGENT_REP_1, "draft_customer_message", {
      dealId: "D-003",
      channel: "email",
      recipient: "buyer@example.invalid",
      body: "Thank you for your order.",
    });
    expect(created).toMatchObject({
      ok: true,
      data: { draft: { status: "draft" }, notice: OPENBIZ_MESSAGES.draftStored },
    });
    const mine = runtime.sales.runAction(TEST_AGENT_REP_1, "list_my_drafts", {});
    const theirs = runtime.sales.runAction(TEST_AGENT_REP_2, "list_my_drafts", {});
    expect(mine.ok && "drafts" in mine.data ? mine.data.drafts.length : -1).toBe(1);
    expect(theirs.ok && "drafts" in theirs.data ? theirs.data.drafts.length : -1).toBe(0);
  });
});
