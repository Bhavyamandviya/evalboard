import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { TimeChart, Legend, ShareBar, type ChartSeries } from "../components/chart";
import { Badge, Card, CardHeader, ErrorNote, Kpi, PageHeader, Segmented, Skeleton } from "../components/ui";
import { useJSON, type Overview, type PromptVersionStats, type Range } from "../lib/api";
import { featureColor, modelColor } from "../lib/colors";
import { ago, compact, day, ms, num, pct, shortModel, usd, utc } from "../lib/format";
import { useLive } from "../lib/live";

const COST: ChartSeries[] = [{ key: "cost", label: "Spend", color: "#57ebd7", area: true }];
const LAT: ChartSeries[] = [
  { key: "p95", label: "p95 latency", color: "#a78bfa" },
  { key: "p50", label: "p50 latency", color: "#57ebd7", dashed: true },
];

export function OverviewPage() {
  const [range, setRange] = useState<Range>("7d");
  const { data, error } = useJSON<Overview>(`/api/overview?range=${range}`);
  const prompts = useJSON<{ prompts: { name: string; versions: PromptVersionStats[] }[] }>("/api/prompts");
  const navigate = useNavigate();

  // Rollout markers: when each non-first prompt version first appeared in traffic.
  const markers = useMemo(
    () =>
      (prompts.data?.prompts ?? []).flatMap((p) =>
        p.versions.slice(1).map((v) => ({ at: v.firstSeen, label: `${p.name} ${v.version}` })),
      ),
    [prompts.data],
  );

  // Error bands: buckets where more than 10% of calls failed (at least 3 failures).
  const bands = useMemo(() => {
    if (!data) return [];
    const step = data.unit === "hour" ? 3600e3 : 86400e3;
    const out: { from: string; to: string; label: string; color: string }[] = [];
    for (const p of data.series) {
      if (p.errors >= 2 && p.errors / Math.max(1, p.requests) > 0.06) {
        const last = out[out.length - 1];
        const from = new Date(p.t).getTime();
        if (last && new Date(last.to).getTime() === from) last.to = new Date(from + step).toISOString();
        else out.push({ from: p.t, to: new Date(from + step).toISOString(), label: "errors", color: "#fb7185" });
      }
    }
    return out;
  }, [data]);

  const xFmt = (iso: string) => (data?.unit === "hour" && range === "24h" ? utc(iso, false) : day(iso));
  const tipFmt = (iso: string) => (data?.unit === "hour" ? utc(iso) : day(iso));

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Overview · Lumen Desk production"
        title="What your LLM features cost, how fast they are, and where they fail"
        right={
          <Segmented<Range>
            value={range}
            onChange={setRange}
            options={[
              { value: "24h", label: "24h" },
              { value: "7d", label: "7 days" },
              { value: "30d", label: "30 days" },
            ]}
          />
        }
      >
        Every call made through the Evalboard SDK lands in MongoDB as one trace document. These numbers are aggregation pipelines
        over those documents; the live feed is a change stream.
      </PageHeader>

      {error && <ErrorNote error={error} />}
      {!data ? (
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <KpiRow data={data} />
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardHeader title="Spend" hint={`USD per ${data?.unit ?? "bucket"} · dashed lines are prompt rollouts`} right={<Legend series={COST} />} />
            <div className="px-3 pt-3 pb-2">
              {data ? (
                <TimeChart points={data.series} series={COST} yFormat={(n) => usd(n, n < 1 ? 2 : 0)} xFormat={xFmt} tipFormat={tipFmt} markers={markers} />
              ) : (
                <Skeleton className="h-[200px]" />
              )}
            </div>
          </Card>
          <Card>
            <CardHeader title="Latency" hint="p50 and p95 per bucket · red bands mark buckets where more than 6% of calls failed" right={<Legend series={LAT} />} />
            <div className="px-3 pt-3 pb-2">
              {data ? (
                <TimeChart points={data.series} series={LAT} yFormat={ms} xFormat={xFmt} tipFormat={tipFmt} bands={bands} />
              ) : (
                <Skeleton className="h-[200px]" />
              )}
            </div>
          </Card>
        </div>
        <div className="min-w-0 space-y-6">
          <LiveFeed />
          {data && (
            <Card>
              <CardHeader title="Spend by model" />
              <div className="space-y-3 px-5 py-4">
                <ShareBar items={data.models.map((m) => ({ label: m.model, value: m.cost, color: modelColor(m.model) }))} />
                {data.models.map((m) => (
                  <div key={m.model} className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-mono text-muted">
                      <span className="h-2 w-2 rounded-sm" style={{ background: modelColor(m.model) }} />
                      {shortModel(m.model)}
                    </span>
                    <span className="font-mono">
                      {usd(m.cost, 2)} <span className="text-faint">· {compact(m.requests)} calls</span>
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>

      <Card>
        <CardHeader title="Features" hint="Grouped by the feature name the SDK was given. Click a row to open its traces." />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <th className="px-5 py-2.5 font-normal">Feature</th>
                <th className="px-3 py-2.5 font-normal">Prompt</th>
                <th className="px-3 py-2.5 font-normal">Models</th>
                <th className="px-3 py-2.5 text-right font-normal">Calls</th>
                <th className="px-3 py-2.5 text-right font-normal">Spend</th>
                <th className="px-3 py-2.5 text-right font-normal">Per call</th>
                <th className="px-3 py-2.5 text-right font-normal">p50</th>
                <th className="px-3 py-2.5 text-right font-normal">p95</th>
                <th className="px-3 py-2.5 text-right font-normal">Errors</th>
                <th className="px-5 py-2.5 text-right font-normal">Tokens in/out</th>
              </tr>
            </thead>
            <tbody>
              {data?.features.map((f) => (
                <tr
                  key={f.feature}
                  onClick={() => navigate(`/traces?feature=${encodeURIComponent(f.feature)}`)}
                  className="cursor-pointer border-b border-line/60 transition last:border-0 hover:bg-panel-2/60"
                >
                  <td className="px-5 py-3">
                    <span className="flex items-center gap-2 font-medium">
                      <span className="h-2 w-2 rounded-full" style={{ background: featureColor(f.feature) }} />
                      {f.feature}
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    {f.promptName && (
                      <Link to={`/prompts/${f.promptName}`} onClick={(e) => e.stopPropagation()} className="font-mono text-xs text-muted hover:text-accent">
                        {f.promptName} <span className="text-faint">{f.versions.join(" · ")}</span>
                      </Link>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1">
                      {f.models.map((m) => (
                        <Badge key={m}>{shortModel(m)}</Badge>
                      ))}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-right font-mono">{num(f.requests)}</td>
                  <td className="px-3 py-3 text-right font-mono">{usd(f.cost, 2)}</td>
                  <td className="px-3 py-3 text-right font-mono text-muted">{usd(f.costPerCall)}</td>
                  <td className="px-3 py-3 text-right font-mono text-muted">{ms(f.p50)}</td>
                  <td className="px-3 py-3 text-right font-mono">{ms(f.p95)}</td>
                  <td className={`px-3 py-3 text-right font-mono ${f.errorRate > 0.01 ? "text-bad" : "text-muted"}`}>{pct(f.errorRate)}</td>
                  <td className="px-5 py-3 text-right font-mono text-muted">
                    {compact(f.avgIn)} / {compact(f.avgOut)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data && <Skeleton className="m-5 h-40" />}
        </div>
      </Card>
    </div>
  );
}

function KpiRow({ data }: { data: Overview }) {
  const { kpi, prev } = data;
  // Only compare with the previous window when it holds a comparable amount of traffic
  // (the demo data starts 30 days back, so "30 days vs the 30 before" has nothing to compare).
  const comparable = prev.requests >= kpi.requests * 0.5;
  const p = (v: number) => (comparable ? v : undefined);
  const down = (k: typeof kpi) => k.thumbsDown / Math.max(1, k.thumbsUp + k.thumbsDown);
  const sub = comparable ? undefined : "no comparable previous period";
  return (
    <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
      <Kpi label="Requests" value={compact(kpi.requests)} cur={kpi.requests} prev={p(prev.requests)} goodWhen="up" sub={sub} />
      <Kpi label="Spend" value={usd(kpi.cost, 2)} cur={kpi.cost} prev={p(prev.cost)} sub={sub} />
      <Kpi label="p50 latency" value={ms(kpi.p50)} cur={kpi.p50} prev={p(prev.p50)} sub={sub} />
      <Kpi label="p95 latency" value={ms(kpi.p95)} cur={kpi.p95} prev={p(prev.p95)} sub={sub} />
      <Kpi label="Error rate" value={pct(kpi.errorRate, 2)} cur={kpi.errorRate} prev={p(prev.errorRate)} sub={sub} />
      <Kpi label="Thumbs down" value={pct(down(kpi))} cur={down(kpi)} prev={p(down(prev))} sub={sub} />
    </div>
  );
}

function LiveFeed() {
  const live = useLive();
  return (
    <Card>
      <CardHeader
        title="Live traces"
        hint={live.mode === "change-stream" ? "Pushed by a MongoDB change stream" : "Waiting for the API"}
        right={
          <span className="flex items-center gap-1.5 text-xs text-muted">
            <span className={`h-2 w-2 rounded-full ${live.connected ? "pulse-dot bg-ok" : "bg-faint"}`} />
            {live.received} new
          </span>
        }
      />
      <ul className="max-h-[300px] divide-y divide-line/60 overflow-y-auto">
        {live.recent.length === 0 && (
          <li className="px-5 py-6 text-center text-xs text-faint">
            No new traces yet. Run <span className="font-mono text-muted">npm run traffic</span> to send some through the SDK.
          </li>
        )}
        {live.recent.map((t) => (
          <li key={t._id} className="flash">
            <Link to={`/traces/${t._id}`} className="flex items-center justify-between gap-3 px-5 py-2.5 text-xs hover:bg-panel-2/60">
              <span className="flex min-w-0 items-center gap-2">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.status === "error" ? "bg-bad" : "bg-ok"}`} />
                <span className="truncate">{t.feature}</span>
                <span className="font-mono text-faint">{t.prompt?.version}</span>
              </span>
              <span className="shrink-0 font-mono text-muted">
                {ms(t.latencyMs)} · {ago(t.startedAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
