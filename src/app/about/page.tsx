import { PageIntro } from "@/components/PageIntro";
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
const BODY = "text-body leading-relaxed text-ink-muted";
const H2 = "mt-10 first:mt-0 border-b border-rule pb-2 text-heading font-semibold text-ink";

/**
 * Static page for publishers and readers (D-12, PLAT-04): what Havadis is,
 * what HavadisBot fetches, and how to contact or opt out. The crawler's
 * User-Agent contact URL points here. It uses no request-time APIs and no
 * route segment config, so Next prerenders it as a static route. Every value
 * is rendered as a JSX text node or attribute.
 */
export default function AboutPage() {
  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
      <PageIntro title="About Havadis">
        Havadis brings together {SOURCES.length} public security feeds. It groups reports on the same story
        and shows the evidence behind each priority. You can read it without an account.
      </PageIntro>
      <div className="mt-8 grid items-start gap-6 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-12">
        <nav aria-label="On this page" className="flex flex-wrap gap-2 lg:sticky lg:top-6 lg:flex-col lg:border-r lg:border-rule lg:pr-5">
          {["Importance", "Source health", "Privacy", "HavadisBot", "Contact and opt-out"].map((label) => (
            <a key={label} href={`#${label.toLowerCase().replaceAll(" ", "-")}`}
              className="inline-flex min-h-9 items-center rounded-control bg-surface px-3 text-meta font-medium hover:bg-raised lg:bg-ground">
              {label}
            </a>
          ))}
        </nav>
        <article className="min-w-0 max-w-prose">
          <h2 id="importance" className={H2}>Importance</h2>
          <p className={`mt-4 ${BODY}`}>
            Latest sorts by publication time. Times use your local clock after the page loads.
            Time ranges count back from the edition timestamp. The 3-day and 7-day archives depend on feed availability.
            Priority sorts critical stories first, then high and normal. Within each level, topic order comes first,
            followed by a score combining source tier and freshness. The freshness weight halves every six hours.
          </p>
          <ul className={`mt-4 list-disc space-y-2 pl-6 ${BODY}`}>
            <li>
              <strong className="text-ink">Critical</strong> — a CVE added to CISA&apos;s Known Exploited Vulnerabilities (KEV) catalog in the
              last 30 days, or an active CISA SSVC exploitation signal for a CVE confirmed absent
              from KEV. An authoritative exploitation report can also qualify when no KEV listing or
              active SSVC signal takes precedence and all subject CVEs can be checked against KEV.
            </li>
            <li>
              <strong className="text-ink">High</strong> — an older KEV listing, an SSVC proof of concept, an active SSVC signal when KEV is
              unavailable, an EPSS probability of at least 10%, or a CVSS score of at least 9.0
              (excluding CVSS v2.0). Exploitation reports can also qualify when they do not meet the
              Critical rule and no KEV listing or active SSVC signal takes precedence. Incidents
              without a subject CVE can qualify when two or more independent publishers report them.
            </li>
            <li><strong className="text-ink">Normal</strong> — no rule raised the story. That does not mean the story is safe to ignore.</li>
          </ul>
          <p className={`mt-4 ${BODY}`}>
            Critical and High rows carry a one-sentence reason, shown when you open the row. When the data behind a signal is
            unavailable, the page says so. The High and Critical filters each show only their own band.
          </p>

          <h2 id="source-health" className={H2}>Source health</h2>
          <p className={`mt-4 ${BODY}`}>
            Each source shows one of five states on the{" "}
            <Link href="/sources" className={`${LINK} inline-flex min-h-6 items-center`}>
              sources page
            </Link>
            .
          </p>
          <ul className={`mt-4 list-disc space-y-2 pl-6 ${BODY}`}>
            <li><strong className="text-ink">Healthy</strong> — fetched without problems and posting as usual.</li>
            <li>
              <strong className="text-ink">Quiet</strong> — fetched without problems, but nothing new for longer than the feed&apos;s own
              usual gap.
            </li>
            <li><strong className="text-ink">Backing off</strong> — the last fetch failed or was refused, so Havadis waits longer before retrying.</li>
            <li>
              <strong className="text-ink">Degraded</strong> — three failures in a row, or no success for 72 hours. Havadis keeps trying and
              never switches a source off by itself.
            </li>
            <li><strong className="text-ink">Unknown</strong> — no health record yet, or health data is not available.</li>
          </ul>

          <h2 id="privacy" className={H2}>Privacy</h2>
          <p className={`mt-4 ${BODY}`}>
            Havadis counts page views with Vercel Web Analytics. It uses no third-party cookies: a
            visit is counted with a hash created from the request, and that hash is discarded after
            24 hours. Your read marks, flags, saved searches, vendor selections, display preferences and the story IDs, priorities and timestamps of your last two editions
            stay in this browser and are never sent to Havadis.
          </p>

          <h2 id="havadisbot" className={H2}>HavadisBot</h2>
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

          <h2 id="contact-and-opt-out" className={H2}>Contact and opt-out</h2>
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
        </article>
      </div>
    </main>
  );
}
