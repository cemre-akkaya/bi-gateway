import { afterEach, describe, expect, it, vi } from "vitest";
import { createGateway } from "../src/index.js";
import type { AdapterResult, BiAdapter } from "../src/types.js";

function fakeAdapter(): BiAdapter {
  return {
    name: "fake",
    buildRequest: (q) => ({
      url: "https://fake.example-invented.test", method: "POST", headers: {},
      body: JSON.stringify(q),
    }),
    parseResponse: (raw) => (raw as { __result: AdapterResult }).__result,
    isRetryable: () => false,
  };
}

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Gateway — cache and single-flight", () => {
  it("a cached query does not hit the network twice", async () => {
    let calls = 0;
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1]], rowCount: 1 };
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify({ __result: result }), { status: 200 });
    }) as unknown as typeof fetch;

    const gw = createGateway({ adapter: fakeAdapter(), strict: true });
    await gw.query("SELECT x FROM t WHERE a = $1", [1]);
    await gw.query("SELECT x FROM t WHERE a = $1", [1]);
    expect(calls).toBe(1);
  });

  it("invalidate() clears the cache and the next call hits the network", async () => {
    let calls = 0;
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1]], rowCount: 1 };
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify({ __result: result }), { status: 200 });
    }) as unknown as typeof fetch;

    const gw = createGateway({ adapter: fakeAdapter(), strict: true });
    await gw.query("SELECT x FROM t WHERE a = $1", [1]);
    gw.invalidate();
    await gw.query("SELECT x FROM t WHERE a = $1", [1]);
    expect(calls).toBe(2);
  });

  it("per-call cache: false bypasses the cache", async () => {
    let calls = 0;
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1]], rowCount: 1 };
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      return new Response(JSON.stringify({ __result: result }), { status: 200 });
    }) as unknown as typeof fetch;

    const gw = createGateway({ adapter: fakeAdapter(), strict: true });
    await gw.query("SELECT x FROM t WHERE a = $1", [1], { cache: false });
    await gw.query("SELECT x FROM t WHERE a = $1", [1], { cache: false });
    expect(calls).toBe(2);
  });

  it("N concurrent identical calls collapse into one network request (single-flight)", async () => {
    let calls = 0;
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1]], rowCount: 1 };
    globalThis.fetch = vi.fn(async () => {
      calls += 1;
      await new Promise((resolve) => setTimeout(resolve, 5));
      return new Response(JSON.stringify({ __result: result }), { status: 200 });
    }) as unknown as typeof fetch;

    const gw = createGateway({ adapter: fakeAdapter(), strict: true });
    await Promise.all(
      Array.from({ length: 5 }, () => gw.query("SELECT x FROM t WHERE a = $1", [1])),
    );
    expect(calls).toBe(1);
  });

  it("queryOne throws on more than one row", async () => {
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[1], [2]], rowCount: 2 };
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ __result: result }), { status: 200 }),
    ) as unknown as typeof fetch;
    const gw = createGateway({ adapter: fakeAdapter(), strict: true, cache: { enabled: false } });
    await expect(gw.queryOne("SELECT x FROM t")).rejects.toThrow(/at most one row/);
  });

  it("queryValue returns the single cell", async () => {
    const result: AdapterResult = { columns: [{ name: "x" }], rows: [[42]], rowCount: 1 };
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ __result: result }), { status: 200 }),
    ) as unknown as typeof fetch;
    const gw = createGateway({ adapter: fakeAdapter(), strict: true, cache: { enabled: false } });
    const value = await gw.queryValue<number>("SELECT x FROM t");
    expect(value).toBe(42);
  });

  it("healthcheck runs a trivial round trip", async () => {
    const result: AdapterResult = { columns: [{ name: "ok" }], rows: [[1]], rowCount: 1 };
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ __result: result }), { status: 200 }),
    ) as unknown as typeof fetch;
    const gw = createGateway({ adapter: fakeAdapter(), strict: true });
    await expect(gw.healthcheck()).resolves.toBe(true);
  });
});
