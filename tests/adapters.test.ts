import { describe, expect, it } from "vitest";
import { BiQueryError } from "../src/errors.js";
import { genericBiAdapter } from "../src/adapters/generic.js";
import type { TranslatedQuery } from "../src/types.js";

const TRANSLATED: TranslatedQuery = {
  sql: "SELECT id, name FROM accounts WHERE region = {{p1}}",
  tags: { p1: { name: "p1", type: "text", displayName: "p1" } },
  bindings: [{ tagName: "p1", type: "text", value: "north" }],
  inlinedNullIndexes: [],
};

const adapter = genericBiAdapter({
  baseUrl: "https://bi.example-invented.test",
  token: "fake-token",
  databaseId: 1,
});

describe("genericBiAdapter — request shape", () => {
  it("never interpolates parameter values into the SQL string (they travel in `parameters` instead)", () => {
    const spec = adapter.buildRequest(TRANSLATED, { timeoutMs: 1000, cacheKey: "k" });
    const body = JSON.parse(String(spec.body)) as { native: { query: string }; parameters: unknown[] };
    expect(body.native.query).not.toContain("north"); // the SQL text is clean
    expect(body.native.query).toContain("{{p1}}");
    expect(body.parameters).toContainEqual(
      expect.objectContaining({ value: "north" }), // the value travels in the param array
    );
  });

  it("sends the token in the configured auth header", () => {
    const spec = adapter.buildRequest(TRANSLATED, { timeoutMs: 1000, cacheKey: "k" });
    expect(spec.headers["X-Api-Key"]).toBe("fake-token");
  });

  it("respects a custom auth header name", () => {
    const custom = genericBiAdapter({
      baseUrl: "https://bi.example-invented.test", token: "t", databaseId: 1,
      authHeaderName: "Authorization",
    });
    const spec = custom.buildRequest(TRANSLATED, { timeoutMs: 1000, cacheKey: "k" });
    expect(spec.headers.Authorization).toBe("t");
    expect(spec.headers["X-Api-Key"]).toBeUndefined();
  });
});

describe("genericBiAdapter — response parsing (fixtures)", () => {
  it("parses a normal result", () => {
    const result = adapter.parseResponse(
      { data: { rows: [[1, "Acme"]], cols: [{ name: "id" }, { name: "name" }] }, row_count: 1 },
      200,
    );
    expect(result.rowCount).toBe(1);
    expect(result.columns.map((c) => c.name)).toEqual(["id", "name"]);
  });

  it("parses an empty result", () => {
    const result = adapter.parseResponse({ data: { rows: [], cols: [] }, row_count: 0 }, 200);
    expect(result.rows).toEqual([]);
  });

  it("throws BiQueryError on an API-level error with HTTP 200", () => {
    expect(() => adapter.parseResponse({ error: "syntax error near SELECT" }, 200)).toThrow(
      BiQueryError,
    );
  });

  it("handles malformed JSON (undefined raw) without crashing", () => {
    const result = adapter.parseResponse(undefined, 200);
    expect(result.rows).toEqual([]);
    expect(result.rowCount).toBe(0);
  });

  it("detects a truncated result from row_count vs rows.length disagreement", () => {
    const result = adapter.parseResponse(
      { data: { rows: [[1]], cols: [{ name: "id" }] }, row_count: 5000 },
      200,
    );
    expect(result.truncated).toBe(true);
  });

  it("does not flag truncation when counts agree", () => {
    const result = adapter.parseResponse(
      { data: { rows: [[1]], cols: [{ name: "id" }] }, row_count: 1 },
      200,
    );
    expect(result.truncated).toBeFalsy();
  });
});

describe("genericBiAdapter — retryability", () => {
  it("429 and 502-504 are retryable", () => {
    expect(adapter.isRetryable(undefined, 429)).toBe(true);
    expect(adapter.isRetryable(undefined, 502)).toBe(true);
    expect(adapter.isRetryable(undefined, 503)).toBe(true);
    expect(adapter.isRetryable(undefined, 504)).toBe(true);
  });

  it("400 and 401 are not retryable", () => {
    expect(adapter.isRetryable(undefined, 400)).toBe(false);
    expect(adapter.isRetryable(undefined, 401)).toBe(false);
  });
});
