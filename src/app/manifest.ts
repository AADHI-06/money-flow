import type { MetadataRoute } from "next";

import { APP_DESCRIPTION, APP_NAME } from "@/config/app";

/**
 * Web app manifest: makes Money Flow installable to the home screen on
 * Android (install prompt) and iOS (Share → Add to Home Screen).
 * Served at /manifest.webmanifest; the proxy matcher skips it so browsers,
 * which fetch it without cookies, are never redirected to /login.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: APP_NAME,
    short_name: APP_NAME,
    description: APP_DESCRIPTION,
    start_url: "/overview",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#ffffff",
    lang: "en-IN",
    categories: ["finance", "productivity"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      {
        src: "/icons/icon-maskable-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
    ],
  };
}
