import type { Response } from "express";
import type { ChangeStream, ChangeStreamInsertDocument } from "mongodb";
import { cols, type TraceDoc } from "./db.ts";

/**
 * One MongoDB change stream on `traces`, fanned out to every connected browser over SSE.
 * The dashboard never polls for new traces: Mongo pushes inserts, whoever wrote them
 * (the ingest API, the seed, or another server instance).
 */
const clients = new Set<Response>();
let stream: ChangeStream<TraceDoc, ChangeStreamInsertDocument<TraceDoc>> | null = null;
let mode: "change-stream" | "unavailable" = "change-stream";

export function liveMode() {
  return mode;
}

function summary(t: TraceDoc) {
  return {
    _id: t._id,
    feature: t.feature,
    model: t.model,
    prompt: t.prompt,
    status: t.status,
    latencyMs: t.latencyMs,
    costUsd: t.costUsd,
    usage: t.usage,
    startedAt: t.startedAt,
  };
}

async function start() {
  if (stream) return;
  const c = await cols();
  try {
    stream = c.traces.watch<TraceDoc, ChangeStreamInsertDocument<TraceDoc>>(
      [
        { $match: { operationType: "insert" } },
        // Only ship the fields the feed shows; inputs/outputs can be large.
        { $project: { "fullDocument.input": 0, "fullDocument.output": 0, "fullDocument.spans": 0 } },
      ],
    );
    stream.on("change", (ev) => {
      const data = `event: trace\ndata: ${JSON.stringify(summary(ev.fullDocument))}\n\n`;
      for (const res of clients) res.write(data);
    });
    stream.on("error", (err) => {
      console.warn("[live] change stream error:", err.message);
      stream = null;
      if (clients.size) setTimeout(() => void start(), 2000);
    });
    mode = "change-stream";
  } catch (err) {
    mode = "unavailable";
    console.warn("[live] change streams unavailable (needs a replica set):", (err as Error).message);
  }
}

export async function subscribe(res: Response) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
  });
  res.write(`event: hello\ndata: ${JSON.stringify({ mode })}\n\n`);
  clients.add(res);
  await start();
  const ping = setInterval(() => res.write(": ping\n\n"), 20_000);
  res.on("close", () => {
    clearInterval(ping);
    clients.delete(res);
    if (!clients.size && stream) {
      void stream.close();
      stream = null;
    }
  });
}
