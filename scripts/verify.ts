/**
 * npm run verify — end-to-end checks against the running API (npm run dev first).
 * Uses the real SDK, then cleans up the documents it created.
 */
import { Evalboard, traceIdOf, type AnthropicLike } from "../sdk/src/index.ts";
import { closeDb, cols } from "../server/db.ts";

const base = process.env.EVALBOARD_ENDPOINT ?? `http://localhost:${process.env.API_PORT ?? 4180}`;
const key = process.env.EVALBOARD_INGEST_KEY ?? "";
const tag = `verify_${Date.now().toString(36)}`;
let failed = 0;

function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
}

async function post(path: string, body: unknown, k: string | null = key) {
  const res = await fetch(base + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(k != null ? { "x-evalboard-key": k } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, unknown> | null };
}

const trace = (i: number) => ({
  traceId: `tr_${tag}_${i}`,
  feature: tag,
  prompt: { name: tag, version: "v1", template: "Say {{x}}" },
  model: "claude-haiku-5-5",
  input: { x: i },
  output: `ok ${i}`,
  usage: { inputTokens: 1000, outputTokens: 200 },
  latencyMs: 300,
  metadata: { verify: true, n: i },
  startedAt: new Date().toISOString().replace("Z", "+00:00"),
});

async function main() {
  check("health", (await fetch(`${base}/api/health`)).ok);
  check("rejects a missing key", (await post("/v1/traces", { traces: [trace(0)] }, null)).status === 401);
  check("rejects a wrong key", (await post("/v1/traces", { traces: [trace(0)] }, "nope")).status === 401);
  const bad = await post("/v1/traces", { traces: [{ ...trace(0), latencyMs: -1 }] });
  check("rejects an invalid trace with issues", bad.status === 400 && Array.isArray(bad.body?.issues));

  const first = await post("/v1/traces", { traces: [trace(1), trace(2), trace(3)] });
  check("ingests a batch", first.status === 202 && first.body?.inserted === 3, JSON.stringify(first.body));
  const again = await post("/v1/traces", { traces: [trace(2), trace(3), trace(4)] });
  check("retried batch is idempotent", again.body?.inserted === 1 && again.body?.duplicates === 2, JSON.stringify(again.body));

  const c = await cols();
  const doc = await c.traces.findOne({ _id: `tr_${tag}_1` });
  check("cost computed server-side", doc?.costUsd === (1000 * 0.1 + 200 * 0.5) / 1e6, String(doc?.costUsd));
  check("timestamp stored as a UTC Date", doc?.startedAt instanceof Date);
  const pv = await c.prompts.findOne({ name: tag, version: "v1" });
  check("prompt registry upserted once per version", pv?.calls === 4 && pv.template === "Say {{x}}", `calls=${pv?.calls}`);

  // SDK round trip with a stand-in client, including feedback.
  const eb = new Evalboard({ endpoint: base, apiKey: key, flushIntervalMs: 60_000 });
  const fake: AnthropicLike = {
    messages: {
      async create() {
        return { model: "claude-sonnet-5-6", stop_reason: "end_turn", content: [{ type: "text", text: "hello" }], usage: { input_tokens: 10, output_tokens: 2 } };
      },
    },
  };
  const client = eb.wrap(fake, { feature: tag, prompt: { name: tag, version: "v2" }, metadata: { via: "sdk" } });
  const msg = await client.messages.create({ model: "claude-sonnet-5-6", messages: [] });
  const tid = traceIdOf(msg);
  await eb.feedback(tid!, -1, "verify");
  await eb.shutdown();
  const sdkDoc = await c.traces.findOne({ _id: tid! });
  check("SDK wrap → trace with usage and metadata", sdkDoc?.usage?.outputTokens === 2 && sdkDoc.metadata.via === "sdk");
  check("SDK feedback stored", sdkDoc?.feedback?.score === -1);

  const filtered = (await (await fetch(`${base}/api/traces?feature=${tag}&meta=n:2`)).json()) as { traces: { _id: string }[] };
  check("metadata filter (numeric value via wildcard index)", filtered.traces.length === 1 && filtered.traces[0]._id === `tr_${tag}_2`);

  const del = await c.traces.deleteMany({ feature: tag });
  await c.prompts.deleteMany({ name: tag });
  console.log(`cleaned up ${del.deletedCount} traces`);
  await closeDb();
  if (failed) {
    console.log(`${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("all checks passed");
}

main().catch(async (e) => {
  console.error(e);
  await closeDb();
  process.exit(1);
});
