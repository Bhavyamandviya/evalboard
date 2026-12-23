import { MongoClient, type Db, type Collection, type ObjectId } from "mongodb";
import type { Criterion } from "../shared/schema.ts";

export interface SpanDoc {
  name: string;
  kind: "llm" | "retrieval" | "tool" | "function";
  startOffsetMs: number;
  durationMs: number;
  attributes?: Record<string, unknown>;
}

export interface TraceDoc {
  _id: string; // traceId: the natural key makes ingest idempotent
  feature: string;
  prompt?: { name: string; version: string };
  model: string;
  input: unknown;
  output: unknown;
  usage?: { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number };
  costUsd: number | null;
  latencyMs: number;
  status: "ok" | "error";
  error?: { type: string; message: string };
  stopReason?: string;
  metadata: Record<string, unknown>;
  spans: SpanDoc[];
  feedback?: { score: 1 | -1; comment?: string; at: Date };
  startedAt: Date; // UTC
  ingestedAt: Date; // UTC
}

export interface PromptVersionDoc {
  _id: ObjectId;
  name: string;
  version: string;
  template?: string;
  models: string[];
  calls: number;
  firstSeen: Date;
  lastSeen: Date;
}

export interface EvalCase {
  id: string;
  title: string;
  vars: Record<string, string>;
  criteria: Criterion[];
  /** Outputs recorded per prompt version, so evals replay offline without a model call. */
  recorded: Record<string, string>;
}

export interface DatasetDoc {
  _id: string;
  name: string;
  feature: string;
  prompt: string;
  description: string;
  cases: EvalCase[];
  createdAt: Date;
}

export interface CriterionResult {
  id: string;
  label: string;
  type: Criterion["type"];
  pass: boolean;
  reason: string;
}

export interface SideResult {
  output: string;
  source: "recorded" | "claude";
  pass: boolean;
  score: number; // 0..1, share of criteria passed
  criteria: CriterionResult[];
  latencyMs?: number;
}

export interface CaseResult {
  caseId: string;
  title: string;
  baseline: SideResult;
  candidate: SideResult;
  change: "regression" | "improvement" | "same-pass" | "same-fail";
}

export interface EvalRunDoc {
  _id: ObjectId;
  datasetId: string;
  datasetName: string;
  prompt: string;
  baseline: string;
  candidate: string;
  engine: "claude" | "offline";
  judgeModel: string | null;
  status: "queued" | "running" | "done" | "failed";
  error?: string;
  total: number;
  results: CaseResult[];
  summary?: {
    baselinePass: number;
    candidatePass: number;
    regressions: number;
    improvements: number;
    baselineScore: number;
    candidateScore: number;
  };
  createdAt: Date;
  finishedAt?: Date;
}

let client: MongoClient | null = null;
let dbPromise: Promise<Db> | null = null;

export function getDb(): Promise<Db> {
  if (!dbPromise) {
    const uri = process.env.MONGODB_URI;
    if (!uri) throw new Error("MONGODB_URI is not set. Copy .env.example to .env.local and fill it in.");
    client = new MongoClient(uri, { appName: "evalboard", serverSelectionTimeoutMS: 15_000, ignoreUndefined: true });
    dbPromise = client.connect().then((c) => c.db());
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

export async function closeDb() {
  await client?.close();
  client = null;
  dbPromise = null;
}

export async function cols() {
  const db = await getDb();
  return {
    traces: db.collection<TraceDoc>("traces") as Collection<TraceDoc>,
    prompts: db.collection<PromptVersionDoc>("prompt_versions"),
    datasets: db.collection<DatasetDoc>("datasets"),
    runs: db.collection<EvalRunDoc>("eval_runs"),
  };
}

export async function ensureIndexes() {
  const c = await cols();
  await Promise.all([
    c.traces.createIndex({ startedAt: -1 }),
    c.traces.createIndex({ feature: 1, startedAt: -1 }),
    c.traces.createIndex({ "prompt.name": 1, "prompt.version": 1, startedAt: -1 }),
    c.traces.createIndex({ status: 1, startedAt: -1 }),
    // Wildcard index: any metadata key the SDK sends is filterable without a migration.
    c.traces.createIndex({ "metadata.$**": 1 }),
    c.prompts.createIndex({ name: 1, version: 1 }, { unique: true }),
    c.runs.createIndex({ createdAt: -1 }),
  ]);
}
