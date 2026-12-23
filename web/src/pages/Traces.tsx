import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Badge, Card, ErrorNote, PageHeader, Select, Skeleton } from "../components/ui";
import { getJSON, useJSON, type Facets, type Trace } from "../lib/api";
import { featureColor } from "../lib/colors";
import { ago, ms, num, shortModel, usd, utc } from "../lib/format";
import { useLive } from "../lib/live";

const FILTER_KEYS = ["feature", "model", "status", "version", "feedback", "meta", "minLatency"] as const;

export function TracesPage() {
  const [params, setParams] = useSearchParams();
  const { id } = useParams();
  const navigate = useNavigate();
  const facets = useJSON<Facets>("/api/traces/facets");
  const query = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of FILTER_KEYS) {
      const v = params.get(k);
      if (v) q.set(k, v);
    }
    return q.toString();
  }, [params]);

  const [rows, setRows] = useState<Trace[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [loadedQuery, setLoadedQuery] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    getJSON<{ traces: Trace[]; nextCursor: string | null }>(`/api/traces?${query}`)
      .then((r) => {
        if (!alive) return;
        setRows(r.traces);
        setCursor(r.nextCursor);
        setError(null);
        setLoadedQuery(query);
      })
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [query]);

  // Prepend live traces that match the simple filters (feature / model / status / version).
  const live = useLive();
  const seen = useRef(0);
  useEffect(() => {
    const fresh = live.recent.slice(0, live.received - seen.current);
    seen.current = live.received;
    if (!fresh.length || params.get("meta") || params.get("feedback") || params.get("minLatency")) return;
    const ok = (t: Trace) =>
      (!params.get("feature") || t.feature === params.get("feature")) &&
      (!params.get("model") || t.model === params.get("model")) &&
      (!params.get("status") || t.status === params.get("status")) &&
      (!params.get("version") || t.prompt?.version === params.get("version"));
    const add = fresh.filter(ok).map((t) => ({ ...t, output: "", _live: true }) as Trace);
    if (add.length) setRows((r) => [...add, ...r.filter((x) => !add.some((a) => a._id === x._id))]);
  }, [live.received, live.recent, params]);

  async function more() {
    if (!cursor) return;
    setLoading(true);
    const r = await getJSON<{ traces: Trace[]; nextCursor: string | null }>(`/api/traces?${query}&cursor=${encodeURIComponent(cursor)}`);
    setRows((x) => [...x, ...r.traces]);
    setCursor(r.nextCursor);
    setLoading(false);
  }

  const set = (k: string, v: string) => {
    const p = new URLSearchParams(params);
    if (v) p.set(k, v);
    else p.delete(k);
    setParams(p);
  };
  const metaPairs = (params.get("meta") ?? "").split(",").filter(Boolean);
  const toggleMeta = (pair: string) => {
    const next = metaPairs.includes(pair) ? metaPairs.filter((m) => m !== pair) : [...metaPairs.filter((m) => !m.startsWith(pair.split(":")[0] + ":")), pair];
    set("meta", next.join(","));
  };

  const f = facets.data;
  const stale = loadedQuery !== query;

  return (
    <div className="space-y-5">
      <PageHeader eyebrow="Traces" title="Every call, as a document">
        Filter on anything the SDK attached as metadata: keys are discovered from the documents themselves (
        <span className="font-mono text-xs">$objectToArray</span> over recent traces) and served by a wildcard index, so a new key needs no
        migration.
      </PageHeader>

      <Card className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-3">
          <Select label="Feature" value={params.get("feature") ?? ""} onChange={(v) => set("feature", v)} options={[{ value: "", label: "All" }, ...(f?.features ?? []).map((x) => ({ value: x, label: x }))]} />
          <Select label="Model" value={params.get("model") ?? ""} onChange={(v) => set("model", v)} options={[{ value: "", label: "All" }, ...(f?.models ?? []).map((x) => ({ value: x, label: shortModel(x) }))]} />
          <Select label="Status" value={params.get("status") ?? ""} onChange={(v) => set("status", v)} options={[{ value: "", label: "All" }, { value: "ok", label: "ok" }, { value: "error", label: "error" }]} />
          <Select label="Version" value={params.get("version") ?? ""} onChange={(v) => set("version", v)} options={[{ value: "", label: "All" }, ...["v1", "v2", "v3"].map((x) => ({ value: x, label: x }))]} />
          <Select label="Feedback" value={params.get("feedback") ?? ""} onChange={(v) => set("feedback", v)} options={[{ value: "", label: "Any" }, { value: "down", label: "👎 only" }, { value: "up", label: "👍 only" }]} />
          <Select label="Slower than" value={params.get("minLatency") ?? ""} onChange={(v) => set("minLatency", v)} options={[{ value: "", label: "—" }, { value: "1000", label: "1s" }, { value: "3000", label: "3s" }, { value: "8000", label: "8s" }]} />
          {query && (
            <button onClick={() => setParams(new URLSearchParams())} className="ml-auto text-xs text-muted hover:text-ink">
              Clear filters
            </button>
          )}
        </div>
        {f && (
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-line pt-3">
            <span className="font-mono text-[11px] uppercase tracking-wider text-faint">metadata</span>
            {f.metadata
              .filter((m) => m.values.length <= 8)
              .map((m) => (
                <div key={m.key} className="flex flex-wrap items-center gap-1">
                  <span className="font-mono text-[11px] text-muted">{m.key}</span>
                  {m.values.map((v) => {
                    const pair = `${m.key}:${v}`;
                    const on = metaPairs.includes(pair);
                    return (
                      <button
                        key={v}
                        onClick={() => toggleMeta(pair)}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[11px] transition ${on ? "border-accent/50 bg-accent/10 text-accent" : "border-line text-faint hover:border-line-strong hover:text-muted"}`}
                      >
                        {v}
                      </button>
                    );
                  })}
                </div>
              ))}
          </div>
        )}
      </Card>

      {error && <ErrorNote error={error} />}
      <Card className={`overflow-hidden transition-opacity ${stale ? "opacity-60" : ""}`}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line text-left text-xs text-faint">
                <th className="px-4 py-2.5 font-normal">Time (UTC)</th>
                <th className="px-3 py-2.5 font-normal">Feature</th>
                <th className="px-3 py-2.5 font-normal">Prompt</th>
                <th className="px-3 py-2.5 font-normal">Model</th>
                <th className="px-3 py-2.5 font-normal">Output</th>
                <th className="px-3 py-2.5 text-right font-normal">Tokens</th>
                <th className="px-3 py-2.5 text-right font-normal">Latency</th>
                <th className="px-4 py-2.5 text-right font-normal">Cost</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((t) => (
                <tr
                  key={t._id}
                  onClick={() => navigate({ pathname: `/traces/${t._id}`, search: params.toString() })}
                  className={`cursor-pointer border-b border-line/60 transition hover:bg-panel-2/60 ${(t as Trace & { _live?: boolean })._live ? "flash" : ""} ${t._id === id ? "bg-accent/5" : ""}`}
                >
                  <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs text-muted" title={t.startedAt}>
                    {utc(t.startedAt)}
                  </td>
                  <td className="px-3 py-2.5">
                    <span className="flex items-center gap-2 whitespace-nowrap">
                      <span className={`h-1.5 w-1.5 rounded-full ${t.status === "error" ? "bg-bad" : ""}`} style={t.status === "error" ? undefined : { background: featureColor(t.feature) }} />
                      {t.feature}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-muted">{t.prompt ? `${t.prompt.name} ${t.prompt.version}` : "—"}</td>
                  <td className="px-3 py-2.5">
                    <Badge>{shortModel(t.model)}</Badge>
                  </td>
                  <td className="max-w-[340px] truncate px-3 py-2.5 text-xs text-muted">
                    {t.status === "error" ? <span className="text-bad">{t.error?.type}: {t.error?.message}</span> : String(t.output ?? "")}
                    {t.feedback && <span className="ml-2">{t.feedback.score > 0 ? "👍" : "👎"}</span>}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-xs text-muted">{t.usage ? num(t.usage.inputTokens + t.usage.outputTokens) : "—"}</td>
                  <td className={`px-3 py-2.5 text-right font-mono text-xs ${t.latencyMs > 8000 ? "text-warn" : ""}`}>{ms(t.latencyMs)}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-xs">{t.costUsd != null ? usd(t.costUsd) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {loading && !rows.length && <Skeleton className="m-4 h-64" />}
          {!loading && !rows.length && <p className="px-4 py-10 text-center text-sm text-faint">No traces match these filters.</p>}
        </div>
        {cursor && (
          <div className="border-t border-line p-3 text-center">
            <button onClick={() => void more()} disabled={loading} className="rounded-lg border border-line-strong px-3 py-1.5 text-xs text-muted transition hover:border-accent/50 hover:text-ink">
              {loading ? "Loading…" : "Load older"}
            </button>
          </div>
        )}
      </Card>

      {id && <TraceDrawer id={id} onClose={() => navigate({ pathname: "/traces", search: params.toString() })} />}
    </div>
  );
}

const KIND_COLOR: Record<string, string> = { llm: "#a78bfa", retrieval: "#60a5fa", tool: "#fbbf24", function: "#57ebd7" };

function TraceDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { data: t, error } = useJSON<Trace>(`/api/traces/${id}`);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const show = t && t._id === id ? t : null;
  return (
    <>
      <div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} />
      <aside className="fixed inset-y-0 right-0 z-50 w-full max-w-[640px] overflow-y-auto border-l border-line-strong bg-panel shadow-2xl fade-up">
        <div className="sticky top-0 flex items-center justify-between border-b border-line bg-panel/95 px-5 py-3 backdrop-blur">
          <span className="font-mono text-xs text-muted">{id}</span>
          <button onClick={onClose} className="rounded-md px-2 py-1 text-sm text-muted hover:bg-panel-2 hover:text-ink" aria-label="Close">
            ✕
          </button>
        </div>
        {error && <div className="p-5"><ErrorNote error={error} /></div>}
        {!show ? (
          <div className="space-y-3 p-5">
            <Skeleton className="h-16" />
            <Skeleton className="h-40" />
          </div>
        ) : (
          <div className="space-y-6 p-5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold">{show.feature}</h2>
                {show.prompt && (
                  <Link to={`/prompts/${show.prompt.name}`} className="font-mono text-xs text-accent hover:underline">
                    {show.prompt.name}@{show.prompt.version}
                  </Link>
                )}
                <Badge tone={show.status === "error" ? "bad" : "ok"}>{show.status}</Badge>
                {show.feedback && <Badge tone={show.feedback.score > 0 ? "ok" : "bad"}>{show.feedback.score > 0 ? "👍 helpful" : "👎 not helpful"}</Badge>}
              </div>
              <p className="mt-1 text-xs text-muted">
                {utc(show.startedAt)} · {ago(show.startedAt)}
              </p>
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[
                ["Model", shortModel(show.model)],
                ["Latency", ms(show.latencyMs)],
                ["Tokens", show.usage ? `${num(show.usage.inputTokens)} → ${num(show.usage.outputTokens)}` : "—"],
                ["Cost", show.costUsd != null ? usd(show.costUsd) : "—"],
              ].map(([k, v]) => (
                <div key={k} className="rounded-lg border border-line bg-panel-2/60 px-3 py-2">
                  <div className="text-[11px] text-faint">{k}</div>
                  <div className="mt-0.5 truncate font-mono text-sm">{v}</div>
                </div>
              ))}
            </div>

            {show.error && (
              <div className="rounded-lg border border-bad/30 bg-bad/5 px-3 py-2 font-mono text-xs text-bad">
                {show.error.type}: {show.error.message}
              </div>
            )}

            {show.spans && show.spans.length > 0 && (
              <section>
                <h3 className="mb-2 text-xs font-semibold text-muted">Spans</h3>
                <div className="space-y-1.5 rounded-lg border border-line bg-panel-2/40 p-3">
                  {show.spans.map((s, i) => {
                    const total = Math.max(show.latencyMs, ...show.spans!.map((x) => x.startOffsetMs + x.durationMs));
                    return (
                      <div key={i} className="grid grid-cols-[120px_1fr_64px] items-center gap-3 text-xs">
                        <span className="truncate font-mono text-muted">{s.name}</span>
                        <div className="relative h-4 rounded bg-panel">
                          <div
                            className="absolute inset-y-0 rounded"
                            style={{ left: `${(s.startOffsetMs / total) * 100}%`, width: `${Math.max(0.8, (s.durationMs / total) * 100)}%`, background: KIND_COLOR[s.kind], opacity: 0.75 }}
                          />
                        </div>
                        <span className="text-right font-mono text-faint">{ms(s.durationMs)}</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <section>
              <h3 className="mb-2 text-xs font-semibold text-muted">Output</h3>
              <pre className="whitespace-pre-wrap rounded-lg border border-line bg-panel-2/40 p-3 font-sans text-sm leading-relaxed text-ink">
                {show.output == null ? <span className="text-faint">(none)</span> : typeof show.output === "string" ? show.output : JSON.stringify(show.output, null, 2)}
              </pre>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold text-muted">Input</h3>
              <pre className="max-h-64 overflow-auto rounded-lg border border-line bg-panel-2/40 p-3 font-mono text-xs leading-relaxed text-muted">
                {JSON.stringify(show.input, null, 2)}
              </pre>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold text-muted">Metadata</h3>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-line bg-panel-2/40 p-3 font-mono text-xs">
                {Object.entries(show.metadata ?? {}).map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2">
                    <span className="text-faint">{k}</span>
                    <span className="truncate text-ink">{String(v)}</span>
                  </div>
                ))}
                {show.stopReason && (
                  <div className="flex justify-between gap-2">
                    <span className="text-faint">stop_reason</span>
                    <span>{show.stopReason}</span>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}
      </aside>
    </>
  );
}
