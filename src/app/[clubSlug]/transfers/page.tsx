import { Box, Container, Paper, Stack, Typography } from "@mui/material";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

import {
  getGroupBySlugServer,
  getTransferPollsServer,
  isGroupMemberServer,
} from "@/lib/firebase/firebase-admin-queries";
import { getUserIdFromSession } from "@/lib/auth-server";
import PrivateGroupPlaceholder from "@/components/ui/PrivateGroupPlaceholder";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbJsonLd } from "@/lib/seo/jsonLd";
import { isPollOpen, pollVerdict } from "@/lib/transfers/polls";
import TransferPollCard from "@/components/client/Transfers/TransferPollCard";

interface PageProps {
  params: Promise<{ clubSlug: string }>;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { clubSlug } = await params;
  const group = await getGroupBySlugServer(clubSlug);
  if (!group) return { title: "Club Not Found" };
  const clubName = group.name || group.groupName || "";
  const polls = group.isPublic === true ? await getTransferPollsServer(group.id) : [];
  const lead = polls.map((poll) => pollVerdict(poll, clubName)).find(Boolean);

  return {
    title: `${clubName} Transfers: Fans Rate Every Signing`,
    description:
      lead ??
      `${clubName} fans rate every new signing out of 10 and vote on the rumours. See what the fanbase really thinks of each deal.`,
    alternates: { canonical: `https://11votes.com/${clubSlug}/transfers` },
  };
}

/**
 * Transfer talk: "rate the signing", "should we sign him?" and "good
 * business?" polls for one club. Server-rendered so each verdict is in the
 * HTML; the cards hydrate to take votes and show live totals.
 */
export default async function TransfersPage({ params }: PageProps) {
  const { clubSlug } = await params;
  const [group, userId] = await Promise.all([
    getGroupBySlugServer(clubSlug),
    getUserIdFromSession(),
  ]);
  if (!group) notFound();

  const isMember = userId ? await isGroupMemberServer(group.id, userId) : false;
  if (group.isPublic !== true && !isMember) {
    return <PrivateGroupPlaceholder name={group.name} />;
  }

  const clubName = group.name || group.groupName || "";
  const polls = await getTransferPollsServer(group.id);
  const now = Date.now();
  const open = polls.filter((poll) => isPollOpen(poll, now));
  const closed = polls.filter((poll) => !isPollOpen(poll, now));

  return (
    <>
      <JsonLd
        data={breadcrumbJsonLd([
          { name: "Home", path: "" },
          { name: clubName, path: `/${clubSlug}` },
          { name: "Transfers", path: `/${clubSlug}/transfers` },
        ])}
      />
      <Container maxWidth="md" sx={{ py: { xs: 3, md: 5 } }}>
        <Box sx={{ mb: 3 }}>
          <Typography variant="h4" component="h1" sx={{ fontWeight: 800, mb: 0.5 }}>
            {clubName} transfer talk
          </Typography>
          <Typography color="text.secondary">
            Rate every new signing out of 10 and vote on the rumours. Results
            show once five fans have voted.
          </Typography>
        </Box>

        {polls.length === 0 ? (
          <Paper sx={{ p: 3, textAlign: "center" }}>
            <Typography sx={{ fontWeight: 700, mb: 0.5 }}>No transfer polls right now</Typography>
            <Typography color="text.secondary">
              When {clubName} sign someone, a poll to rate the signing appears
              here the next morning.
            </Typography>
          </Paper>
        ) : (
          <Stack spacing={2}>
            {open.map((poll) => (
              <TransferPollCard key={poll.id} poll={poll} clubName={clubName} isMember={isMember} />
            ))}
            {closed.length > 0 && (
              <Typography variant="overline" color="text.secondary" component="h2" sx={{ pt: 2 }}>
                Closed polls
              </Typography>
            )}
            {closed.map((poll) => (
              <TransferPollCard key={poll.id} poll={poll} clubName={clubName} isMember={isMember} />
            ))}
          </Stack>
        )}
      </Container>
    </>
  );
}
