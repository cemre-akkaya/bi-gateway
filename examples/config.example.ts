// examples/config.example.ts — INVENTED VALUES. Replace with your own.
// All numbers below are illustrative defaults, not recommendations.
import { createGateway, genericBiAdapter } from "bi-gateway";

export const gw = createGateway({
  adapter: genericBiAdapter({
    baseUrl: process.env.BI_URL!,
    token: process.env.BI_TOKEN!,
    databaseId: 0, // invented placeholder — your BI tool's database/connection id
    authHeaderName: "X-Api-Key",
  }),
  timeoutMs: 30_000, // invented default
  retries: { attempts: 3, baseDelayMs: 250, maxDelayMs: 4_000, jitter: true },
  cache: { enabled: true, ttlMs: 60_000, maxEntries: 500 },
  strict: true, // statement guard + null throw
  onQuery: (e) => console.debug("[bi-gateway]", e),
});
