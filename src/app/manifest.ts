import type { MetadataRoute } from "next";

/**
 * Makes 11Votes installable, which is also what unlocks web push on iPhone:
 * iOS only delivers push to sites added to the Home Screen.
 *
 * start_url carries a source tag so installs show up as their own traffic in
 * analytics. "/" sends a signed-in fan straight on to their club.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "11Votes",
    short_name: "11Votes",
    description:
      "Predict the result, pick the XI and rate every player with your club's fans.",
    start_url: "/?source=pwa",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#09090B",
    theme_color: "#09090B",
    categories: ["sports", "entertainment"],
    icons: [
      { src: "/icon.png", sizes: "192x192", type: "image/png", purpose: "any" },
      {
        src: "/icons/icon-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
