import { MongoBulkWriteError, type AnyBulkWriteOperation } from "mongodb";
import { costUsd } from "../shared/pricing.ts";
import type { TraceParsed } from "../shared/schema.ts";
import { cols, type PromptVersionDoc, type TraceDoc } from "./db.ts";

export function toDoc(t: TraceParsed, now = new Date()): TraceDoc {
  return {
    _id: t.traceId,
    feature: t.feature,
    prompt: t.prompt ? { name: t.prompt.name, version: t.prompt.version } : undefined,
    model: t.model,
    input: t.input,
    output: t.output,
    usage: t.usage,
    costUsd: costUsd(t.model, t.usage),
    latencyMs: Math.round(t.latencyMs),
    status: t.status,
    error: t.error,
    stopReason: t.stopReason,
    metadata: t.metadata ?? {},
    spans: (t.spans ?? []).map((s) => ({ ...s })),
    startedAt: new Date(t.startedAt), // Date objects are UTC in BSON whatever the offset sent
    ingestedAt: now,
  };
}

/**
 * Idempotent batch ingest. The traceId is the document _id, so a retried batch
 * (the SDK retries on network errors) only inserts what is new: duplicate-key
 * errors (11000) are counted, everything else is rethrown.
 */
export async function ingestTraces(traces: TraceParsed[]) {
  const c = await cols();
  const now = new Date();
  const docs = traces.map((t) => toDoc(t, now));
  let inserted: number;
  let duplicates = 0;
  try {
    const r = await c.traces.insertMany(docs, { ordered: false });
    inserted = r.insertedCount;
  } catch (e) {
    if (!(e instanceof MongoBulkWriteError)) throw e;
    const errs = Array.isArray(e.writeErrors) ? e.writeErrors : [e.writeErrors];
    const other = errs.filter((w) => w.code !== 11000);
    if (other.length) throw e;
    inserted = e.insertedCount;
    duplicates = errs.length;
  }

  // Prompt registry: one upsert per (name, version) seen in the batch.
  const seen = new Map<string, { t: TraceParsed; n: number; first: Date; last: Date; models: Set<string> }>();
  for (const t of traces) {
    if (!t.prompt) continue;
    const key = `${t.prompt.name}@${t.prompt.version}`;
    const at = new Date(t.startedAt);
    const s = seen.get(key);
    if (!s) seen.set(key, { t, n: 1, first: at, last: at, models: new Set([t.model]) });
    else {
      s.n++;
      s.models.add(t.model);
      if (at < s.first) s.first = at;
      if (at > s.last) s.last = at;
      if (!s.t.prompt?.template && t.prompt.template) s.t = t;
    }
  }
  if (seen.size && inserted > 0) {
    const ops: AnyBulkWriteOperation<PromptVersionDoc>[] = [...seen.values()].map(({ t, n, first, last, models }) => ({
      updateOne: {
        filter: { name: t.prompt!.name, version: t.prompt!.version },
        update: {
          $setOnInsert: { name: t.prompt!.name, version: t.prompt!.version },
          ...(t.prompt!.template ? { $set: { template: t.prompt!.template } } : {}),
          $inc: { calls: duplicates ? Math.max(0, n - duplicates) : n },
          $min: { firstSeen: first },
          $max: { lastSeen: last },
          $addToSet: { models: { $each: [...models] } },
        },
        upsert: true,
      },
    }));
    await c.prompts.bulkWrite(ops, { ordered: false });
  }
  return { received: traces.length, inserted, duplicates };
}
