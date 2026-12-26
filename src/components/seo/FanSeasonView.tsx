import { Box, Paper, Stack, Typography } from "@mui/material";
import Link from "next/link";

import type { FanSeason } from "@/lib/badges/loadSeason";
import { earnedCount } from "@/lib/badges/badges";

/**
 * A fan's season in numbers plus their badges. Server-rendered, shared by the
 * fan's own "My season" page and their opt-in public profile.
 */
export default function FanSeasonView({
  data,
  clubSlug,
}: {
  data: FanSeason;
  clubSlug: string;
}) {
  const { personal: p, badges } = data;
  const accuracy =
    p.results.called > 0 ? `${Math.round((p.results.correct / p.results.called) * 100)}%` : "–";

  const stats: { label: string; value: string; note?: string }[] = [
    { label: "Level", value: String(data.level), note: data.levelName },
    { label: "Matches", value: String(p.matches) },
    { label: "Season XP", value: p.xp.toLocaleString("en-GB") },
    { label: "Prediction points", value: p.predictionPoints.toLocaleString("en-GB") },
    {
      label: "Results called",
      value: accuracy,
      note: p.results.called ? `${p.results.correct} of ${p.results.called}` : undefined,
    },
    { label: "Best streak", value: String(p.bestStreak) },
  ];

  return (
    <Stack spacing={3}>
      <Paper component="section" sx={{ p: { xs: 2, md: 3 } }}>
        <Box
          sx={{
            display: "grid",
            gridTemplateColumns: { xs: "repeat(2, 1fr)", sm: "repeat(3, 1fr)" },
            gap: 2.5,
          }}
        >
          {stats.map((s) => (
            <Box key={s.label}>
              <Typography variant="overline" sx={{ display: "block", color: "text.secondary", lineHeight: 1.6 }}>
                {s.label}
              </Typography>
              <Typography sx={{ fontFamily: "var(--font-space-mono), monospace", fontSize: "1.9rem", lineHeight: 1.1 }}>
                {s.value}
              </Typography>
              {s.note && (
                <Typography variant="caption" sx={{ color: "text.secondary" }}>
                  {s.note}
                </Typography>
              )}
            </Box>
          ))}
        </Box>

        {(p.favourite || p.motmPick) && (
          <Stack spacing={0.5} sx={{ mt: 3 }}>
            {p.favourite && (
              <Typography variant="body2">
                Rated highest:{" "}
                <Link href={`/${clubSlug}/players/${p.favourite.playerId}`} style={{ color: "inherit", fontWeight: 700 }}>
                  {p.favourite.name}
                </Link>{" "}
                ({p.favourite.average.toFixed(1)} over {p.favourite.times} match{p.favourite.times === 1 ? "" : "es"})
              </Typography>
            )}
            {p.motmPick && (
              <Typography variant="body2">
                Man of the Match pick most often:{" "}
                <Link href={`/${clubSlug}/players/${p.motmPick.playerId}`} style={{ color: "inherit", fontWeight: 700 }}>
                  {p.motmPick.name}
                </Link>{" "}
                ({p.motmPick.times}×)
              </Typography>
            )}
          </Stack>
        )}
      </Paper>

      <Box component="section">
        <Typography variant="h6" component="h2" sx={{ fontWeight: 800, mb: 1.5 }}>
          Badges · {earnedCount(badges)} of {badges.length}
        </Typography>
        <Box
          component="ul"
          sx={{
            listStyle: "none",
            p: 0,
            m: 0,
            display: "grid",
            gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, 1fr)" },
            gap: 1.5,
          }}
        >
          {badges.map((b) => (
            <Paper
              component="li"
              key={b.id}
              sx={{
                p: 1.75,
                opacity: b.earned ? 1 : 0.55,
                borderColor: b.earned ? "warning.main" : undefined,
              }}
            >
              <Typography sx={{ fontWeight: 800, color: b.earned ? "warning.main" : "text.primary" }}>
                {b.earned ? "★ " : ""}
                {b.label}
              </Typography>
              <Typography variant="caption" component="p" sx={{ color: "text.secondary" }}>
                {b.description}
                {b.progress ? ` · ${b.progress}` : ""}
              </Typography>
            </Paper>
          ))}
        </Box>
      </Box>
    </Stack>
  );
}
