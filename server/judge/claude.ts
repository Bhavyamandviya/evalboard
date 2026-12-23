import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Criterion } from "../../shared/schema.ts";
import type { CriterionResult } from "../db.ts";

export const JUDGE_MODEL = "claude-opus-5-6";

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic());

/** Claude is used when asked for explicitly, or when an API key is present. */
export function claudeEnabled() {
  const flag = process.env.EVALBOARD_AI?.toLowerCase();
  if (flag === "offline") return false;
  return flag === "claude" || Boolean(process.env.ANTHROPIC_API_KEY);
}

function textOf(content: Anthropic.Beta.BetaContentBlock[]) {
  return content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

export function render(template: string, vars: Record<string, string>) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? "");
}

/** Runs a prompt version against one eval case, the way production would. */
export async function generate(template: string, model: string, vars: Record<string, string>) {
  const t0 = Date.now();
  const msg = await anthropic().beta.messages.create({
    model,
    max_tokens: 2000,
    output_config: { effort: "low" },
    // Server-side refusal fallback: on a policy decline the API re-runs on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: render(template, vars) }],
  });
  if (msg.stop_reason === "refusal") throw new Error("model declined this case");
  return { output: textOf(msg.content), latencyMs: Date.now() - t0 };
}

const Verdicts = z.object({
  verdicts: z.array(z.object({ id: z.string(), pass: z.boolean(), reason: z.string() })),
});

const SYSTEM = `You are a strict evaluator for an LLM feature's regression suite.
For each rubric criterion, decide whether the OUTPUT satisfies it given the INPUT.
Judge only what is written in the output; do not give credit for implied content.
Keep each reason under 20 words and quote the output when you can.`;

/** One judge call per output, covering all of that case's rubric criteria. */
export async function judgeRubric(
  caseTitle: string,
  vars: Record<string, string>,
  output: string,
  criteria: Extract<Criterion, { type: "rubric" }>[],
): Promise<CriterionResult[]> {
  if (!criteria.length) return [];
  const prompt = [
    `<case>${caseTitle}</case>`,
    `<input>\n${Object.entries(vars)
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n")}\n</input>`,
    `<output>\n${output}\n</output>`,
    `<criteria>\n${criteria.map((c) => `- id=${c.id}: ${c.label}`).join("\n")}\n</criteria>`,
    `Return one verdict per criterion id.`,
  ].join("\n\n");

  for (let attempt = 0; attempt < 2; attempt++) {
    const msg = await anthropic().beta.messages.create({
      model: JUDGE_MODEL,
      max_tokens: 4000,
      system: SYSTEM,
      output_config: {
        effort: "medium",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["verdicts"],
            properties: {
              verdicts: {
                type: "array",
                items: {
                  type: "object",
                  additionalProperties: false,
                  required: ["id", "pass", "reason"],
                  properties: { id: { type: "string" }, pass: { type: "boolean" }, reason: { type: "string" } },
                },
              },
            },
          },
        },
      },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: prompt }],
    });
    // schema_enforcement_failed: discard and retry once.
    if ((msg.stop_reason as string) === "schema_enforcement_failed") continue;
    if (msg.stop_reason !== "end_turn") throw new Error(`judge stopped: ${msg.stop_reason}`);
    const parsed = Verdicts.safeParse(JSON.parse(textOf(msg.content)));
    if (!parsed.success) continue;
    const byId = new Map(parsed.data.verdicts.map((v) => [v.id, v]));
    return criteria.map((c) => {
      const v = byId.get(c.id);
      return {
        id: c.id,
        label: c.label,
        type: "rubric" as const,
        pass: v?.pass ?? false,
        reason: v ? v.reason : "judge returned no verdict",
      };
    });
  }
  throw new Error("judge output did not match the schema twice");
}
