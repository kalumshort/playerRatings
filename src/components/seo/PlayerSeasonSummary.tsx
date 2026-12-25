import Link from "next/link";
import { Box, Paper, Stack, Typography } from "@mui/material";

import type { RatedSeason } from "@/lib/manager/approval";
import { FORM_MATCHES } from "@/lib/manager/approval";
import { withSeasonParam } from "@/lib/config/season";

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "Europe/London",
});

/** How many recent matches the block lists. */
const RECENT = 10;

/**
 * A player's season as their club's fans rated it, in the server HTML: the
 * average, recent form, and their latest matches with the fans' rating for
 * each. The content for "[player] ratings". Server-safe (no hooks).
 */
export default function PlayerSeasonSummary({
  name,
  clubName,
  clubSlug,
  season,
  seasonLabel,
  rated,
}: {
  name: string;
  clubName: string;
  clubSlug: string;
  season: string;
  seasonLabel: string;
  rated: RatedSeason;
}) {
  if (rated.matches.length === 0) return null;
  const recent = [...rated.matches].reverse().slice(0, RECENT);
  const facts = [
    rated.seasonAverage !== null && `Season average ${rated.seasonAverage.toFixed(1)}`,
    rated.formAverage !== null &&
      rated.matches.length > FORM_MATCHES &&
      `last ${FORM_MATCHES} matches ${rated.formAverage.toFixed(1)}`,
    `${rated.totalVotes} vote${rated.totalVotes === 1 ? "" : "s"} across ${rated.matches.length} match${rated.matches.length === 1 ? "" : "es"}`,
  ].filter(Boolean);

  return (
    <Paper component="section" aria-labelledby="player-season-heading" sx={{ p: { xs: 2, md: 3 }, mt: 4 }}>
      <Typography id="player-season-heading" variant="h6" component="h2" sx={{ fontWeight: 800 }}>
        {name}: {clubName} fan ratings, {seasonLabel}
      </Typography>
      <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
        {facts.join(" · ")}.
      </Typography>
      <Box component="ol" sx={{ listStyle: "none", p: 0, m: 0, mt: 2 }}>
        {recent.map((m) => (
          <Stack
            component="li"
            key={m.matchId}
            direction="row"
            alignItems="center"
            spacing={1.5}
            sx={{ py: 0.75, borderBottom: 1, borderColor: "divider", "&:last-of-type": { borderBottom: 0 } }}
          >
            <Typography variant="caption" sx={{ color: "text.secondary", width: 56, flexShrink: 0 }}>
              {m.timestamp ? DATE.format(new Date(m.timestamp * 1000)) : ""}
            </Typography>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Link href={withSeasonParam(`/${clubSlug}/fixture/${m.matchId}`, season)} style={{ color: "inherit" }}>
                {m.home ? "v" : "at"} {m.opponent}
              </Link>
              {m.score && (
                <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 1 }}>
                  {m.result} {m.score}
                </Typography>
              )}
            </Box>
            <Typography sx={{ fontWeight: 700 }}>
              {m.average.toFixed(1)}
              <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 0.75 }}>
                {m.votes} vote{m.votes === 1 ? "" : "s"}
              </Typography>
            </Typography>
          </Stack>
        ))}
      </Box>
    </Paper>
  );
}
