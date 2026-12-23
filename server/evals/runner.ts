import { ObjectId } from "mongodb";
import type { Criterion } from "../../shared/schema.ts";
import { cols, type CaseResult, type CriterionResult, type DatasetDoc, type EvalCase, type EvalRunDoc, type SideResult } from "../db.ts";
import { checkDeterministic, heuristicRubric } from "../judge/checks.ts";
import { claudeEnabled, generate, judgeRubric, JUDGE_MODEL } from "../judge/claude.ts";

type Rubric = Extract<Criterion, { type: "rubric" }>;
const isRubric = (c: Criterion): c is Rubric => c.type === "rubric";

async function judge(engine: EvalRunDoc["engine"], cs: EvalCase, output: string): Promise<CriterionResult[]> {
  const det = cs.criteria.filter((c): c is Exclude<Criterion, Rubric> => !isRubric(c)).map((c) => checkDeterministic(c, output));
  const rubric = cs.criteria.filter(isRubric);
  const rub = engine === "claude" ? await judgeRubric(cs.title, cs.vars, output, rubric) : rubric.map((c) => heuristicRubric(c, output));
  // Keep the dataset's criterion order.
  const all = new Map([...det, ...rub].map((r) => [r.id, r]));
  return cs.criteria.map((c) => all.get(c.id)!);
}

async function side(
  engine: EvalRunDoc["engine"],
  cs: EvalCase,
  version: string,
  template: { text: string; model: string } | null,
): Promise<SideResult> {
  let output: string;
  let source: SideResult["source"];
  let latencyMs: number | undefined;
  if (engine === "claude" && template) {
    const g = await generate(template.text, template.model, cs.vars);
    output = g.output;
    latencyMs = g.latencyMs;
    source = "claude";
  } else {
    const rec = cs.recorded[version];
    if (rec == null) throw new Error(`no recorded output for ${version} on case ${cs.id}; set EVALBOARD_AI=claude to generate one`);
    output = rec;
    source = "recorded";
  }
  const criteria = await judge(engine, cs, output);
  const passed = criteria.filter((c) => c.pass).length;
  return { output, source, criteria, pass: passed === criteria.length, score: criteria.length ? passed / criteria.length : 1, latencyMs };
}

function change(b: SideResult, c: SideResult): CaseResult["change"] {
  if (b.pass && !c.pass) return "regression";
  if (!b.pass && c.pass) return "improvement";
  return b.pass ? "same-pass" : "same-fail";
}

export async function createRun(datasetId: string, baseline: string, candidate: string) {
  const c = await cols();
  const ds = await c.datasets.findOne({ _id: datasetId });
  if (!ds) throw new Error("unknown dataset");
  const engine: EvalRunDoc["engine"] = claudeEnabled() ? "claude" : "offline";
  if (engine === "offline") {
    const missing = ds.cases.filter((cs) => cs.recorded[baseline] == null || cs.recorded[candidate] == null);
    if (missing.length)
      throw new Error(
        `Offline mode replays recorded outputs, and ${missing.length} case(s) have none for this pair. Pick recorded versions (${Object.keys(ds.cases[0]?.recorded ?? {}).join(", ")}) or set EVALBOARD_AI=claude.`,
      );
  }
  const doc: EvalRunDoc = {
    _id: new ObjectId(),
    datasetId: ds._id,
    datasetName: ds.name,
    prompt: ds.prompt,
    baseline,
    candidate,
    engine,
    judgeModel: engine === "claude" ? JUDGE_MODEL : null,
    status: "queued",
    total: ds.cases.length,
    results: [],
    createdAt: new Date(),
  };
  await c.runs.insertOne(doc);
  void execute(doc, ds).catch(async (err: Error) => {
    console.error("[eval] run failed", err);
    await c.runs.updateOne({ _id: doc._id }, { $set: { status: "failed", error: err.message, finishedAt: new Date() } });
  });
  return doc;
}

async function execute(run: EvalRunDoc, ds: DatasetDoc, opts: { delayMs?: number } = {}) {
  const c = await cols();
  await c.runs.updateOne({ _id: run._id }, { $set: { status: "running" } });

  const templates = new Map<string, { text: string; model: string } | null>();
  for (const v of [run.baseline, run.candidate]) {
    const pv = await c.prompts.findOne({ name: ds.prompt, version: v });
    templates.set(v, pv?.template ? { text: pv.template, model: pv.models[0] } : null);
  }
  if (run.engine === "claude" && (!templates.get(run.baseline) || !templates.get(run.candidate)))
    throw new Error("Both prompt versions need a stored template to generate with Claude.");

  const delay = opts.delayMs ?? (run.engine === "offline" ? 180 : 0);
  const queue = [...ds.cases];
  const workers = Array.from({ length: run.engine === "claude" ? 3 : 1 }, async () => {
    for (let cs = queue.shift(); cs; cs = queue.shift()) {
      const [b, k] = await Promise.all([
        side(run.engine, cs, run.baseline, templates.get(run.baseline) ?? null),
        side(run.engine, cs, run.candidate, templates.get(run.candidate) ?? null),
      ]);
      const result: CaseResult = { caseId: cs.id, title: cs.title, baseline: b, candidate: k, change: change(b, k) };
      // $push per case: the UI follows the run through a change stream on this document.
      await c.runs.updateOne({ _id: run._id }, { $push: { results: result } });
      if (delay) await new Promise((r) => setTimeout(r, delay));
    }
  });
  await Promise.all(workers);

  const done = await c.runs.findOne({ _id: run._id });
  const rs = done?.results ?? [];
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  await c.runs.updateOne(
    { _id: run._id },
    {
      $set: {
        status: "done",
        finishedAt: new Date(),
        summary: {
          baselinePass: rs.filter((r) => r.baseline.pass).length,
          candidatePass: rs.filter((r) => r.candidate.pass).length,
          regressions: rs.filter((r) => r.change === "regression").length,
          improvements: rs.filter((r) => r.change === "improvement").length,
          baselineScore: avg(rs.map((r) => r.baseline.score)),
          candidateScore: avg(rs.map((r) => r.candidate.score)),
        },
      },
    },
  );
}

/** Used by the seed to store a finished run without the per-case delay. */
export async function runToCompletion(datasetId: string, baseline: string, candidate: string) {
  const c = await cols();
  const ds = await c.datasets.findOne({ _id: datasetId });
  if (!ds) throw new Error("unknown dataset");
  const doc: EvalRunDoc = {
    _id: new ObjectId(),
    datasetId,
    datasetName: ds.name,
    prompt: ds.prompt,
    baseline,
    candidate,
    engine: "offline",
    judgeModel: null,
    status: "queued",
    total: ds.cases.length,
    results: [],
    createdAt: new Date(),
  };
  await c.runs.insertOne(doc);
  await execute(doc, ds, { delayMs: 0 });
}
