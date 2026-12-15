import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Serverspace",
    short_name: "Serverspace",
    description: "Risorse, container e servizi della rete locale.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    lang: "it",
    background_color: "#0b0b0e",
    theme_color: "#101014",
    icons: [
      { src: "/app-192.png", sizes: "192x192", type: "image/png" },
      { src: "/app-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
