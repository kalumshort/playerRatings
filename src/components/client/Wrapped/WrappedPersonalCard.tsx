"use client";

import { useRef } from "react";
import { Box, Stack, Typography } from "@mui/material";

import ShareStage from "@/components/ui/ShareStage";
import ShareFrame from "@/components/ui/ShareFrame";
import ShareActions from "@/components/ui/ShareActions";
import type { PersonalWrapped } from "@/lib/wrapped/wrapped";

/**
 * The fan's own Wrapped, as an image they can post. Data comes from the
 * server; this only lays it out and hands it to the share flow.
 */
export default function WrappedPersonalCard({
  data,
  clubName,
  seasonLabel,
  levelName,
}: {
  data: PersonalWrapped;
  clubName: string;
  seasonLabel: string;
  levelName: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const pct =
    data.results.called > 0
      ? Math.round((data.results.correct / data.results.called) * 100)
      : null;

  const tiles: { label: string; value: string }[] = [
    { label: "Matches", value: String(data.matches) },
    { label: "Fan XP", value: data.xp.toLocaleString() },
    { label: "Prediction points", value: data.predictionPoints.toLocaleString() },
    { label: "Best streak", value: String(data.bestStreak) },
  ];

  return (
    <Box>
      <ShareStage width={540}>
        <ShareFrame
          frameRef={ref}
          eyebrow="My season"
          subtitle={`${clubName} · ${seasonLabel}`}
          footerNote={levelName}
          width={540}
        >
          <Box
            sx={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 1, mb: 2 }}
          >
            {tiles.map((t) => (
              <Box
                key={t.label}
                sx={(th: any) => ({ ...(th.clay?.box ?? {}), py: 1.5, textAlign: "center" })}
              >
                <Typography sx={{ fontWeight: 900, fontSize: 30, lineHeight: 1.1, color: "primary.main" }}>
                  {t.value}
                </Typography>
                <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 700 }}>
                  {t.label}
                </Typography>
              </Box>
            ))}
          </Box>

          <Stack spacing={1}>
            {pct !== null && (
              <Line label="Results called" value={`${data.results.correct}/${data.results.called} (${pct}%)`} />
            )}
            {data.favourite && (
              <Line
                label="Your top-rated player"
                value={`${data.favourite.name} · ${data.favourite.average.toFixed(1)}`}
              />
            )}
            {data.motmPick && (
              <Line
                label="Your Man of the Match, most often"
                value={`${data.motmPick.name} · ${data.motmPick.times}×`}
              />
            )}
            <Line label="Level" value={levelName} />
          </Stack>
        </ShareFrame>
      </ShareStage>

      <ShareActions
        targetRef={ref}
        align="center"
        filename={`11Votes-${clubName.replace(/\s+/g, "-")}-My-Season.png`}
        shareText={`My ${seasonLabel} season with ${clubName} fans on 11Votes: ${data.matches} matches, ${data.xp.toLocaleString()} XP.`}
        contentType="wrapped_personal"
        sx={{ mt: 0 }}
      />
    </Box>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2}>
      <Typography variant="body2" sx={{ color: "text.secondary" }}>
        {label}
      </Typography>
      <Typography variant="body2" sx={{ fontWeight: 800, textAlign: "right" }}>
        {value}
      </Typography>
    </Stack>
  );
}
