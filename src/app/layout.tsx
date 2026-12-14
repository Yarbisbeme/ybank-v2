import { Toaster } from "@/components/ui/sonner";
import "./globals.css";
import { ThemeProvider } from "@/components/ui/ThemeProvider";
import localFont from "next/font/local";
import { Metadata, Viewport } from "next";
import Script from "next/script";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f3ef" },
    { media: "(prefers-color-scheme: dark)", color: "#0e0e10" },
  ],
  colorScheme: "light dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  // Each screen sets its own title (src/shared/i18n/page-title.ts); the landing keeps "YBank".
  title: { default: "YBank", template: "%s · YBank" },
  description: "Tus cuentas, tarjetas y movimientos en DOP y USD, claros y bajo control.",
  manifest: "/manifest.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "YBank",
  },
  formatDetection: {
    telephone: false,
  },
};

// Self-hosted (latin subset, from Google Fonts; SIL OFL 1.1, see src/app/fonts):
// with next/font/google every build downloaded them, and a flaky connection
// between the CI runner and Google failed whole builds. Also always available
// offline for the PWA. Bricolage Grotesque and Inter are variable fonts.
const bricolage = localFont({
  src: "./fonts/bricolage-grotesque.woff2",
  weight: "400 800",
  variable: "--font-bricolage",
});

const inter = localFont({
  src: "./fonts/inter.woff2",
  weight: "400 600",
  variable: "--font-inter",
});

const jetbrainsMono = localFont({
  src: "./fonts/jetbrains-mono-500.woff2",
  weight: "500",
  variable: "--font-jetbrains-mono",
});

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Resolved by src/i18n/request.ts (choice, else browser, else Spanish).
  const locale = await getLocale();
  const messages = await getMessages();
  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={`${bricolage.variable} ${inter.variable} ${jetbrainsMono.variable}`}
    >
      <body className="bg-background antialiased font-sans" suppressHydrationWarning>
        <ThemeProvider 
          attribute="class" 
          defaultTheme="light" 
          enableSystem
        >
          <NextIntlClientProvider locale={locale} messages={messages}>
            {children}
          </NextIntlClientProvider>
          <Toaster position="top-right" className="y2-vt-toasts" />

          {process.env.NODE_ENV === "production" ? (
            <Script id="sw-registration" strategy="afterInteractive">
              {`
                if ('serviceWorker' in navigator) {
                  window.addEventListener('load', function() {
                    navigator.serviceWorker.register('/sw.js');
                  });
                }
              `}
            </Script>
          ) : null}
        </ThemeProvider>
      </body>
    </html>
  );
}