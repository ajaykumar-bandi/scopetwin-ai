# ScopeTwin AI Performance Report

## Summary

Phase 12 reduces repeated deterministic work, bounds and scopes optional analysis caching, deduplicates concurrent analyses, adds controlled Gemini retry/timeout behavior, and defers route-specific UI modules. The existing model, evidence validation, scoring rules, API response shape, frontend workflows, and Rollup WASM override remain in place. No dependencies were installed and no live Gemini request was made.

## Method

- Baseline and final production builds used `npm run build`; bundle figures below are the Vite/Rollup asset report.
- `npm run perf:benchmark` runs 1,000 iterations per deterministic engine with a fixed e-commerce fixture, 50 warm-up iterations, and no Gemini calls. Reported latencies are local process timings; they are sensitive to CPU scheduling and garbage collection.
- `/api/health` latency is 20 loopback HTTP samples on the local development server. This endpoint does not invoke Gemini.
- Browser verification used the available Playwright browser against the local Vite development server. No local Playwright test suite or Lighthouse CLI was installed.
- Live Gemini latency, token usage, quota behavior, and production/Vercel behavior were not measured to avoid consuming free-tier quota or implying an unverified deployment result.

## Measurements

### Deterministic engines

| Engine | Baseline p50 | After p50 | Baseline p95 | After p95 |
|---|---:|---:|---:|---:|
| Knowledge retrieval | 6.535 ms | 0.223 ms | 34.529 ms | 0.532 ms |
| Dependency graph | 0.544 ms | 0.174 ms | 21.194 ms | 0.557 ms |
| Risk/readiness | 1.146 ms | 0.350 ms | 25.219 ms | 0.849 ms |
| Combined deterministic pipeline | 9.410 ms | 0.789 ms | 35.686 ms | 1.630 ms |

The measured retrieval median fell by 96.6%, and the combined pipeline median by 91.6%. Retrieval now reuses tokenized knowledge documents and avoids repeated set allocations; graph traversal/topological ordering avoid shifting the queue and repeatedly sorting the full queue. The risk scorer itself was not changed; its timing is included as a noisy local measurement, not attributed to an implementation optimization. Prompt context for the fixed fixture declined from 646 to 498 characters (22.9%) by limiting retrieved guidance to six entries and three questions. This character count is not a tokenizer-derived token count.

### Production bundle

| Asset metric | Baseline | After |
|---|---:|---:|
| Initial JS chunk, raw | 415,601 bytes | 409,103 bytes |
| Initial JS chunk, gzip | 124.26 kB | 123.22 kB |
| Risk Radar JS chunk, raw | Included in initial bundle | 8,809 bytes, lazy |

The initial JS chunk is 6,498 bytes smaller raw (1.6%) and 1,040 bytes smaller gzip (0.8%). Total JS across all chunks is approximately 748 kB before and 750 kB after; extracting lazy modules adds small chunk-wrapper overhead rather than reducing total code. The more relevant change is route loading: Brief Studio (38,036-byte JS plus 16,371-byte CSS) is no longer requested on the home/workspace route, and the 8,809-byte Risk Radar JS chunk is fetched only on the Risk Radar route. Decision Canvas was already lazy-loaded and remains so.

### API health

| Measurement | Baseline | After |
|---|---:|---:|
| `/api/health` median, 20 samples | 1.66 ms | 1.49 ms |
| `/api/health` p95, 20 samples | 3.97 ms | 3.01 ms |

This route was not changed, so the small difference is reported as an observation only, not a proven optimization. Both runs had occasional loopback outliers (95.89 ms baseline; 85.04 ms after).

## Implemented behavior

- Analysis caching is opt-in in the intake UI, process-memory-only, session-scoped, bounded to 16 entries/512 KiB per result, and expires after two minutes. Cache keys include request, model, prompt version, response-schema version, knowledge-base content hash, and browser-session scope. Failed/oversized results are not cached. Clarification submissions invalidate that session’s entries.
- Identical concurrent requests from the same session share one upstream operation. Cancellation is reference-counted: a shared Gemini call is aborted only when all waiting clients cancel. A changed request has a different cache key.
- Gemini SDK timeout is 45 seconds. SDK automatic retries are disabled in favor of at most three total attempts with exponential jitter for temporary network/server failures. A short `Retry-After` is honored for explicit transient rate limiting; invalid credentials/requests, model errors, and quota exhaustion are not retried. There is no model fallback.
- Analysis cancellation is wired from the intake button through the browser request and Express response to the SDK fetch signal. The upstream provider may continue processing after client-side abort, so cancellation is not a billing guarantee.
- Development-only logs report durations, prompt/request character counts, cache source, and attempt counts; customer text and API keys are not logged.
- Risk Radar and Phase Nine/Phase Ten portals load only when their routes need them. The 140-point hero particle sphere and existing reduced-motion behavior were preserved.

## Validation results

- Baseline: production build passed; 83 tests passed across 11 files.
- Final: production build passed; 98 tests passed across 13 files.
- Focused optimization tests: 37 passed across cache, retry, RAG, analysis, and browser API modules.
- Playwright browser checks verified the home route requested Phase Ten but not Phase Nine, Brief Studio requested Phase Nine but not Phase Ten on a fresh route, and Risk Radar/Decision Canvas modules loaded on demand. A 375 px viewport had no horizontal overflow; reduced-motion and dark-scheme media emulation were recognized. Cache-consent controls and disabled/enabled analysis submission states were checked without submitting a live request.
- Mocked tests assert one model generation call for a successful analysis and one loader invocation for duplicate concurrent requests. Actual Gemini API calls in this work: **0**.
- Lighthouse audit: **not run** (no Lighthouse CLI or project dependency was available). The browser route timings were from Vite development mode and are not Lighthouse or production performance scores.

## Limitations and follow-up

- The cache is deliberately process-local. Vercel serverless instances may cold-start, discard it, or maintain separate copies; it is best-effort only and provides no cross-instance consistency. No Vercel function adapter or deployment test exists in this workspace.
- Live model latency, token counts, successful cache-hit response latency, quota exhaustion, and provider-level cancellation were not measured. Retry-After is read from the SDK fetch response when present; Google Gen AI may not expose all provider headers on every error path.
- The prior Phase 11 security/testing work was canceled before implementation. Helmet, a 1 MB JSON body limit, and `.env*` ignore rules are present, but restricted CORS and API rate limiting are not configured, and Gemini-backed routes remain unauthenticated. This performance task did not broaden into a security remediation.
- There is no automated Playwright test suite or Lighthouse result in the repository. Browser checks here were manual automation against local development mode, not a mocked-backend or live-Gemini end-to-end suite.
