import Link from "next/link";
import {
  Box,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";

import type { FanVerdict } from "@/lib/seo/fanVerdict";

interface FanVerdictTableProps {
  verdict: FanVerdict;
  clubName: string;
  clubSlug: string;
  matchup: string;
}

/**
 * The club's fan verdict on a finished match, rendered on the server.
 *
 * A plain table on purpose: it's what a reader scanning for "how did fans rate
 * Saka" wants, and it's the structure search engines read most reliably. Every
 * player links to their own page, which is how those pages get found.
 */
export default function FanVerdictTable({
  verdict,
  clubName,
  clubSlug,
  matchup,
}: FanVerdictTableProps) {
  if (verdict.raters === 0 || verdict.rows.length === 0) return null;

  const fans = verdict.raters === 1 ? "1 fan" : `${verdict.raters} fans`;

  return (
    <Box component="section" aria-labelledby="fan-verdict-heading" sx={{ px: 2, mt: 3 }}>
      <Paper sx={{ p: { xs: 2, md: 3 }, maxWidth: 900, mx: "auto" }}>
        <Typography
          id="fan-verdict-heading"
          variant="h2"
          sx={{ fontSize: { xs: "1.25rem", md: "1.5rem" }, fontWeight: 800 }}
        >
          {clubName} fan ratings: {matchup}
        </Typography>
        <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
          Based on {fans}.
          {verdict.motm && (
            <>
              {" "}
              Fan Man of the Match: <strong>{verdict.motm.name}</strong> (
              {verdict.motm.share}% of {verdict.motmVotes} votes).
            </>
          )}
        </Typography>

        <Table size="small" sx={{ mt: 2 }} aria-describedby="fan-verdict-heading">
          <TableHead>
            <TableRow>
              <TableCell component="th" scope="col">
                Player
              </TableCell>
              <TableCell component="th" scope="col" align="right">
                Fan rating
              </TableCell>
              <TableCell component="th" scope="col" align="right">
                Votes
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {verdict.rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell component="th" scope="row">
                  {row.playerId ? (
                    <Link
                      href={`/${clubSlug}/players/${row.playerId}`}
                      style={{ color: "inherit" }}
                    >
                      {row.name}
                    </Link>
                  ) : (
                    row.name
                  )}
                  {row.isCoach && (
                    <Typography component="span" variant="caption" sx={{ color: "text.secondary" }}>
                      {" "}
                      (manager)
                    </Typography>
                  )}
                  {verdict.motm?.id === row.id && (
                    <Typography component="span" variant="caption" sx={{ color: "primary.main", fontWeight: 700 }}>
                      {" "}
                      Fan MOTM
                    </Typography>
                  )}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>
                  {row.average.toFixed(1)}
                </TableCell>
                <TableCell align="right" sx={{ color: "text.secondary" }}>
                  {row.votes}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
    </Box>
  );
}
