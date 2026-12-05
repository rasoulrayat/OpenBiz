import type { ServerAuditChange, ServerAuditEntry } from "@openbot/contracts/ipc";
import { ORG_AUDIT_BATCH_LIMIT, type OrgAuditEvent } from "./org-contract";

const SUMMARY_LIMIT = 1000;

function summarize(change: ServerAuditChange): string {
  switch (change.kind) {
    case "member-joined":
      return `${change.member.name} joined as ${change.role}`;
    case "member-removed":
      return `${change.member.name} was removed`;
    case "member-role":
      return `${change.member.name} changed from ${change.from} to ${change.to}`;
    case "role-created":
      return `Role ${change.role.name} was created`;
    case "role-renamed":
      return `Role ${change.from} was renamed to ${change.to}`;
    case "role-deleted":
      return `Role ${change.role.name} was deleted`;
    case "role-member":
      return `${change.member.name} was ${change.added ? "added to" : "removed from"} role ${change.role.name}`;
    case "agent-level":
      return `${change.role?.name ?? "Everyone"} on ${change.agent.name} changed from ${change.from} to ${change.to}`;
  }
}

export function toOrgAuditEvent(entry: ServerAuditEntry): OrgAuditEvent {
  return {
    id: entry.id,
    at: entry.at,
    kind: entry.change.kind,
    actor: entry.actor?.name ?? null,
    summary: summarize(entry.change).slice(0, SUMMARY_LIMIT),
  };
}

export function newAuditEntries(
  entries: readonly ServerAuditEntry[],
  uploaded: ReadonlySet<string>,
): ServerAuditEntry[] {
  return entries.filter((entry) => !uploaded.has(entry.id)).reverse();
}

export function auditBatches(events: readonly OrgAuditEvent[]): OrgAuditEvent[][] {
  const batches: OrgAuditEvent[][] = [];
  for (let start = 0; start < events.length; start += ORG_AUDIT_BATCH_LIMIT)
    batches.push(events.slice(start, start + ORG_AUDIT_BATCH_LIMIT));
  return batches;
}
