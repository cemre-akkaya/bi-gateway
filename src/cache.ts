/**
 * In-memory TTL + LRU cache, single-flight. Pluggable CacheStore interface
 * so Redis is a userland swap — the library ships only the memory store
 * and imports no cache client.
 */

export interface CacheStore {
  get(key: string): unknown | undefined;
  set(key: string, value: unknown, ttlMs: number): void;
  delete(key: string): void;
  clear(pattern?: RegExp): void;
}

interface Entry {
  value: unknown;
  expiresAt: number;
}

export class MemoryStore implements CacheStore {
  private entries = new Map<string, Entry>();

  constructor(private maxEntries: number = 500) {}

  get(key: string): unknown | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    // LRU: re-insert to mark as most-recently-used
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.value;
  }

  set(key: string, value: unknown, ttlMs: number): void {
    this.entries.delete(key);
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  clear(pattern?: RegExp): void {
    if (pattern === undefined) {
      this.entries.clear();
      return;
    }
    for (const key of this.entries.keys()) {
      if (pattern.test(key)) this.entries.delete(key);
    }
  }

  get size(): number {
    return this.entries.size;
  }
}

export function hashKey(adapterName: string, sql: string, params: unknown): string {
  const raw = `${adapterName}::${sql}::${JSON.stringify(params)}`;
  let hash = 0;
  for (let i = 0; i < raw.length; i += 1) {
    hash = (hash * 31 + raw.charCodeAt(i)) | 0;
  }
  return `${adapterName}:${hash.toString(36)}`;
}

/** Concurrent identical keys share one in-flight promise. */
export class SingleFlight {
  private inFlight = new Map<string, Promise<unknown>>();

  async run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing !== undefined) return existing as Promise<T>;
    const promise = fn().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, promise);
    return promise;
  }
}
