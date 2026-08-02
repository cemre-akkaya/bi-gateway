import { MemoryStore, SingleFlight, hashKey, type CacheStore } from "./cache.js";
import { StatementRejectedError } from "./errors.js";
import { executeHttp } from "./http.js";
import { assertNotTruncated, mapRows } from "./mapping.js";
import { sqlNull, translate } from "./translate.js";
import type {
  AdapterResult,
  BiAdapter,
  CacheConfig,
  GatewayConfig,
  ParamValue,
  QueryEvent,
  QueryOptions,
  RetryConfig,
} from "./types.js";

export * from "./types.js";
export * from "./errors.js";
export { translate, sqlNull } from "./translate.js";
export { genericBiAdapter, type GenericAdapterConfig } from "./adapters/generic.js";
export { MemoryStore, type CacheStore } from "./cache.js";
export { mapRows } from "./mapping.js";

const DEFAULT_RETRIES: RetryConfig = { attempts: 3, baseDelayMs: 250, maxDelayMs: 4_000, jitter: true };
const DEFAULT_CACHE: CacheConfig = { enabled: true, ttlMs: 60_000, maxEntries: 500 };
const DEFAULT_TIMEOUT_MS = 30_000;

// First significant token must be SELECT or WITH; a bare statement separator
// outside a literal is rejected too. Guardrail against accident, not a
// security boundary — the real boundary is the BI tool's read-only connection.
const STATEMENT_GUARD = /^\s*(--[^\n]*\n|\s)*\b(select|with)\b/i;

function checkStatementGuard(sql: string): void {
  if (!STATEMENT_GUARD.test(sql)) {
    throw new StatementRejectedError(
      "strict mode rejects queries whose first significant token is not SELECT or " +
        "WITH. This is a guardrail against accident, not the security boundary — " +
        "the real boundary is the BI tool's read-only connection.",
    );
  }
  const withoutStrings = sql.replace(/'(?:[^']|'')*'/g, "''");
  const withoutComments = withoutStrings
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  const trimmed = withoutComments.trim().replace(/;+\s*$/, "");
  if (trimmed.includes(";")) {
    throw new StatementRejectedError(
      "strict mode rejects a statement separator (';') outside a string literal",
    );
  }
}

export class Gateway {
  private adapter: BiAdapter;
  private timeoutMs: number;
  private retries: RetryConfig;
  private cacheConfig: CacheConfig;
  private cacheStore: CacheStore;
  private strict: boolean;
  private onQuery: (event: QueryEvent) => void;
  private singleFlight = new SingleFlight();

  constructor(config: GatewayConfig) {
    if (!config.adapter) {
      // fail at boot, not at first query
      throw new Error("createGateway requires an adapter");
    }
    this.adapter = config.adapter;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.retries = { ...DEFAULT_RETRIES, ...config.retries };
    this.cacheConfig = { ...DEFAULT_CACHE, ...config.cache };
    this.cacheStore = new MemoryStore(this.cacheConfig.maxEntries);
    this.strict = config.strict ?? true;
    this.onQuery = config.onQuery ?? (() => {});
  }

  async query<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly ParamValue[] = [],
    options: QueryOptions = {},
  ): Promise<T[]> {
    if (this.strict) checkStatementGuard(sql);

    const nullHandling = options.nullHandling ?? (this.strict ? "throw" : "inline-null");
    const translated = translate(sql, params, { nullHandling });

    const cacheEnabled =
      typeof options.cache === "boolean" ? options.cache : this.cacheConfig.enabled;
    const ttlMs =
      typeof options.cache === "object" ? options.cache.ttlMs ?? this.cacheConfig.ttlMs
        : this.cacheConfig.ttlMs;
    const cacheKey = hashKey(this.adapter.name, sql, params);

    if (cacheEnabled) {
      const cached = this.cacheStore.get(cacheKey);
      if (cached !== undefined) {
        this.onQuery({
          sql: sql.slice(0, 200), paramCount: params.length, durationMs: 0,
          rowCount: (cached as unknown[]).length, cacheHit: true, attempt: 0,
        });
        return cached as T[];
      }
    }

    const runOnce = async (): Promise<T[]> => {
      const start = Date.now();
      const spec = this.adapter.buildRequest(translated, {
        timeoutMs: options.timeoutMs ?? this.timeoutMs,
        cacheKey,
      });
      let attempts = 1;
      let result: AdapterResult;
      try {
        const { raw, status, attempts: usedAttempts } = await executeHttp(spec, {
          timeoutMs: options.timeoutMs ?? this.timeoutMs,
          retries: this.retries,
          adapter: this.adapter,
          queryPreview: sql.slice(0, 200),
        });
        attempts = usedAttempts;
        result = this.adapter.parseResponse(raw, status);
      } catch (err) {
        this.onQuery({
          sql: sql.slice(0, 200), paramCount: params.length, durationMs: Date.now() - start,
          rowCount: 0, cacheHit: false, attempt: attempts,
          error: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }

      assertNotTruncated(result, this.strict);
      const rows = mapRows<T>(result, options.rowMapper);

      this.onQuery({
        sql: sql.slice(0, 200), paramCount: params.length, durationMs: Date.now() - start,
        rowCount: rows.length, cacheHit: false, attempt: attempts,
      });

      if (cacheEnabled) this.cacheStore.set(cacheKey, rows, ttlMs);
      return rows;
    };

    return this.singleFlight.run(cacheKey, runOnce);
  }

  async queryOne<T extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly ParamValue[] = [],
    options: QueryOptions = {},
  ): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params, options);
    if (rows.length > 1) {
      throw new Error(`queryOne expected at most one row, got ${rows.length}`);
    }
    return rows[0];
  }

  async queryValue<V = unknown>(
    sql: string,
    params: readonly ParamValue[] = [],
    options: QueryOptions = {},
  ): Promise<V | undefined> {
    const row = await this.queryOne(sql, params, options);
    if (row === undefined) return undefined;
    const values = Object.values(row);
    return values[0] as V;
  }

  async healthcheck(): Promise<boolean> {
    await this.query("SELECT 1 AS ok", [], { cache: false });
    return true;
  }

  invalidate(pattern?: RegExp): void {
    this.cacheStore.clear(pattern);
  }
}

export function createGateway(config: GatewayConfig): Gateway {
  return new Gateway(config);
}
