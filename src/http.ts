/**
 * fetch wrapper: timeout, retry, backoff. Zero runtime dependencies —
 * native fetch only.
 */

import { BiQueryError, BiTimeoutError } from "./errors.js";
import type { BiAdapter, HttpRequestSpec, RetryConfig } from "./types.js";

export interface FetchLike {
  (input: string, init?: RequestInit): Promise<Response>;
}

export interface HttpExecuteOptions {
  timeoutMs: number;
  retries: RetryConfig;
  adapter: Pick<BiAdapter, "isRetryable">;
  fetchImpl?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  queryPreview: string;
  /** Never retry after a client-side timeout abort unless explicitly enabled. */
  retryOnTimeout?: boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function executeHttp(
  spec: HttpRequestSpec,
  opts: HttpExecuteOptions,
): Promise<{ raw: unknown; status: number; attempts: number }> {
  const fetchImpl = opts.fetchImpl ?? (globalThis.fetch as FetchLike);
  const sleep = opts.sleep ?? defaultSleep;
  const random = opts.random ?? Math.random;
  const { attempts, baseDelayMs, maxDelayMs, jitter } = opts.retries;

  let lastError: unknown;
  for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    const start = Date.now();
    try {
      const response = await fetchImpl(spec.url, {
        method: spec.method,
        headers: spec.headers,
        body: spec.body,
        signal: controller.signal,
      });
      clearTimeout(timer);
      const raw: unknown = await response.json().catch(() => undefined);
      if (response.status >= 400) {
        const retryable = opts.adapter.isRetryable(undefined, response.status);
        if (retryable && attempt < attempts) {
          await backoff(attempt, baseDelayMs, maxDelayMs, jitter, random, sleep);
          continue;
        }
        throw new BiQueryError(`BI query API returned HTTP ${response.status}`, response.status, raw);
      }
      return { raw, status: response.status, attempts: attempt };
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof BiQueryError) throw err;
      const isAbort = err instanceof Error && err.name === "AbortError";
      if (isAbort) {
        if (opts.retryOnTimeout && attempt < attempts) {
          await backoff(attempt, baseDelayMs, maxDelayMs, jitter, random, sleep);
          continue;
        }
        throw new BiTimeoutError(
          `query timed out after ${Date.now() - start}ms`,
          Date.now() - start,
          opts.queryPreview,
        );
      }
      lastError = err;
      const retryable = opts.adapter.isRetryable(err);
      if (retryable && attempt < attempts) {
        await backoff(attempt, baseDelayMs, maxDelayMs, jitter, random, sleep);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function backoff(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitter: boolean,
  random: () => number,
  sleep: (ms: number) => Promise<void>,
): Promise<void> {
  const exp = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
  const delay = jitter ? exp * (0.5 + random() * 0.5) : exp;
  await sleep(delay);
}
