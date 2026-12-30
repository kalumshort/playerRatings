/**
 * A club's fixture list, trimmed to what the club pages render. The full list
 * is ~1 MB (events, line-ups and stats on every fixture); the home needs those
 * only for the latest match, the next one, and the last XI put out.
 */

const HEAVY = ["players", "events", "lineups", "statistics"];

const kickoff = (f: any) => Number(f?.fixture?.timestamp ?? f?.timestamp) || 0;

/** Firestore Timestamps to millis, recursively, so it can cross to a client component. */
export function plainDeep(value: any): any {
  if (value == null || typeof value !== "object") return value;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (Array.isArray(value)) return value.map(plainDeep);
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plainDeep(v)]));
}

export function slimFixtures(fixtures: any[], nowSeconds = Math.floor(Date.now() / 1000)): any[] {
  const started = fixtures.filter((f) => kickoff(f) && kickoff(f) <= nowSeconds);
  const upcoming = fixtures.filter((f) => kickoff(f) > nowSeconds);
  const latest = started.reduce<any>((best, f) => (!best || kickoff(f) > kickoff(best) ? f : best), null);
  const next = upcoming.reduce<any>((best, f) => (!best || kickoff(f) < kickoff(best) ? f : best), null);
  const lastXI = started
    .filter((f) => f.lineups?.length)
    .reduce<any>((best, f) => (!best || kickoff(f) > kickoff(best) ? f : best), null);
  const keep = new Set([latest?.id, next?.id, lastXI?.id].filter(Boolean).map(String));

  return fixtures.map((f) => {
    const out: Record<string, any> = {};
    for (const [key, value] of Object.entries(f)) {
      if (key === "players") continue; // on older docs, and never used
      if (HEAVY.includes(key) && !keep.has(String(f.id))) continue;
      out[key] = plainDeep(value);
    }
    return out;
  });
}
