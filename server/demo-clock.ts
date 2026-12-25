import { cols } from "./db.ts";

/**
 * Demo deployments only (EVALBOARD_DEMO_CLOCK=1): the seed writes 30 days of traffic ending
 * "now", and a hosted demo would slowly drift out of the 24h and 7d windows. This shifts
 * the data forward so the newest trace is at the current time. It's one pipeline update
 * per collection ($add on the Date), so it takes well under a second for the demo data.
 *
 * Nothing may land in the future: documents dated after the newest trace (an eval run a
 * visitor just started) keep their real dates, and the remaining fields are capped at now.
 */
export async function rollDemoClock() {
  const c = await cols();
  const newest = await c.traces.findOne({}, { sort: { startedAt: -1 }, projection: { startedAt: 1 } });
  if (!newest) return 0;
  const now = new Date();
  const cutoff = newest.startedAt;
  const delta = now.getTime() - cutoff.getTime();
  if (delta < 30 * 60e3) return 0;
  const shift = (field: string) => ({ [field]: { $min: [{ $add: [`$${field}`, delta] }, now] } });
  await Promise.all([
    c.traces.updateMany({ startedAt: { $lte: cutoff } }, [{ $set: { ...shift("startedAt"), ...shift("ingestedAt") } }]),
    c.prompts.updateMany({ lastSeen: { $lte: cutoff } }, [{ $set: { ...shift("firstSeen"), ...shift("lastSeen") } }]),
    c.datasets.updateMany({ createdAt: { $lte: cutoff } }, [{ $set: shift("createdAt") }]),
    // createdAt and finishedAt move together, so a run keeps its duration.
    c.runs.updateMany({ createdAt: { $lte: cutoff }, finishedAt: { $lte: cutoff } }, [{ $set: { ...shift("createdAt"), ...shift("finishedAt") } }]),
  ]);
  return delta;
}

export function startDemoClock() {
  const tick = () =>
    rollDemoClock()
      .then((d) => d && console.log(`[demo-clock] moved demo data forward ${(d / 3600e3).toFixed(1)}h`))
      .catch((e: Error) => console.warn("[demo-clock]", e.message));
  void tick();
  setInterval(tick, 30 * 60e3).unref();
}
