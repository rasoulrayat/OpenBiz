import type { SQLOutputValue } from "node:sqlite";
import { OPENBIZ_MESSAGES } from "./messages";

export type SqlRow = Record<string, SQLOutputValue>;

function invalidRow(key: string): Error {
  return new Error(`${OPENBIZ_MESSAGES.invalidRow} (${key})`);
}

export function rowText(row: SqlRow, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw invalidRow(key);
  return value;
}

export function rowOptionalText(row: SqlRow, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw invalidRow(key);
  return value;
}

export function rowNumber(row: SqlRow, key: string): number {
  const value = row[key];
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw invalidRow(key);
}

export function rowOptionalNumber(row: SqlRow, key: string): number | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  return rowNumber(row, key);
}
