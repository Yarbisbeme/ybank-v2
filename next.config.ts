import withPWAInit from "@ducanh2912/next-pwa";
import createNextIntlPlugin from "next-intl/plugin";
import type { NextConfig } from "next";

// i18n: the web adapter over the shared ICU catalogs (src/shared/i18n).
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const withPWA = withPWAInit({
  dest: "public",
  disable: process.env.NODE_ENV === "development",
  register: true,
  cacheOnFrontEndNav: true,
  aggressiveFrontEndNavCaching: true,
  // A full reload when the connection comes back threw away a half-filled form (doc 07 O1).
  // TanStack Query already refetches on reconnect, and offline list results refetch themselves.
  reloadOnOnline: false,
  workboxOptions: {
    runtimeCaching: [
      {
        urlPattern: /^https:\/\/cizbokgdcvvapncempdu\.supabase\.co\/storage\/v1\/object\/public\/.*/i,
        handler: "CacheFirst",
        options: {
          cacheName: "supabase-media",
          expiration: {
            maxEntries: 50,
            maxAgeSeconds: 60 * 60 * 24 * 30, // 30 días
          },
          // 💡 Importante: Para dominios externos como Supabase, necesitamos esto:
          cacheableResponse: {
            statuses: [0, 200],
          },
        },
      },
    ],
  },
});

const nextConfig: NextConfig = {
  // Lets route navigations run inside document.startViewTransition so
  // PageTransition can animate them.
  experimental: {
    viewTransition: true,
  },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cizbokgdcvvapncempdu.supabase.co",
        port: "",
        pathname: "/**",
      },
    ],
  },
};

export default withNextIntl(withPWA(nextConfig));