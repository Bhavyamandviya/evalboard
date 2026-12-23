/**
 * npm run traffic — sends live calls through the real Evalboard SDK to the running API.
 * Uses a stand-in Anthropic client (same response shape, simulated latency) unless
 * EVALBOARD_AI=claude, in which case it calls Claude for real (costs money: a few cents a minute).
 *
 *   npm run traffic            # ~2 calls/s until Ctrl+C
 *   npm run traffic -- 40      # stop after 40 calls
 */
import Anthropic from "@anthropic-ai/sdk";
import { Evalboard, traceIdOf, type AnthropicLike } from "../sdk/src/index.ts";
import { INTENT_CASES, INTENT_TEMPLATES, KB_QUESTIONS, SUMMARY_TEMPLATES, TICKETS, summaryFor } from "./data.ts";
import { render } from "../server/judge/claude.ts";

const endpoint = process.env.EVALBOARD_ENDPOINT ?? `http://localhost:${process.env.API_PORT ?? 4180}`;
const limit = Number(process.argv[2]) || Infinity;
const real = process.env.EVALBOARD_AI === "claude";

type Params = { model: string; max_tokens: number; messages: { role: "user"; content: string }[] };

/** Anthropic-shaped stand-in: returns what the prompt version would, after a realistic delay. */
function standIn(reply: (p: Params) => string): AnthropicLike<Params> {
  return {
    messages: {
      async create(p: Params) {
        const text = reply(p);
        const out = Math.ceil(text.split(/\s+/).length * 1.35);
        const base = p.model.includes("haiku") ? 220 : p.model.includes("opus") ? 850 : 520;
        await new Promise((r) => setTimeout(r, base + out * (p.model.includes("haiku") ? 3 : 11) * (0.7 + Math.random() * 0.6)));
        if (Math.random() < 0.02) throw Object.assign(new Error("529 Overloaded"), { status: 529, name: "OverloadedError" });
        return {
          id: `msg_${Math.random().toString(36).slice(2)}`,
          model: p.model,
          role: "assistant",
          stop_reason: "end_turn",
          content: [{ type: "text", text }],
          usage: { input_tokens: Math.ceil(p.messages[0].content.length / 3.8), output_tokens: out },
        };
      },
    },
  };
}

const eb = new Evalboard({
  endpoint,
  apiKey: process.env.EVALBOARD_INGEST_KEY ?? "",
  flushIntervalMs: 1000,
  onError: (e) => console.error("[traffic] flush failed:", e.message),
});
const anthropic = real ? (new Anthropic() as unknown as AnthropicLike<Params>) : null;

async function one(n: number) {
  const roll = Math.random();
  if (roll < 0.45) {
    const i = Math.floor(Math.random() * TICKETS.length);
    const tk = TICKETS[i];
    const version = Math.random() < 0.5 ? "v2" : "v3";
    const model = version === "v3" ? "claude-haiku-5-5" : "claude-sonnet-5-6";
    const client = eb.wrap(anthropic ?? standIn(() => summaryFor(version, tk, i)), {
      feature: "ticket-summary",
      prompt: { name: "summarize-ticket", version, template: SUMMARY_TEMPLATES[version] },
      metadata: { customerTier: ["free", "pro", "business"][n % 3], channel: "chat", ticketRef: tk.ref, source: "npm run traffic" },
    });
    const msg = await client.messages.create({ model, max_tokens: 400, messages: [{ role: "user", content: render(SUMMARY_TEMPLATES[version], { ticket: tk.text }) }] });
    if (Math.random() < 0.3) await eb.feedback(traceIdOf(msg)!, version === "v3" && Math.random() < 0.3 ? -1 : 1);
    return `ticket-summary ${version}`;
  }
  if (roll < 0.8) {
    const c = INTENT_CASES[n % INTENT_CASES.length];
    const client = eb.wrap(anthropic ?? standIn(() => c.v2), {
      feature: "intent-classify",
      prompt: { name: "classify-intent", version: "v2", template: INTENT_TEMPLATES.v2 },
      metadata: { channel: "email", source: "npm run traffic" },
    });
    await client.messages.create({ model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: render(INTENT_TEMPLATES.v2, { message: c.message }) }] });
    return "intent-classify v2";
  }
  const qa = KB_QUESTIONS[n % KB_QUESTIONS.length];
  const t = eb.start({ feature: "kb-answer", prompt: { name: "kb-answer", version: "v2" }, metadata: { kbSection: qa.section, source: "npm run traffic" } });
  const docs = await t.span("vector-search", "retrieval", () => new Promise<number>((r) => setTimeout(() => r(5), 60 + Math.random() * 120)), { index: "kb_articles_v4", k: 20 });
  await t.span("rerank", "tool", () => new Promise((r) => setTimeout(r, 90)), { kept: docs });
  await t.llm(anthropic ?? standIn(() => qa.a), { model: "claude-opus-5-6", max_tokens: 800, messages: [{ role: "user", content: `Articles: ${docs}\n\nQuestion: ${qa.q}` }] });
  return "kb-answer v2";
}

let sent = 0;
console.log(`[traffic] sending to ${endpoint} (${real ? "real Claude calls" : "stand-in client"}), Ctrl+C to stop`);
const timer = setInterval(() => {
  if (sent >= limit) {
    clearInterval(timer);
    setTimeout(() => void eb.shutdown().then(() => console.log(`[traffic] done, ${sent} calls`)), 4000);
    return;
  }
  const n = sent++;
  one(n)
    .then((what) => console.log(`[traffic] #${n + 1} ${what}`))
    .catch((e: Error) => console.log(`[traffic] #${n + 1} error traced: ${e.message}`));
}, 500);

process.on("SIGINT", () => {
  clearInterval(timer);
  void eb.shutdown().then(() => process.exit(0));
});
