import express, { type NextFunction, type Request, type Response } from "express";
import { existsSync } from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { FeedbackSchema, IngestBodySchema } from "../shared/schema.ts";
import { cols, ensureIndexes } from "./db.ts";
import { ingestTraces } from "./ingest.ts";
import { startDemoClock } from "./demo-clock.ts";
import { liveMode, subscribe } from "./live.ts";
import { analytics } from "./routes/analytics.ts";
import { evals } from "./routes/evals.ts";

const PORT = Number(process.env.API_PORT ?? 4180);
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "5mb" }));

// ---- Ingest API (what the SDK talks to) -------------------------------------
function requireKey(req: Request, res: Response, next: NextFunction) {
  const want = Buffer.from(process.env.EVALBOARD_INGEST_KEY ?? "");
  const got = Buffer.from(req.get("x-evalboard-key") ?? "");
  if (!want.length || want.length !== got.length || !timingSafeEqual(want, got))
    return void res.status(401).json({ error: "missing or invalid x-evalboard-key" });
  next();
}

app.post("/v1/traces", requireKey, async (req, res) => {
  const body = IngestBodySchema.safeParse(req.body);
  if (!body.success)
    return void res.status(400).json({ error: "invalid batch", issues: body.error.issues.slice(0, 10) });
  res.status(202).json(await ingestTraces(body.data.traces));
});

app.post("/v1/feedback", requireKey, async (req, res) => {
  const body = FeedbackSchema.safeParse(req.body);
  if (!body.success) return void res.status(400).json({ error: "invalid feedback", issues: body.error.issues });
  const c = await cols();
  const r = await c.traces.updateOne(
    { _id: body.data.traceId },
    { $set: { feedback: { score: body.data.score, comment: body.data.comment, at: new Date() } } },
  );
  res.status(r.matchedCount ? 200 : 404).json({ ok: r.matchedCount === 1 });
});

// ---- Dashboard API ----------------------------------------------------------
app.get("/api/health", async (_req, res) => {
  const c = await cols();
  const traces = await c.traces.estimatedDocumentCount();
  res.json({ ok: true, traces, live: liveMode() });
});
app.get("/api/live", (_req, res) => void subscribe(res));
app.use("/api", analytics);
app.use("/api", evals);

// ---- Built SPA (npm run build && npm start) ---------------------------------
const dist = path.resolve(import.meta.dirname, "../dist");
if (existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: "1h" }));
  app.get(/^\/(?!api|v1).*/, (_req, res) => res.sendFile(path.join(dist, "index.html")));
}

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[api]", err);
  res.status(500).json({ error: err.message });
});

ensureIndexes()
  .then(() => {
    app.listen(PORT, () => console.log(`[api] evalboard API on http://localhost:${PORT}`));
    if (process.env.EVALBOARD_DEMO_CLOCK === "1") startDemoClock();
  })
  .catch((err: Error) => {
    console.error(
      `[api] could not reach MongoDB: ${err.message}\n` +
        "Check MONGODB_URI in .env.local and that Atlas Network Access allows this IP.",
    );
    process.exit(1);
  });
