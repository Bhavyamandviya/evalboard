// USD per million tokens (Anthropic first-party list prices, Dec 2026).
// Cost is computed server-side at ingest so the SDK never has to know prices.
export const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2 },
  "claude-opus-5-6": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-6": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1 },
};

export function costUsd(
  model: string,
  usage?: { inputTokens: number; outputTokens: number; cacheReadTokens?: number },
): number | null {
  const p = PRICES[model];
  if (!p || !usage) return null;
  const c =
    (usage.inputTokens * p.input + usage.outputTokens * p.output + (usage.cacheReadTokens ?? 0) * p.cacheRead) / 1e6;
  return Math.round(c * 1e8) / 1e8;
}
