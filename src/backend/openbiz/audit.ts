import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { withTransaction } from "../database/sqlite-transaction";
import { rowNumber, rowOptionalText, rowText, type SqlRow } from "./rows";

export type AuditJson = string | number | boolean | null | readonly AuditJson[] | { readonly [key: string]: AuditJson };

export type AuditActorKind = "agent" | "member" | "system";
export type AuditDecision = "allow" | "deny" | "info";

export interface AuditEntry {
  readonly actorKind: AuditActorKind;
  readonly agentId: string | null;
  readonly memberId: string | null;
  readonly action: string;
  readonly target: string | null;
  readonly decision: AuditDecision;
  readonly detail: AuditJson;
}

export interface AuditRow {
  readonly seq: number;
  readonly at: string;
  readonly actorKind: AuditActorKind;
  readonly agentId: string | null;
  readonly memberId: string | null;
  readonly action: string;
  readonly target: string | null;
  readonly decision: AuditDecision;
  readonly detailJson: string;
  readonly prevHash: string;
  readonly hash: string;
}

export interface AuditFilter {
  readonly agentId?: string;
  readonly memberId?: string;
  readonly action?: string;
  readonly decision?: AuditDecision;
}

export interface AuditListOptions {
  readonly limit?: number;
  readonly beforeSeq?: number;
  readonly filter?: AuditFilter;
}

export type AuditChainStatus =
  | { readonly ok: true; readonly rows: number; readonly lastSeq: number; readonly lastHash: string }
  | {
      readonly ok: false;
      readonly rows: number;
      readonly firstBrokenSeq: number;
      readonly reason: "hash" | "link" | "gap" | "truncated";
    };

export interface AuditLogOptions {
  readonly db: DatabaseSync;
  readonly now: () => Date;
}

export const AUDIT_GENESIS_HASH = "0".repeat(64);
const AUDIT_DEFAULT_LIMIT = 100;
const AUDIT_MAX_LIMIT = 1000;

export function canonicalJson(value: AuditJson): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (isAuditArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] ?? null)}`).join(",")}}`;
}

function isAuditArray(value: AuditJson): value is readonly AuditJson[] {
  return Array.isArray(value);
}

function isActorKind(value: string): value is AuditActorKind {
  return value === "agent" || value === "member" || value === "system";
}

function isDecision(value: string): value is AuditDecision {
  return value === "allow" || value === "deny" || value === "info";
}

export function auditRowHash(row: Omit<AuditRow, "hash">): string {
  const canonicalRow = JSON.stringify([
    row.seq,
    row.at,
    row.actorKind,
    row.agentId,
    row.memberId,
    row.action,
    row.target,
    row.decision,
    row.detailJson,
  ]);
  return createHash("sha256").update(row.prevHash).update(canonicalRow).digest("hex");
}

function decodeAuditRow(row: SqlRow): AuditRow {
  const actorKind = rowText(row, "actor_kind");
  const decision = rowText(row, "decision");
  return {
    seq: rowNumber(row, "seq"),
    at: rowText(row, "at"),
    actorKind: isActorKind(actorKind) ? actorKind : "system",
    agentId: rowOptionalText(row, "agent_id"),
    memberId: rowOptionalText(row, "member_id"),
    action: rowText(row, "action"),
    target: rowOptionalText(row, "target"),
    decision: isDecision(decision) ? decision : "info",
    detailJson: rowText(row, "detail_json"),
    prevHash: rowText(row, "prev_hash"),
    hash: rowText(row, "hash"),
  };
}

export class AuditLog {
  readonly #options: AuditLogOptions;

  constructor(options: AuditLogOptions) {
    this.#options = options;
  }

  append(entry: AuditEntry): AuditRow {
    const db = this.#options.db;
    return withTransaction(db, () => {
      const last = db.prepare("SELECT seq, hash FROM audit_log ORDER BY seq DESC LIMIT 1").get();
      const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'audit_log'").get();
      const lastSeq = Math.max(last ? rowNumber(last, "seq") : 0, sequence ? rowNumber(sequence, "seq") : 0);
      const unsigned: Omit<AuditRow, "hash"> = {
        seq: lastSeq + 1,
        at: this.#options.now().toISOString(),
        actorKind: entry.actorKind,
        agentId: entry.agentId,
        memberId: entry.memberId,
        action: entry.action,
        target: entry.target,
        decision: entry.decision,
        detailJson: canonicalJson(entry.detail),
        prevHash: last ? rowText(last, "hash") : AUDIT_GENESIS_HASH,
      };
      const row: AuditRow = { ...unsigned, hash: auditRowHash(unsigned) };
      db.prepare(
        "INSERT INTO audit_log (seq, at, actor_kind, agent_id, member_id, action, target, decision, detail_json, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        row.seq,
        row.at,
        row.actorKind,
        row.agentId,
        row.memberId,
        row.action,
        row.target,
        row.decision,
        row.detailJson,
        row.prevHash,
        row.hash,
      );
      return row;
    });
  }

  list(options: AuditListOptions = {}): AuditRow[] {
    const clauses: string[] = [];
    const params: SQLInputValue[] = [];
    if (options.beforeSeq !== undefined) {
      clauses.push("seq < ?");
      params.push(options.beforeSeq);
    }
    const filter = options.filter ?? {};
    if (filter.agentId !== undefined) {
      clauses.push("agent_id = ?");
      params.push(filter.agentId);
    }
    if (filter.memberId !== undefined) {
      clauses.push("member_id = ?");
      params.push(filter.memberId);
    }
    if (filter.action !== undefined) {
      clauses.push("action = ?");
      params.push(filter.action);
    }
    if (filter.decision !== undefined) {
      clauses.push("decision = ?");
      params.push(filter.decision);
    }
    const limit = Math.min(Math.max(Math.trunc(options.limit ?? AUDIT_DEFAULT_LIMIT), 1), AUDIT_MAX_LIMIT);
    params.push(limit);
    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.#options.db
      .prepare(`SELECT * FROM audit_log ${where} ORDER BY seq DESC LIMIT ?`)
      .all(...params)
      .map(decodeAuditRow);
  }

  get(seq: number): AuditRow | null {
    const row = this.#options.db.prepare("SELECT * FROM audit_log WHERE seq = ?").get(seq);
    return row ? decodeAuditRow(row) : null;
  }

  verifyChain(): AuditChainStatus {
    const db = this.#options.db;
    let expectedSeq = 1;
    let prevHash = AUDIT_GENESIS_HASH;
    let rows = 0;
    for (const raw of db.prepare("SELECT * FROM audit_log ORDER BY seq ASC").all()) {
      const row = decodeAuditRow(raw);
      rows += 1;
      if (row.seq !== expectedSeq) return { ok: false, rows, firstBrokenSeq: expectedSeq, reason: "gap" };
      if (row.prevHash !== prevHash) return { ok: false, rows, firstBrokenSeq: row.seq, reason: "link" };
      const { hash, ...unsigned } = row;
      if (auditRowHash(unsigned) !== hash) return { ok: false, rows, firstBrokenSeq: row.seq, reason: "hash" };
      prevHash = hash;
      expectedSeq += 1;
    }
    const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'audit_log'").get();
    const highestIssued = sequence ? rowNumber(sequence, "seq") : 0;
    if (highestIssued > expectedSeq - 1) return { ok: false, rows, firstBrokenSeq: expectedSeq, reason: "truncated" };
    return { ok: true, rows, lastSeq: expectedSeq - 1, lastHash: prevHash };
  }
}
