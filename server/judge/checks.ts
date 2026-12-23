import type { Criterion } from "../../shared/schema.ts";
import type { CriterionResult } from "../db.ts";

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Deterministic criteria are always checked by code, whichever judge runs the rubric. */
export function checkDeterministic(c: Exclude<Criterion, { type: "rubric" }>, output: string): CriterionResult {
  const base = { id: c.id, label: c.label, type: c.type };
  switch (c.type) {
    case "contains": {
      const pass = norm(output).includes(norm(c.value));
      return { ...base, pass, reason: pass ? `found "${c.value}"` : `"${c.value}" missing` };
    }
    case "not_contains": {
      const pass = !norm(output).includes(norm(c.value));
      return { ...base, pass, reason: pass ? `no "${c.value}"` : `contains "${c.value}"` };
    }
    case "max_words": {
      const n = words(output);
      return { ...base, pass: n <= c.value, reason: `${n} words (limit ${c.value})` };
    }
    case "equals": {
      const pass = norm(output) === norm(c.value);
      return { ...base, pass, reason: pass ? `= ${c.value}` : `got "${output.trim().slice(0, 40)}", want "${c.value}"` };
    }
  }
}

/**
 * Offline stand-in for the LLM judge: a rubric item passes when the output mentions
 * at least one of its hint keywords (or phrase stems). Crude on purpose; the README says so,
 * and every reason string starts with "heuristic:" so nobody mistakes it for Claude.
 */
export function heuristicRubric(c: Extract<Criterion, { type: "rubric" }>, output: string): CriterionResult {
  const text = norm(output);
  const hit = c.hints.find((h) => text.includes(norm(h)));
  return {
    id: c.id,
    label: c.label,
    type: "rubric",
    pass: Boolean(hit),
    reason: hit ? `heuristic: mentions "${hit}"` : `heuristic: none of ${c.hints.map((h) => `"${h}"`).join(", ")}`,
  };
}
