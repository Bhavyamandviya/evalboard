/**
 * npm run seed — resets the `evalboard` database and loads 30 days of synthetic traffic for
 * "Lumen Desk" (a fictional helpdesk SaaS), two eval datasets and two finished eval runs.
 *
 * Planted stories the dashboard should surface:
 *  1. kb-answer v2 moved from Sonnet to Opus 9 days ago: cost per call roughly doubles.
 *  2. A 3-hour incident 4 days ago (13:00–16:00 UTC): reply-draft p95 spikes, 529 overloaded errors.
 *  3. summarize-ticket v3 (Haiku, shorter prompt) went 50/50 six days ago: far cheaper and faster,
 *     but thumbs-down triples and the golden set shows three regressions (it drops order IDs).
 *
 * Traces go through the same ingestTraces() the HTTP API uses (validation, cost, prompt registry).
 */
import { TraceInSchema, type TraceParsed } from "../shared/schema.ts";
import { closeDb, cols, ensureIndexes, type DatasetDoc } from "../server/db.ts";
import { ingestTraces } from "../server/ingest.ts";
import { runToCompletion } from "../server/evals/runner.ts";
import {
  AGENTS, INTENT_CASES, INTENT_TEMPLATES, KB_QUESTIONS, KB_TEMPLATES, LOCALES, REPLY_TEMPLATES,
  SUMMARY_TEMPLATES, TICKETS, TIERS, TONES, summaryCriteria, summaryFor,
} from "./data.ts";

// ---- deterministic randomness ------------------------------------------------
let seed = 20261224;
function rand() {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
const between = (a: number, b: number) => a + rand() * (b - a);
const int = (a: number, b: number) => Math.round(between(a, b));
/** Log-normal-ish multiplier: most calls near 1x, a long right tail. */
const tail = (sigma = 0.35) => Math.exp(sigma * Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand()));

const DAY = 24 * 3600e3;
const now = Date.now();
const start = now - 30 * DAY;
let idn = 0;
const id = () => `tr_seed_${(++idn).toString(36).padStart(6, "0")}`;

// Latency model per model: base ms + ms per output token.
const SPEED: Record<string, [number, number]> = {
  "claude-haiku-5-5": [220, 3.5],
  "claude-sonnet-5-6": [520, 11],
  "claude-opus-5-6": [850, 17],
};
const latency = (model: string, out: number) => SPEED[model][0] * tail(0.3) + SPEED[model][1] * out * tail(0.15);

/** Requests per hour: US-heavy business hours, quieter weekends, slow growth over the month. */
function hourlyRate(t: number, base: number) {
  const d = new Date(t);
  const h = d.getUTCHours();
  const diurnal = 0.35 + 0.65 * Math.max(0, Math.sin(((h - 9) / 24) * 2 * Math.PI)) + (h >= 14 && h <= 21 ? 0.4 : 0);
  const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6 ? 0.45 : 1;
  const growth = 0.85 + 0.3 * ((t - start) / (30 * DAY));
  return (base / 24) * diurnal * weekend * growth;
}

const incidentStart = (() => {
  const d = new Date(now - 4 * DAY);
  d.setUTCHours(13, 0, 0, 0);
  return d.getTime();
})();
const inIncident = (t: number) => t >= incidentStart && t < incidentStart + 3 * 3600e3;

const traces: TraceParsed[] = [];
const push = (t: unknown) => traces.push(TraceInSchema.parse(t));
const feedback = new Map<string, 1 | -1>();
const maybeRate = (tid: string, downRate: number) => {
  if (rand() < 0.18) feedback.set(tid, rand() < downRate ? -1 : 1);
};

function ticketSummary(t: number) {
  const ageDays = (now - t) / DAY;
  let version = ageDays > 18 ? "v1" : "v2";
  if (ageDays <= 6 && rand() < 0.5) version = "v3";
  const model = version === "v3" ? "claude-haiku-5-5" : "claude-sonnet-5-6";
  const i = Math.floor(rand() * TICKETS.length);
  const tk = TICKETS[i];
  const out = summaryFor(version, tk, i);
  const outTok = Math.round(out.split(/\s+/).length * 1.35 * tail(0.1));
  const inTok = int(160, 260) + (version === "v2" ? 70 : version === "v1" ? 40 : 15);
  const tid = id();
  push({
    traceId: tid, feature: "ticket-summary",
    prompt: { name: "summarize-ticket", version, template: SUMMARY_TEMPLATES[version] },
    model, input: { ticket: tk.text }, output: out,
    usage: { inputTokens: inTok, outputTokens: outTok },
    latencyMs: latency(model, outTok), status: "ok", stopReason: "end_turn",
    metadata: { customerTier: pick(TIERS), locale: pick(LOCALES), channel: pick(["email", "chat", "web-form"]), ticketRef: tk.ref },
    startedAt: new Date(t).toISOString(),
  });
  maybeRate(tid, version === "v3" ? 0.27 : version === "v1" ? 0.11 : 0.08);
}

function replyDraft(t: number) {
  const ageDays = (now - t) / DAY;
  const version = ageDays > 14 ? "v1" : "v2";
  const model = "claude-sonnet-5-6";
  const tk = pick(TICKETS);
  const tone = pick(TONES);
  const agent = pick(AGENTS);
  const incident = inIncident(t);
  const failed = incident ? rand() < 0.5 : rand() < 0.006;
  const outTok = int(140, 300);
  const tid = id();
  const reply = `Hi ${tk.customer.split(" ")[0]},\n\nThanks for reaching out about ${tk.ref}, and sorry about the trouble: ${tk.issue.toLowerCase()}. We're on it and will follow up within 24 hours with ${tk.want}.\n\n${agent}, Lumen Desk Support`;
  push({
    traceId: tid, feature: "reply-draft",
    prompt: { name: "draft-reply", version, template: REPLY_TEMPLATES[version] },
    model, input: { summary: summaryFor("v2", tk, 0), tone, agent },
    output: failed ? null : reply,
    usage: failed ? undefined : { inputTokens: int(700, 1100), outputTokens: outTok, cacheReadTokens: version === "v2" ? 640 : 0 },
    latencyMs: failed ? between(9000, 30000) : latency(model, outTok) * (incident ? between(2.5, 5) : 1),
    status: failed ? "error" : "ok",
    error: failed ? { type: incident ? "overloaded_error" : "api_timeout", message: incident ? "529 Overloaded" : "Request timed out after 30s" } : undefined,
    stopReason: failed ? undefined : "end_turn",
    metadata: { customerTier: pick(TIERS), tone, agent, locale: pick(LOCALES) },
    startedAt: new Date(t).toISOString(),
  });
  if (!failed) maybeRate(tid, 0.1);
}

function intent(t: number) {
  const ageDays = (now - t) / DAY;
  const version = ageDays > 10 ? "v1" : "v2";
  const model = "claude-haiku-5-5";
  const c = pick(INTENT_CASES);
  const label = version === "v1" ? c.v1 : c.v2;
  push({
    traceId: id(), feature: "intent-classify",
    prompt: { name: "classify-intent", version, template: INTENT_TEMPLATES[version] },
    model, input: { message: c.message }, output: label,
    usage: { inputTokens: version === "v1" ? int(80, 120) : int(170, 220), outputTokens: int(2, 4) },
    latencyMs: latency(model, 3), status: "ok", stopReason: "end_turn",
    metadata: { channel: pick(["email", "chat", "web-form"]), locale: pick(LOCALES), routedTo: label },
    startedAt: new Date(t).toISOString(),
  });
}

function kbAnswer(t: number) {
  const ageDays = (now - t) / DAY;
  const version = ageDays > 9 ? "v1" : "v2";
  const model = version === "v2" ? "claude-opus-5-6" : "claude-sonnet-5-6";
  const qa = pick(KB_QUESTIONS);
  const docs = int(3, 8);
  const outTok = int(120, 320);
  const embed = between(18, 45);
  const search = between(60, 210) * tail(0.3);
  const rerank = between(80, 160);
  const llm = latency(model, outTok);
  const tid = id();
  push({
    traceId: tid, feature: "kb-answer",
    prompt: { name: "kb-answer", version, template: KB_TEMPLATES[version] },
    model, input: { question: qa.q, articles: docs }, output: qa.a,
    usage: { inputTokens: docs * int(450, 750), outputTokens: outTok, cacheReadTokens: int(0, 1) ? 1200 : 0 },
    latencyMs: embed + search + rerank + llm, status: "ok", stopReason: "end_turn",
    metadata: { customerTier: pick(TIERS), kbSection: qa.section, docsRetrieved: docs, surface: pick(["widget", "help-center", "in-app"]) },
    spans: [
      { name: "embed-query", kind: "function", startOffsetMs: 0, durationMs: embed },
      { name: "vector-search", kind: "retrieval", startOffsetMs: embed, durationMs: search, attributes: { index: "kb_articles_v4", k: 20 } },
      { name: "rerank", kind: "tool", startOffsetMs: embed + search, durationMs: rerank, attributes: { kept: docs } },
      { name: "messages.create", kind: "llm", startOffsetMs: embed + search + rerank, durationMs: llm, attributes: { model } },
    ],
    startedAt: new Date(t).toISOString(),
  });
  maybeRate(tid, version === "v2" ? 0.06 : 0.12);
}

const FEATURES: [number, (t: number) => void][] = [
  [110, ticketSummary],
  [80, replyDraft],
  [170, intent],
  [60, kbAnswer],
];

for (let h = start; h < now; h += 3600e3) {
  for (const [perDay, gen] of FEATURES) {
    const n = Math.floor(hourlyRate(h, perDay) + rand());
    for (let k = 0; k < n; k++) {
      const t = h + rand() * 3600e3;
      if (t < now) gen(t);
    }
  }
}

// ---- datasets ------------------------------------------------------------------
const datasets: DatasetDoc[] = [
  {
    _id: "ds_ticket_summary",
    name: "Ticket summaries · golden set",
    feature: "ticket-summary",
    prompt: "summarize-ticket",
    description: "Ten support tickets. A good summary names the order/reference ID, stays under 60 words, says what the customer wants and how they feel.",
    cases: TICKETS.map((tk, i) => ({
      id: `ts${String(i + 1).padStart(2, "0")}`,
      title: `${tk.ref} · ${tk.issue}`,
      vars: { ticket: tk.text },
      criteria: summaryCriteria(tk),
      recorded: Object.fromEntries(["v1", "v2", "v3"].map((v) => [v, summaryFor(v, tk, i)])),
    })),
    createdAt: new Date(now - 20 * DAY),
  },
  {
    _id: "ds_intent",
    name: "Intent routing · golden set",
    feature: "intent-classify",
    prompt: "classify-intent",
    description: "Twelve labelled customer messages. The output must be exactly the right queue label.",
    cases: INTENT_CASES.map((c) => ({
      id: c.id,
      title: c.message,
      vars: { message: c.message },
      criteria: [{ id: "label", type: "equals" as const, value: c.label, label: `Label is ${c.label}` }],
      recorded: { v1: c.v1, v2: c.v2 },
    })),
    createdAt: new Date(now - 12 * DAY),
  },
];

async function main() {
  const c = await cols();
  console.log(`[seed] resetting database "${c.traces.dbName}"`);
  await Promise.all([c.traces.drop().catch(() => {}), c.prompts.drop().catch(() => {}), c.datasets.drop().catch(() => {}), c.runs.drop().catch(() => {})]);
  await ensureIndexes();

  traces.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  let inserted = 0;
  for (let i = 0; i < traces.length; i += 1000) {
    const r = await ingestTraces(traces.slice(i, i + 1000));
    inserted += r.inserted;
    process.stdout.write(`\r[seed] traces ${inserted}/${traces.length}`);
  }
  process.stdout.write("\n");

  // Feedback arrives later than the call, through the same field the /v1/feedback route sets.
  const ops = [...feedback.entries()].map(([traceId, score]) => ({
    updateOne: { filter: { _id: traceId }, update: { $set: { feedback: { score, at: new Date() } } } },
  }));
  for (let i = 0; i < ops.length; i += 1000) await c.traces.bulkWrite(ops.slice(i, i + 1000), { ordered: false });
  console.log(`[seed] feedback on ${ops.length} traces`);

  await c.datasets.insertMany(datasets);
  console.log(`[seed] datasets: ${datasets.map((d) => `${d.name} (${d.cases.length})`).join(", ")}`);

  await runToCompletion("ds_intent", "v1", "v2");
  await runToCompletion("ds_ticket_summary", "v2", "v3");
  const runs = await c.runs.find().toArray();
  for (const r of runs)
    console.log(`[seed] eval ${r.prompt} ${r.baseline}→${r.candidate}: ${r.summary?.baselinePass}/${r.total} → ${r.summary?.candidatePass}/${r.total}, ${r.summary?.regressions} regressions, ${r.summary?.improvements} improvements`);
  await closeDb();
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
