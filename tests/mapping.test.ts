import { describe, expect, it } from "vitest";
import { coerceValue, mapRows } from "../src/mapping.js";
import type { AdapterResult } from "../src/types.js";

describe("mapRows", () => {
  it("maps rows+cols to keyed objects", () => {
    const result: AdapterResult = {
      columns: [{ name: "id" }, { name: "name" }],
      rows: [[1, "Acme"], [2, "Beta"]],
      rowCount: 2,
    };
    expect(mapRows(result)).toEqual([{ id: 1, name: "Acme" }, { id: 2, name: "Beta" }]);
  });

  it("throws on duplicate column names rather than silently overwriting", () => {
    const result: AdapterResult = {
      columns: [{ name: "id" }, { name: "id" }],
      rows: [[1, 2]],
      rowCount: 1,
    };
    expect(() => mapRows(result)).toThrow(/duplicate column/);
  });

  it("applies a rowMapper for coercion", () => {
    const result: AdapterResult = {
      columns: [{ name: "count" }],
      rows: [["42"]],
      rowCount: 1,
    };
    const mapped = mapRows(result, (row) => ({
      ...row,
      count: coerceValue(row.count, "numeric-string"),
    }));
    expect(mapped[0]?.count).toBe(42);
  });

  it("coerceValue passes through null unchanged", () => {
    expect(coerceValue(null, "numeric-string")).toBeNull();
  });

  it("coerceValue parses an ISO date string", () => {
    const coerced = coerceValue("2031-01-01T00:00:00.000Z", "iso-date");
    expect(coerced).toBeInstanceOf(Date);
  });
});
