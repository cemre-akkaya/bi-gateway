# bi-gateway

[![CI](https://github.com/cemre-akkaya/bi-gateway/actions/workflows/ci.yml/badge.svg)](https://github.com/cemre-akkaya/bi-gateway/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/bi-gateway)](https://www.npmjs.com/package/bi-gateway)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

Query your production database from an internal app through your BI tool's REST query API — parameterized, read-only, audited — instead of holding a production credential.

## The pitch

An internal tool (admin panel, ops console, account-management CRM) needs to read production data. The default move is a direct database connection: a read replica, a connection string, a pooled client. That move stalls, every time, on the same wall — security will not hand a Next.js app deployed to a PaaS a production credential, and they are right not to.

Meanwhile the company already runs a BI tool that *has* production read access, *already* has an approved permission model, and exposes a REST endpoint that executes native SQL and returns rows. `bi-gateway` makes that endpoint look like a database client to application code.

- **Zero production DB credentials in the app.** The app holds a scoped BI API token. Compromise of the app yields the BI tool's permissions for one service account, not the database.
- **Inherited audit log.** Every query appears in the BI tool's existing query history — who, what, when, how long. Compliance-grade auditing without building a second log for someone to reconcile.
- **Inherited permission model.** Row/column/schema restrictions configured for analysts apply unchanged. Revoking the app's access is a permission change in a tool the security team already administers.
- **Read-only by construction.** The BI tool's query connection is typically read-only already; the library layers a statement guard on top. There is no `INSERT` path to audit because there is no write path to build.
- **Approvable.** A design review that rejects "give the internal tool a prod replica credential" approves "the internal tool calls the BI tool, same as an analyst would" in one meeting.
- **No new network path.** Firewall rules, VPC peering, IP allowlists — already solved for the BI tool.

## Quickstart

```
npm install bi-gateway
```

```ts
import { createGateway, genericBiAdapter } from "bi-gateway";

const gw = createGateway({
  adapter: genericBiAdapter({
    baseUrl: process.env.BI_URL!,
    token: process.env.BI_TOKEN!,
    databaseId: 0,
  }),
});

const rows = await gw.query<{ id: number; name: string }>(
  "SELECT id, name FROM accounts WHERE region = $1 LIMIT $2",
  ["north", 50],
);
```

## Tradeoffs — read before adopting

| Tradeoff | Reality |
|---|---|
| **Latency** | Every query is an HTTP round trip through a query planner and a serializer. Budget tens to hundreds of ms of overhead versus a warm pooled connection. |
| **Timeouts** | BI query APIs impose their own server-side execution limits, usually far shorter than a database's. Long analytical scans fail as HTTP errors, not slow queries. |
| **Result-size caps** | Most BI query APIs truncate large result sets, sometimes silently. Never assume the row count you got is the row count that matched — `strict` mode throws `ResultTruncatedError` when the adapter detects a cap. |
| **Availability coupling** | Your internal tool is now down when the BI tool is down, including during upgrades and maintenance windows. |
| **No transactions** | Each call is independent. No `BEGIN`, no isolation, no cross-query snapshot. |
| **No streaming, no cursors** | The whole result set materializes in memory on both ends. |
| **Type fidelity** | Values arrive as JSON — numerics may be strings, timestamps are strings. `rowMapper` and `coerceValue` help; they can't fully repair it. |

**Do not use this when** the app is customer-facing and latency-sensitive; you need writes or transactions; result sets run above a few thousand rows; you need sub-second p99; a BI outage taking down the tool is unacceptable. **Do use it for** internal dashboards, ops consoles, back-office CRMs, scheduled reports, alert scanners — anywhere a 300ms query is invisible and a security review is unavoidable.

## How parameterization works, and why it's safe

Write ordinary parameterized SQL:

```sql
SELECT id, name FROM accounts WHERE region = $1 AND created_at >= $2 LIMIT $3
```

BI query APIs generally don't accept positional parameters — they accept native SQL plus a map of named template tags (`{{tag_name}}`) paired with a bindings array. The obvious shim is to interpolate: replace `$1` with the quoted value and post the resulting string.

**That is SQL injection with extra steps.** `translate()`'s contract is that parameter *values* never enter the SQL string. They travel in the bindings array, bound by the BI tool's own query engine; the SQL text only ever gains a placeholder token. This is enforced as a property test — for any params array, no rendered value ever appears in `TranslatedQuery.sql` — and it's the test named first in the suite, because that property is the actual security boundary of this library.

```ts
import { translate } from "bi-gateway";

translate("SELECT * FROM t WHERE region = $1", ["north"]);
// { sql: "SELECT * FROM t WHERE region = {{p1}}",
//   tags: { p1: { name: "p1", type: "text", displayName: "p1" } },
//   bindings: [{ tagName: "p1", type: "text", value: "north" }],
//   inlinedNullIndexes: [] }
```

`translate()` is a pure function with no I/O, exported publicly — vendor it on its own if that's all you need. Placeholders are tokenized, not regex-replaced blindly: occurrences inside string literals, dollar-quoted blocks, and comments are left untouched, and `$1` never partially matches inside `$12`. Gaps (`$1, $3` with no `$2`), missing params, and extra unreferenced params all throw `ParameterMismatchError` — a silently dropped parameter is a silently unfiltered query.

**`null` is the sharp edge.** Named-tag systems commonly can't bind a null. The default (`nullHandling: "inline-null"`) replaces the placeholder with the literal token `NULL` — never a value, never attacker-influenced text — and drops the parameter from bindings, recorded in `inlinedNullIndexes`. The consequence: `col = $1` with a null becomes `col = NULL`, which is never true in SQL. Use `sqlNull()` for readability and either `nullHandling: "throw"` (the `Gateway`'s default in `strict` mode) to catch this at the call site, or rewrite as `col IS NOT DISTINCT FROM $1`.

## Configuration

```ts
const gw = createGateway({
  adapter: genericBiAdapter({ baseUrl: process.env.BI_URL!, token: process.env.BI_TOKEN!, databaseId: 0 }),
  timeoutMs: 30_000,
  retries: { attempts: 3, baseDelayMs: 250, maxDelayMs: 4_000, jitter: true },
  cache: { enabled: true, ttlMs: 60_000, maxEntries: 500 },
  strict: true, // statement guard + null throw
  onQuery: (e) => logger.debug(e),
});
```

All numbers above are invented placeholders — see [`examples/config.example.ts`](examples/config.example.ts). Missing required credentials throw at gateway construction, not at first query — fail at boot.

## Writing an adapter

One gateway, many BI backends. An adapter owns request shape, auth header, and response parsing; the gateway owns translation, retries, timeouts, caching, and mapping. `genericBiAdapter` ships as a complete reference against a documented generic contract — every field name, path, and header is a constructor option, so pointing it at a differently-shaped API is configuration, not a fork. Full contract and a checklist: [`docs/adapter-contract.md`](docs/adapter-contract.md).

## Caching, retries, timeouts

In-memory TTL + LRU, keyed on `hash(adapter.name + sql + params)`, single-flight (concurrent identical calls share one in-flight request). `gw.invalidate(pattern?)` clears. `CacheStore` is a pluggable interface — the library ships only the memory store and imports no cache client, so Redis is a userland swap. Retries are exponential backoff with full jitter, only on adapter-declared retryable conditions (network errors, `429`, `502/503/504`) — a malformed query retried three times is three log lines of the same bug, so other `4xx` never retries. `AbortController`-based per-query timeout, overridable per call.

## The domain SSO gate

Internal tools built on this pattern all need the same door: anyone with a company email, nobody else.

```ts
import { createDomainGate } from "bi-gateway/auth";

const gate = createDomainGate({
  allowedDomains: ["example-internal.test"],
  allowedEmails: ["contractor@example-vendor.test"],
  requireVerifiedEmail: true,
});

gate.check("someone@example-internal.test"); // { allowed: true }
```

Matches on the domain part only, after the *last* `@`, lowercased — never `endsWith("@domain")` on the raw string, which lets `attacker@evil-example-internal.test` spoof a naive suffix check. Deny is the default outcome for any parse failure. Subdomain matching is opt-in, off by default. The gate is pure and synchronous, trivially unit-testable; user-record upsert is explicitly the caller's job.

## Non-goals

Not an ORM, not a query builder, not a migration tool. **No writes, ever, as a design commitment**, not an unimplemented feature. No connection pooling — there are no connections. No streaming or pagination helper beyond passing `LIMIT`/`OFFSET` yourself. No BI-tool administration (dashboards, cards, questions) — this is the query endpoint only. No auth-framework lock-in — the SSO gate stays a predicate.

**Roadmap:** a thin Python port (`bi_gateway`) exposing the same three pieces — `translate()`, the `BiAdapter` protocol, `Gateway.query()` — with `%s`/`:name` accepted in place of `$N`. Deliberately deferred until this adapter contract has stabilized against at least two real BI backends.

## Development

```
npm install
npm test
npm run typecheck
npm run build
```

MIT license.
