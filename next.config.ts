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
  // One id per build: the offline cache (QueryProvider) is discarded when it was written by
  // another release, whose queries may be shaped differently (Cuentas crash, 2026-12-02).
  env: {
    NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA || `local-${Date.now()}`,
  },
  // Lets route navigations run inside document.startViewTransition so
  // PageTransition can animate them.
  experimental: {
    viewTransition: true,
    // A tab already opened comes back from the router's own memory for five minutes instead of
    // waiting on the server again (Next keeps dynamic pages 0s by default). The pages are client
    // components whose data lives in TanStack Query, which still refreshes it behind the scenes.
    staleTimes: {
      dynamic: 300,
    },
  },
  // Bank logos live in public/logos (no longer in Supabase Storage, whose free egress they used
  // up). A changed logo gets a new file name, so a long immutable cache is safe.
  async headers() {
    return [
      {
        source: "/logos/:file*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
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