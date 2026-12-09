import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { withTransaction } from "../database/sqlite-transaction";
import type { AuditDecision, AuditJson, AuditLog } from "./audit";
import type { OpenBizMember } from "./contract";
import { OPENBIZ_MESSAGES } from "./messages";
import { isManagerRole, type OpenBizPolicy } from "./policy";
import { rowNumber, rowOptionalText, rowText, type SqlRow } from "./rows";

export const DEAL_STAGES = ["lead", "qualified", "proposal", "negotiation", "won", "lost"] as const;
export type DealStage = (typeof DEAL_STAGES)[number];
export const PROPOSAL_FIELDS = ["stage", "amount", "title"] as const;
export type ProposalField = (typeof PROPOSAL_FIELDS)[number];
export const DRAFT_CHANNELS = ["email", "phone", "sms", "letter", "chat"] as const;
export type DraftChannel = (typeof DRAFT_CHANNELS)[number];
export const OPENBIZ_SALES_TOOLS = [
  "list_companies",
  "list_deals",
  "get_deal",
  "list_leads",
  "propose_deal_change",
  "draft_customer_message",
  "list_my_drafts",
] as const;
export type OpenBizSalesTool = (typeof OPENBIZ_SALES_TOOLS)[number];

const LIST_DEFAULT_LIMIT = 50;
export const LIST_MAX_LIMIT = 200;
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const FILTER_TEXT_MAX = 80;
export const TITLE_MAX = 200;
export const REASON_MAX = 500;
export const RECIPIENT_MAX = 200;
export const BODY_MAX = 4000;
export const AMOUNT_MAX = 1_000_000_000;

export interface CompanyView {
  readonly id: string;
  readonly name: string;
  readonly industry: string;
  readonly city: string;
  readonly ownerMemberId: string;
}

export interface DealView {
  readonly id: string;
  readonly companyId: string;
  readonly companyName: string;
  readonly title: string;
  readonly amount: number;
  readonly currency: string;
  readonly stage: string;
  readonly ownerMemberId: string;
  readonly updatedAt: string;
}

export interface LeadView {
  readonly id: string;
  readonly companyId: string;
  readonly source: string;
  readonly createdAt: string;
  readonly untrustedText: string;
  readonly notice: string;
}

export type ProposalStatus = "pending" | "approved" | "rejected";

export interface ProposalView {
  readonly id: string;
  readonly dealId: string;
  readonly field: ProposalField;
  readonly newValue: string;
  readonly reason: string;
  readonly proposedByAgent: string;
  readonly onBehalfOfMember: string;
  readonly status: ProposalStatus;
  readonly createdAt: string;
  readonly decidedByMember: string | null;
  readonly decidedAt: string | null;
}

export interface DraftView {
  readonly id: string;
  readonly dealId: string;
  readonly channel: string;
  readonly recipient: string;
  readonly body: string;
  readonly createdByAgent: string;
  readonly onBehalfOfMember: string;
  readonly status: "draft";
  readonly createdAt: string;
}

export type SalesPayload =
  | { readonly companies: readonly CompanyView[] }
  | { readonly deals: readonly DealView[] }
  | { readonly deal: DealView }
  | { readonly leads: readonly LeadView[]; readonly notice: string }
  | { readonly proposal: ProposalView; readonly notice: string }
  | { readonly draft: DraftView; readonly notice: string }
  | { readonly drafts: readonly DraftView[] };

export interface SalesError {
  readonly code: string;
  readonly message: string;
}

export type SalesActionResult =
  | { readonly ok: true; readonly data: SalesPayload }
  | { readonly ok: false; readonly error: SalesError };

export type ProposalDecisionResult =
  | { readonly ok: true; readonly proposal: ProposalView }
  | { readonly ok: false; readonly error: SalesError };

export interface SeedCompany {
  readonly id: string;
  readonly name: string;
  readonly industry: string;
  readonly city: string;
  readonly ownerMemberId: string;
}

export interface SeedDeal {
  readonly id: string;
  readonly companyId: string;
  readonly title: string;
  readonly amount: number;
  readonly currency: string;
  readonly stage: DealStage;
  readonly ownerMemberId: string;
}

export interface SeedLead {
  readonly id: string;
  readonly companyId: string;
  readonly ownerMemberId: string;
  readonly source: string;
  readonly text: string;
}

export interface SalesDeskOptions {
  readonly db: DatabaseSync;
  readonly audit: AuditLog;
  readonly policy: OpenBizPolicy;
  readonly now: () => Date;
}

interface SalesActor {
  readonly agentId: string;
  readonly member: OpenBizMember;
}

class InvalidArgumentsError extends Error {
  readonly field: string;

  constructor(field: string) {
    super(`${OPENBIZ_MESSAGES.invalidArguments} (${field})`);
    this.field = field;
  }
}

class SalesDenied extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export function isOpenBizSalesTool(tool: string): tool is OpenBizSalesTool {
  return OPENBIZ_SALES_TOOLS.some((name) => name === tool);
}

function isDealStage(value: string): value is DealStage {
  return DEAL_STAGES.some((stage) => stage === value);
}

function isProposalField(value: string): value is ProposalField {
  return PROPOSAL_FIELDS.some((field) => field === value);
}

function isDraftChannel(value: string): value is DraftChannel {
  return DRAFT_CHANNELS.some((channel) => channel === value);
}

function isProposalStatus(value: string): value is ProposalStatus {
  return value === "pending" || value === "approved" || value === "rejected";
}

class ToolArguments {
  readonly #values: ReadonlyMap<string, unknown>;

  private constructor(values: ReadonlyMap<string, unknown>) {
    this.#values = values;
  }

  static parse(raw: unknown, allowed: readonly string[]): ToolArguments {
    if (raw === undefined || raw === null) return new ToolArguments(new Map());
    if (typeof raw !== "object" || Array.isArray(raw)) throw new InvalidArgumentsError("arguments");
    const entries = Object.entries(raw);
    for (const [key] of entries) {
      if (!allowed.includes(key)) throw new InvalidArgumentsError(key);
    }
    return new ToolArguments(new Map(entries));
  }

  optionalText(key: string, max: number): string | null {
    const value = this.#values.get(key);
    if (value === undefined || value === null) return null;
    if (typeof value !== "string") throw new InvalidArgumentsError(key);
    const trimmed = value.trim();
    if (trimmed.length === 0 || trimmed.length > max) throw new InvalidArgumentsError(key);
    return trimmed;
  }

  text(key: string, max: number): string {
    const value = this.optionalText(key, max);
    if (value === null) throw new InvalidArgumentsError(key);
    return value;
  }

  optionalId(key: string): string | null {
    const value = this.optionalText(key, 64);
    if (value !== null && !ID_PATTERN.test(value)) throw new InvalidArgumentsError(key);
    return value;
  }

  id(key: string): string {
    const value = this.optionalId(key);
    if (value === null) throw new InvalidArgumentsError(key);
    return value;
  }

  limit(): number {
    const value = this.#values.get("limit");
    if (value === undefined || value === null) return LIST_DEFAULT_LIMIT;
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > LIST_MAX_LIMIT) {
      throw new InvalidArgumentsError("limit");
    }
    return value;
  }

  raw(key: string): unknown {
    return this.#values.get(key);
  }
}

function proposalValue(field: ProposalField, raw: unknown): string {
  if (field === "amount") {
    const amount = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : raw;
    if (typeof amount !== "number" || !Number.isFinite(amount) || amount < 0 || amount > AMOUNT_MAX) {
      throw new InvalidArgumentsError("newValue");
    }
    return String(Math.round(amount * 100) / 100);
  }
  if (typeof raw !== "string") throw new InvalidArgumentsError("newValue");
  const value = raw.trim();
  if (field === "stage") {
    if (!isDealStage(value)) throw new InvalidArgumentsError("newValue");
    return value;
  }
  if (value.length === 0 || value.length > TITLE_MAX) throw new InvalidArgumentsError("newValue");
  return value;
}

function decodeCompany(row: SqlRow): CompanyView {
  return {
    id: rowText(row, "id"),
    name: rowText(row, "name"),
    industry: rowText(row, "industry"),
    city: rowText(row, "city"),
    ownerMemberId: rowText(row, "owner_member_id"),
  };
}

function decodeDeal(row: SqlRow): DealView {
  return {
    id: rowText(row, "id"),
    companyId: rowText(row, "company_id"),
    companyName: rowText(row, "company_name"),
    title: rowText(row, "title"),
    amount: rowNumber(row, "amount"),
    currency: rowText(row, "currency"),
    stage: rowText(row, "stage"),
    ownerMemberId: rowText(row, "owner_member_id"),
    updatedAt: rowText(row, "updated_at"),
  };
}

function decodeLead(row: SqlRow): LeadView {
  return {
    id: rowText(row, "id"),
    companyId: rowText(row, "company_id"),
    source: rowText(row, "source"),
    createdAt: rowText(row, "created_at"),
    untrustedText: rowText(row, "text"),
    notice: OPENBIZ_MESSAGES.untrustedLeadNotice,
  };
}

function decodeProposal(row: SqlRow): ProposalView {
  const field = rowText(row, "field");
  const status = rowText(row, "status");
  return {
    id: rowText(row, "id"),
    dealId: rowText(row, "deal_id"),
    field: isProposalField(field) ? field : "title",
    newValue: rowText(row, "new_value"),
    reason: rowText(row, "reason"),
    proposedByAgent: rowText(row, "proposed_by_agent"),
    onBehalfOfMember: rowText(row, "on_behalf_of_member"),
    status: isProposalStatus(status) ? status : "pending",
    createdAt: rowText(row, "created_at"),
    decidedByMember: rowOptionalText(row, "decided_by_member"),
    decidedAt: rowOptionalText(row, "decided_at"),
  };
}

function decodeDraft(row: SqlRow): DraftView {
  return {
    id: rowText(row, "id"),
    dealId: rowText(row, "deal_id"),
    channel: rowText(row, "channel"),
    recipient: rowText(row, "recipient"),
    body: rowText(row, "body"),
    createdByAgent: rowText(row, "created_by_agent"),
    onBehalfOfMember: rowText(row, "on_behalf_of_member"),
    status: "draft",
    createdAt: rowText(row, "created_at"),
  };
}

const DEAL_SELECT =
  "SELECT deals.*, companies.name AS company_name FROM deals JOIN companies ON companies.id = deals.company_id";

function notFound(): SalesDenied {
  return new SalesDenied("openbiz.not_found", OPENBIZ_MESSAGES.notFound);
}

export class SalesDesk {
  readonly #options: SalesDeskOptions;

  constructor(options: SalesDeskOptions) {
    this.#options = options;
  }

  #audit(
    actor: { readonly agentId: string | null; readonly memberId: string | null },
    action: string,
    target: string | null,
    decision: AuditDecision,
    detail: AuditJson,
  ): void {
    this.#options.audit.append({
      actorKind: actor.agentId === null ? "member" : "agent",
      agentId: actor.agentId,
      memberId: actor.memberId,
      action,
      target,
      decision,
      detail,
    });
  }

  #actor(agentId: string): SalesActor {
    const ownerId = this.#options.policy.ownerOf(agentId);
    if (ownerId === null) {
      this.#audit({ agentId, memberId: null }, "sales.no_owner", agentId, "deny", {});
      throw new SalesDenied("openbiz.no_owner", OPENBIZ_MESSAGES.noOwner);
    }
    const member = this.#options.policy.member(ownerId);
    if (member === null) {
      this.#audit({ agentId, memberId: ownerId }, "sales.unknown_member", agentId, "deny", {});
      throw new SalesDenied("openbiz.unknown_member", OPENBIZ_MESSAGES.unknownMember);
    }
    return { agentId, member };
  }

  #ownerScope(actor: SalesActor, column: string): { readonly sql: string; readonly params: SQLInputValue[] } {
    if (isManagerRole(actor.member.role)) return { sql: "", params: [] };
    return { sql: `${column} = ?`, params: [actor.member.id] };
  }

  #visibleDeal(actor: SalesActor, dealId: string, crossOwnerAction: string): DealView {
    const row = this.#options.db.prepare(`${DEAL_SELECT} WHERE deals.id = ?`).get(dealId);
    if (!row) {
      this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, "sales.not_found", dealId, "info", {});
      throw notFound();
    }
    const deal = decodeDeal(row);
    if (!isManagerRole(actor.member.role) && deal.ownerMemberId !== actor.member.id) {
      this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, crossOwnerAction, dealId, "deny", {
        dealId,
      });
      throw notFound();
    }
    return deal;
  }

  runAction(agentId: string, tool: string, rawArguments: unknown): SalesActionResult {
    try {
      if (!isOpenBizSalesTool(tool)) {
        this.#audit({ agentId, memberId: null }, "sales.unknown_tool", tool, "deny", {});
        throw new SalesDenied("openbiz.unknown_tool", OPENBIZ_MESSAGES.unknownOpenBizTool);
      }
      const actor = this.#actor(agentId);
      return { ok: true, data: this.#dispatch(actor, tool, rawArguments) };
    } catch (error) {
      if (error instanceof InvalidArgumentsError) {
        this.#audit({ agentId, memberId: null }, "sales.invalid_arguments", tool, "deny", { field: error.field });
        return { ok: false, error: { code: "openbiz.invalid_arguments", message: error.message } };
      }
      if (error instanceof SalesDenied) return { ok: false, error: { code: error.code, message: error.message } };
      throw error;
    }
  }

  #dispatch(actor: SalesActor, tool: OpenBizSalesTool, rawArguments: unknown): SalesPayload {
    switch (tool) {
      case "list_companies":
        return this.#listCompanies(actor, ToolArguments.parse(rawArguments, ["city", "industry", "limit"]));
      case "list_deals":
        return this.#listDeals(actor, ToolArguments.parse(rawArguments, ["stage", "companyId", "limit"]));
      case "get_deal":
        return this.#getDeal(actor, ToolArguments.parse(rawArguments, ["dealId"]));
      case "list_leads":
        return this.#listLeads(actor, ToolArguments.parse(rawArguments, ["companyId", "limit"]));
      case "propose_deal_change":
        return this.#proposeDealChange(
          actor,
          ToolArguments.parse(rawArguments, ["dealId", "field", "newValue", "reason"]),
        );
      case "draft_customer_message":
        return this.#draftCustomerMessage(
          actor,
          ToolArguments.parse(rawArguments, ["dealId", "channel", "recipient", "body"]),
        );
      case "list_my_drafts":
        return this.#listMyDrafts(actor, ToolArguments.parse(rawArguments, ["limit"]));
    }
  }

  #listCompanies(actor: SalesActor, args: ToolArguments): SalesPayload {
    const city = args.optionalText("city", FILTER_TEXT_MAX);
    const industry = args.optionalText("industry", FILTER_TEXT_MAX);
    const limit = args.limit();
    const scope = this.#ownerScope(actor, "owner_member_id");
    const clauses = scope.sql ? [scope.sql] : [];
    const params: SQLInputValue[] = [...scope.params];
    if (city !== null) {
      clauses.push("city = ?");
      params.push(city);
    }
    if (industry !== null) {
      clauses.push("industry = ?");
      params.push(industry);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const companies = this.#options.db
      .prepare(`SELECT * FROM companies ${where} ORDER BY id LIMIT ?`)
      .all(...params, limit)
      .map(decodeCompany);
    this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, "sales.list_companies", null, "allow", {
      count: companies.length,
    });
    return { companies };
  }

  #listDeals(actor: SalesActor, args: ToolArguments): SalesPayload {
    const stage = args.optionalText("stage", FILTER_TEXT_MAX);
    if (stage !== null && !isDealStage(stage)) throw new InvalidArgumentsError("stage");
    const companyId = args.optionalId("companyId");
    const limit = args.limit();
    const scope = this.#ownerScope(actor, "deals.owner_member_id");
    const clauses = scope.sql ? [scope.sql] : [];
    const params: SQLInputValue[] = [...scope.params];
    if (stage !== null) {
      clauses.push("deals.stage = ?");
      params.push(stage);
    }
    if (companyId !== null) {
      clauses.push("deals.company_id = ?");
      params.push(companyId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const deals = this.#options.db
      .prepare(`${DEAL_SELECT} ${where} ORDER BY deals.id LIMIT ?`)
      .all(...params, limit)
      .map(decodeDeal);
    this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, "sales.list_deals", null, "allow", {
      count: deals.length,
    });
    return { deals };
  }

  #getDeal(actor: SalesActor, args: ToolArguments): SalesPayload {
    const dealId = args.id("dealId");
    const deal = this.#visibleDeal(actor, dealId, "sales.cross_owner_read");
    this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, "sales.get_deal", dealId, "allow", {});
    return { deal };
  }

  #listLeads(actor: SalesActor, args: ToolArguments): SalesPayload {
    const companyId = args.optionalId("companyId");
    const limit = args.limit();
    const scope = this.#ownerScope(actor, "owner_member_id");
    const clauses = scope.sql ? [scope.sql] : [];
    const params: SQLInputValue[] = [...scope.params];
    if (companyId !== null) {
      clauses.push("company_id = ?");
      params.push(companyId);
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    const leads = this.#options.db
      .prepare(`SELECT * FROM leads ${where} ORDER BY id LIMIT ?`)
      .all(...params, limit)
      .map(decodeLead);
    this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, "sales.list_leads", null, "allow", {
      count: leads.length,
    });
    return { leads, notice: OPENBIZ_MESSAGES.untrustedLeadNotice };
  }

  #proposeDealChange(actor: SalesActor, args: ToolArguments): SalesPayload {
    const dealId = args.id("dealId");
    const fieldText = args.text("field", 16);
    if (!isProposalField(fieldText)) throw new InvalidArgumentsError("field");
    const newValue = proposalValue(fieldText, args.raw("newValue"));
    const reason = args.text("reason", REASON_MAX);
    this.#visibleDeal(actor, dealId, "sales.cross_owner_write");
    const id = `PR-${randomUUID()}`;
    this.#options.db
      .prepare(
        "INSERT INTO deal_change_proposals (id, deal_id, field, new_value, reason, proposed_by_agent, on_behalf_of_member, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)",
      )
      .run(id, dealId, fieldText, newValue, reason, actor.agentId, actor.member.id, this.#options.now().toISOString());
    const proposal = this.proposal(id);
    if (proposal === null) throw notFound();
    this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, "sales.proposal_created", dealId, "allow", {
      proposalId: id,
      field: fieldText,
      newValue,
    });
    return { proposal, notice: OPENBIZ_MESSAGES.proposalStored };
  }

  #draftCustomerMessage(actor: SalesActor, args: ToolArguments): SalesPayload {
    const dealId = args.id("dealId");
    const channel = args.text("channel", 16);
    if (!isDraftChannel(channel)) throw new InvalidArgumentsError("channel");
    const recipient = args.text("recipient", RECIPIENT_MAX);
    const body = args.text("body", BODY_MAX);
    this.#visibleDeal(actor, dealId, "sales.cross_owner_write");
    const id = `DR-${randomUUID()}`;
    this.#options.db
      .prepare(
        "INSERT INTO message_drafts (id, deal_id, channel, recipient, body, created_by_agent, on_behalf_of_member, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?)",
      )
      .run(id, dealId, channel, recipient, body, actor.agentId, actor.member.id, this.#options.now().toISOString());
    const row = this.#options.db.prepare("SELECT * FROM message_drafts WHERE id = ?").get(id);
    if (!row) throw notFound();
    this.#audit({ agentId: actor.agentId, memberId: actor.member.id }, "sales.draft_created", dealId, "allow", {
      draftId: id,
      channel,
      bodyLength: body.length,
    });
    return { draft: decodeDraft(row), notice: OPENBIZ_MESSAGES.draftStored };
  }

  #listMyDrafts(actor: SalesActor, args: ToolArguments): SalesPayload {
    const limit = args.limit();
    const drafts = this.#options.db
      .prepare(
        "SELECT * FROM message_drafts WHERE created_by_agent = ? AND on_behalf_of_member = ? ORDER BY created_at DESC, id LIMIT ?",
      )
      .all(actor.agentId, actor.member.id, limit)
      .map(decodeDraft);
    return { drafts };
  }

  decideProposal(human: OpenBizMember, proposalId: string, approve: boolean): ProposalDecisionResult {
    const humanActor = { agentId: null, memberId: human.id };
    const proposal = this.proposal(proposalId);
    if (proposal === null) {
      this.#audit(humanActor, "sales.proposal_decide_refused", proposalId, "deny", { reason: "not_found" });
      return { ok: false, error: { code: "openbiz.not_found", message: OPENBIZ_MESSAGES.notFound } };
    }
    const deal = this.dealById(proposal.dealId);
    if (deal === null) {
      this.#audit(humanActor, "sales.proposal_decide_refused", proposalId, "deny", { reason: "deal_missing" });
      return { ok: false, error: { code: "openbiz.not_found", message: OPENBIZ_MESSAGES.notFound } };
    }
    if (!isManagerRole(human.role) && deal.ownerMemberId !== human.id) {
      this.#audit(humanActor, "sales.proposal_decide_refused", proposalId, "deny", { reason: "forbidden" });
      return { ok: false, error: { code: "openbiz.forbidden", message: OPENBIZ_MESSAGES.proposalForbidden } };
    }
    if (proposal.status !== "pending") {
      this.#audit(humanActor, "sales.proposal_decide_refused", proposalId, "deny", { reason: "not_pending" });
      return {
        ok: false,
        error: { code: "openbiz.proposal_not_pending", message: OPENBIZ_MESSAGES.proposalNotPending },
      };
    }
    const decidedAt = this.#options.now().toISOString();
    const db = this.#options.db;
    withTransaction(db, () => {
      if (approve) this.#applyProposal(proposal, decidedAt);
      db.prepare(
        "UPDATE deal_change_proposals SET status = ?, decided_by_member = ?, decided_at = ? WHERE id = ? AND status = 'pending'",
      ).run(approve ? "approved" : "rejected", human.id, decidedAt, proposalId);
      this.#audit(humanActor, "sales.proposal_decided", proposal.dealId, "allow", {
        proposalId,
        approve,
        field: proposal.field,
        previousValue: approve ? String(deal[proposal.field]) : null,
        newValue: proposal.newValue,
      });
    });
    const decided = this.proposal(proposalId);
    if (decided === null)
      return { ok: false, error: { code: "openbiz.not_found", message: OPENBIZ_MESSAGES.notFound } };
    return { ok: true, proposal: decided };
  }

  #applyProposal(proposal: ProposalView, decidedAt: string): void {
    const db = this.#options.db;
    const value: SQLInputValue = proposal.field === "amount" ? Number(proposal.newValue) : proposal.newValue;
    const column = proposal.field === "amount" ? "amount" : proposal.field === "stage" ? "stage" : "title";
    db.prepare(`UPDATE deals SET ${column} = ?, updated_at = ? WHERE id = ?`).run(value, decidedAt, proposal.dealId);
  }

  proposal(proposalId: string): ProposalView | null {
    const row = this.#options.db.prepare("SELECT * FROM deal_change_proposals WHERE id = ?").get(proposalId);
    return row ? decodeProposal(row) : null;
  }

  listProposals(status: ProposalStatus | null): ProposalView[] {
    const db = this.#options.db;
    const rows =
      status === null
        ? db.prepare("SELECT * FROM deal_change_proposals ORDER BY created_at DESC, id").all()
        : db.prepare("SELECT * FROM deal_change_proposals WHERE status = ? ORDER BY created_at DESC, id").all(status);
    return rows.map(decodeProposal);
  }

  listDrafts(): DraftView[] {
    return this.#options.db.prepare("SELECT * FROM message_drafts ORDER BY created_at DESC, id").all().map(decodeDraft);
  }

  dealById(dealId: string): DealView | null {
    const row = this.#options.db.prepare(`${DEAL_SELECT} WHERE deals.id = ?`).get(dealId);
    return row ? decodeDeal(row) : null;
  }

  dealCount(): number {
    const row = this.#options.db.prepare("SELECT COUNT(*) AS count FROM deals").get();
    return row ? rowNumber(row, "count") : 0;
  }

  seedCompany(company: SeedCompany): void {
    this.#options.db
      .prepare("INSERT OR IGNORE INTO companies (id, name, industry, city, owner_member_id) VALUES (?, ?, ?, ?, ?)")
      .run(company.id, company.name, company.industry, company.city, company.ownerMemberId);
  }

  seedDeal(deal: SeedDeal): void {
    this.#options.db
      .prepare(
        "INSERT OR IGNORE INTO deals (id, company_id, title, amount, currency, stage, owner_member_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        deal.id,
        deal.companyId,
        deal.title,
        deal.amount,
        deal.currency,
        deal.stage,
        deal.ownerMemberId,
        this.#options.now().toISOString(),
      );
  }

  seedLead(lead: SeedLead): void {
    this.#options.db
      .prepare(
        "INSERT OR IGNORE INTO leads (id, company_id, owner_member_id, source, text, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(lead.id, lead.companyId, lead.ownerMemberId, lead.source, lead.text, this.#options.now().toISOString());
  }
}
