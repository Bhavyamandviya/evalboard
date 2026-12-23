import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { Badge, Card, CardHeader, ErrorNote, PageHeader, Select, Skeleton } from "../components/ui";
import { postJSON, useJSON, type Dataset, type EvalRun, type PromptVersionStats } from "../lib/api";
import { ago } from "../lib/format";

export function EvalsPage() {
  const ds = useJSON<{ engine: "claude" | "offline"; judgeModel: string | null; datasets: Dataset[] }>("/api/datasets");
  const runs = useJSON<{ runs: EvalRun[] }>("/api/runs");
  const prompts = useJSON<{ prompts: { name: string; versions: PromptVersionStats[] }[] }>("/api/prompts");
  const [params] = useSearchParams();

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Evals" title="Regression suites before a prompt ships">
        Pick a golden dataset and two prompt versions. Each case is scored on deterministic checks (code) and rubric items (an LLM judge),
        and the run streams in case by case from a change stream on the run document.
      </PageHeader>

      {ds.data && (
        <div
          className={`flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 text-sm ${ds.data.engine === "claude" ? "border-violet/30 bg-violet/5" : "border-line bg-panel/80"}`}
        >
          {ds.data.engine === "claude" ? (
            <>
              <Badge tone="violet">Claude</Badge>
              <span className="text-muted">
                Outputs are generated live with each version's template and model; rubric items are judged by <span className="font-mono text-ink">{ds.data.judgeModel}</span> with structured output.
              </span>
            </>
          ) : (
            <>
              <Badge tone="accent">Offline demo</Badge>
              <span className="text-muted">
                No API key: runs replay outputs recorded per version, and rubric items use a keyword heuristic (reasons start with “heuristic:”). Set{" "}
                <span className="font-mono text-ink">EVALBOARD_AI=claude</span> to generate and judge with Claude.
              </span>
            </>
          )}
        </div>
      )}

      {ds.error && <ErrorNote error={ds.error} />}
      <div className="grid gap-6 lg:grid-cols-2">
        {!ds.data && [0, 1].map((i) => <Skeleton key={i} className="h-64" />)}
        {ds.data?.datasets.map((d) => (
          <DatasetCard
            key={d._id}
            d={d}
            engine={ds.data!.engine}
            versions={
              ds.data!.engine === "offline"
                ? d.recordedVersions
                : (prompts.data?.prompts.find((p) => p.name === d.prompt)?.versions.map((v) => v.version) ?? d.recordedVersions)
            }
            preset={params.get("prompt") === d.prompt ? { baseline: params.get("baseline"), candidate: params.get("candidate") } : null}
          />
        ))}
      </div>

      <Card>
        <CardHeader title="Runs" hint="Most recent first" />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <th className="px-5 py-2.5 font-normal">Dataset</th>
                <th className="px-3 py-2.5 font-normal">Baseline → candidate</th>
                <th className="px-3 py-2.5 font-normal">Judge</th>
                <th className="px-3 py-2.5 text-right font-normal">Passing</th>
                <th className="px-3 py-2.5 text-right font-normal">Regressions</th>
                <th className="px-3 py-2.5 text-right font-normal">Improvements</th>
                <th className="px-5 py-2.5 text-right font-normal">When</th>
              </tr>
            </thead>
            <tbody>
              {runs.data?.runs.map((r) => (
                <tr key={r._id} className="border-b border-line/60 last:border-0 hover:bg-panel-2/60">
                  <td className="px-5 py-3">
                    <Link to={`/evals/runs/${r._id}`} className="hover:text-accent">
                      {r.datasetName}
                    </Link>
                  </td>
                  <td className="px-3 py-3 font-mono text-xs">
                    <Link to={`/evals/runs/${r._id}`}>
                      {r.prompt} <span className="text-muted">{r.baseline}</span> → <span className="text-accent">{r.candidate}</span>
                    </Link>
                  </td>
                  <td className="px-3 py-3">{r.engine === "claude" ? <Badge tone="violet">claude</Badge> : <Badge>heuristic</Badge>}</td>
                  <td className="px-3 py-3 text-right font-mono text-xs">
                    {r.summary ? (
                      <>
                        {r.summary.baselinePass}/{r.total} → <span className={r.summary.candidatePass < r.summary.baselinePass ? "text-bad" : "text-ok"}>{r.summary.candidatePass}/{r.total}</span>
                      </>
                    ) : (
                      <Badge tone={r.status === "failed" ? "bad" : "warn"}>{r.status}</Badge>
                    )}
                  </td>
                  <td className={`px-3 py-3 text-right font-mono ${r.summary?.regressions ? "text-bad" : "text-faint"}`}>{r.summary?.regressions ?? "—"}</td>
                  <td className={`px-3 py-3 text-right font-mono ${r.summary?.improvements ? "text-ok" : "text-faint"}`}>{r.summary?.improvements ?? "—"}</td>
                  <td className="px-5 py-3 text-right text-xs text-muted">{ago(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!runs.data && <Skeleton className="m-5 h-24" />}
        </div>
      </Card>
    </div>
  );
}

function DatasetCard({
  d,
  engine,
  versions,
  preset,
}: {
  d: Dataset;
  engine: string;
  versions: string[];
  preset: { baseline: string | null; candidate: string | null } | null;
}) {
  const ok = (v: string | null | undefined) => (v && versions.includes(v) ? v : null);
  const [baseline, setBaseline] = useState(ok(preset?.baseline) ?? versions[versions.length - 2] ?? versions[0]);
  const [candidate, setCandidate] = useState(ok(preset?.candidate) ?? versions[versions.length - 1]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const r = await postJSON<{ _id: string }>("/api/runs", { datasetId: d._id, baseline, candidate });
      navigate(`/evals/runs/${r._id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <Card className={preset ? "ring-1 ring-accent/40" : ""}>
      <CardHeader title={d.name} hint={<span className="font-mono">{d.prompt} · {d.cases} cases · {d.criteria} criteria</span>} />
      <div className="space-y-4 px-5 py-4">
        <p className="text-sm text-muted">{d.description}</p>
        <ul className="space-y-2">
          {d.sample.map((c) => (
            <li key={c.id} className="rounded-lg border border-line bg-panel-2/40 px-3 py-2">
              <div className="truncate text-xs">{c.title}</div>
              <div className="mt-1 flex flex-wrap gap-1">
                {c.criteria.map((x) => (
                  <span key={x} className="rounded border border-line px-1.5 py-0.5 text-[11px] text-faint">
                    {x}
                  </span>
                ))}
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
          <Select label="Baseline" value={baseline} onChange={setBaseline} options={versions.map((v) => ({ value: v, label: v }))} />
          <Select label="Candidate" value={candidate} onChange={setCandidate} options={versions.map((v) => ({ value: v, label: v }))} />
          <button
            onClick={() => void run()}
            disabled={busy || baseline === candidate}
            className="ml-auto rounded-lg bg-accent px-3.5 py-2 text-xs font-semibold text-bg transition hover:brightness-110 disabled:opacity-40"
          >
            {busy ? "Starting…" : `Run ${d.cases} cases${engine === "claude" ? " with Claude" : ""}`}
          </button>
        </div>
        {error && <p className="text-xs text-bad">{error}</p>}
      </div>
    </Card>
  );
}
