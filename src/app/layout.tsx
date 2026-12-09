import type { Metadata } from "next";
import { Analytics } from "@vercel/analytics/next";
import { Barlow, JetBrains_Mono } from "next/font/google";
import { siteUrl } from "@/lib/config/site";
import "./globals.css";

const barlow = Barlow({
  variable: "--font-barlow",
  subsets: ["latin"],
  weight: ["400", "600"],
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
  "inline-flex min-h-6 items-center rounded-control text-meta text-ink-muted underline decoration-identity underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

const TICK = "absolute hidden size-3.5 border-2 border-identity sm:block";

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${barlow.variable} ${jetbrainsMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-ground text-ink">
        {/* Decoration only: an 8 px ground gutter, a cyan hairline and four corner ticks (UI-SPEC section 0). */}
        <div data-frame="" aria-hidden="true" className="pointer-events-none fixed inset-0 z-30 border-8 border-ground">
          <div data-frame-line="" className="absolute -inset-px border border-identity" />
          <div data-tick="" className={`${TICK} -top-px -left-px border-r-0 border-b-0`} />
          <div data-tick="" className={`${TICK} -top-px -right-px border-b-0 border-l-0`} />
          <div data-tick="" className={`${TICK} -bottom-px -left-px border-t-0 border-r-0`} />
          <div data-tick="" className={`${TICK} -right-px -bottom-px border-t-0 border-l-0`} />
        </div>
        {/* h-12 sits on the header (border-box, so the rule is inside the 48 px cap). */}
        <header className="h-12 border-b border-rule bg-ground">
          <div className="mx-auto flex h-full w-full max-w-7xl items-center gap-4 px-4 sm:px-6">
            <p className="flex items-center text-heading font-semibold text-ink">
              Havadis
              <span data-mark="" aria-hidden="true" className="ml-2 size-2 bg-identity" />
            </p>
            <nav aria-label="Site" className="ml-auto flex gap-4">
              <a href="/sources" className={HEADER_LINK}>Sources</a>
              <a href="/feeds" className={HEADER_LINK}>Feeds</a>
              <a href="/about" className={HEADER_LINK}>About</a>
            </nav>
          </div>
        </header>
        {children}
        <footer className="border-t border-rule bg-ground">
          <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-6 text-meta text-ink-muted sm:px-6">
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
