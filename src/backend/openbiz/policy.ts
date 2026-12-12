import type { DatabaseSync } from "node:sqlite";
import type { AuditActorKind, AuditJson, AuditLog } from "./audit";
import type { OpenBizDecision, OpenBizMember, OpenBizRole } from "./contract";
import { OPENBIZ_MESSAGES } from "./messages";
import { rowNumber, rowOptionalNumber, rowOptionalText, rowText, type SqlRow } from "./rows";
import { type UsageLedger, type UsageScope, utcDayOf } from "./usage";

export const OPENBIZ_SYSTEM_ACTOR = "system";
export const LIMIT_WARNING_RATIO = 0.8;
const GLOBAL_TARGET = "";

export type StopScope = "agent" | "member" | "all";
export type LimitScope = "default" | "agent" | "member";
export type LimitCap = "runsPerDay" | "parallelRuns" | "dailySpendUsd";

export interface StopRecord {
  readonly scope: StopScope;
  readonly targetId: string | null;
  readonly reason: string;
  readonly setBy: string;
  readonly setAt: string;
}

export interface LimitSettings {
  readonly runsPerDay: number | null;
  readonly parallelRuns: number | null;
  readonly dailySpendUsd: number | null;
}

export interface LimitRecord extends LimitSettings {
  readonly scope: LimitScope;
  readonly targetId: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface LimitBreach {
  readonly scope: UsageScope;
  readonly targetId: string;
  readonly cap: LimitCap;
  readonly limit: number;
  readonly used: number;
}

export interface LimitWarning {
  readonly utcDay: string;
  readonly scope: UsageScope;
  readonly targetId: string;
  readonly cap: LimitCap;
  readonly used: number;
  readonly capValue: number;
  readonly at: string;
}

export interface AgentRecord {
  readonly agentId: string;
  readonly displayName: string | null;
  readonly ownerMemberId: string | null;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface AccessRecord {
  readonly memberId: string;
  readonly agentId: string;
  readonly allowed: boolean;
  readonly updatedAt: string;
  readonly updatedBy: string;
}

export interface OpenBizPolicyOptions {
  readonly db: DatabaseSync;
  readonly audit: AuditLog;
  readonly usage: UsageLedger;
  readonly now: () => Date;
}

const NO_LIMITS: LimitSettings = { runsPerDay: null, parallelRuns: null, dailySpendUsd: null };
const LIMIT_CAPS: readonly LimitCap[] = ["runsPerDay", "parallelRuns", "dailySpendUsd"];

function isRole(value: string): value is OpenBizRole {
  return value === "owner" || value === "admin" || value === "member";
}

function isStopScope(value: string): value is StopScope {
  return value === "agent" || value === "member" || value === "all";
}

function isLimitScope(value: string): value is LimitScope {
  return value === "default" || value === "agent" || value === "member";
}

function isUsageScope(value: string): value is UsageScope {
  return value === "agent" || value === "member";
}

function isLimitCap(value: string): value is LimitCap {
  return value === "runsPerDay" || value === "parallelRuns" || value === "dailySpendUsd";
}

export function isManagerRole(role: OpenBizRole): boolean {
  return role === "owner" || role === "admin";
}

function targetKey(scope: StopScope | LimitScope, targetId: string | null): string {
  return scope === "all" || scope === "default" ? GLOBAL_TARGET : (targetId ?? GLOBAL_TARGET);
}

function storedTarget(value: string): string | null {
  return value === GLOBAL_TARGET ? null : value;
}

function decodeStop(row: SqlRow): StopRecord {
  const scope = rowText(row, "scope");
  return {
    scope: isStopScope(scope) ? scope : "all",
    targetId: storedTarget(rowText(row, "target_id")),
    reason: rowText(row, "reason"),
    setBy: rowText(row, "set_by"),
    setAt: rowText(row, "set_at"),
  };
}

function decodeLimit(row: SqlRow): LimitRecord {
  const scope = rowText(row, "scope");
  return {
    scope: isLimitScope(scope) ? scope : "default",
    targetId: storedTarget(rowText(row, "target_id")),
    runsPerDay: rowOptionalNumber(row, "runs_per_day"),
    parallelRuns: rowOptionalNumber(row, "parallel_runs"),
    dailySpendUsd: rowOptionalNumber(row, "daily_spend_usd"),
    updatedAt: rowText(row, "updated_at"),
    updatedBy: rowText(row, "updated_by"),
  };
}

function decodeWarning(row: SqlRow): LimitWarning {
  const scope = rowText(row, "scope");
  const cap = rowText(row, "cap");
  return {
    utcDay: rowText(row, "day"),
    scope: isUsageScope(scope) ? scope : "agent",
    targetId: rowText(row, "target_id"),
    cap: isLimitCap(cap) ? cap : "runsPerDay",
    used: rowNumber(row, "used"),
    capValue: rowNumber(row, "cap_value"),
    at: rowText(row, "at"),
  };
}

function decodeAgent(row: SqlRow): AgentRecord {
  return {
    agentId: rowText(row, "agent_id"),
    displayName: rowOptionalText(row, "display_name"),
    ownerMemberId: rowOptionalText(row, "owner_member_id"),
    updatedAt: rowText(row, "updated_at"),
    updatedBy: rowText(row, "updated_by"),
  };
}

function decodeMember(row: SqlRow): OpenBizMember {
  const role = rowText(row, "role");
  const name = rowOptionalText(row, "display_name");
  const member: OpenBizMember = { id: rowText(row, "id"), role: isRole(role) ? role : "member" };
  return name === null ? member : { ...member, name };
}

function decodeAccess(row: SqlRow): AccessRecord {
  return {
    memberId: rowText(row, "member_id"),
    agentId: rowText(row, "agent_id"),
    allowed: rowNumber(row, "allowed") === 1,
    updatedAt: rowText(row, "updated_at"),
    updatedBy: rowText(row, "updated_by"),
  };
}

function validLimit(value: number | null, integer: boolean): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0) return null;
  return integer ? Math.trunc(value) : value;
}

export function actorKindOf(by: string): AuditActorKind {
  return by === OPENBIZ_SYSTEM_ACTOR ? "system" : "member";
}

export class OpenBizPolicy {
  readonly #options: OpenBizPolicyOptions;

  constructor(options: OpenBizPolicyOptions) {
    this.#options = options;
  }

  #nowIso(): string {
    return this.#options.now().toISOString();
  }

  #auditChange(by: string, action: string, target: string | null, detail: AuditJson): void {
    this.#options.audit.append({
      actorKind: actorKindOf(by),
      agentId: null,
      memberId: by === OPENBIZ_SYSTEM_ACTOR ? null : by,
      action,
      target,
      decision: "info",
      detail,
    });
  }

  registerAgent(agentId: string, displayName: string | null, by: string): void {
    this.#options.db
      .prepare(
        "INSERT INTO agents (agent_id, display_name, owner_member_id, updated_at, updated_by) VALUES (?, ?, NULL, ?, ?) ON CONFLICT(agent_id) DO UPDATE SET display_name = excluded.display_name",
      )
      .run(agentId, displayName, this.#nowIso(), by);
  }

  setAgentOwner(agentId: string, memberId: string | null, by: string): void {
    const previous = this.ownerOf(agentId);
    this.#options.db
      .prepare(
        "INSERT INTO agents (agent_id, display_name, owner_member_id, updated_at, updated_by) VALUES (?, NULL, ?, ?, ?) ON CONFLICT(agent_id) DO UPDATE SET owner_member_id = excluded.owner_member_id, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
      )
      .run(agentId, memberId, this.#nowIso(), by);
    this.#auditChange(by, "policy.agent_owner_set", agentId, { previousOwner: previous, owner: memberId });
  }

  ownerOf(agentId: string): string | null {
    const row = this.#options.db.prepare("SELECT owner_member_id FROM agents WHERE agent_id = ?").get(agentId);
    return row ? rowOptionalText(row, "owner_member_id") : null;
  }

  listAgents(): AgentRecord[] {
    return this.#options.db.prepare("SELECT * FROM agents ORDER BY agent_id").all().map(decodeAgent);
  }

  upsertMember(member: OpenBizMember, by: string): void {
    const previous = this.member(member.id);
    this.#options.db
      .prepare(
        "INSERT INTO members (id, role, display_name, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET role = excluded.role, display_name = excluded.display_name, updated_at = excluded.updated_at",
      )
      .run(member.id, member.role, member.name ?? null, this.#nowIso());
    if (previous?.role === member.role && previous.name === member.name) return;
    this.#auditChange(by, "policy.member_upserted", member.id, {
      previousRole: previous?.role ?? null,
      role: member.role,
    });
  }

  member(memberId: string): OpenBizMember | null {
    const row = this.#options.db.prepare("SELECT * FROM members WHERE id = ?").get(memberId);
    return row ? decodeMember(row) : null;
  }

  listMembers(): OpenBizMember[] {
    return this.#options.db.prepare("SELECT * FROM members ORDER BY id").all().map(decodeMember);
  }

  setAccess(memberId: string, agentId: string, allowed: boolean, by: string): void {
    this.#options.db
      .prepare(
        "INSERT INTO agent_access (member_id, agent_id, allowed, updated_at, updated_by) VALUES (?, ?, ?, ?, ?) ON CONFLICT(member_id, agent_id) DO UPDATE SET allowed = excluded.allowed, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
      )
      .run(memberId, agentId, allowed ? 1 : 0, this.#nowIso(), by);
    this.#auditChange(by, "policy.access_set", `${memberId}/${agentId}`, { memberId, agentId, allowed });
  }

  listAccess(): AccessRecord[] {
    return this.#options.db.prepare("SELECT * FROM agent_access ORDER BY member_id, agent_id").all().map(decodeAccess);
  }

  visibleAgentIds(memberId: string): ReadonlySet<string> {
    const rows = this.#options.db
      .prepare(
        "SELECT x.agent_id FROM agent_access x JOIN agents a USING (agent_id) WHERE x.member_id = ? AND a.owner_member_id = x.member_id AND x.allowed = 1",
      )
      .all(memberId);
    return new Set(rows.map((row) => rowText(row, "agent_id")));
  }

  mayMemberUseAgent(member: OpenBizMember, agentId: string): OpenBizDecision {
    if (isManagerRole(member.role)) return { allow: true };
    if (this.visibleAgentIds(member.id).has(agentId)) return { allow: true };
    return { allow: false, code: "openbiz.no_access", message: OPENBIZ_MESSAGES.noAccess };
  }

  setStop(scope: StopScope, targetId: string | null, by: string, reason: string): void {
    const target = targetKey(scope, targetId);
    this.#options.db
      .prepare(
        "INSERT INTO stops (scope, target_id, reason, set_by, set_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(scope, target_id) DO UPDATE SET reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at",
      )
      .run(scope, target, reason, by, this.#nowIso());
    this.#auditChange(by, "policy.stop_set", `${scope}:${target}`, { scope, targetId: storedTarget(target), reason });
  }

  clearStop(scope: StopScope, targetId: string | null, by: string): boolean {
    const target = targetKey(scope, targetId);
    const result = this.#options.db.prepare("DELETE FROM stops WHERE scope = ? AND target_id = ?").run(scope, target);
    const cleared = Number(result.changes) > 0;
    this.#auditChange(by, "policy.stop_cleared", `${scope}:${target}`, {
      scope,
      targetId: storedTarget(target),
      cleared,
    });
    return cleared;
  }

  stopFor(agentId: string, memberId: string | null): StopRecord | null {
    const db = this.#options.db;
    const all = db.prepare("SELECT * FROM stops WHERE scope = 'all'").get();
    if (all) return decodeStop(all);
    const agent = db.prepare("SELECT * FROM stops WHERE scope = 'agent' AND target_id = ?").get(agentId);
    if (agent) return decodeStop(agent);
    const members = [memberId, this.ownerOf(agentId)].filter((id): id is string => id !== null);
    for (const id of members) {
      const member = db.prepare("SELECT * FROM stops WHERE scope = 'member' AND target_id = ?").get(id);
      if (member) return decodeStop(member);
    }
    return null;
  }

  listStops(): StopRecord[] {
    return this.#options.db.prepare("SELECT * FROM stops ORDER BY scope, target_id").all().map(decodeStop);
  }

  setLimits(scope: LimitScope, targetId: string | null, settings: LimitSettings, by: string): void {
    const target = targetKey(scope, targetId);
    const runsPerDay = validLimit(settings.runsPerDay, true);
    const parallelRuns = validLimit(settings.parallelRuns, true);
    const dailySpendUsd = validLimit(settings.dailySpendUsd, false);
    this.#options.db
      .prepare(
        "INSERT INTO limits (scope, target_id, runs_per_day, parallel_runs, daily_spend_usd, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(scope, target_id) DO UPDATE SET runs_per_day = excluded.runs_per_day, parallel_runs = excluded.parallel_runs, daily_spend_usd = excluded.daily_spend_usd, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
      )
      .run(scope, target, runsPerDay, parallelRuns, dailySpendUsd, this.#nowIso(), by);
    this.#auditChange(by, "policy.limits_set", `${scope}:${target}`, {
      scope,
      targetId: storedTarget(target),
      runsPerDay,
      parallelRuns,
      dailySpendUsd,
    });
  }

  clearLimits(scope: LimitScope, targetId: string | null, by: string): void {
    const target = targetKey(scope, targetId);
    this.#options.db.prepare("DELETE FROM limits WHERE scope = ? AND target_id = ?").run(scope, target);
    this.#auditChange(by, "policy.limits_cleared", `${scope}:${target}`, { scope, targetId: storedTarget(target) });
  }

  listLimits(): LimitRecord[] {
    return this.#options.db.prepare("SELECT * FROM limits ORDER BY scope, target_id").all().map(decodeLimit);
  }

  effectiveLimits(scope: UsageScope, targetId: string): LimitSettings {
    const db = this.#options.db;
    const own = db.prepare("SELECT * FROM limits WHERE scope = ? AND target_id = ?").get(scope, targetId);
    if (own) return decodeLimit(own);
    const fallback = db.prepare("SELECT * FROM limits WHERE scope = 'default' AND target_id = ?").get(GLOBAL_TARGET);
    return fallback ? decodeLimit(fallback) : NO_LIMITS;
  }

  checkLimits(agentId: string, memberId: string | null, now: Date): LimitBreach | null {
    const utcDay = utcDayOf(now);
    const scopes: { readonly scope: UsageScope; readonly targetId: string }[] = [{ scope: "agent", targetId: agentId }];
    if (memberId !== null) scopes.push({ scope: "member", targetId: memberId });
    let breach: LimitBreach | null = null;
    for (const { scope, targetId } of scopes) {
      const limits = this.effectiveLimits(scope, targetId);
      const totals = this.#options.usage.totals(scope, targetId, utcDay);
      const used: Record<LimitCap, number> = {
        runsPerDay: totals.runsToday,
        parallelRuns: totals.liveRuns,
        dailySpendUsd: totals.spendTodayUsd,
      };
      for (const cap of LIMIT_CAPS) {
        const limit = limits[cap];
        if (limit === null) continue;
        const value = used[cap];
        if (limit > 0 && value >= limit * LIMIT_WARNING_RATIO) {
          this.#recordWarning({ utcDay, scope, targetId, cap, used: value, capValue: limit, at: now.toISOString() });
        }
        if (breach === null && value >= limit) breach = { scope, targetId, cap, limit, used: value };
      }
    }
    return breach;
  }

  #recordWarning(warning: LimitWarning): void {
    const inserted = this.#options.db
      .prepare(
        "INSERT OR IGNORE INTO limit_warnings (day, scope, target_id, cap, used, cap_value, at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(warning.utcDay, warning.scope, warning.targetId, warning.cap, warning.used, warning.capValue, warning.at);
    if (Number(inserted.changes) === 0) return;
    this.#options.audit.append({
      actorKind: "system",
      agentId: warning.scope === "agent" ? warning.targetId : null,
      memberId: warning.scope === "member" ? warning.targetId : null,
      action: "limit.warning",
      target: `${warning.scope}:${warning.targetId}:${warning.cap}`,
      decision: "info",
      detail: {
        utcDay: warning.utcDay,
        cap: warning.cap,
        used: warning.used,
        capValue: warning.capValue,
        ratio: LIMIT_WARNING_RATIO,
      },
    });
  }

  listWarnings(options: { readonly utcDay?: string } = {}): LimitWarning[] {
    const db = this.#options.db;
    const rows =
      options.utcDay === undefined
        ? db.prepare("SELECT * FROM limit_warnings ORDER BY at DESC").all()
        : db.prepare("SELECT * FROM limit_warnings WHERE day = ? ORDER BY at DESC").all(options.utcDay);
    return rows.map(decodeWarning);
  }
}
