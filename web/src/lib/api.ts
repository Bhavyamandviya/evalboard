import { useCallback, useEffect, useState } from "react";

export type Range = "24h" | "7d" | "30d";

export interface Kpi {
  requests: number;
  errors: number;
  errorRate: number;
  cost: number;
  p50: number;
  p95: number;
  tokens: number;
  thumbsUp: number;
  thumbsDown: number;
}
export interface SeriesPoint { t: string; requests: number; errors: number; cost: number; p50: number | null; p95: number | null }
export interface FeatureRow {
  feature: string; requests: number; errors: number; errorRate: number; cost: number; costPerCall: number;
  p50: number; p95: number; avgIn: number; avgOut: number; models: string[]; versions: string[]; promptName: string | null;
}
export interface Overview {
  range: Range; unit: "hour" | "day"; from: string; to: string; kpi: Kpi; prev: Kpi; series: SeriesPoint[];
  features: FeatureRow[]; models: { model: string; requests: number; cost: number }[];
}

export interface Span { name: string; kind: "llm" | "retrieval" | "tool" | "function"; startOffsetMs: number; durationMs: number; attributes?: Record<string, unknown> }
export interface Trace {
  _id: string; feature: string; prompt?: { name: string; version: string }; model: string;
  input?: unknown; output: unknown;
  usage?: { inputTokens: number; outputTokens: number; cacheReadTokens?: number };
  costUsd: number | null; latencyMs: number; status: "ok" | "error"; error?: { type: string; message: string };
  stopReason?: string; metadata?: Record<string, unknown>; spans?: Span[];
  feedback?: { score: 1 | -1; comment?: string }; startedAt: string;
}
export interface Facets { features: string[]; models: string[]; metadata: { key: string; values: string[] }[] }

export interface PromptVersionStats {
  version: string; models: string[]; firstSeen: string; lastSeen: string; totalCalls: number; requests: number;
  costPerCall: number; errorRate: number; p50: number; p95: number; up: number; down: number; avgOut: number;
}
export interface PromptDetail {
  name: string;
  versions: { version: string; template: string | null; models: string[]; firstSeen: string; lastSeen: string; calls: number }[];
  daily: { day: string; version: string; requests: number; costPerCall: number; down: number; rated: number; p95: number }[];
}

export interface CriterionResult { id: string; label: string; type: string; pass: boolean; reason: string }
export interface SideResult { output: string; source: "recorded" | "claude"; pass: boolean; score: number; criteria: CriterionResult[]; latencyMs?: number }
export interface CaseResult { caseId: string; title: string; baseline: SideResult; candidate: SideResult; change: "regression" | "improvement" | "same-pass" | "same-fail" }
export interface EvalRun {
  _id: string; datasetId: string; datasetName: string; prompt: string; baseline: string; candidate: string;
  engine: "claude" | "offline"; judgeModel: string | null; status: "queued" | "running" | "done" | "failed"; error?: string;
  total: number; results?: CaseResult[];
  summary?: { baselinePass: number; candidatePass: number; regressions: number; improvements: number; baselineScore: number; candidateScore: number };
  createdAt: string; finishedAt?: string;
}
export interface Dataset {
  _id: string; name: string; feature: string; prompt: string; description: string; cases: number; criteria: number;
  recordedVersions: string[]; sample: { id: string; title: string; criteria: string[] }[];
}

export async function getJSON<T>(url: string, tries = 4): Promise<T> {
  const res = await fetch(url);
  // The Vite proxy answers 502 while the API is still starting: wait and retry.
  if ((res.status === 502 || res.status === 503) && tries > 1) {
    await new Promise((r) => setTimeout(r, 1200));
    return getJSON<T>(url, tries - 1);
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `${res.status} ${res.statusText}`);
  return res.json() as Promise<T>;
}

export async function postJSON<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${res.status} ${res.statusText}`);
  return data as T;
}

/** Tiny fetch hook: keeps the previous data while a new URL loads, so charts don't flash. */
export function useJSON<T>(url: string | null) {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string | null }>({ url: null, data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    getJSON<T>(url)
      .then((data) => alive && setState({ url, data, error: null }))
      .catch((e: Error) => alive && setState((s) => ({ ...s, url, error: e.message })));
    return () => {
      alive = false;
    };
  }, [url, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data: state.data, error: state.error, loading: state.url !== url, reload };
}
