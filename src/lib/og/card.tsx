import { ImageResponse } from "next/og";

/**
 * The 11Votes share card at OG size: wordmark and eyebrow, a headline, one
 * accent line, optional stat tiles, a footer. Shared by every per-page card
 * (fixture, manager) and the "Ready to post" admin page, so they read as one
 * set.
 *
 * Text only, on purpose: remote crest images and Google font fetches are both
 * network calls that can fail a render, and a card that fails is worse than a
 * plain one.
 */
export const OG_SIZE = { width: 1200, height: 630 };

export const C = {
  page: "#09090B",
  paper: "#1F1F25",
  edge: "rgba(255,255,255,0.10)",
  text: "#FAFAFA",
  muted: "#A1A1AA",
  primary: "#93BFEC",
  lilac: "#B9A3CC",
  gold: "#FFD700",
};

export interface OgCard {
  eyebrow: string;
  headline: string;
  accent: string | null;
  /** Gold for a Man of the Match line; lilac otherwise. */
  accentTone?: "gold" | "lilac";
  bars: { label: string; value: string }[];
  footer: string;
}

export const FALLBACK_CARD: OgCard = {
  eyebrow: "11VOTES",
  headline: "Fan player ratings",
  accent: null,
  bars: [],
  footer: "Predict · Pick the XI · Rate every player",
};

export function renderOgCard(card: OgCard) {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "64px 72px",
          backgroundColor: C.page,
          backgroundImage:
            // The site card's spotlight, as a top fade: Satori centres
            // "circle at 50% 0%" and it reads as a grey blob.
            "linear-gradient(180deg, rgba(147,191,236,0.20) 0%, #09090B 65%)",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 30, fontWeight: 700, letterSpacing: 8, color: C.primary }}>
            11VOTES
          </div>
          <div style={{ display: "flex", fontSize: 24, fontWeight: 800, letterSpacing: 3, color: C.muted }}>
            {card.eyebrow}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div
            style={{
              display: "flex",
              fontSize: card.headline.length > 34 ? 60 : 76,
              fontWeight: 900,
              color: C.text,
              letterSpacing: -2,
              lineHeight: 1.05,
            }}
          >
            {card.headline}
          </div>
          {card.accent && (
            <div
              style={{
                display: "flex",
                fontSize: 56,
                fontWeight: 900,
                color: card.accentTone === "gold" ? C.gold : C.lilac,
                letterSpacing: -1.5,
                marginTop: 18,
              }}
            >
              {card.accent}
            </div>
          )}
          {card.bars.length > 0 && (
            <div style={{ display: "flex", gap: 16, marginTop: 36 }}>
              {card.bars.map((b) => (
                <div
                  key={b.label}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    flex: 1,
                    padding: "18px 22px",
                    backgroundColor: C.paper,
                    border: `1px solid ${C.edge}`,
                    borderRadius: 12,
                  }}
                >
                  <div style={{ display: "flex", fontSize: 52, fontWeight: 800, color: C.primary }}>
                    {b.value}
                  </div>
                  <div style={{ display: "flex", fontSize: 24, color: C.muted, marginTop: 4 }}>
                    {b.label}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: "flex", fontSize: 28, color: C.muted }}>{card.footer}</div>
      </div>
    ),
    OG_SIZE,
  );
}
