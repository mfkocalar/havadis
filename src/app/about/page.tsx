import type { Metadata } from "next";
import Link from "next/link";
import { SOURCES } from "@/lib/config/sources";
import { CRAWLER_CONTACT_CHANNEL_URL, USER_AGENT } from "@/lib/config/crawler";

export const metadata: Metadata = {
  title: "About",
  description:
    "Havadis is a public security news aggregator; this page describes its HavadisBot crawler and how to contact or opt out.",
};

const LINK =
  "rounded-control underline decoration-identity underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";
const BODY = "text-body text-ink";
const H2 = "mt-10 border-b border-rule pb-2 text-heading font-semibold text-ink";

/**
 * Static page for publishers and readers (D-12, PLAT-04): what Havadis is,
 * what HavadisBot fetches, and how to contact or opt out. The crawler's
 * User-Agent contact URL points here. It uses no request-time APIs and no
 * route segment config, so Next prerenders it as a static route. Every value
 * is rendered as a JSX text node or attribute.
 */
export default function AboutPage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-display font-semibold text-ink">About Havadis</h1>
      <p className={`mt-4 ${BODY}`}>
        Havadis is a public, source-independent security newspaper. It aggregates{" "}
        {SOURCES.length} curated public feeds into one front page. There are no accounts and
        no tracking cookies.
      </p>

      <h2 className={`${H2}`}>HavadisBot</h2>
      <p className={`mt-4 ${BODY}`}>
        HavadisBot is the crawler behind the front page. It fetches only the public RSS or
        Atom feed URL configured for each source, at most about once per 15 minutes per feed,
        and never crawls article pages. It identifies itself with exactly this User-Agent:
      </p>
      <p className="mt-4">
        <code
          className="block break-all rounded-control bg-surface px-3 py-2 font-mono text-meta text-ink"
        >
          {USER_AGENT}
        </code>
      </p>

      <h2 className={`${H2}`}>Contact and opt-out</h2>
      <p className={`mt-4 ${BODY}`}>
        A publisher can ask to be removed, or anyone can report a problem, through{" "}
        <a
          href={CRAWLER_CONTACT_CHANNEL_URL}
          className={`${LINK} py-1 text-ink`}
        >
          {CRAWLER_CONTACT_CHANNEL_URL}
        </a>
        .
      </p>

      <p className="mt-10">
        <Link
          href="/"
          className={`${LINK} inline-flex min-h-6 items-center font-semibold text-ink`}
        >
          Back to the front page
        </Link>
      </p>
    </main>
  );
}
