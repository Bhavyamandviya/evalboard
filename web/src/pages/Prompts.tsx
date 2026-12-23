import { useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import { Legend, TimeChart, type ChartSeries } from "../components/chart";
import { Badge, Card, CardHeader, ErrorNote, PageHeader, Select, Skeleton } from "../components/ui";
import { useJSON, type PromptDetail, type PromptVersionStats } from "../lib/api";
import { diff } from "../lib/diff";
import { day, ms, num, pct, shortModel, usd } from "../lib/format";

const VCOLORS = ["#8b96a3", "#57ebd7", "#a78bfa", "#fbbf24"];

export function PromptsPage() {
  const { name } = useParams();
  const list = useJSON<{ prompts: { name: string; versions: PromptVersionStats[] }[] }>("/api/prompts");
  const current = name ?? list.data?.prompts[0]?.name;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Prompts" title="Compare prompt versions on production traffic">
        The registry builds itself: each trace carries its prompt name and version, and ingest upserts one document per version (
        <span className="font-mono text-xs">$setOnInsert</span>, <span className="font-mono text-xs">$min</span>/<span className="font-mono text-xs">$max</span> on first and
        last seen, <span className="font-mono text-xs">$addToSet</span> for models).
      </PageHeader>
      {list.error && <ErrorNote error={list.error} />}
      <div className="grid gap-6 lg:grid-cols-[240px_1fr]">
        <Card className="h-fit p-2">
          {!list.data && <Skeleton className="h-40" />}
          {list.data?.prompts.map((p) => (
            <Link
              key={p.name}
              to={`/prompts/${p.name}`}
              className={`block rounded-lg px-3 py-2.5 transition ${p.name === current ? "bg-panel-2" : "hover:bg-panel-2/60"}`}
            >
              <div className="font-mono text-sm">{p.name}</div>
              <div className="mt-0.5 text-xs text-faint">
                {p.versions.length} versions · {num(p.versions.reduce((a, v) => a + v.requests, 0))} calls (30d)
              </div>
            </Link>
          ))}
        </Card>
        {current && list.data && <PromptDetailView key={current} name={current} stats={list.data.prompts.find((p) => p.name === current)?.versions ?? []} />}
      </div>
    </div>
  );
}

function PromptDetailView({ name, stats }: { name: string; stats: PromptVersionStats[] }) {
  const { data, error } = useJSON<PromptDetail>(`/api/prompts/${name}`);
  const [now] = useState(() => Date.now());
  const versions = stats.map((s) => s.version);
  const [a, setA] = useState(versions[versions.length - 2] ?? versions[0]);
  const [b, setB] = useState(versions[versions.length - 1]);

  const colorOf = (v: string) => VCOLORS[Math.max(0, versions.indexOf(v)) % VCOLORS.length];
  const series: ChartSeries[] = versions.map((v) => ({ key: v, label: v, color: colorOf(v) }));

  const pivot = (field: "costPerCall" | "downRate") => {
    if (!data) return [];
    const days = [...new Set(data.daily.map((d) => d.day))].sort();
    return days.map((dd, i) => {
      const row: { t: string; [k: string]: number | string | null } = { t: dd };
      for (const v of versions) {
        const hit = data.daily.find((x) => x.day === dd && x.version === v);
        if (!hit) {
          row[v] = null;
        } else if (field === "costPerCall") {
          row[v] = hit.costPerCall;
        } else {
          // Rolling 3-day window: daily rated counts are too small to read on their own.
          const win = data.daily.filter((x) => x.version === v && days.indexOf(x.day) > i - 3 && days.indexOf(x.day) <= i);
          const rated = win.reduce((s, x) => s + x.rated, 0);
          row[v] = rated >= 10 ? win.reduce((s, x) => s + x.down, 0) / rated : null;
        }
      }
      return row;
    });
  };
  const cost = useMemo(() => pivot("costPerCall"), [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const down = useMemo(() => pivot("downRate"), [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const best = (k: keyof PromptVersionStats, lowIsGood = true) => {
    const vals = stats.filter((s) => s.requests > 0).map((s) => Number(s[k]));
    return lowIsGood ? Math.min(...vals) : Math.max(...vals);
  };
  const ta = data?.versions.find((v) => v.version === a)?.template ?? "";
  const tb = data?.versions.find((v) => v.version === b)?.template ?? "";

  return (
    <div className="min-w-0 space-y-6">
      {error && <ErrorNote error={error} />}
      <Card>
        <CardHeader
          title={`${name} · versions`}
          hint="Last 30 days of production traffic per version. Green marks the best value in each column."
          right={
            <Link to={`/evals?prompt=${name}&baseline=${a}&candidate=${b}`} className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-bg transition hover:brightness-110">
              Run regression suite →
            </Link>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <th className="px-5 py-2.5 font-normal">Version</th>
                <th className="px-3 py-2.5 font-normal">Model</th>
                <th className="px-3 py-2.5 font-normal">Live</th>
                <th className="px-3 py-2.5 text-right font-normal">Calls</th>
                <th className="px-3 py-2.5 text-right font-normal">Cost / call</th>
                <th className="px-3 py-2.5 text-right font-normal">p50</th>
                <th className="px-3 py-2.5 text-right font-normal">p95</th>
                <th className="px-3 py-2.5 text-right font-normal">Out tokens</th>
                <th className="px-5 py-2.5 text-right font-normal">👎 rate</th>
              </tr>
            </thead>
            <tbody>
              {stats.map((s) => {
                const rated = s.up + s.down;
                const downRate = rated ? s.down / rated : null;
                const rates = stats.filter((x) => x.up + x.down > 10).map((x) => x.down / (x.up + x.down));
                const g = (on: boolean) => (on ? "text-ok" : "");
                return (
                  <tr key={s.version} className="border-b border-line/60 last:border-0">
                    <td className="px-5 py-3">
                      <span className="flex items-center gap-2 font-mono">
                        <span className="h-2 w-2 rounded-full" style={{ background: colorOf(s.version) }} />
                        {s.version}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      {s.models.map((m) => (
                        <Badge key={m}>{shortModel(m)}</Badge>
                      ))}
                    </td>
                    <td className="px-3 py-3 text-xs text-muted">
                      {day(s.firstSeen)} → {now - new Date(s.lastSeen).getTime() < 3 * 3600e3 ? <span className="text-ok">now</span> : day(s.lastSeen)}
                    </td>
                    <td className="px-3 py-3 text-right font-mono">{num(s.requests)}</td>
                    <td className={`px-3 py-3 text-right font-mono ${g(s.requests > 0 && s.costPerCall === best("costPerCall"))}`}>{usd(s.costPerCall)}</td>
                    <td className={`px-3 py-3 text-right font-mono ${g(s.requests > 0 && s.p50 === best("p50"))}`}>{ms(s.p50)}</td>
                    <td className={`px-3 py-3 text-right font-mono ${g(s.requests > 0 && s.p95 === best("p95"))}`}>{ms(s.p95)}</td>
                    <td className="px-3 py-3 text-right font-mono text-muted">{s.avgOut}</td>
                    <td className={`px-5 py-3 text-right font-mono ${downRate != null && rates.length > 1 && downRate === Math.max(...rates) ? "text-bad" : downRate != null && downRate === Math.min(...rates) ? "text-ok" : ""}`}>
                      {downRate == null ? "—" : pct(downRate, 0)} <span className="text-faint">({rated})</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Cost per call" hint="Daily, per version" right={<Legend series={series} />} />
          <div className="px-3 pt-3 pb-2">{data ? <TimeChart points={cost} series={series} height={180} yFormat={(n) => usd(n, n < 0.001 ? 5 : 4)} xFormat={day} /> : <Skeleton className="h-[180px]" />}</div>
        </Card>
        <Card>
          <CardHeader title="Thumbs-down rate" hint="Share of rated calls, rolling 3 days (needs 10+ ratings)" right={<Legend series={series} />} />
          <div className="px-3 pt-3 pb-2">{data ? <TimeChart points={down} series={series} height={180} yFormat={(n) => pct(n, 0)} xFormat={day} /> : <Skeleton className="h-[180px]" />}</div>
        </Card>
      </div>

      <Card>
        <CardHeader
          title="Template diff"
          hint="Captured by the SDK from the prompt template it was given"
          right={
            <div className="flex items-center gap-3">
              <Select label="From" value={a} onChange={setA} options={versions.map((v) => ({ value: v, label: v }))} />
              <Select label="To" value={b} onChange={setB} options={versions.map((v) => ({ value: v, label: v }))} />
            </div>
          }
        />
        <pre className="overflow-x-auto p-5 font-mono text-xs leading-relaxed whitespace-pre-wrap">
          {!data ? (
            <Skeleton className="h-32" />
          ) : (
            diff(ta, tb, "lines").map((p, i) => (
              <span
                key={i}
                className={p.kind === "add" ? "block bg-ok/10 text-ok" : p.kind === "del" ? "block bg-bad/10 text-bad line-through decoration-bad/40" : "block text-muted"}
              >
                {p.text
                  .replace(/\n$/, "")
                  .split("\n")
                  .map((l) => `${p.kind === "add" ? "+ " : p.kind === "del" ? "- " : "  "}${l}`)
                  .join("\n")}
              </span>
            ))
          )}
        </pre>
      </Card>
    </div>
  );
}
