# Evalboard

**Live demo: https://evalboard-kv08.onrender.com** (free Render instance; the first request after it sleeps takes about a minute.)

**LLM observability and regression evals on MongoDB.** A tiny TypeScript SDK wraps your Anthropic client and ships every call to a Node ingest API as one trace document. A React dashboard shows what each LLM feature costs, how fast it is and where it fails, compares prompt versions on production traffic, and runs regression suites with an LLM judge and red/green diffs before a new prompt ships.

It runs with no paid keys: `npm run seed` loads 30 days of traffic for *Lumen Desk*, a fictional helpdesk SaaS, and evals replay recorded outputs with a heuristic judge. Set `EVALBOARD_AI=claude` to generate and judge with Claude instead.

![Overview: KPIs, spend with prompt rollouts, latency, live trace feed](docs/overview.jpg)

| Eval run: v3 is cheaper but regresses | Prompt versions on production traffic |
| --- | --- |
| ![Eval run](docs/eval-run.jpg) | ![Prompts](docs/prompts.jpg) |
| **Trace drawer with span waterfall** | **30 days: kb-answer v2 moves to Opus** |
| ![Trace](docs/trace.jpg) | ![30 days](docs/overview-30d.jpg) |

## What it does

- **Trace every call with two lines.** `eb.wrap(new Anthropic(), { feature, prompt: { name, version }, metadata })` returns a client whose `messages.create` is traced: model, tokens, latency, stop reason, output, errors, your metadata. `eb.start()` adds child spans for retrieval and tool steps. Traces are batched and retried.
- **Overview.** Requests, spend, p50/p95 latency, error rate and thumbs-down rate against the previous period. Spend and latency over time with prompt rollouts marked and failure bursts shaded. A per-feature table (cost per call, p95, tokens in/out). A live feed of traces as they arrive.
- **Traces.** Filter by feature, model, status, version, feedback, latency, and any metadata key the SDK sent. Open a trace to see its spans, input, output and metadata.
- **Prompts.** The registry builds itself from traffic. Each version shows cost per call, latency, output length and thumbs-down rate, with daily charts and a template diff between versions.
- **Evals.** Golden datasets with deterministic checks (contains, max words, exact label) and rubric items. Run baseline against candidate. Results stream in case by case, sorted regressions first. Each side shows its criteria and a word diff of the two outputs.

### The planted stories in the demo data

1. **summarize-ticket v3** (Haiku, shorter prompt) went 50/50 six days ago. It costs about 30× less per call and is three times faster. Its thumbs-down rate is about 26% against 9% for v2, and the golden set shows three regressions: v3 drops the order ID. *Evals → v2 → v3.*
2. **kb-answer v2** moved from Sonnet to Opus nine days ago, and daily spend roughly doubles. *Overview → 30 days.*
3. **A three-hour incident** four days ago: reply-draft p95 spikes and half its calls fail with `529 Overloaded`. *Overview → 7 days, the red band.*

## Architecture

```
your app ──► SDK (sdk/src) ──batch POST /v1/traces──► Express API (server/) ──► MongoDB Atlas
            wrap() / start()    x-evalboard-key          zod · idempotent insert    traces
            retries + backoff                            cost from price table      prompt_versions
                                                         prompt registry upsert     datasets, eval_runs
                                                                │
React SPA (web/) ◄── /api/* aggregation pipelines ─────────────┤
                 ◄── /api/live  SSE ◄── change stream on traces┤
                 ◄── /api/runs/:id/stream SSE ◄── change stream on one eval run
                                                                │
                     eval runner ── recorded output | Claude generate (version's template + model)
                                 └─ checks in code + rubric via Claude judge | keyword heuristic
```

| Piece | Stack |
| --- | --- |
| SDK | TypeScript, about 200 lines, no dependencies. Works with anything shaped like the Anthropic client. |
| API | Node 24, Express 5, MongoDB Node driver 8, zod 4, run with `tsx` |
| Dashboard | Vite 8, React 19, React Router, Tailwind 4, Geist. Charts are hand-rolled SVG. |
| LLM | `@anthropic-ai/sdk`: `claude-opus-5-6` as the judge with JSON-schema structured output. Server-side refusal fallback is on. |

```
sdk/src/index.ts           Evalboard, TraceBuilder, traceIdOf
shared/schema.ts           wire format (zod), eval criteria
shared/pricing.ts          USD per MTok per model
server/index.ts            routes, ingest key check, static SPA in production
server/ingest.ts           idempotent insertMany + prompt registry bulk upsert
server/live.ts             one change stream fanned out to every browser
server/routes/analytics.ts $facet / $percentile / $densify pipelines
server/evals/runner.ts     generate → judge → $push per case
server/judge/              deterministic checks, Claude judge, heuristic judge
scripts/seed.ts            30 days of synthetic traffic + datasets + two runs
scripts/traffic.ts         live calls through the real SDK
scripts/verify.ts          end-to-end API checks
```

## What's interesting

- **Schemaless where it helps, indexed where it counts.** `input`, `output` and `metadata` are stored as the SDK sent them. A **wildcard index** (`metadata.$**`) makes any metadata key filterable without a migration. The filter UI finds keys from the documents themselves: `$objectToArray` → `$unwind` → `$group` over recent traces.
- **Idempotent ingest from the natural key.** The SDK makes the trace id and it becomes `_id`. A retried batch runs `insertMany({ ordered: false })`, counts duplicate-key errors (11000) as duplicates and rethrows anything else. `npm run verify` checks it: post 3 traces, post 2 of them again plus 1 new, get `inserted: 1, duplicates: 2`.
- **A prompt registry nobody maintains.** Each batch makes one `bulkWrite` of upserts per `(name, version)`. `$setOnInsert` sets identity, `$min`/`$max` set first and last seen, `$inc` counts calls, `$addToSet` collects models.
- **Dashboards are single aggregation round trips.** The overview is one `$facet` with KPIs, a time series, per-feature and per-model groups. It uses **`$percentile`** for p50/p95 (MongoDB 7+), `$dateTrunc` with `timezone: "UTC"`, and **`$densify` + `$fill`** so quiet hours are zeros instead of a line drawn across the gap. A second pipeline gets the previous period for the deltas.
- **Push, not poll.** One **change stream** on `traces` is fanned out over SSE to every open dashboard, so traces from the API, the seed or another server instance all show up live. Eval runs `$push` each case result into the run document, and the run page follows that one document through its own change stream.
- **Evals that admit what they are.** Deterministic criteria are always checked in code. Rubric criteria go to Claude with a JSON schema and get one call per output. If the response fails the schema it is retried once. Offline, a keyword heuristic stands in, and every reason it writes starts with `heuristic:` so nobody mistakes it for a judge. Offline runs replay outputs recorded per version, and they refuse a version pair with no recordings instead of inventing results.
- **Cost is server-side.** The SDK never needs a price list. Cost is computed at ingest from `shared/pricing.ts`, so fixing a price fixes every new trace.
- **UTC throughout.** Timestamps are BSON Dates (UTC), bucketing uses `timezone: "UTC"`, and the UI labels times in UTC. The machine this was built on runs on India time.

## Setup

Requirements: Node 24+, and a MongoDB replica set, because change streams need one. A free Atlas cluster works.

```bash
npm install
cp .env.example .env.local      # set MONGODB_URI (add /evalboard as the database), keep or change EVALBOARD_INGEST_KEY
npm run seed                     # resets the evalboard database: ~7.4k traces, 2 datasets, 2 eval runs
npm run dev                      # API on :4180, dashboard on http://localhost:5180
```

In a second terminal:

```bash
npm run traffic                  # ~2 calls/s through the real SDK (stand-in client), watch the live feed
npm run verify                   # 12 end-to-end checks against the running API; cleans up after itself
```

Production build: `npm run build && npm start` serves the API and the built dashboard together on `API_PORT` (default 4180).

**Deploying.** `render.yaml` is a Render blueprint for a single web service: build with `npm ci --include=dev && npm run build`, start with `npm start`, and set `MONGODB_URI` yourself. Serverless hosting won't work, because the change streams and SSE need a long-lived process. With `EVALBOARD_DEMO_CLOCK=1` the server moves the seeded data forward on start and every 30 minutes, so the hosted demo's 24h and 7-day views stay populated.

If the API can't reach MongoDB, check `MONGODB_URI` and that Atlas **Network Access** allows your IP.

### Using Claude

By default, evals replay recorded outputs and use the heuristic judge. To generate each version's output with its own template and model, and to judge rubric items with `claude-opus-5-6`:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
EVALBOARD_AI=claude npm run dev
```

`EVALBOARD_AI=claude npm run traffic` also makes real calls. That costs a few cents a minute. Claude Opus 5.6 needs 30-day data retention on the account. If yours is under zero data retention, set the judge to `claude-opus-5-5` in `server/judge/claude.ts`.

### Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | API (tsx watch) and Vite together |
| `npm run seed` | Drops and reloads the demo database |
| `npm run traffic [-- N]` | Sends live traffic through the SDK, N calls or until Ctrl+C |
| `npm run verify` | End-to-end API checks |
| `npm run typecheck` / `lint` / `build` | `tsc` for web and node, ESLint, Vite build |

All data in the demo, including the company, customers, tickets and order numbers, is invented.
