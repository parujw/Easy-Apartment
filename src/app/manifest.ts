import type { MetadataRoute } from "next";

// Home-screen app: always opens on the home page (/rooms), never on the sign-up landing page or /login.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Easy Apartment",
    short_name: "Easy Apt",
    description: "แอปบริหารห้องเช่า โรงแรม และ Airbnb",
    start_url: "/rooms",
    scope: "/",
    display: "standalone",
    background_color: "#f2f4f7",
    theme_color: "#f2f4f7",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
