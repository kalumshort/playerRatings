import { Box, Button, Paper, Typography } from "@mui/material";

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "Europe/London" });

/**
 * The club home's pointer to season predictions while picks are open.
 * Server-safe, passed into GroupHomeClient like the other cards.
 */
export default function SeasonPicksCard({
  clubSlug,
  clubName,
  lockAt,
  fans,
}: {
  clubSlug: string;
  clubName: string;
  lockAt: number;
  fans: number;
}) {
  return (
    <Paper component="section" aria-labelledby="season-picks-title" sx={{ p: { xs: 2.5, md: 3 } }}>
      <Typography variant="overline" sx={{ color: "primary.main", display: "block" }}>
        Season predictions
      </Typography>
      <Typography id="season-picks-title" variant="h6" component="h2" sx={{ fontWeight: 800, mb: 0.5 }}>
        Where will {clubName} finish?
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        Call the final position, top scorer and Player of the Season before {DATE.format(lockAt)}.
        {fans > 0 ? ` ${fans} ${fans === 1 ? "fan has" : "fans have"} already.` : ""}
      </Typography>
      <Box>
        <Button href={`/${clubSlug}/predictions`} variant="contained" disableElevation>
          Make my picks
        </Button>
      </Box>
    </Paper>
  );
}
