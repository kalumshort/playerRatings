import { Box, Button, Paper, Typography } from "@mui/material";

import { pollQuestion, pollVerdict, type TransferPoll } from "@/lib/transfers/polls";

/**
 * The club home's pointer to open transfer polls. Server-safe (no hooks),
 * passed into GroupHomeClient like the Wrapped card. Renders only when a poll
 * is open, so it disappears outside the windows.
 */
export default function TransferTalkCard({
  clubSlug,
  clubName,
  polls,
}: {
  clubSlug: string;
  clubName: string;
  polls: TransferPoll[];
}) {
  const [first] = polls;
  if (!first) return null;
  const verdict = pollVerdict(first, clubName);

  return (
    <Paper component="section" aria-labelledby="transfer-talk-title" sx={{ p: { xs: 2.5, md: 3 } }}>
      <Typography variant="overline" sx={{ color: "primary.main", display: "block" }}>
        Transfer talk
      </Typography>
      <Typography id="transfer-talk-title" variant="h6" component="h2" sx={{ fontWeight: 800, mb: 0.5 }}>
        {pollQuestion(first, clubName)}
      </Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {verdict ?? "Be one of the first to call it."}
        {polls.length > 1 ? ` Plus ${polls.length - 1} more open ${polls.length === 2 ? "poll" : "polls"}.` : ""}
      </Typography>
      <Box>
        <Button href={`/${clubSlug}/transfers`} variant="contained" disableElevation>
          Have your say
        </Button>
      </Box>
    </Paper>
  );
}
