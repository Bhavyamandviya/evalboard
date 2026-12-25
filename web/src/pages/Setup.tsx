import { Card, CardHeader, PageHeader } from "../components/ui";

const SDK = `import Anthropic from "@anthropic-ai/sdk";
import { Evalboard, traceIdOf } from "evalboard/sdk";

const eb = new Evalboard({
  endpoint: "http://localhost:4180",
  apiKey: process.env.EVALBOARD_INGEST_KEY!,
});

// Wrap once per feature + prompt version. Calls go through unchanged.
const claude = eb.wrap(new Anthropic(), {
  feature: "ticket-summary",
  prompt: { name: "summarize-ticket", version: "v3", template: TEMPLATE },
  metadata: { customerTier: user.tier, locale: user.locale },
});

const msg = await claude.messages.create({
  model: "claude-haiku-5-5",
  max_tokens: 400,
  messages: [{ role: "user", content: render(TEMPLATE, { ticket }) }],
});

// Later, from your UI:
await eb.feedback(traceIdOf(msg)!, -1);`;

const SPANS = `const t = eb.start({ feature: "kb-answer", prompt: { name: "kb-answer", version: "v2" } });
const docs = await t.span("vector-search", "retrieval", () => search(question), { k: 20 });
const top  = await t.span("rerank", "tool", () => rerank(docs));
const msg  = await t.llm(anthropic, { model: "claude-opus-5-6", max_tokens: 800, messages });`;

const CURL = `curl -X POST http://localhost:4180/v1/traces \\
  -H "content-type: application/json" \\
  -H "x-evalboard-key: $EVALBOARD_INGEST_KEY" \\
  -d '{"traces":[{"traceId":"tr_curl_0001","feature":"ticket-summary",
       "model":"claude-haiku-5-5","input":{"ticket":"..."},"output":"...",
       "usage":{"inputTokens":220,"outputTokens":31},"latencyMs":412,
       "metadata":{"anything":"you like"},"startedAt":"2026-12-24T09:30:00Z"}]}'`;

function Code({ children }: { children: string }) {
  return <pre className="overflow-x-auto p-5 font-mono text-xs leading-relaxed text-muted">{children}</pre>;
}

export function SetupPage() {
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="SDK" title="Two lines to start tracing">
        The SDK is about 200 lines of TypeScript with no dependencies. It proxies <span className="font-mono text-xs">messages.create</span>, buffers traces,
        and posts them in batches with retries. Retries are safe: the trace id is the document's <span className="font-mono text-xs">_id</span>, so the API
        counts duplicates instead of storing them twice. Cost is computed server-side from a price table.
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Wrap the client" hint="sdk/src/index.ts" />
          <Code>{SDK}</Code>
        </Card>
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Time retrieval and tool steps" hint="Spans show up as a waterfall in the trace drawer" />
            <Code>{SPANS}</Code>
          </Card>
          <Card>
            <CardHeader title="Or post raw JSON" hint="POST /v1/traces · up to 500 per batch · validated with zod" />
            <Code>{CURL}</Code>
          </Card>
          <Card>
            <CardHeader title="Try it" />
            <div className="space-y-2 px-5 py-4 text-sm text-muted">
              <p>
                <span className="font-mono text-ink">npm run traffic</span> sends a few calls a second through the real SDK (with a stand-in Anthropic client unless
                you have an API key). Watch them arrive on the Overview's live feed.
              </p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
