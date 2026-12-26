/**
 * The embeddable fan-ratings card, as one self-contained HTML document.
 *
 * Pure, so it's tested without Firestore. Every value from the data is escaped:
 * this HTML is served inside other people's sites.
 */

const FINISHED = new Set(["FT", "AET", "PEN"]);
export const EMBED_ROWS = 5;

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

/** The club's most recent finished match from slim summaries, or null. */
export function latestFinished<T extends { timestamp: number; fixture?: { status?: { short?: string } } }>(
  fixtures: T[],
): T | null {
  return (
    fixtures
      .filter((f) => FINISHED.has(String(f.fixture?.status?.short ?? "")))
      .sort((a, b) => b.timestamp - a.timestamp)[0] ?? null
  );
}

interface Verdict {
  rows: { id: string; name: string; isCoach: boolean; average: number; votes: number }[];
  raters: number;
  motm: { name: string; share: number } | null;
}

export function embedHtml({
  clubName,
  clubSlug,
  fixture,
  verdict,
}: {
  clubName: string;
  clubSlug: string;
  fixture: any;
  verdict: Verdict | null;
}): string {
  const utm = "utm_source=embed&utm_medium=iframe&utm_campaign=fan_ratings";
  const clubUrl = `https://11votes.com/${encodeURIComponent(clubSlug)}?${utm}`;
  const matchUrl = fixture?.id
    ? `https://11votes.com/${encodeURIComponent(clubSlug)}/fixture/${encodeURIComponent(String(fixture.id))}?${utm}`
    : clubUrl;

  const home = fixture?.teams?.home?.name;
  const away = fixture?.teams?.away?.name;
  const score =
    fixture && home && away
      ? `${esc(home)} ${esc(fixture.goals?.home ?? "")}–${esc(fixture.goals?.away ?? "")} ${esc(away)}`
      : "";

  const rows = (verdict?.rows ?? []).filter((r) => !r.isCoach).slice(0, EMBED_ROWS);
  const body = rows.length
    ? `
      ${verdict?.motm ? `<div class="motm"><span class="eyebrow">Fan Man of the Match</span><strong>${esc(verdict.motm.name)}</strong> <span class="muted">${esc(verdict.motm.share)}%</span></div>` : ""}
      <ol>${rows
        .map((r) => `<li><span>${esc(r.name)}</span><b>${esc(r.average.toFixed(1))}</b></li>`)
        .join("")}</ol>
      <p class="muted">Based on ${esc(verdict!.raters)} ${esc(clubName)} fan${verdict!.raters === 1 ? "" : "s"}</p>`
    : `<p class="empty">No fan ratings for this one yet.</p>`;

  return `<!DOCTYPE html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(clubName)} fan ratings · 11Votes</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{font-family:Outfit,"Segoe UI",system-ui,sans-serif;background:#09090B;color:#FAFAFA;
    background-image:radial-gradient(circle at 50% 0%,rgba(147,191,236,.18) 0%,#09090B 60%);padding:16px}
  .card{background:#1F1F25;border:1px solid rgba(255,255,255,.10);border-radius:12px;padding:16px;
    box-shadow:0 1px 3px rgba(0,0,0,.5),0 3px 6px rgba(0,0,0,.35)}
  .eyebrow{display:block;font-weight:800;font-size:.65rem;letter-spacing:1.5px;text-transform:uppercase;color:#A1A1AA}
  .brand{color:#93BFEC;letter-spacing:4px}
  h1{font-family:"Plus Jakarta Sans",Outfit,sans-serif;font-weight:800;font-size:1.05rem;letter-spacing:-.015em;margin:6px 0 12px}
  .motm{margin-bottom:10px}.motm strong{color:#FFD700}
  ol{list-style:none;counter-reset:r}
  li{display:flex;justify-content:space-between;padding:6px 0;border-bottom:1px solid rgba(255,255,255,.08);font-size:.9rem}
  li:last-child{border-bottom:0}
  li b{font-family:"Space Mono",ui-monospace,monospace;font-weight:400;color:#93BFEC}
  .muted{color:#A1A1AA;font-size:.75rem;margin-top:8px}
  .empty{color:#A1A1AA;margin:8px 0}
  a.cta{display:block;margin-top:12px;text-align:center;background:#93BFEC;color:#09090B;font-weight:800;
    text-decoration:none;border-radius:8px;padding:9px;font-size:.85rem}
</style></head>
<body><div class="card">
  <span class="eyebrow"><span class="brand">11VOTES</span> · Fan ratings</span>
  <h1>${score || `${esc(clubName)} fans`}</h1>
  ${body}
  <a class="cta" href="${matchUrl}" target="_blank" rel="noopener">Rate the players on 11Votes</a>
</div></body></html>`;
}
