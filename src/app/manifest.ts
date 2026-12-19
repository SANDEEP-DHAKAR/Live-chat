import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Kavach — Safe Live Messenger",
    short_name: "Kavach",
    description:
      "Private, safe Instagram-style live messenger with DM requests, vanish mode, safe lounge, and instant privacy shield.",
    start_url: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#000000",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
