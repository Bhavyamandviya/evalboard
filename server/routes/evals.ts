import { Router } from "express";
import { ObjectId } from "mongodb";
import { NewRunSchema } from "../../shared/schema.ts";
import { cols } from "../db.ts";
import { createRun } from "../evals/runner.ts";
import { claudeEnabled, JUDGE_MODEL } from "../judge/claude.ts";

export const evals = Router();

evals.get("/datasets", async (_req, res) => {
  const c = await cols();
  const ds = await c.datasets.find().sort({ createdAt: 1 }).toArray();
  res.json({
    engine: claudeEnabled() ? "claude" : "offline",
    judgeModel: claudeEnabled() ? JUDGE_MODEL : null,
    datasets: ds.map((d) => ({
      _id: d._id,
      name: d.name,
      feature: d.feature,
      prompt: d.prompt,
      description: d.description,
      cases: d.cases.length,
      criteria: d.cases.reduce((n, cs) => n + cs.criteria.length, 0),
      recordedVersions: Object.keys(d.cases[0]?.recorded ?? {}),
      sample: d.cases.slice(0, 3).map((cs) => ({ id: cs.id, title: cs.title, criteria: cs.criteria.map((c) => c.label) })),
    })),
  });
});

evals.get("/runs", async (_req, res) => {
  const c = await cols();
  const runs = await c.runs.find({}, { projection: { results: 0 } }).sort({ createdAt: -1 }).limit(30).toArray();
  res.json({ runs });
});

evals.post("/runs", async (req, res) => {
  const body = NewRunSchema.safeParse(req.body);
  if (!body.success) return void res.status(400).json({ error: "invalid body", issues: body.error.issues });
  if (body.data.baseline === body.data.candidate) return void res.status(400).json({ error: "Pick two different versions." });
  try {
    const run = await createRun(body.data.datasetId, body.data.baseline, body.data.candidate);
    res.status(201).json({ _id: run._id });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message });
  }
});

function oid(s: string) {
  return ObjectId.isValid(s) ? new ObjectId(s) : null;
}

evals.get("/runs/:id", async (req, res) => {
  const id = oid(req.params.id);
  const c = await cols();
  const run = id && (await c.runs.findOne({ _id: id }));
  if (!run) return void res.status(404).json({ error: "not found" });
  res.json(run);
});

/** Run progress over SSE, driven by a change stream on this one run document. */
evals.get("/runs/:id/stream", async (req, res) => {
  const id = oid(req.params.id);
  const c = await cols();
  const run = id && (await c.runs.findOne({ _id: id }));
  if (!id || !run) return void res.status(404).end();
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" });
  const send = (doc: unknown) => res.write(`event: run\ndata: ${JSON.stringify(doc)}\n\n`);
  send(run);
  if (run.status === "done" || run.status === "failed") return void res.end();
  const cs = c.runs.watch([{ $match: { "documentKey._id": id } }], { fullDocument: "updateLookup" });
  cs.on("change", (ev) => {
    if (!("fullDocument" in ev) || !ev.fullDocument) return;
    send(ev.fullDocument);
    if (ev.fullDocument.status === "done" || ev.fullDocument.status === "failed") {
      void cs.close();
      res.end();
    }
  });
  cs.on("error", () => res.end());
  res.on("close", () => void cs.close());
});
