import { useLayoutEffect, useMemo, useRef, useState } from "react";

export interface ChartSeries {
  key: string;
  label: string;
  color: string;
  area?: boolean;
  dashed?: boolean;
}

interface Props {
  points: ReadonlyArray<{ t: string }>;
  series: ChartSeries[];
  height?: number;
  yFormat: (n: number) => string;
  xFormat: (iso: string) => string;
  tipFormat?: (iso: string) => string;
  /** Optional shaded x-ranges, e.g. an incident window or a rollout. */
  bands?: { from: string; to: string; label: string; color: string }[];
  markers?: { at: string; label: string }[];
}

const val = (p: { t: string } | undefined, k: string): number | null => {
  const v = p ? (p as unknown as Record<string, unknown>)[k] : null;
  return typeof v === "number" ? v : null;
};

/** Round tick steps (1, 2, 2.5, 5 × 10^n) so axis labels read cleanly. */
function niceScale(v: number) {
  if (v <= 0) return { max: 1, step: 0.25 };
  const raw = v / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  return { max: Math.ceil(v / step) * step, step };
}

export function TimeChart({ points, series, height = 200, yFormat, xFormat, tipFormat, bands = [], markers = [] }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Measure before the first paint, so a phone never sees the 600px default.
    setW(Math.max(200, el.clientWidth));
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pad = { l: 52, r: 12, t: 10, b: 22 };
  const iw = w - pad.l - pad.r;
  const ih = height - pad.t - pad.b;
  const n = points.length;
  const { max, step } = useMemo(() => {
    let m = 0;
    for (const p of points) for (const s of series) m = Math.max(m, val(p, s.key) ?? 0);
    return niceScale(m * 1.05);
  }, [points, series]);
  const t0 = n ? new Date(points[0].t).getTime() : 0;
  const t1 = n ? new Date(points[n - 1].t).getTime() : 1;
  const xOfT = (t: number) => pad.l + (n > 1 ? ((t - t0) / (t1 - t0)) * iw : iw / 2);
  const x = (i: number) => pad.l + (n > 1 ? (i / (n - 1)) * iw : iw / 2);
  const y = (v: number) => pad.t + ih - (v / max) * ih;

  const paths = series.map((s) => {
    let d = "";
    let pen = false;
    points.forEach((p, i) => {
      const v = val(p, s.key);
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    const area = s.area && n > 1 ? `${d}L${x(n - 1)},${pad.t + ih}L${x(0)},${pad.t + ih}Z` : null;
    return { s, d, area };
  });

  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const xticks = n > 1 ? [0, Math.floor((n - 1) / 3), Math.floor((2 * (n - 1)) / 3), n - 1] : [0];

  return (
    <div ref={ref} className="relative select-none" onMouseLeave={() => setHover(null)}>
      <svg width={w} height={height} className="block overflow-visible">
        {bands.map((b) => {
          const a = Math.max(pad.l, xOfT(new Date(b.from).getTime()));
          const z = Math.min(pad.l + iw, xOfT(new Date(b.to).getTime()));
          if (z <= a) return null;
          return (
            <g key={b.label}>
              <rect x={a} y={pad.t} width={Math.max(2, z - a)} height={ih} fill={b.color} opacity={0.12} />
              <text x={a + 4} y={pad.t + 11} fontSize={10} fill={b.color} className="font-mono">
                {b.label}
              </text>
            </g>
          );
        })}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={pad.l + iw} y1={y(t)} y2={y(t)} stroke="var(--color-grid)" strokeDasharray={t ? "2 4" : undefined} />
            <text x={pad.l - 8} y={y(t) + 3} textAnchor="end" fontSize={10} fill="var(--color-faint)" className="font-mono">
              {yFormat(t)}
            </text>
          </g>
        ))}
        {xticks.map((i) => (
          <text key={i} x={x(i)} y={height - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize={10} fill="var(--color-faint)" className="font-mono">
            {points[i] ? xFormat(points[i].t) : ""}
          </text>
        ))}
        {markers.map((m, mi) => {
          const mx = xOfT(new Date(m.at).getTime());
          if (mx < pad.l || mx > pad.l + iw) return null;
          // Labels that would run past the right edge go on the left of their line (about 6px per character).
          const flip = mx + 4 + m.label.length * 6.1 > w;
          return (
            <g key={m.label + m.at}>
              <line x1={mx} x2={mx} y1={pad.t} y2={pad.t + ih} stroke="var(--color-violet)" strokeDasharray="3 3" />
              <text x={flip ? mx - 4 : mx + 4} y={pad.t + 10 + (mi % 3) * 13} textAnchor={flip ? "end" : "start"} fontSize={10} fill="var(--color-violet)" className="font-mono">
                {m.label}
              </text>
            </g>
          );
        })}
        {paths.map(({ s, d, area }) => (
          <g key={s.key}>
            {area && <path d={area} fill={s.color} opacity={0.1} />}
            <path d={d} fill="none" stroke={s.color} strokeWidth={1.6} strokeDasharray={s.dashed ? "4 3" : undefined} strokeLinejoin="round" />
          </g>
        ))}
        {hover != null && points[hover] && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} stroke="var(--color-line-strong)" />
            {series.map((s) =>
              val(points[hover], s.key) == null ? null : (
                <circle key={s.key} cx={x(hover)} cy={y(val(points[hover], s.key)!)} r={3} fill={s.color} />
              ),
            )}
          </g>
        )}
        <rect
          x={pad.l}
          y={pad.t}
          width={iw}
          height={ih}
          fill="transparent"
          onMouseMove={(e) => {
            const r = (e.currentTarget as SVGRectElement).getBoundingClientRect();
            const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
            setHover(Math.min(n - 1, Math.max(0, i)));
          }}
        />
      </svg>
      {hover != null && points[hover] && (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-lg border border-line-strong bg-panel-2/95 px-3 py-2 text-xs shadow-xl backdrop-blur"
          style={{ left: Math.min(x(hover) + 12, w - 170) }}
        >
          <div className="mb-1 font-mono text-faint">{(tipFormat ?? xFormat)(points[hover].t)}</div>
          {series.map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-muted">
                <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="font-mono text-ink">{val(points[hover], s.key) == null ? "—" : yFormat(val(points[hover], s.key)!)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function Legend({ series }: { series: ChartSeries[] }) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
      {series.map((s) => (
        <span key={s.key} className="flex items-center gap-1.5">
          <span className="h-0.5 w-3 rounded" style={{ background: s.color }} />
          {s.label}
        </span>
      ))}
    </div>
  );
}

/** Horizontal share bar, used for cost by model / feature. */
export function ShareBar({ items }: { items: { label: string; value: number; color: string }[] }) {
  const total = items.reduce((a, b) => a + b.value, 0) || 1;
  return (
    <div className="flex h-2 w-full overflow-hidden rounded-full bg-panel-2">
      {items.map((i) => (
        <div key={i.label} title={`${i.label}: ${((i.value / total) * 100).toFixed(1)}%`} style={{ width: `${(i.value / total) * 100}%`, background: i.color }} />
      ))}
    </div>
  );
}
