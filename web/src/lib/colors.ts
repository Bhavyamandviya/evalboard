export const FEATURE_COLORS: Record<string, string> = {
  "ticket-summary": "#57ebd7",
  "reply-draft": "#a78bfa",
  "intent-classify": "#fbbf24",
  "kb-answer": "#60a5fa",
};
export const featureColor = (f: string) => FEATURE_COLORS[f] ?? "#8b96a3";

export const MODEL_COLORS: Record<string, string> = {
  "claude-opus-5-6": "#a78bfa",
  "claude-sonnet-5-6": "#57ebd7",
  "claude-haiku-5-5": "#fbbf24",
};
export const modelColor = (m: string) => MODEL_COLORS[m] ?? "#8b96a3";
