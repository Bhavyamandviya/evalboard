// Wire format shared by the SDK, the ingest API and the dashboard.
// A trace is one LLM call (plus optional child spans such as retrieval or tools).
// Everything under `input`, `output` and `metadata` is free-form: MongoDB stores it as-is.
import { z } from "zod";

export const SpanSchema = z.object({
  name: z.string().min(1).max(120),
  kind: z.enum(["llm", "retrieval", "tool", "function"]).default("function"),
  startOffsetMs: z.number().min(0).default(0),
  durationMs: z.number().min(0),
  attributes: z.record(z.string(), z.unknown()).optional(),
});

export const TraceInSchema = z.object({
  traceId: z.string().min(8).max(80),
  feature: z.string().min(1).max(80),
  prompt: z
    .object({
      name: z.string().min(1).max(80),
      version: z.string().min(1).max(40),
      template: z.string().max(20_000).optional(),
    })
    .optional(),
  model: z.string().min(1).max(80),
  input: z.unknown(),
  output: z.unknown(),
  usage: z
    .object({
      inputTokens: z.number().int().min(0),
      outputTokens: z.number().int().min(0),
      cacheReadTokens: z.number().int().min(0).optional(),
      cacheWriteTokens: z.number().int().min(0).optional(),
    })
    .optional(),
  latencyMs: z.number().min(0),
  status: z.enum(["ok", "error"]).default("ok"),
  error: z.object({ type: z.string(), message: z.string().max(2000) }).optional(),
  stopReason: z.string().max(40).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  spans: z.array(SpanSchema).max(100).optional(),
  /** ISO-8601 with an offset or Z. Stored as a UTC Date. */
  startedAt: z.iso.datetime({ offset: true }),
});

export type TraceIn = z.input<typeof TraceInSchema>;
export type TraceParsed = z.output<typeof TraceInSchema>;

export const IngestBodySchema = z.object({ traces: z.array(TraceInSchema).min(1).max(500) });

export const FeedbackSchema = z.object({
  traceId: z.string().min(8).max(80),
  score: z.union([z.literal(1), z.literal(-1)]),
  comment: z.string().max(1000).optional(),
});

/** Eval dataset criteria. Deterministic ones are checked by code; rubric ones by the judge. */
export const CriterionSchema = z.discriminatedUnion("type", [
  z.object({ id: z.string(), type: z.literal("contains"), value: z.string(), label: z.string() }),
  z.object({ id: z.string(), type: z.literal("not_contains"), value: z.string(), label: z.string() }),
  z.object({ id: z.string(), type: z.literal("max_words"), value: z.number(), label: z.string() }),
  z.object({ id: z.string(), type: z.literal("equals"), value: z.string(), label: z.string() }),
  z.object({
    id: z.string(),
    type: z.literal("rubric"),
    label: z.string(),
    /** Keywords the offline heuristic judge looks for. Claude ignores these. */
    hints: z.array(z.string()).default([]),
  }),
]);
export type Criterion = z.output<typeof CriterionSchema>;

export const NewRunSchema = z.object({
  datasetId: z.string(),
  baseline: z.string(),
  candidate: z.string(),
});
