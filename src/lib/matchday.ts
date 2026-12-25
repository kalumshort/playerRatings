/**
 * What the club home asks of a fan right now, for one match.
 *
 * The matchday has four windows, each with a deadline: call it before
 * kick-off, feel it live, rate from the 80th minute, then see the verdict.
 * The club home used to show the fixture and leave the fan to work out which
 * window was open. This decides it, and lists what they've done in it.
 *
 * Pure (fixture, the fan's match doc, the time), so it's tested without React.
 */

export type MatchdayStage = "predict" | "live" | "rate" | "verdict";

export interface MatchdayStep {
  key: string;
  label: string;
  done: boolean;
}

export interface MatchdayPlan {
  stage: MatchdayStage;
  /** Small uppercase label over the matchup. */
  eyebrow: string;
  /** The button. */
  cta: string;
  steps: MatchdayStep[];
  /** Every step in this window is done. */
  complete: boolean;
}

const IN_PLAY = ["1H", "HT", "2H", "ET", "BT", "P", "LIVE", "INT", "SUSP"];
const FINISHED = ["FT", "AET", "PEN"];

/** Ratings open at the 80th minute, the same rule PlayerRatings enforces. */
export const RATINGS_OPEN_MINUTE = 80;

export function matchdayPlan(fixture: any, matchDoc: any): MatchdayPlan | null {
  const status = fixture?.fixture?.status?.short;
  if (!status) return null;
  const d = matchDoc && typeof matchDoc === "object" ? matchDoc : {};
  const elapsed = Number(fixture?.fixture?.status?.elapsed) || 0;

  const plan = (
    stage: MatchdayStage,
    eyebrow: string,
    ctaTodo: string,
    ctaDone: string,
    steps: MatchdayStep[],
  ): MatchdayPlan => {
    const complete = steps.length > 0 && steps.every((s) => s.done);
    return { stage, eyebrow, cta: complete ? ctaDone : ctaTodo, steps, complete };
  };

  if (status === "NS" || status === "TBD") {
    const steps = [
      { key: "winner", label: "Winner", done: Boolean(d.result) },
      { key: "score", label: "Scoreline", done: Boolean(d.ScorePrediction) },
      { key: "watch", label: "Player to watch", done: Boolean(d.preMatchMotm) },
      { key: "xi", label: "Your XI", done: d.teamSubmitted === true },
    ];
    const started = steps.some((s) => s.done);
    return plan(
      "predict",
      "BEFORE KICKOFF",
      started ? "Finish your calls" : "Make your call",
      "See the crowd's calls",
      steps,
    );
  }

  const ratingSteps = [
    { key: "rate", label: "Rate the players", done: d.ratingsSubmitted === true },
    { key: "motm", label: "Man of the Match", done: Boolean(d.motmVote) },
  ];

  if (IN_PLAY.includes(status)) {
    if (elapsed >= RATINGS_OPEN_MINUTE) {
      return plan("rate", "RATINGS OPEN", "Rate the XI", "Follow it live", ratingSteps);
    }
    return plan(
      "live",
      "LIVE",
      "Open the live match",
      "Open the live match",
      [
        { key: "mood", label: "Vibe check", done: Number(d.moodTaps) > 0 },
        { key: "hotcold", label: "Hot or cold", done: Number(d.liveVotes) > 0 },
        { key: "react", label: "React", done: Number(d.reactions) > 0 },
      ],
    );
  }

  if (FINISHED.includes(status)) {
    const rated = ratingSteps.every((s) => s.done);
    return plan(
      rated ? "verdict" : "rate",
      "FULL TIME",
      "Rate the XI",
      "See the fans' verdict",
      ratingSteps,
    );
  }

  // Postponed, abandoned, cancelled: nothing to ask.
  return null;
}
