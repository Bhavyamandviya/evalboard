/**
 * evalboard SDK: wrap your Anthropic client, keep calling it as before, and every call
 * becomes a trace (model, tokens, latency, prompt version, your metadata) batched to the
 * Evalboard ingest API. No dependency on @anthropic-ai/sdk: anything shaped like it works.
 *
 *   const eb = new Evalboard({ endpoint: "http://localhost:4180", apiKey: process.env.EVALBOARD_INGEST_KEY! });
 *   const claude = eb.wrap(new Anthropic(), { feature: "ticket-summary", prompt: { name: "summarize-ticket", version: "v3" } });
 *   const msg = await claude.messages.create({ ... });   // traced
 *   eb.feedback(traceIdOf(msg)!, 1);                        // thumbs up from your UI
 */
import type { TraceIn } from "../../shared/schema.ts";

type SpanKind = "llm" | "retrieval" | "tool" | "function";
type Json = Record<string, unknown>;

export interface MessageLike {
  model: string;
  content: Array<{ type: string; text?: string }>;
  stop_reason?: string | null;
  usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
}
export interface AnthropicLike<P = unknown, O = unknown> {
  messages: { create(params: P, options?: O): Promise<unknown> };
}

export interface TraceContext {
  feature: string;
  prompt?: { name: string; version: string; template?: string };
  metadata?: Json;
}

export interface EvalboardOptions {
  endpoint: string;
  apiKey: string;
  /** Flush when this many traces are buffered. Default 50. */
  flushAt?: number;
  /** Flush at least this often. Default 2000 ms. */
  flushIntervalMs?: number;
  /** Set false to drop traces silently (tests). */
  enabled?: boolean;
  onError?: (err: Error) => void;
  fetch?: typeof fetch;
}

const TRACE_ID = Symbol.for("evalboard.traceId");

export function traceIdOf(msg: unknown): string | undefined {
  return msg && typeof msg === "object" ? (msg as Record<symbol, string>)[TRACE_ID] : undefined;
}

function newId() {
  return `tr_${crypto.randomUUID().replace(/-/g, "")}`;
}

function textOf(m: MessageLike) {
  return m.content
    .filter((b) => b.type === "text" && typeof b.text === "string")
    .map((b) => b.text)
    .join("");
}

function isMessage(x: unknown): x is MessageLike {
  return Boolean(x && typeof x === "object" && "usage" in x && "content" in x);
}

export class TraceBuilder {
  readonly id = newId();
  private readonly t0 = performance.now();
  private readonly startedAt = new Date();
  private spans: NonNullable<TraceIn["spans"]> = [];
  private ended = false;

  private readonly eb: Evalboard;
  private readonly ctx: TraceContext;

  constructor(eb: Evalboard, ctx: TraceContext) {
    this.eb = eb;
    this.ctx = ctx;
  }

  /** Time a child step (retrieval, a tool call, any function) and attach it to this trace. */
  async span<R>(name: string, kind: SpanKind, fn: () => Promise<R> | R, attributes?: Json): Promise<R> {
    const s = performance.now();
    try {
      return await fn();
    } finally {
      this.spans.push({ name, kind, startOffsetMs: Math.round(s - this.t0), durationMs: Math.round(performance.now() - s), attributes });
    }
  }

  /** Call messages.create through this trace: the LLM span, usage and output are recorded. */
  async llm<P extends { model: string; messages: unknown }, O>(client: AnthropicLike<P, O>, params: P, options?: O): Promise<unknown> {
    const s = performance.now();
    try {
      const msg = await client.messages.create(params, options);
      this.spans.push({ name: "messages.create", kind: "llm", startOffsetMs: Math.round(s - this.t0), durationMs: Math.round(performance.now() - s), attributes: { model: params.model } });
      if (isMessage(msg)) {
        Object.defineProperty(msg, TRACE_ID, { value: this.id, enumerable: false });
        this.end({ model: msg.model ?? params.model, input: params.messages, output: textOf(msg), message: msg });
      }
      return msg;
    } catch (err) {
      const e = err as Error & { status?: number };
      this.end({ model: params.model, input: params.messages, output: null, error: { type: e.status ? `http_${e.status}` : e.name, message: e.message } });
      throw err;
    }
  }

  end(r: { model: string; input: unknown; output: unknown; message?: MessageLike; error?: { type: string; message: string }; metadata?: Json }) {
    if (this.ended) return;
    this.ended = true;
    const u = r.message?.usage;
    this.eb.enqueue({
      traceId: this.id,
      feature: this.ctx.feature,
      prompt: this.ctx.prompt,
      model: r.model,
      input: r.input,
      output: r.output,
      usage: u
        ? {
            inputTokens: u.input_tokens,
            outputTokens: u.output_tokens,
            cacheReadTokens: u.cache_read_input_tokens ?? undefined,
            cacheWriteTokens: u.cache_creation_input_tokens ?? undefined,
          }
        : undefined,
      latencyMs: Math.round(performance.now() - this.t0),
      status: r.error ? "error" : "ok",
      error: r.error,
      stopReason: r.message?.stop_reason ?? undefined,
      metadata: { ...this.ctx.metadata, ...r.metadata },
      spans: this.spans,
      startedAt: this.startedAt.toISOString(),
    });
  }
}

export class Evalboard {
  private buffer: TraceIn[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private inflight: Promise<void> = Promise.resolve();
  private readonly opts: Required<Omit<EvalboardOptions, "onError" | "fetch">> & Pick<EvalboardOptions, "onError" | "fetch">;

  constructor(opts: EvalboardOptions) {
    this.opts = { flushAt: 50, flushIntervalMs: 2000, enabled: true, ...opts, endpoint: opts.endpoint.replace(/\/$/, "") };
    if (this.opts.enabled) {
      this.timer = setInterval(() => void this.flush(), this.opts.flushIntervalMs);
      (this.timer as { unref?: () => void }).unref?.();
    }
  }

  /** Returns a client whose messages.create is traced. Everything else passes through. */
  wrap<C extends AnthropicLike>(client: C, ctx: TraceContext): C {
    const messages = new Proxy(client.messages, {
      get: (target, prop, recv) => {
        if (prop !== "create") return Reflect.get(target, prop, recv);
        return (params: { model: string; messages: unknown }, options?: unknown) =>
          this.start(ctx).llm({ messages: target } as AnthropicLike<typeof params, unknown>, params, options);
      },
    });
    return new Proxy(client, { get: (t, p, r) => (p === "messages" ? messages : Reflect.get(t, p, r)) });
  }

  /** Start a manual trace when a call has retrieval or tool steps worth timing. */
  start(ctx: TraceContext) {
    return new TraceBuilder(this, ctx);
  }

  /** Thumbs up/down from your product's UI, keyed by the trace id. */
  async feedback(traceId: string, score: 1 | -1, comment?: string) {
    await this.flush();
    await this.post("/v1/feedback", { traceId, score, comment });
  }

  /** @internal */
  enqueue(t: TraceIn) {
    if (!this.opts.enabled) return;
    this.buffer.push(t);
    if (this.buffer.length >= this.opts.flushAt) void this.flush();
  }

  /** Send buffered traces. Retries with backoff; the server dedupes by traceId, so retries are safe. */
  flush(): Promise<void> {
    this.inflight = this.inflight.then(async () => {
      while (this.buffer.length) {
        const batch = this.buffer.splice(0, 500);
        try {
          await this.post("/v1/traces", { traces: batch });
        } catch (err) {
          this.opts.onError?.(err as Error);
        }
      }
    });
    return this.inflight;
  }

  async shutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.flush();
  }

  private async post(path: string, body: unknown) {
    const f = this.opts.fetch ?? fetch;
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await f(this.opts.endpoint + path, {
          method: "POST",
          headers: { "content-type": "application/json", "x-evalboard-key": this.opts.apiKey },
          body: JSON.stringify(body),
        });
        if (res.status < 500) {
          if (!res.ok) throw Object.assign(new Error(`evalboard ${path} ${res.status}: ${await res.text()}`), { fatal: true });
          return (await res.json()) as unknown;
        }
        lastErr = new Error(`evalboard ${path} ${res.status}`);
      } catch (err) {
        if ((err as { fatal?: boolean }).fatal) throw err;
        lastErr = err as Error;
      }
      await new Promise((r) => setTimeout(r, 250 * 2 ** attempt));
    }
    throw lastErr ?? new Error("evalboard: request failed");
  }
}
