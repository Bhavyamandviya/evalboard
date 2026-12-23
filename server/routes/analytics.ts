import { Router } from "express";
import type { Document, Filter } from "mongodb";
import { cols, type TraceDoc } from "../db.ts";

export const analytics = Router();

const RANGES = {
  "24h": { ms: 24 * 3600e3, unit: "hour" as const },
  "7d": { ms: 7 * 24 * 3600e3, unit: "hour" as const },
  "30d": { ms: 30 * 24 * 3600e3, unit: "day" as const },
};
type RangeKey = keyof typeof RANGES;

function rangeOf(q: unknown): RangeKey {
  return typeof q === "string" && q in RANGES ? (q as RangeKey) : "7d";
}

function floorTo(d: Date, unit: "hour" | "day") {
  const x = new Date(d);
  x.setUTCMinutes(0, 0, 0);
  if (unit === "day") x.setUTCHours(0);
  return x;
}

/** KPIs for one window. $percentile needs MongoDB 7.0+. */
function kpiGroup(): Document {
  return {
    _id: null,
    requests: { $sum: 1 },
    errors: { $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] } },
    cost: { $sum: { $ifNull: ["$costUsd", 0] } },
    inputTokens: { $sum: { $ifNull: ["$usage.inputTokens", 0] } },
    outputTokens: { $sum: { $ifNull: ["$usage.outputTokens", 0] } },
    latency: { $percentile: { input: "$latencyMs", p: [0.5, 0.95], method: "approximate" } },
    thumbsUp: { $sum: { $cond: [{ $eq: ["$feedback.score", 1] }, 1, 0] } },
    thumbsDown: { $sum: { $cond: [{ $eq: ["$feedback.score", -1] }, 1, 0] } },
  };
}

function shapeKpi(k: Document | undefined) {
  if (!k) return { requests: 0, errors: 0, errorRate: 0, cost: 0, p50: 0, p95: 0, tokens: 0, thumbsUp: 0, thumbsDown: 0 };
  return {
    requests: k.requests,
    errors: k.errors,
    errorRate: k.requests ? k.errors / k.requests : 0,
    cost: k.cost,
    p50: Math.round(k.latency?.[0] ?? 0),
    p95: Math.round(k.latency?.[1] ?? 0),
    tokens: k.inputTokens + k.outputTokens,
    thumbsUp: k.thumbsUp,
    thumbsDown: k.thumbsDown,
  };
}

analytics.get("/overview", async (req, res) => {
  const range = rangeOf(req.query.range);
  const { ms, unit } = RANGES[range];
  const feature = typeof req.query.feature === "string" && req.query.feature ? req.query.feature : null;
  const now = new Date();
  const from = new Date(now.getTime() - ms);
  const prevFrom = new Date(from.getTime() - ms);
  const base: Filter<TraceDoc> = feature ? { feature } : {};
  const c = await cols();

  const [main] = await c.traces
    .aggregate([
      { $match: { ...base, startedAt: { $gte: from, $lte: now } } },
      {
        $facet: {
          kpi: [{ $group: kpiGroup() }],
          series: [
            {
              $group: {
                _id: { $dateTrunc: { date: "$startedAt", unit, timezone: "UTC" } },
                requests: { $sum: 1 },
                errors: { $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] } },
                cost: { $sum: { $ifNull: ["$costUsd", 0] } },
                latency: { $percentile: { input: "$latencyMs", p: [0.5, 0.95], method: "approximate" } },
              },
            },
            // Fill empty buckets so charts don't draw straight lines over gaps.
            {
              $densify: {
                field: "_id",
                range: { step: 1, unit, bounds: [floorTo(from, unit), new Date(floorTo(now, unit).getTime() + 1)] },
              },
            },
            { $fill: { output: { requests: { value: 0 }, errors: { value: 0 }, cost: { value: 0 } } } },
            { $sort: { _id: 1 } },
          ],
          features: [
            {
              $group: {
                _id: "$feature",
                requests: { $sum: 1 },
                errors: { $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] } },
                cost: { $sum: { $ifNull: ["$costUsd", 0] } },
                latency: { $percentile: { input: "$latencyMs", p: [0.5, 0.95], method: "approximate" } },
                avgIn: { $avg: "$usage.inputTokens" },
                avgOut: { $avg: "$usage.outputTokens" },
                models: { $addToSet: "$model" },
                versions: { $addToSet: "$prompt.version" },
                promptName: { $first: "$prompt.name" },
              },
            },
            { $sort: { cost: -1 } },
          ],
          models: [
            { $group: { _id: "$model", requests: { $sum: 1 }, cost: { $sum: { $ifNull: ["$costUsd", 0] } } } },
            { $sort: { cost: -1 } },
          ],
        },
      },
    ])
    .toArray();

  const [prev] = await c.traces
    .aggregate([{ $match: { ...base, startedAt: { $gte: prevFrom, $lt: from } } }, { $group: kpiGroup() }])
    .toArray();

  res.json({
    range,
    unit,
    from,
    to: now,
    kpi: shapeKpi(main.kpi[0]),
    prev: shapeKpi(prev),
    series: main.series.map((s: Document) => ({
      t: s._id,
      requests: s.requests,
      errors: s.errors,
      cost: s.cost,
      p50: s.latency ? Math.round(s.latency[0]) : null,
      p95: s.latency ? Math.round(s.latency[1]) : null,
    })),
    features: main.features.map((f: Document) => ({
      feature: f._id,
      requests: f.requests,
      errors: f.errors,
      errorRate: f.errors / f.requests,
      cost: f.cost,
      costPerCall: f.cost / f.requests,
      p50: Math.round(f.latency[0]),
      p95: Math.round(f.latency[1]),
      avgIn: Math.round(f.avgIn ?? 0),
      avgOut: Math.round(f.avgOut ?? 0),
      models: f.models,
      versions: (f.versions as string[]).filter(Boolean).sort(),
      promptName: f.promptName ?? null,
    })),
    models: main.models.map((m: Document) => ({ model: m._id, requests: m.requests, cost: m.cost })),
  });
});

/** Filter options for the trace explorer, including metadata keys discovered from recent documents. */
analytics.get("/traces/facets", async (_req, res) => {
  const c = await cols();
  const since = new Date(Date.now() - 30 * 24 * 3600e3);
  const [features, models, meta] = await Promise.all([
    c.traces.distinct("feature", { startedAt: { $gte: since } }),
    c.traces.distinct("model", { startedAt: { $gte: since } }),
    c.traces
      .aggregate([
        { $sort: { startedAt: -1 } },
        { $limit: 3000 },
        { $project: { kv: { $objectToArray: "$metadata" } } },
        { $unwind: "$kv" },
        { $match: { "kv.v": { $type: ["string", "bool", "int", "long", "double"] } } },
        { $group: { _id: { k: "$kv.k", v: "$kv.v" }, n: { $sum: 1 } } },
        { $sort: { n: -1 } },
        { $group: { _id: "$_id.k", values: { $push: "$_id.v" }, n: { $sum: "$n" } } },
        { $project: { values: { $slice: ["$values", 12] }, n: 1 } },
        { $sort: { n: -1 } },
      ])
      .toArray(),
  ]);
  res.json({
    features: features.sort(),
    models: models.sort(),
    metadata: meta.map((m) => ({ key: m._id as string, values: (m.values as unknown[]).map(String) })),
  });
});

analytics.get("/traces", async (req, res) => {
  const q = req.query as Record<string, string | undefined>;
  const filter: Filter<TraceDoc> = {};
  if (q.feature) filter.feature = q.feature;
  if (q.model) filter.model = q.model;
  if (q.status === "ok" || q.status === "error") filter.status = q.status;
  if (q.prompt) filter["prompt.name"] = q.prompt;
  if (q.version) filter["prompt.version"] = q.version;
  if (q.feedback === "down") filter["feedback.score"] = -1;
  if (q.feedback === "up") filter["feedback.score"] = 1;
  if (q.minLatency) filter.latencyMs = { $gte: Number(q.minLatency) };
  // meta=key:value pairs, comma separated. Values that look numeric/boolean match both forms.
  if (q.meta) {
    for (const pair of q.meta.split(",")) {
      const i = pair.indexOf(":");
      if (i < 1) continue;
      const k = pair.slice(0, i).replace(/[^\w.-]/g, "");
      const v = pair.slice(i + 1);
      const alts: unknown[] = [v];
      if (v === "true" || v === "false") alts.push(v === "true");
      if (v !== "" && !Number.isNaN(Number(v))) alts.push(Number(v));
      (filter as Document)[`metadata.${k}`] = { $in: alts };
    }
  }
  // Keyset pagination on (startedAt desc, _id desc): stable under concurrent inserts.
  if (q.cursor) {
    const [ts, id] = q.cursor.split("|");
    const at = new Date(ts);
    (filter as Document).$or = [{ startedAt: { $lt: at } }, { startedAt: at, _id: { $lt: id } }];
  }
  const limit = Math.min(Number(q.limit) || 50, 200);
  const c = await cols();
  const rows = await c.traces
    .find(filter, {
      projection: { input: 0, spans: 0 },
      sort: { startedAt: -1, _id: -1 },
      limit: limit + 1,
    })
    .toArray();
  const page = rows.slice(0, limit).map((r) => ({
    ...r,
    output: typeof r.output === "string" ? r.output.slice(0, 160) : r.output == null ? null : JSON.stringify(r.output).slice(0, 160),
  }));
  const last = page[page.length - 1];
  res.json({
    traces: page,
    nextCursor: rows.length > limit && last ? `${last.startedAt.toISOString()}|${last._id}` : null,
  });
});

analytics.get("/traces/:id", async (req, res) => {
  const c = await cols();
  const t = await c.traces.findOne({ _id: req.params.id });
  if (!t) return void res.status(404).json({ error: "not found" });
  res.json(t);
});

/** Prompt registry with production stats per version over the last 30 days. */
analytics.get("/prompts", async (_req, res) => {
  const c = await cols();
  const since = new Date(Date.now() - 30 * 24 * 3600e3);
  const [versions, stats] = await Promise.all([
    c.prompts.find({}, { projection: { template: 0 } }).sort({ name: 1, firstSeen: 1 }).toArray(),
    c.traces
      .aggregate([
        { $match: { startedAt: { $gte: since }, prompt: { $exists: true } } },
        {
          $group: {
            _id: { name: "$prompt.name", version: "$prompt.version" },
            requests: { $sum: 1 },
            cost: { $sum: { $ifNull: ["$costUsd", 0] } },
            errors: { $sum: { $cond: [{ $eq: ["$status", "error"] }, 1, 0] } },
            latency: { $percentile: { input: "$latencyMs", p: [0.5, 0.95], method: "approximate" } },
            up: { $sum: { $cond: [{ $eq: ["$feedback.score", 1] }, 1, 0] } },
            down: { $sum: { $cond: [{ $eq: ["$feedback.score", -1] }, 1, 0] } },
            avgOut: { $avg: "$usage.outputTokens" },
          },
        },
      ])
      .toArray(),
  ]);
  const key = (n: string, v: string) => `${n}@${v}`;
  const byKey = new Map(stats.map((s) => [key(s._id.name, s._id.version), s]));
  const groups = new Map<string, unknown[]>();
  for (const v of versions) {
    const s = byKey.get(key(v.name, v.version));
    const row = {
      version: v.version,
      models: v.models,
      firstSeen: v.firstSeen,
      lastSeen: v.lastSeen,
      totalCalls: v.calls,
      requests: s?.requests ?? 0,
      costPerCall: s ? s.cost / s.requests : 0,
      errorRate: s ? s.errors / s.requests : 0,
      p50: s ? Math.round(s.latency[0]) : 0,
      p95: s ? Math.round(s.latency[1]) : 0,
      up: s?.up ?? 0,
      down: s?.down ?? 0,
      avgOut: Math.round(s?.avgOut ?? 0),
    };
    groups.set(v.name, [...(groups.get(v.name) ?? []), row]);
  }
  res.json({ prompts: [...groups.entries()].map(([name, versions]) => ({ name, versions })) });
});

analytics.get("/prompts/:name", async (req, res) => {
  const c = await cols();
  const name = req.params.name;
  const since = new Date(Date.now() - 30 * 24 * 3600e3);
  const [versions, daily] = await Promise.all([
    c.prompts.find({ name }).sort({ firstSeen: 1 }).toArray(),
    c.traces
      .aggregate([
        { $match: { "prompt.name": name, startedAt: { $gte: since } } },
        {
          $group: {
            _id: { day: { $dateTrunc: { date: "$startedAt", unit: "day", timezone: "UTC" } }, v: "$prompt.version" },
            requests: { $sum: 1 },
            cost: { $sum: { $ifNull: ["$costUsd", 0] } },
            down: { $sum: { $cond: [{ $eq: ["$feedback.score", -1] }, 1, 0] } },
            rated: { $sum: { $cond: [{ $ifNull: ["$feedback.score", false] }, 1, 0] } },
            p95: { $percentile: { input: "$latencyMs", p: [0.95], method: "approximate" } },
          },
        },
        { $sort: { "_id.day": 1 } },
      ])
      .toArray(),
  ]);
  if (!versions.length) return void res.status(404).json({ error: "unknown prompt" });
  res.json({
    name,
    versions: versions.map((v) => ({ version: v.version, template: v.template ?? null, models: v.models, firstSeen: v.firstSeen, lastSeen: v.lastSeen, calls: v.calls })),
    daily: daily.map((d) => ({
      day: d._id.day,
      version: d._id.v,
      requests: d.requests,
      costPerCall: d.cost / d.requests,
      down: d.down,
      rated: d.rated,
      p95: Math.round(d.p95[0]),
    })),
  });
});
