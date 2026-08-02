export type ParamValue = string | number | boolean | bigint | Date | null;

export type TagType = "text" | "number" | "boolean" | "date";

export interface TagDeclaration {
  name: string;
  type: TagType;
  displayName: string;
}

export interface ParamBinding {
  tagName: string;
  type: TagType;
  value: Exclude<ParamValue, null>;
}

export interface TranslatedQuery {
  /** placeholders rewritten to {{pN}}, or NULL for inlined nulls */
  sql: string;
  tags: Record<string, TagDeclaration>;
  bindings: ParamBinding[];
  /** 1-based, for observability */
  inlinedNullIndexes: number[];
}

export type NullHandling = "inline-null" | "throw";

export interface AdapterResult {
  columns: { name: string; type?: string }[];
  rows: unknown[][];
  rowCount: number;
  /** adapter sets when it can detect a server-side cap */
  truncated?: boolean;
}

export interface RequestContext {
  timeoutMs: number;
  cacheKey: string;
}

export interface HttpRequestSpec {
  url: string;
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: string;
}

export interface BiAdapter {
  readonly name: string;
  buildRequest(q: TranslatedQuery, ctx: RequestContext): HttpRequestSpec;
  /** throws BiQueryError on API-level error */
  parseResponse(raw: unknown, status: number): AdapterResult;
  isRetryable(err: unknown, status?: number): boolean;
}

export interface RetryConfig {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitter: boolean;
}

export interface CacheConfig {
  enabled: boolean;
  ttlMs: number;
  maxEntries: number;
}

export interface QueryEvent {
  sql: string; // truncated
  paramCount: number;
  durationMs: number;
  rowCount: number;
  cacheHit: boolean;
  attempt: number;
  error?: string;
}

export interface GatewayConfig {
  adapter: BiAdapter;
  timeoutMs?: number;
  retries?: Partial<RetryConfig>;
  cache?: Partial<CacheConfig>;
  /** statement guard + null throw */
  strict?: boolean;
  onQuery?: (event: QueryEvent) => void;
}

export interface QueryOptions {
  timeoutMs?: number;
  cache?: boolean | { ttlMs?: number };
  rowMapper?: (row: Record<string, unknown>) => Record<string, unknown>;
  nullHandling?: NullHandling;
}
