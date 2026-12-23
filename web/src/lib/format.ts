export const usd = (n: number, digits?: number) => {
  const d = digits ?? (n === 0 ? 2 : n < 0.01 ? 5 : n < 1 ? 3 : 2);
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
};
export const num = (n: number) => n.toLocaleString("en-US");
export const compact = (n: number) => Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
export const pct = (n: number, d = 1) => `${(n * 100).toFixed(d)}%`;
export const ms = (n: number | null | undefined) =>
  n == null ? "—" : n >= 10_000 ? `${(n / 1000).toFixed(1)}s` : n >= 1000 ? `${(n / 1000).toFixed(2)}s` : `${Math.round(n)}ms`;

export function ago(iso: string, now = Date.now()) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

/** Times are stored in UTC; the dashboard labels them in UTC too, so screenshots match the data. */
export const utc = (iso: string, withDate = true) => {
  const d = new Date(iso);
  const t = d.toISOString();
  return withDate ? `${t.slice(5, 10)} ${t.slice(11, 16)} UTC` : `${t.slice(11, 16)}`;
};
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export function delta(cur: number, prev: number) {
  if (!prev) return null;
  return (cur - prev) / prev;
}

export const shortModel = (m: string) => m.replace(/^claude-/, "");
