import Link from "next/link";
import { Box, Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from "@mui/material";

import type { SeasonRow } from "@/lib/seo/playerSeason";
import { withSeasonParam } from "@/lib/config/season";

/**
 * Every rated player's season average, as plain server-rendered HTML: the
 * content Google indexes for "[club] player ratings". Server-safe (no hooks).
 */
export default function SeasonRatingsTable({
  rows,
  clubName,
  clubSlug,
  season,
  seasonLabel,
}: {
  rows: SeasonRow[];
  clubName: string;
  clubSlug: string;
  season: string;
  seasonLabel: string;
}) {
  if (rows.length === 0) return null;
  return (
    <Paper component="section" aria-labelledby="season-ratings-heading" sx={{ p: { xs: 2, md: 3 }, mt: 4 }}>
      <Typography id="season-ratings-heading" variant="h6" component="h2" sx={{ fontWeight: 800 }}>
        {clubName} fan ratings, {seasonLabel}
      </Typography>
      <Typography variant="body2" sx={{ color: "text.secondary", mt: 0.5 }}>
        Every player&apos;s average from {clubName} fans&apos; match ratings, out of 10.
      </Typography>
      <Box sx={{ overflowX: "auto" }}>
        <Table size="small" sx={{ mt: 2 }}>
          <TableHead>
            <TableRow>
              <TableCell component="th" scope="col">#</TableCell>
              <TableCell component="th" scope="col">Player</TableCell>
              <TableCell component="th" scope="col" sx={{ display: { xs: "none", sm: "table-cell" } }}>
                Position
              </TableCell>
              <TableCell component="th" scope="col" align="right">Average</TableCell>
              <TableCell component="th" scope="col" align="right">Votes</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r, i) => (
              <TableRow key={r.playerId}>
                <TableCell>{i + 1}</TableCell>
                <TableCell component="th" scope="row">
                  <Link href={withSeasonParam(`/${clubSlug}/players/${r.playerId}`, season)} style={{ color: "inherit" }}>
                    {r.name}
                  </Link>
                </TableCell>
                <TableCell sx={{ display: { xs: "none", sm: "table-cell" }, color: "text.secondary" }}>
                  {r.position ?? ""}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 700 }}>{r.average.toFixed(1)}</TableCell>
                <TableCell align="right" sx={{ color: "text.secondary" }}>{r.votes}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
    </Paper>
  );
}
