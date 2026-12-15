import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Serverspace",
    short_name: "Serverspace",
    description: "Risorse, container e servizi della rete locale.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    prefer_related_applications: false,
    categories: ["utilities", "productivity"],
    lang: "it",
    background_color: "#0b0b0e",
    theme_color: "#101014",
    icons: [
      {
        src: "/app-192.png?v=2",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/app-512.png?v=2",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/app-maskable-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/app-maskable.png?v=2",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
    shortcuts: [
      { name: "Servizi", url: "/?view=services" },
      { name: "Avvisi e attività", url: "/?view=activity" },
      { name: "Server di gioco", url: "/?view=games" },
    ],
  };
}
