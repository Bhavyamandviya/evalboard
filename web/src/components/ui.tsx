import type { ReactNode } from "react";
import { delta } from "../lib/format";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`min-w-0 rounded-xl border border-line bg-panel/80 ${className}`}>{children}</section>;
}

export function CardHeader({ title, hint, right }: { title: string; hint?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3.5">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-muted">{hint}</p>}
      </div>
      {right}
    </div>
  );
}

export function PageHeader({ eyebrow, title, children, right }: { eyebrow: string; title: string; children?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 fade-up">
      <div className="max-w-3xl">
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-accent">{eyebrow}</p>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">{title}</h1>
        {children && <div className="mt-2 text-sm text-muted text-pretty">{children}</div>}
      </div>
      {right}
    </div>
  );
}

const TONES = {
  neutral: "border-line-strong text-muted",
  accent: "border-accent/40 text-accent bg-accent/5",
  ok: "border-ok/40 text-ok bg-ok/5",
  bad: "border-bad/40 text-bad bg-bad/5",
  warn: "border-warn/40 text-warn bg-warn/5",
  violet: "border-violet/40 text-violet bg-violet/5",
};
export function Badge({ children, tone = "neutral", mono = true }: { children: ReactNode; tone?: keyof typeof TONES; mono?: boolean }) {
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[11px] leading-none ${mono ? "font-mono" : ""} ${TONES[tone]}`}>{children}</span>;
}

export function Kpi({
  label,
  value,
  cur,
  prev,
  goodWhen = "down",
  sub,
}: {
  label: string;
  value: string;
  cur?: number;
  prev?: number;
  goodWhen?: "up" | "down";
  sub?: ReactNode;
}) {
  const d = cur != null && prev != null ? delta(cur, prev) : null;
  const good = d == null ? null : goodWhen === "down" ? d <= 0 : d >= 0;
  return (
    <div className="rounded-xl border border-line bg-panel/80 px-4 py-3.5">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-1.5 font-mono text-2xl tracking-tight">{value}</div>
      <div className="mt-1 flex items-center gap-2 text-xs">
        {d != null && Math.abs(d) >= 0.001 && (
          <span className={good ? "text-ok" : "text-bad"}>
            {d > 0 ? "▲" : "▼"} {Math.abs(d * 100).toFixed(Math.abs(d) < 0.1 ? 1 : 0)}%
          </span>
        )}
        <span className="text-faint">{sub ?? (d != null ? "vs previous period" : "")}</span>
      </div>
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-line-strong bg-panel p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-2.5 py-1 text-xs transition ${value === o.value ? "bg-accent/15 text-accent" : "text-muted hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return (
    <label className="flex items-center gap-2 text-xs text-muted">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="rounded-lg border border-line-strong bg-panel px-2 py-1.5 text-xs text-ink outline-none focus:border-accent/60"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function ErrorNote({ error }: { error: string }) {
  return <div className="rounded-xl border border-bad/30 bg-bad/5 px-4 py-3 text-sm text-bad">{error}</div>;
}

export function Skeleton({ className = "h-24" }: { className?: string }) {
  return <div className={`shimmer rounded-xl ${className}`} />;
}
