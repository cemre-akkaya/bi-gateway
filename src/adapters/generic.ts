/**
 * genericBiAdapter — written against a documented generic contract, not a
 * named vendor. Every field name, path, and header is configurable, so
 * pointing this at a differently-shaped API is configuration, not a fork.
 * See docs/adapter-contract.md.
 */

import { BiQueryError } from "../errors.js";
import type { AdapterResult, BiAdapter, HttpRequestSpec, RequestContext, TranslatedQuery } from "../types.js";

export interface GenericAdapterConfig {
  baseUrl: string;
  token: string;
  databaseId: number | string;
  authHeaderName?: string;
  queryPath?: string;
  name?: string;
}

export function genericBiAdapter(config: GenericAdapterConfig): BiAdapter {
  const authHeaderName = config.authHeaderName ?? "X-Api-Key";
  const queryPath = config.queryPath ?? "/api/dataset/json";
  const name = config.name ?? "generic";

  return {
    name,

    buildRequest(q: TranslatedQuery, _ctx: RequestContext): HttpRequestSpec {
      const parameters = q.bindings.map((b) => ({
        type: b.type,
        target: ["variable", ["template-tag", b.tagName]],
        value: b.value,
      }));
      const body = {
        type: "native",
        native: { query: q.sql, "template-tags": q.tags },
        database: config.databaseId,
        parameters,
      };
      return {
        url: `${config.baseUrl}${queryPath}`,
        method: "POST",
        headers: {
          [authHeaderName]: config.token,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      };
    },

    parseResponse(raw: unknown, status: number): AdapterResult {
      const payload = raw as {
        data?: { rows?: unknown[][]; cols?: { name: string; base_type?: string }[] };
        row_count?: number;
        error?: string;
      } | undefined;

      if (payload?.error) {
        throw new BiQueryError(payload.error, status, raw);
      }
      const cols = payload?.data?.cols ?? [];
      const rows = payload?.data?.rows ?? [];
      return {
        columns: cols.map((c) => ({ name: c.name, type: c.base_type })),
        rows,
        rowCount: payload?.row_count ?? rows.length,
        truncated: typeof payload?.row_count === "number" && payload.row_count > rows.length,
      };
    },

    isRetryable(err: unknown, status?: number): boolean {
      if (status !== undefined) return status === 429 || (status >= 502 && status <= 504);
      return err instanceof TypeError; // network-level fetch failure
    },
  };
}
