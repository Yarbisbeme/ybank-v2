import { Toaster } from "@/components/ui/sonner";
import "./globals.css";
import { ThemeProvider } from "@/components/ui/ThemeProvider";
import localFont from "next/font/local";
import { Metadata, Viewport } from "next";
import Script from "next/script";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";

export const viewport: Viewport = {
  themeColor: "#1f4bff",
  width: "device-width",
  initialScale: 1,
};

export const metadata: Metadata = {
  title: "YBank",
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
  icons: {
    apple: "/icons/logoy.png", 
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
          <Toaster richColors position="top-right" className="y2-vt-toasts" />
          
          {/* 💡 2. Usamos next/script con strategy="afterInteractive" */}
          <Script id="sw-registration" strategy="afterInteractive">
            {`
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  navigator.serviceWorker.register('/sw.js');
                });
              }
            `}
          </Script>
        </ThemeProvider>
      </body>
    </html>
  );
}