import { ResultTruncatedError } from "./errors.js";
import type { AdapterResult } from "./types.js";

export function mapRows<T extends Record<string, unknown>>(
  result: AdapterResult,
  rowMapper?: (row: Record<string, unknown>) => Record<string, unknown>,
): T[] {
  const names = result.columns.map((c) => c.name);
  const seen = new Set<string>();
  for (const name of names) {
    if (seen.has(name)) {
      throw new Error(`duplicate column name '${name}' in result set; cannot map to objects`);
    }
    seen.add(name);
  }

  return result.rows.map((row) => {
    const obj: Record<string, unknown> = {};
    names.forEach((name, i) => {
      obj[name] = row[i];
    });
    return (rowMapper ? rowMapper(obj) : obj) as T;
  });
}

export function assertNotTruncated(result: AdapterResult, strict: boolean): void {
  if (!result.truncated) return;
  if (strict) {
    throw new ResultTruncatedError(
      "result set was truncated by the BI tool's server-side cap; the row count " +
        "returned is not the row count that matched. Narrow the query or accept " +
        "the truncation explicitly (strict: false).",
    );
  }
  // eslint-disable-next-line no-console
  console.warn(
    "[bi-gateway] result truncated by the BI tool's server-side cap — " +
      "row count may not reflect the true match count",
  );
}

export function coerceValue(value: unknown, kind: "numeric-string" | "iso-date"): unknown {
  if (value === null || value === undefined) return value;
  if (kind === "numeric-string" && typeof value === "string" && /^-?\d+(\.\d+)?$/.test(value)) {
    return Number(value);
  }
  if (kind === "iso-date" && typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? value : parsed;
  }
  return value;
}
