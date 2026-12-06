import type { ReactNode } from "react";
import type { Metadata, Viewport } from "next";
import { Analytics } from "@vercel/analytics/next";
import { SITE } from "@/lib/site";
import { SPORT_FILTER_BOOT, SPORT_FILTER_CSS } from "@/components/sport-filter";
import { HTML_LANG_BOOT, HtmlLang } from "@/components/html-lang";
import { Inter, Barlow_Condensed } from "next/font/google";
import type { Lang } from "@/lib/i18n";
import "@/app/globals.css";
import "@/app/fan.css";
import "@/app/theme.css";

// Schriften werden beim Build heruntergeladen und von der eigenen Domain ausgeliefert (keine Google-Anfrage im Browser).
const inter = Inter({ subsets: ["latin", "latin-ext"], display: "swap", variable: "--font-inter" });
const barlow = Barlow_Condensed({ subsets: ["latin", "latin-ext"], weight: ["600", "700", "800"], display: "swap", variable: "--font-display" });

export const rootViewport: Viewport = {
  themeColor: "#d7141a",
  width: "device-width",
  initialScale: 1,
};

export function rootMetadata(lang: Lang): Metadata {
  return {
    metadataBase: new URL(SITE.url),
    title: {
      default: `${SITE.name} – Vatreni, SuperSport HNL & News`,
      template: `%s · ${SITE.name}`,
    },
    description: SITE.description,
    applicationName: SITE.name,
    alternates: { canonical: "/" },
    openGraph: {
      type: "website",
      locale: lang === "hr" ? "hr_HR" : "de_DE",
      siteName: SITE.name,
      title: `${SITE.name} – Vatreni, SuperSport HNL & News`,
      description: SITE.description,
    },
    icons: {
      icon: [
        { url: "/favicon-32.png", sizes: "32x32", type: "image/png" },
        { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      ],
      apple: "/icon-192.png",
    },
    formatDetection: { telephone: false },
  };
}

/** Gemeinsame <html>/<body>-Hülle für DE- und HR-Root-Layout (getrennte Route-Gruppen, damit lang serverseitig stimmt und ISR erhalten bleibt). */
export function RootShell({ lang, children }: { lang: Lang; children: ReactNode }) {
  return (
    <html lang={lang} suppressHydrationWarning className={`${inter.variable} ${barlow.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: HTML_LANG_BOOT }} />
        <script dangerouslySetInnerHTML={{ __html: SPORT_FILTER_BOOT }} />
        <style dangerouslySetInnerHTML={{ __html: SPORT_FILTER_CSS }} />
      </head>
      <body>
        {children}
        <Analytics />
        <HtmlLang />
      </body>
    </html>
  );
}
