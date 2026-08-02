import { describe, expect, it, vi } from "vitest";
import { BiTimeoutError } from "../src/errors.js";
import { executeHttp } from "../src/http.js";
import type { BiAdapter, HttpRequestSpec } from "../src/types.js";

const SPEC: HttpRequestSpec = {
  url: "https://bi.example-invented.test/query",
  method: "POST",
  headers: {},
  body: "{}",
};

function fakeAdapter(retryableStatuses: number[]): Pick<BiAdapter, "isRetryable"> {
  return {
    isRetryable: (_err, status) => (status !== undefined ? retryableStatuses.includes(status) : true),
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status });
}

describe("executeHttp — retries", () => {
  it("retries on 429 then succeeds", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return calls < 3 ? jsonResponse(429, {}) : jsonResponse(200, { ok: true });
    });
    const result = await executeHttp(SPEC, {
      timeoutMs: 1000,
      retries: { attempts: 5, baseDelayMs: 1, maxDelayMs: 5, jitter: false },
      adapter: fakeAdapter([429]),
      fetchImpl,
      sleep: async () => {},
      random: () => 0,
      queryPreview: "SELECT 1",
    });
    expect(result.status).toBe(200);
    expect(calls).toBe(3);
  });

  it("does not retry on 400", async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => {
      calls += 1;
      return jsonResponse(400, { error: "bad query" });
    });
    await expect(
      executeHttp(SPEC, {
        timeoutMs: 1000,
        retries: { attempts: 5, baseDelayMs: 1, maxDelayMs: 5, jitter: false },
        adapter: fakeAdapter([429]),
        fetchImpl,
        sleep: async () => {},
        random: () => 0,
        queryPreview: "SELECT 1",
      }),
    ).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it("aborts and throws BiTimeoutError on timeout", async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("aborted");
            err.name = "AbortError";
            reject(err);
          });
        }),
    );
    await expect(
      executeHttp(SPEC, {
        timeoutMs: 5,
        retries: { attempts: 2, baseDelayMs: 1, maxDelayMs: 5, jitter: false },
        adapter: fakeAdapter([]),
        fetchImpl,
        sleep: async () => {},
        random: () => 0,
        queryPreview: "SELECT 1",
      }),
    ).rejects.toThrow(BiTimeoutError);
  });
});
