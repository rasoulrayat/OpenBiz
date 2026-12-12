import type { DatabaseSync } from "node:sqlite";
import { withTransaction } from "../database/sqlite-transaction";
import type { AuditLog } from "./audit";
import type { OpenBizRunEnd, OpenBizRunStart } from "./contract";
import { rowNumber, rowOptionalNumber, rowOptionalText, rowText, type SqlRow } from "./rows";

export function utcDayOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function utcDayOfIso(iso: string, fallback: Date): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? utcDayOf(fallback) : utcDayOf(parsed);
}

const TOKENS_PER_PRICE_UNIT = 1_000_000;
// Side-session receipts contribute cost and tokens, but do not consume another user run.
const RUN_COUNT = "COUNT(CASE WHEN run_id NOT GLOB 'side:*' THEN 1 END)";

export interface ModelPrice {
  readonly model: string;
  readonly inputUsdPerMtok: number;
  readonly outputUsdPerMtok: number;
  readonly cachedInputUsdPerMtok: number | null;
}

export type RunCostSource = "estimate" | "price_table" | "unpriced";

export interface RunCost {
  readonly costUsd: number;
  readonly priced: boolean;
  readonly source: RunCostSource;
}

export interface RunRecord {
  readonly runId: string;
  readonly agentId: string;
  readonly memberId: string | null;
  readonly model: string | null;
  readonly startedAt: string;
  readonly utcDay: string;
  readonly endedAt: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly costUsd: number;
  readonly priced: boolean;
}

export interface UsageGroup {
  readonly key: string | null;
  readonly runs: number;
  readonly liveRuns: number;
  readonly costUsd: number;
  readonly unpricedRuns: number;
}

export interface UsageSummary {
  readonly utcDay: string;
  readonly totalRuns: number;
  readonly totalCostUsd: number;
  readonly byMember: readonly UsageGroup[];
  readonly byAgent: readonly UsageGroup[];
  readonly byModel: readonly UsageGroup[];
}

export type UsageScope = "agent" | "member";

export interface UsageTotals {
  readonly runsToday: number;
  readonly liveRuns: number;
  readonly spendTodayUsd: number;
}

export interface UsageLedgerOptions {
  readonly db: DatabaseSync;
  readonly audit: AuditLog;
  readonly now: () => Date;
}

function decodeRun(row: SqlRow): RunRecord {
  return {
    runId: rowText(row, "run_id"),
    agentId: rowText(row, "agent_id"),
    memberId: rowOptionalText(row, "member_id"),
    model: rowOptionalText(row, "model"),
    startedAt: rowText(row, "started_at"),
    utcDay: rowText(row, "utc_day"),
    endedAt: rowOptionalText(row, "ended_at"),
    inputTokens: rowNumber(row, "input_tokens"),
    outputTokens: rowNumber(row, "output_tokens"),
    cachedInputTokens: rowNumber(row, "cached_input_tokens"),
    costUsd: rowNumber(row, "cost_usd"),
    priced: rowNumber(row, "priced") === 1,
  };
}

function decodeGroup(row: SqlRow): UsageGroup {
  return {
    key: rowOptionalText(row, "group_key"),
    runs: rowNumber(row, "runs"),
    liveRuns: rowNumber(row, "live_runs"),
    costUsd: rowNumber(row, "cost_usd"),
    unpricedRuns: rowNumber(row, "unpriced_runs"),
  };
}

function nonNegativeCount(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0;
}

export class UsageLedger {
  readonly #options: UsageLedgerOptions;

  constructor(options: UsageLedgerOptions) {
    this.#options = options;
  }

  setModelPrice(price: ModelPrice, by: string): void {
    this.#options.db
      .prepare(
        "INSERT INTO model_prices (model, input_usd_per_mtok, output_usd_per_mtok, cached_input_usd_per_mtok, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(model) DO UPDATE SET input_usd_per_mtok = excluded.input_usd_per_mtok, output_usd_per_mtok = excluded.output_usd_per_mtok, cached_input_usd_per_mtok = excluded.cached_input_usd_per_mtok, updated_at = excluded.updated_at, updated_by = excluded.updated_by",
      )
      .run(
        price.model,
        price.inputUsdPerMtok,
        price.outputUsdPerMtok,
        price.cachedInputUsdPerMtok,
        this.#options.now().toISOString(),
        by,
      );
    this.#options.audit.append({
      actorKind: "member",
      agentId: null,
      memberId: by,
      action: "usage.model_price_set",
      target: price.model,
      decision: "info",
      detail: {
        inputUsdPerMtok: price.inputUsdPerMtok,
        outputUsdPerMtok: price.outputUsdPerMtok,
        cachedInputUsdPerMtok: price.cachedInputUsdPerMtok,
      },
    });
  }

  modelPrice(model: string): ModelPrice | null {
    const row = this.#options.db.prepare("SELECT * FROM model_prices WHERE model = ?").get(model);
    if (!row) return null;
    return {
      model: rowText(row, "model"),
      inputUsdPerMtok: rowNumber(row, "input_usd_per_mtok"),
      outputUsdPerMtok: rowNumber(row, "output_usd_per_mtok"),
      cachedInputUsdPerMtok: rowOptionalNumber(row, "cached_input_usd_per_mtok"),
    };
  }

  listModelPrices(): ModelPrice[] {
    return this.#options.db
      .prepare("SELECT model FROM model_prices ORDER BY model")
      .all()
      .map((row) => this.modelPrice(rowText(row, "model")))
      .filter((price): price is ModelPrice => price !== null);
  }

  costOf(run: OpenBizRunEnd): RunCost {
    if (run.estimatedCostUsd !== null && Number.isFinite(run.estimatedCostUsd) && run.estimatedCostUsd >= 0) {
      return { costUsd: run.estimatedCostUsd, priced: true, source: "estimate" };
    }
    // Free OpenRouter models ("...:free") cost nothing by definition.
    // Without this they were reported as unpriced, which broke spend totals.
    if (run.model !== null && run.model.endsWith(":free")) {
      return { costUsd: 0, priced: true, source: "price_table" };
    }
    const price = run.model === null ? null : this.modelPrice(run.model);
    if (!price) return { costUsd: 0, priced: false, source: "unpriced" };
    const cachedPrice = price.cachedInputUsdPerMtok ?? price.inputUsdPerMtok;
    const costUsd =
      (nonNegativeCount(run.inputTokens) * price.inputUsdPerMtok +
        nonNegativeCount(run.outputTokens) * price.outputUsdPerMtok +
        nonNegativeCount(run.cachedInputTokens) * cachedPrice) /
      TOKENS_PER_PRICE_UNIT;
    return { costUsd, priced: true, source: "price_table" };
  }

  runStarted(run: OpenBizRunStart): void {
    const now = this.#options.now();
    const inserted = this.#options.db
      .prepare(
        "INSERT OR IGNORE INTO runs (run_id, agent_id, member_id, model, started_at, utc_day) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(run.runId, run.agentId, run.memberId, run.model, run.startedAt, utcDayOfIso(run.startedAt, now));
    if (Number(inserted.changes) === 0) return;
    this.#options.audit.append({
      actorKind: "agent",
      agentId: run.agentId,
      memberId: run.memberId,
      action: "run.started",
      target: run.runId,
      decision: "info",
      detail: { model: run.model },
    });
  }

  recordSideUsage(run: OpenBizRunEnd, memberId: string | null): boolean {
    const db = this.#options.db;
    if (this.run(run.runId)) return false;
    return withTransaction(db, () => {
      const cost = this.costOf(run);
      const result = db
        .prepare(
          "INSERT INTO runs (run_id,agent_id,member_id,model,started_at,utc_day,ended_at,input_tokens,output_tokens,cached_input_tokens,cost_usd,priced,cost_source) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(run_id) DO NOTHING",
        )
        .run(
          run.runId,
          run.agentId,
          memberId,
          run.model,
          run.endedAt,
          utcDayOfIso(run.endedAt, this.#options.now()),
          run.endedAt,
          nonNegativeCount(run.inputTokens),
          nonNegativeCount(run.outputTokens),
          nonNegativeCount(run.cachedInputTokens),
          cost.costUsd,
          cost.priced ? 1 : 0,
          cost.source,
        );
      if (!result.changes) return false;
      this.#options.audit.append({
        actorKind: "agent",
        agentId: run.agentId,
        memberId,
        action: "usage.side_recorded",
        target: run.runId,
        decision: "info",
        detail: { model: run.model, costUsd: cost.costUsd, priced: cost.priced },
      });
      return true;
    });
  }

  runEnded(run: OpenBizRunEnd): RunCost {
    const db = this.#options.db;
    const cost = this.costOf(run);
    db.prepare(
      "INSERT OR IGNORE INTO runs (run_id, agent_id, member_id, model, started_at, utc_day) VALUES (?, ?, NULL, ?, ?, ?)",
    ).run(run.runId, run.agentId, run.model, run.endedAt, utcDayOfIso(run.endedAt, this.#options.now()));
    db.prepare(
      "UPDATE runs SET ended_at = ?, model = COALESCE(?, model), input_tokens = ?, output_tokens = ?, cached_input_tokens = ?, cost_usd = ?, priced = ?, cost_source = ? WHERE run_id = ?",
    ).run(
      run.endedAt,
      run.model,
      nonNegativeCount(run.inputTokens),
      nonNegativeCount(run.outputTokens),
      nonNegativeCount(run.cachedInputTokens),
      cost.costUsd,
      cost.priced ? 1 : 0,
      cost.source,
      run.runId,
    );
    const stored = this.run(run.runId);
    this.#options.audit.append({
      actorKind: "agent",
      agentId: run.agentId,
      memberId: stored?.memberId ?? null,
      action: "run.ended",
      target: run.runId,
      decision: "info",
      detail: { model: run.model, costUsd: cost.costUsd, priced: cost.priced, source: cost.source },
    });
    return cost;
  }

  run(runId: string): RunRecord | null {
    const row = this.#options.db.prepare("SELECT * FROM runs WHERE run_id = ?").get(runId);
    return row ? decodeRun(row) : null;
  }

  liveRuns(): RunRecord[] {
    return this.#options.db
      .prepare("SELECT * FROM runs WHERE ended_at IS NULL ORDER BY started_at, rowid")
      .all()
      .map(decodeRun);
  }

  totals(scope: UsageScope, targetId: string, utcDay: string): UsageTotals {
    const column = scope === "agent" ? "agent_id" : "member_id";
    const today = this.#options.db
      .prepare(
        `SELECT ${RUN_COUNT} AS runs, COALESCE(SUM(cost_usd), 0) AS cost_usd FROM runs WHERE ${column} = ? AND utc_day = ?`,
      )
      .get(targetId, utcDay);
    const live = this.#options.db
      .prepare(`SELECT COUNT(*) AS live FROM runs WHERE ${column} = ? AND ended_at IS NULL`)
      .get(targetId);
    return {
      runsToday: today ? rowNumber(today, "runs") : 0,
      spendTodayUsd: today ? rowNumber(today, "cost_usd") : 0,
      liveRuns: live ? rowNumber(live, "live") : 0,
    };
  }

  summary(options: { readonly utcDay?: string } = {}): UsageSummary {
    const utcDay = options.utcDay ?? utcDayOf(this.#options.now());
    const grouped = (column: string): UsageGroup[] =>
      this.#options.db
        .prepare(
          `SELECT ${column} AS group_key, ${RUN_COUNT} AS runs, SUM(CASE WHEN ended_at IS NULL THEN 1 ELSE 0 END) AS live_runs, COALESCE(SUM(cost_usd), 0) AS cost_usd, SUM(CASE WHEN ended_at IS NOT NULL AND priced = 0 THEN 1 ELSE 0 END) AS unpriced_runs FROM runs WHERE utc_day = ? GROUP BY ${column} ORDER BY cost_usd DESC, group_key`,
        )
        .all(utcDay)
        .map(decodeGroup);
    const byAgent = grouped("agent_id");
    return {
      utcDay,
      totalRuns: byAgent.reduce((sum, group) => sum + group.runs, 0),
      totalCostUsd: byAgent.reduce((sum, group) => sum + group.costUsd, 0),
      byMember: grouped("member_id"),
      byAgent,
      byModel: grouped("model"),
    };
  }
}
