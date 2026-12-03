import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Margin: the tutor in your notebook",
    short_name: "Margin",
    description: "Write, drop in your homework, and ask out loud. Margin helps right on the page.",
    start_url: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#fbfbf9",
    theme_color: "#fbfbf9",
    categories: ["education", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    file_handlers: [{ action: "/", accept: { "application/pdf": [".pdf"] } }],
  } as MetadataRoute.Manifest;
}
