import { Box, Button, Paper, Typography } from "@mui/material";

import { formatSeason } from "@/lib/config/season";

/**
 * The club home's pointer to Season Wrapped, from the final day until the new
 * season. Server-safe (no hooks): rendered on the server and passed into
 * GroupHomeClient, like the league summary.
 */
export default function WrappedHomeCard({
  clubSlug,
  clubName,
  season,
}: {
  clubSlug: string;
  clubName: string;
  season: string;
}) {
  return (
    <Paper
      component="section"
      aria-labelledby="wrapped-home-title"
      sx={{
        p: { xs: 2.5, md: 3 },
        backgroundImage:
          "radial-gradient(circle at 50% 0%, rgba(147,191,236,0.18) 0%, transparent 70%)",
      }}
    >
      <Typography variant="overline" sx={{ color: "primary.main", display: "block" }}>
        Season Wrapped {formatSeason(season)}
      </Typography>
      <Typography
        id="wrapped-home-title"
        variant="h5"
        component="h2"
        sx={{ fontWeight: 800, mb: 1 }}
      >
        {clubName} fans&apos; season is in
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Player of the Season, the manager&apos;s rating, and your own season in
        numbers, ready to share.
      </Typography>
      <Box>
        {/* A plain href: component={Link} can't cross from a server component. */}
        <Button
          href={`/${clubSlug}/wrapped`}
          variant="contained"
          disableElevation
        >
          See your Wrapped
        </Button>
      </Box>
    </Paper>
  );
}
