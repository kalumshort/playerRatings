import { Box, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Fan Sentiment Data & Press: How 11Votes Measures What Fans Think",
  description:
    "Fan ratings, predictions and manager approval from Premier League supporters: how they're collected, the minimum sample sizes, and how to cite or license them.",
  alternates: { canonical: "https://11votes.com/data" },
};

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Paper component="section" sx={{ p: { xs: 2.5, md: 3 } }}>
    <Typography variant="h5" component="h2" sx={{ fontWeight: 800, mb: 1.5 }}>
      {title}
    </Typography>
    <Stack spacing={1.5}>{children}</Stack>
  </Paper>
);

/**
 * Methodology and licensing for journalists, podcasts and fan media. Every
 * claim here describes something the code actually does; keep it that way.
 */
export default function DataPage() {
  return (
    <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
      <Box sx={{ mb: 3 }}>
        <Typography variant="overline" sx={{ color: "primary.main" }}>
          Data &amp; press
        </Typography>
        <Typography variant="h3" component="h1" sx={{ fontWeight: 800, letterSpacing: "-0.025em", mb: 1 }}>
          What Premier League fans think, match by match
        </Typography>
        <Typography color="text.secondary">
          11Votes collects structured votes from supporters of every Premier League club: player
          ratings, the Fan Man of the Match, the manager&apos;s rating, predictions and transfer
          verdicts. Here&apos;s how it works, and how to use it.
        </Typography>
      </Box>

      <Stack spacing={2}>
        <Section title="What's measured">
          <Typography>
            <strong>Player and manager ratings.</strong> After each match, fans rate everyone who
            featured, and the manager, out of 10. Ratings open at the 80th minute, not before.
          </Typography>
          <Typography>
            <strong>Fan Man of the Match.</strong> One vote per fan per match.
          </Typography>
          <Typography>
            <strong>Predictions.</strong> Before kick-off: the result, the scoreline, the starting
            XI and the player to watch. Before the season locks: final position, top scorer and
            Player of the Season.
          </Typography>
          <Typography>
            <strong>Live sentiment.</strong> Mood through the match, whether each player is running
            hot or cold, and calls for substitutions.
          </Typography>
          <Typography>
            <strong>Transfers.</strong> New signings rated out of 10, rumours voted on, departures
            judged as good or bad business.
          </Typography>
        </Section>

        <Section title="How it's kept honest">
          <Typography>
            <strong>One vote per fan.</strong> Each fan&apos;s vote is stored once, on their own
            record, and every total is computed on our servers from those records. Fans can&apos;t
            write the totals directly, and a changed vote replaces the old one rather than adding to it.
          </Typography>
          <Typography>
            <strong>Club supporters only.</strong> To vote in a club&apos;s hub you have to join it,
            and a fan can belong to one Premier League club at a time. Switching costs a 30-day wait.
          </Typography>
          <Typography>
            <strong>Minimum samples.</strong> No split, average or percentage is shown until at least
            5 fans have voted. Player of the Season needs at least 10 ratings. Every figure we publish
            says how many fans it&apos;s based on.
          </Typography>
          <Typography>
            <strong>Nightly checks.</strong> Recent totals are rebuilt from fans&apos; own records
            every night, and any drift is corrected.
          </Typography>
        </Section>

        <Section title="Where to find it">
          <Typography>
            Every club has public pages you can link to: <code>/[club]/player-stats</code> for the
            season&apos;s player ratings, <code>/[club]/manager</code> for the manager&apos;s approval
            rating, <code>/[club]/transfers</code> for transfer verdicts and{" "}
            <code>/[club]/predictions</code> for the season predictions. Each match page has the
            fans&apos; verdict on every player. For example, <a href="/arsenal/manager">/arsenal/manager</a>.
          </Typography>
          <Typography>
            <code>/[club]/awards</code> names the fans&apos; Player of the Month, and{" "}
            <code>/match/[id]</code> shows both clubs&apos; fans side by side when both are on 11Votes.
          </Typography>
          <Typography>
            Each page has a share image with the headline figure, ready to embed in an article or post.
          </Typography>
        </Section>

        <Section title="Embed your club's fan ratings">
          <Typography>
            Run a fan blog or club site? Paste this where you want the fans&apos; ratings from your
            club&apos;s latest match. It updates itself after every game. Swap <code>arsenal</code> for
            your club, as it appears in its 11Votes address.
          </Typography>
          <Box
            component="pre"
            sx={{
              m: 0,
              p: 1.5,
              borderRadius: 1.25,
              bgcolor: "background.default",
              border: 1,
              borderColor: "divider",
              overflowX: "auto",
              fontSize: "0.8rem",
            }}
          >
            {`<iframe src="https://11votes.com/embed/arsenal" width="360" height="430" style="border:0" title="Fan ratings by 11Votes" loading="lazy"></iframe>`}
          </Box>
        </Section>

        <Section title="Citing and licensing">
          <Typography>
            Quoting a figure from a public page is free. Please credit <strong>11Votes</strong> and
            link to the page you took it from, and include the number of fans it&apos;s based on.
          </Typography>
          <Typography>
            For regular feeds (per-club CSV or an API), historical data, or a figure we don&apos;t
            publish, <a href="/contact">get in touch</a> with &quot;Data licensing&quot; as the subject.
          </Typography>
          <Typography color="text.secondary">
            We only ever share aggregates. Individual fans&apos; votes and personal details are never
            sold or licensed.
          </Typography>
        </Section>
      </Stack>
    </Container>
  );
}
