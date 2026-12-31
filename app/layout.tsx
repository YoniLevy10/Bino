import type { Metadata, Viewport } from "next";
import { Heebo, Noto_Sans } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getMessages } from "next-intl/server";
import "./globals.css";
import { LocaleDocumentSync } from "./components/LocaleDocumentSync";
import { dirForLocale } from "@/lib/i18n/locales";
import { catalogVersion } from "@/lib/i18n/gettext";
import { localizedMetadata } from "@/lib/i18n/metadata";
import { resolveRequestLocale } from "@/lib/i18n/request-locale";
import { ToastContainer } from "./components/ToastContainer";
import { RegisterServiceWorker } from "./components/RegisterServiceWorker";
import { ClearAppBadgeOnActivate } from "./components/ClearAppBadgeOnActivate";
import { PwaSessionResume } from "./components/PwaSessionResume";
import { MagicLinkHashCatcher } from "./components/MagicLinkHashCatcher";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { InstallPromptBanner } from "./components/InstallPromptBanner";
import { StagingBanner } from "./components/StagingBanner";
import { initializeLogger } from "@/lib/shared/logging";
import { AppProviders } from "./components/AppProviders";
import { WorkTimer } from "./components/WorkTimer";
import { ShellAwareVercelTelemetry } from "./components/ShellAwareVercelTelemetry";
import {
  BINO_MARKETING_DESCRIPTION,
  BINO_MARKETING_OG_DESCRIPTION,
  BINO_MARKETING_TITLE,
  BINO_OG_ALT,
  BINO_OG_SIZE,
  getMarketingOgImageUrl,
  getMarketingSiteOrigin,
} from "@/lib/marketing/marketing-site";

const heebo = Heebo({
  variable: "--font-heebo",
  subsets: ["hebrew", "latin"],
  display: "swap",
});

const notoSans = Noto_Sans({
  variable: "--font-noto",
  subsets: ["latin", "cyrillic"],
  display: "swap",
  preload: false,
});

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  userScalable: true,
  viewportFit: "cover",
  themeColor: "#2563EB",
  colorScheme: "light",
  interactiveWidget: "resizes-content",
};

const siteOrigin = getMarketingSiteOrigin();

const baseMetadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  title: {
    default: BINO_MARKETING_TITLE,
    template: "%s | BINO",
  },
  description: BINO_MARKETING_DESCRIPTION,
  applicationName: "BINO",
  keywords: [
    "BINO",
    "מערכת ניהול פרויקטים",
    "מערכת ניהול בניינים",
    "ניהול שטחים",
    "ניהול נכסים",
    "חברת ניהול בישראל",
    "זיכרון תפעולי",
    "ניהול בניינים",
    "תחזוקה",
    "תקלות חוזרות",
    "וואטסאפ דיירים",
    "SLA",
  ],
  authors: [{ name: "Yoni Levy" }],
  creator: "Yoni Levy",
  // Search Console for property bino / https://bino.casa — prefer DNS TXT on the domain;
  // HTML tag via NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION (fallback: legacy token).
  verification: {
    google:
      process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION ||
      "KWe0L5esKCrG5HbUBOUB-EJlZcIylSsilC8XkNurxjg",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "BINO",
  },
  formatDetection: {
    telephone: false,
  },
  manifest: "/manifest.json",
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "32x32", type: "image/x-icon" },
      { url: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icon.png", sizes: "1254x1254", type: "image/png" },
    ],
    apple: [{ url: "/apple-icon.png", sizes: "1254x1254", type: "image/png" }],
    shortcut: "/apple-icon.png",
  },
  openGraph: {
    type: "website",
    locale: "he_IL",
    url: siteOrigin,
    siteName: "BINO",
    title: BINO_MARKETING_TITLE,
    description: BINO_MARKETING_OG_DESCRIPTION,
    images: [
      {
        url: getMarketingOgImageUrl(),
        width: BINO_OG_SIZE.width,
        height: BINO_OG_SIZE.height,
        alt: BINO_OG_ALT,
        type: "image/png",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: BINO_MARKETING_TITLE,
    description: BINO_MARKETING_OG_DESCRIPTION,
    images: [getMarketingOgImageUrl()],
  },
  robots: {
    index: true,
    follow: true,
  },
  category: "productivity",
  other: {
    "apple-mobile-web-app-capable": "yes",
    "apple-mobile-web-app-status-bar-style": "default",
    "apple-mobile-web-app-title": "BINO",
  },
};

export const generateMetadata = localizedMetadata(baseMetadata);

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  initializeLogger({ defaultCategory: 'APP' });
  const { locale, tenant, persistCookie, autoCookie } = await resolveRequestLocale();
  const messages = await getMessages();
  const dir = dirForLocale(locale);

  return (
    <html
      lang={locale}
      dir={dir}
      className={`${heebo.variable} ${notoSans.variable} font-sans antialiased bg-background`}
    >
      {locale !== "he" ? (
        <head>
          {/* eslint-disable-next-line @next/next/no-sync-scripts -- catalog must exist before hydration */}
          <script src={`/api/public/i18n/catalog/${locale}?v=${catalogVersion()}`} />
        </head>
      ) : null}
      <body className="min-h-screen flex flex-col bg-background text-foreground" dir={dir}>
        <NextIntlClientProvider locale={locale} messages={messages}>
          <LocaleDocumentSync locale={locale} tenant={tenant} persistCookie={persistCookie} autoCookie={autoCookie}>
          <StagingBanner />
          <RegisterServiceWorker />
          <ClearAppBadgeOnActivate />
          <PwaSessionResume />
          <MagicLinkHashCatcher />
          <OfflineIndicator />
          <InstallPromptBanner />
          <AppProviders>
            {children}
          </AppProviders>
          <WorkTimer />
          <ToastContainer />
          <ShellAwareVercelTelemetry />
          </LocaleDocumentSync>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
