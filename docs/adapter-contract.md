# Writing a `BiAdapter`

An adapter owns three things: request shape, auth header, and response parsing. The gateway owns translation, retries, timeouts, caching, and mapping. You do not need to touch any of that to add a new BI backend.

```ts
interface BiAdapter {
  readonly name: string;
  buildRequest(q: TranslatedQuery, ctx: RequestContext): HttpRequestSpec;
  parseResponse(raw: unknown, status: number): AdapterResult;
  isRetryable(err: unknown, status?: number): boolean;
}
```

## `buildRequest`

Receives a `TranslatedQuery` — `sql` with placeholders already rewritten to `{{pN}}` tags, plus `tags` (declarations) and `bindings` (values). Turn that into an `HttpRequestSpec`: URL, method, headers, body. This is where you encode your BI tool's specific request shape — most REST query APIs want something like `{ query, template_tags, parameters }`, but the field names and nesting vary per vendor.

**Never build the request by interpolating parameter values into `q.sql`.** The whole point of `translate()` is that values travel in `bindings`, not in the SQL string. If your adapter needs the values inline for some vendor-specific reason, that vendor's API is not a good fit for this pattern — reconsider before writing the adapter.

## `parseResponse`

Receives the raw parsed JSON body and the HTTP status. Return `{ columns, rows, rowCount, truncated? }`. Throw `BiQueryError` for an API-level error object returned with HTTP 200 — many BI tools report query failures this way rather than a non-2xx status, and the gateway needs to see that as an error, not a successful empty result.

Set `truncated: true` whenever you can detect that the server capped the result set (a documented row limit, a `has_more` flag, `row_count` disagreeing with `rows.length`). This is the single most important field to get right: a silently capped result set is the worst failure mode in this whole pattern, and the gateway's `strict` mode throws `ResultTruncatedError` when it's not set.

## `isRetryable`

Called with either a thrown error (network failure) or an HTTP status. Return `true` only for genuinely transient conditions: connection resets, `429`, `502/503/504`. Never mark a `4xx` other than `429` as retryable — a malformed query retried three times is three log lines of the same bug, not three chances to succeed.

## Checklist for a new adapter

- [ ] `buildRequest` never interpolates a parameter value into the SQL string
- [ ] `parseResponse` throws `BiQueryError` on an API-level error object, even with HTTP 200
- [ ] `parseResponse` sets `truncated` whenever the server capped the result set
- [ ] `isRetryable` returns `true` only for network errors, `429`, and `502/503/504`
- [ ] Every field name, path, and header your vendor needs is a constructor option, not a hardcoded string
- [ ] Fixtures for the adapter contract test suite: a normal result, an empty result, an API-level error with HTTP 200, malformed JSON, a truncated result, and duplicate column names

See `src/adapters/generic.ts` for a complete reference implementation and `tests/adapters.test.ts` for the parameterized contract suite your adapter should pass.
