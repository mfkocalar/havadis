import Link from "next/link";
import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { Geist, JetBrains_Mono } from "next/font/google";
import { siteUrl } from "@/lib/config/site";
import "./globals.css";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
});

const jetbrainsMono = JetBrains_Mono({
  variable: "--font-jetbrains-mono",
  subsets: ["latin"],
  weight: ["400", "600"],
});

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl()),
  title: {
    default: "Havadis: daily security news for practitioners",
    template: "%s · Havadis",
  },
  description: "A source-independent security newspaper for security experts.",
  // No url here: a layout-level og:url would be inherited by every page.
  openGraph: { siteName: "Havadis", type: "website" },
  // Feed autodiscovery: readers and agents given the site URL find the feeds.
  alternates: {
    types: {
      "application/rss+xml": [{ url: "/feed.xml", title: "Havadis: security news (RSS)" }],
      "application/feed+json": [{ url: "/feed.json", title: "Havadis: security news (JSON Feed)" }],
    },
  },
};

const FOOTER_LINK =
  "inline-flex min-h-6 items-center rounded-control font-semibold text-ink underline decoration-identity underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

const HEADER_LINK =
  "inline-flex min-h-6 items-center rounded-control text-meta font-medium text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geist.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-ground text-ink">
        <header className="h-16 border-b border-rule bg-ground">
          <div className="mx-auto flex h-full w-full max-w-[90rem] items-center gap-2 px-4 sm:gap-6 sm:px-6">
            <p>
              <Link prefetch={false} href="/" aria-label="Havadis" className="flex items-center gap-2">
                {/* The native SVG needs no generated inline styles under our CSP. */}
                <picture className="shrink-0">
                  <img data-mark="" src="/icon.svg" alt="" width="36" height="36" className="size-8 sm:size-9" />
                </picture>
                <span className="wordmark" aria-hidden="true" />
              </Link>
            </p>
            <nav aria-label="Site" className="ml-auto flex gap-3 sm:gap-7">
              <a href="/sources" className={HEADER_LINK}>Sources</a>
              <a href="/feeds" className={HEADER_LINK}>Feeds</a>
              <a href="/about" className={HEADER_LINK}>About</a>
            </nav>
          </div>
        </header>
        {children}
        <footer className="border-t border-rule bg-ground">
          <div className="mx-auto flex w-full max-w-[90rem] flex-wrap items-center gap-x-5 gap-y-2 px-4 py-6 text-meta text-ink-muted sm:px-6">
            <span>Connect a reader or agent:</span>
            <a href="/feed.xml" className={FOOTER_LINK}>RSS</a>
            <a href="/feed.json" className={FOOTER_LINK}>JSON Feed</a>
            <a href="/feeds" className={FOOTER_LINK}>All feeds</a>
            <a href="/about" className={FOOTER_LINK}>About</a>
          </div>
        </footer>
        <Analytics />
      </body>
    </html>
  );
}
