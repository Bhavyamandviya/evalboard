import { useEffect, useState } from "react";
import { Link, useParams } from "react-router";
import { Badge, Card, ErrorNote, Segmented, Skeleton } from "../components/ui";
import { getJSON, type CaseResult, type EvalRun, type SideResult } from "../lib/api";
import { diff } from "../lib/diff";
import { ago, ms, pct } from "../lib/format";

type Filter = "all" | "changed" | "failing";
const ORDER: Record<CaseResult["change"], number> = { regression: 0, improvement: 1, "same-fail": 2, "same-pass": 3 };

export function RunPage() {
  const { id } = useParams();
  const [run, setRun] = useState<EvalRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  // Follow the run over SSE; the server pushes the whole document on every $push.
  useEffect(() => {
    const es = new EventSource(`/api/runs/${id}/stream`);
    es.addEventListener("run", (e) => setRun(JSON.parse((e as MessageEvent).data)));
    es.onerror = () => {
      es.close();
      getJSON<EvalRun>(`/api/runs/${id}`)
        .then(setRun)
        .catch((e: Error) => setError(e.message));
    };
    return () => es.close();
  }, [id]);

  if (error) return <ErrorNote error={error} />;
  if (!run || run._id !== id) return <Skeleton className="h-96" />;

  const results = [...(run.results ?? [])].sort((a, b) => ORDER[a.change] - ORDER[b.change]);
  const shown = results.filter((r) => (filter === "changed" ? r.change === "regression" || r.change === "improvement" : filter === "failing" ? !r.candidate.pass : true));
  const done = run.results?.length ?? 0;
  const s = run.summary;
  const bPass = s?.baselinePass ?? results.filter((r) => r.baseline.pass).length;
  const cPass = s?.candidatePass ?? results.filter((r) => r.candidate.pass).length;
  const regressions = s?.regressions ?? results.filter((r) => r.change === "regression").length;
  const improvements = s?.improvements ?? results.filter((r) => r.change === "improvement").length;

  return (
    <div className="space-y-6">
      <div className="fade-up">
        <Link to="/evals" className="text-xs text-muted hover:text-ink">
          ← Evals
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">{run.datasetName}</h1>
          <span className="font-mono text-sm">
            {run.prompt} <span className="text-muted">{run.baseline}</span> → <span className="text-accent">{run.candidate}</span>
          </span>
          {run.engine === "claude" ? <Badge tone="violet">judge: {run.judgeModel}</Badge> : <Badge>recorded outputs · heuristic judge</Badge>}
          {run.status === "running" || run.status === "queued" ? (
            <Badge tone="warn">
              <span className="pulse-dot">●</span> running {done}/{run.total}
            </Badge>
          ) : run.status === "failed" ? (
            <Badge tone="bad">failed</Badge>
          ) : (
            <span className="text-xs text-faint">finished {ago(run.finishedAt ?? run.createdAt)}</span>
          )}
        </div>
        {run.error && <div className="mt-3"><ErrorNote error={run.error} /></div>}
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label={`Baseline ${run.baseline}`} value={`${bPass}/${run.total}`} sub={s ? `score ${pct(s.baselineScore, 0)}` : `${done} judged`} />
        <Stat label={`Candidate ${run.candidate}`} value={`${cPass}/${run.total}`} sub={s ? `score ${pct(s.candidateScore, 0)}` : `${done} judged`} tone={cPass < bPass ? "bad" : cPass > bPass ? "ok" : undefined} />
        <Stat label="Regressions" value={String(regressions)} sub="passed before, fail now" tone={regressions ? "bad" : "ok"} />
        <Stat label="Improvements" value={String(improvements)} sub="failed before, pass now" tone={improvements ? "ok" : undefined} />
      </div>

      <div className="h-1.5 overflow-hidden rounded-full bg-panel-2">
        <div className="h-full bg-accent transition-all duration-500" style={{ width: `${(done / Math.max(1, run.total)) * 100}%` }} />
      </div>

      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">Cases</h2>
        <Segmented<Filter>
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: `All ${done}` },
            { value: "changed", label: `Changed ${regressions + improvements}` },
            { value: "failing", label: `Candidate failing ${done - cPass}` },
          ]}
        />
      </div>

      <div className="space-y-3">
        {shown.map((r) => (
          <CaseRow key={r.caseId} r={r} run={run} />
        ))}
        {Array.from({ length: Math.max(0, run.total - done) }, (_, i) => (
          <Skeleton key={`p${i}`} className="h-14" />
        ))}
      </div>
    </div>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: "ok" | "bad" }) {
  return (
    <div className="rounded-xl border border-line bg-panel/80 px-4 py-3.5">
      <div className="text-xs text-muted">{label}</div>
      <div className={`mt-1.5 font-mono text-2xl ${tone === "bad" ? "text-bad" : tone === "ok" ? "text-ok" : ""}`}>{value}</div>
      <div className="mt-1 text-xs text-faint">{sub}</div>
    </div>
  );
}

const CHANGE = {
  regression: { label: "regression", tone: "bad" as const, edge: "border-l-bad" },
  improvement: { label: "improvement", tone: "ok" as const, edge: "border-l-ok" },
  "same-fail": { label: "still failing", tone: "warn" as const, edge: "border-l-warn/60" },
  "same-pass": { label: "pass", tone: "neutral" as const, edge: "border-l-line-strong" },
};

function CaseRow({ r, run }: { r: CaseResult; run: EvalRun }) {
  const [open, setOpen] = useState(r.change === "regression");
  const c = CHANGE[r.change];
  return (
    <Card className={`fade-up overflow-hidden border-l-2 ${c.edge}`}>
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-panel-2/40">
        <Badge tone={c.tone}>{c.label}</Badge>
        <span className="min-w-0 flex-1 truncate text-sm">{r.title}</span>
        <span className="flex shrink-0 items-center gap-1">
          {r.candidate.criteria.map((x, i) => {
            const was = r.baseline.criteria[i]?.pass;
            return (
              <span
                key={x.id}
                title={`${x.label}: ${run.baseline} ${was ? "pass" : "fail"} → ${run.candidate} ${x.pass ? "pass" : "fail"}`}
                className={`h-2.5 w-2.5 rounded-sm ${x.pass ? "bg-ok" : "bg-bad"} ${was !== x.pass ? "ring-2 ring-offset-1 ring-offset-panel " + (x.pass ? "ring-ok/50" : "ring-bad/50") : "opacity-70"}`}
              />
            );
          })}
        </span>
        <span className="text-xs text-faint">{open ? "▾" : "▸"}</span>
      </button>
      {open && (
        <div className="grid gap-4 border-t border-line p-4 lg:grid-cols-2">
          <Side title={`Baseline ${run.baseline}`} s={r.baseline} other={r.candidate} />
          <Side title={`Candidate ${run.candidate}`} s={r.candidate} other={r.baseline} isCandidate />
        </div>
      )}
    </Card>
  );
}

function Side({ title, s, other, isCandidate }: { title: string; s: SideResult; other: SideResult; isCandidate?: boolean }) {
  const parts = isCandidate ? diff(other.output, s.output) : diff(s.output, other.output);
  return (
    <div className="min-w-0 space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-muted">{title}</span>
        <span className="flex items-center gap-2">
          {s.latencyMs != null && <span className="font-mono text-[11px] text-faint">{ms(s.latencyMs)}</span>}
          <Badge tone={s.pass ? "ok" : "bad"}>{s.pass ? "pass" : "fail"} · {pct(s.score, 0)}</Badge>
        </span>
      </div>
      <p className="rounded-lg border border-line bg-panel-2/40 p-3 text-sm leading-relaxed whitespace-pre-wrap">
        {parts.map((p, i) =>
          p.kind === "same" ? (
            <span key={i}>{p.text}</span>
          ) : isCandidate && p.kind === "add" ? (
            <span key={i} className="rounded-sm bg-ok/15 text-ok">{p.text}</span>
          ) : !isCandidate && p.kind === "del" ? (
            <span key={i} className="rounded-sm bg-bad/15 text-bad">{p.text}</span>
          ) : null,
        )}
      </p>
      <ul className="space-y-1">
        {s.criteria.map((x) => (
          <li key={x.id} className="flex items-start gap-2 text-xs">
            <span className={`mt-0.5 font-mono ${x.pass ? "text-ok" : "text-bad"}`}>{x.pass ? "✓" : "✗"}</span>
            <span className="min-w-0">
              <span className="text-ink">{x.label}</span>
              <span className="text-faint"> · {x.reason}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
