import { cols } from "./db.ts";

/**
 * Demo deployments only (EVALBOARD_DEMO_CLOCK=1): the seed writes 30 days of traffic ending
 * "now", and a hosted demo would slowly drift out of the 24h and 7d windows. This shifts
 * every trace forward so the newest one is at the current time. It's one pipeline update
 * per collection ($add on the Date), so it takes well under a second for the demo data.
 */
export async function rollDemoClock() {
  const c = await cols();
  const newest = await c.traces.findOne({}, { sort: { startedAt: -1 }, projection: { startedAt: 1 } });
  if (!newest) return 0;
  const delta = Date.now() - newest.startedAt.getTime();
  if (delta < 30 * 60e3) return 0;
  const shift = (field: string) => ({ [field]: { $add: [`$${field}`, delta] } });
  await Promise.all([
    c.traces.updateMany({}, [{ $set: { ...shift("startedAt"), ...shift("ingestedAt") } }]),
    c.prompts.updateMany({}, [{ $set: { ...shift("firstSeen"), ...shift("lastSeen") } }]),
    c.datasets.updateMany({}, [{ $set: shift("createdAt") }]),
    c.runs.updateMany({}, [{ $set: { ...shift("createdAt"), finishedAt: { $cond: [{ $ifNull: ["$finishedAt", false] }, { $add: ["$finishedAt", delta] }, "$$REMOVE"] } } }]),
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
