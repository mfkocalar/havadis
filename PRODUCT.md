# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Security practitioners (analysts, vulnerability managers, CERT/SOC staff, security leads). Their main job on Havadis is a daily morning triage pass: find out what is critical or actively exploited today, decide what needs action, flag or mark items read, and move on. Deeper reading happens on the source sites, not here.

## Product Purpose

Havadis is a public, source-independent daily security newspaper. It aggregates 80 curated cybersecurity feeds, groups each story's copies into one row that lists the other outlets when opened, sorts them into urgency-ordered sections, and scores each item's importance so a practitioner can triage the day's security news in one fast page. No accounts, no database. Success is a reader who finishes their triage pass quickly and is confident they did not miss something critical.

## Positioning

Source-independent aggregation with deterministic triage. High and Critical stories show why they were promoted. CVE IDs link to NVD, and the strongest subject CVE's signals have their own columns (CISA KEV date, FIRST EPSS probability, CVSS score). A CVE mentioned in passing cannot raise the story's rank.

**Importance bands** (see the [rules](src/lib/importance/assess.ts) and [boundary tests](src/lib/importance/assess.test.ts)):

- **Critical:** A subject CVE entered CISA KEV within the last 30 days, or SSVC reports active exploitation and KEV confirms that CVE is not listed. An authoritative report of exploitation can also make a story Critical when neither a KEV listing nor active SSVC already sets its band, and every subject CVE is confirmed absent from KEV (or there are no subject CVEs).
- **High:** An older KEV listing, an SSVC proof of concept, active SSVC when KEV is unavailable, an EPSS probability of at least 10%, or a CVSS score of at least 9.0 from a version other than 2.0. An exploitation report that applies but does not meet the Critical conditions can also make a story High, as can an incident with no subject CVE reported by at least two independent publishers.
- **Normal:** No promotion rule matched. This is not evidence that a CVE is safe or unexploited. Missing enrichment is shown as unavailable.

Source health states on the sources page: Healthy, Quiet (nothing new for longer than the feed's own usual gap), Backing off (the last fetch failed or was refused), Degraded (three failures in a row, or no success for 72 hours) and Unknown (no health record). A source is never switched off automatically.

## Operating Context

- Read once a day, typically in the morning, on desktop and on phones (verified 360px to 1440px).
- Readers also consume the outbound RSS 2.0 and JSON feeds (whole page, by importance, by section) in their own readers or agents.
- Edition is rebuilt every 900 seconds; the console header shows when it was built.

## Capabilities and Constraints

- Seven urgency-ordered sections: Vulnerabilities, Advisories, Ransomware, Breaches, Threat Intelligence, Tools/Techniques, Industry/Policy.
- Source-type label per story (News, Research, Vendor, CERT, Government, Advisory); per-type lookback (72h CERT/government/vendor/advisory, 24h news/research).
- Client-side section filter with per-section counts. All shows every importance band; High and Critical each show only their own band. These filters, unread-only and flagged-only choices, flags, and read marks are stored in localStorage only.
- Every story is one row in one table, sortable by importance, EPSS or CVSS, with no cap; a row opens in place to show its reason, summary, CVEs and other outlets.
- Front page must stay a statically prerendered route with a 900-second ISR window: no request-time APIs. Client components receive only opaque ids, closed enums, counts and timestamps, never feed text.
- Stack: Next.js 16 App Router, React 19, Tailwind CSS 4. Hosted on Vercel Hobby.

## Analytics

Havadis counts page views with Vercel Web Analytics, which uses no third-party cookies: a visit is counted with a hash created from the request, and that hash is discarded after 24 hours. Use Vercel's own terms when describing it, and never claim more than Vercel's privacy page states.

## Brand Commitments

- Name: Havadis.
- Both light and dark themes are first-class, following the OS setting.

## Evidence on Hand

Live feed data from the 80 sources, CISA KEV catalogue and FIRST EPSS. No testimonials, user counts or press; do not invent them.

## Product Principles

1. Triage speed first: the critical and exploited items must be findable in seconds.
2. Explain every judgement: importance always shows its reason.
3. Never overstate safety: missing enrichment reads as unavailable, never as "not exploited".
4. Private by default: reader state never leaves the browser.
5. Fast and static: the page works without client-side data fetching.

## Accessibility & Inclusion

WCAG 2.2 AA: one h1, labelled sections, focus never obscured, colour never the only carrier of importance.
