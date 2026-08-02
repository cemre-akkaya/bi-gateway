import { describe, expect, it, vi } from "vitest";
import { createGateway } from "../src/index.js";
import { StatementRejectedError } from "../src/errors.js";
import type { AdapterResult, BiAdapter, TranslatedQuery } from "../src/types.js";

function fakeAdapter(name = "fake"): BiAdapter {
  return {
    name,
    buildRequest: (q) => ({
      url: "https://fake.example-invented.test", method: "POST", headers: {},
      body: JSON.stringify(q),
    }),
    parseResponse: () => {
      throw new Error("parseResponse is bypassed in these tests via a fetch stub");
    },
    isRetryable: () => false,
  };
}

function stubFetchFor(result: AdapterResult) {
  return vi.fn(async () => new Response(JSON.stringify({ __result: result }), { status: 200 }));
}

// override parseResponse to read the stub's envelope
function withStubbedParse(adapter: BiAdapter): BiAdapter {
  return {
    ...adapter,
    parseResponse: (raw) => (raw as { __result: AdapterResult }).__result,
  };
}

describe("Gateway — statement guard", () => {
  it("rejects a non-SELECT/WITH statement in strict mode", async () => {
    const adapter = withStubbedParse(fakeAdapter());
    const gw = createGateway({ adapter, strict: true });
    await expect(gw.query("DELETE FROM accounts")).rejects.toThrow(StatementRejectedError);
  });

  it("rejects a statement separator outside a literal", async () => {
    const adapter = withStubbedParse(fakeAdapter());
    const gw = createGateway({ adapter, strict: true });
    await expect(gw.query("SELECT 1; DROP TABLE accounts")).rejects.toThrow(StatementRejectedError);
  });

  it("allows a semicolon inside a string literal", async () => {
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1]], rowCount: 1 };
    const adapter = withStubbedParse(fakeAdapter());
    const gw = createGateway({ adapter, strict: true });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = stubFetchFor(result) as unknown as typeof fetch;
    try {
      const rows = await gw.query("SELECT 'a;b' AS label WHERE 1 = $1", [1]);
      expect(rows).toEqual([{ x: 1 }]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("WITH is accepted as a leading token", async () => {
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1]], rowCount: 1 };
    const adapter = withStubbedParse(fakeAdapter());
    const gw = createGateway({ adapter, strict: true });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = stubFetchFor(result) as unknown as typeof fetch;
    try {
      const rows = await gw.query("WITH t AS (SELECT 1 AS x) SELECT * FROM t");
      expect(rows).toEqual([{ x: 1 }]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("non-strict mode allows a non-SELECT statement to reach the adapter", async () => {
    const result: AdapterResult = { columns: [], rows: [], rowCount: 0 };
    const adapter = withStubbedParse(fakeAdapter());
    const gw = createGateway({ adapter, strict: false, cache: { enabled: false } });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = stubFetchFor(result) as unknown as typeof fetch;
    try {
      await expect(gw.query("UPDATE accounts SET x = 1")).resolves.toEqual([]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe("Gateway — construction", () => {
  it("throws at construction when no adapter is given", () => {
    expect(() => createGateway({} as never)).toThrow();
  });
});

describe("Gateway — truncation", () => {
  it("throws ResultTruncatedError in strict mode when the adapter reports truncation", async () => {
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1]], rowCount: 1, truncated: true };
    const adapter = withStubbedParse(fakeAdapter());
    const gw = createGateway({ adapter, strict: true });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = stubFetchFor(result) as unknown as typeof fetch;
    try {
      await expect(gw.query("SELECT x FROM t")).rejects.toThrow(/truncated/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
