# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Security analysts, vulnerability managers, CERT and SOC staff, and security leads use Havadis to decide which reports need attention. They scan the morning edition, return for changes and follow links to the original publishers.

## Product Purpose

Havadis groups reports from 29 curated cybersecurity feeds into a daily security newspaper. The news list answers “What just happened?” The lead story and briefing answer “What should I investigate first?” A reader should be able to identify a critical story, see why it matters and find the publisher without creating an account.

## Positioning

Source-independent aggregation with deterministic triage. High and Critical stories show why they were promoted. CVE IDs link to NVD, and the strongest subject CVE's signals have their own columns (CISA KEV date, FIRST EPSS probability, CVSS score). A CVE mentioned in passing cannot raise the story's rank.

**Importance bands** (see the [rules](src/lib/importance/assess.ts) and [boundary tests](src/lib/importance/assess.test.ts)):

- **Critical:** A subject CVE entered CISA KEV within the last 30 days, or SSVC reports active exploitation and KEV confirms that CVE is not listed. An authoritative report of exploitation can also make a story Critical when neither a KEV listing nor active SSVC already sets its band, and every subject CVE is confirmed absent from KEV (or there are no subject CVEs).
- **High:** An older KEV listing, an SSVC proof of concept, active SSVC when KEV is unavailable, an EPSS probability of at least 10%, or a CVSS score of at least 9.0 from a version other than 2.0. An exploitation report that applies but does not meet the Critical conditions can also make a story High, as can an incident with no subject CVE reported by at least two independent publishers.
- **Normal:** No promotion rule matched. This is not evidence that a CVE is safe or unexploited. Missing enrichment is shown as unavailable.

Source health states on the sources page: Healthy, Quiet (nothing new for longer than the feed's own usual gap), Backing off (the last fetch failed or was refused), Degraded (three failures in a row, or no success for 72 hours) and Unknown (no health record). A source is never switched off automatically.

## Reader journeys

- **First visit.** Security News opens in News view, newest first. The desktop lead follows the highest priority story. What Changed saves a baseline when the page is visible.
- **Morning triage.** Open Morning Briefing to see changes matching followed vendors, selected sections and flagged stories. A vendor match means the record names the vendor. Check the source to establish whether a specific product or version is affected. Critical findings come first. Expand the list to see all pending findings. Below the changes, the news roundup shows up to five unread stories. Marking a member read affects the cluster.
- **Reviewing changes.** The first review covers up to 24 hours. Later reviews start at the last explicit completion, with up to 72 hours of coverage. Earlier unreviewed findings can carry over. The panel names missing inputs and offers a retry for missing days. Opening the panel, copying a note, reading news and labelling a finding leave it pending. Use Mark reviewed for a single finding or finish the entire review when all matches are visible and coverage is complete.
- **Returning during the day.** What Changed compares the current edition with the last distinct edition seen in this browser. A familiar cluster member identifies a continuing story. The panel shows new stories and changes in either direction, sorted by publication time. It does not report removed stories or text-only edits.
- **Vendor monitoring.** Vendor Advisories lists CVE records read hourly from the public CVE List, mapped to vendor keys (the table is in `src/lib/cve/vendors.ts`), newest first, with same-day bulk groups. A reader can search vendors, follow them, filter the list and review each record. The Advisories topic in Security News remains a separate classification.
- **Research.** Search across headlines, sources and CVEs, save up to five queries, or open a three-day or seven-day archive. Outbound RSS and JSON feeds cover the current edition, individual topics and priority bands.

## Capabilities and Constraints

- Current edition windows are 24 hours for news and research and 72 hours for CERT, government, vendor and advisory sources. Short filters use 1, 6, 12 or 24 hours from the edition timestamp. Archive coverage depends on the items each publisher supplies and per-source caps.
- Latest orders all topics by publication time. Priority groups by Critical, High and Normal, then topic, then the source weight multiplied by a freshness factor that halves every six hours. EPSS and CVSS use the strongest displayed subject CVE and place unscored stories last.
- Topics are Vulnerabilities, Advisories, Ransomware, Breaches, Threat Intelligence, Tools/Techniques and Industry/Policy. High and Critical filters each select exactly one band. Readers can combine a topic with search, unread, flagged and time filters.
- The browser stores preferences, vendor selections, saved queries and two edition snapshots containing IDs, priorities and timestamps. Read marks and flags expire after seven days. The browser also stores CVEs associated with active flags, review progress and relevance labels. Export labels downloads a JSON file of event IDs, decision times, labels and counts. The active search and short time window reset on reload. Blocked storage prevents comparisons across visits.
- Next.js 16, React 19 and Tailwind CSS 4 serve a statically rendered edition on Vercel. A request after the 1800-second cache window triggers regeneration. Production uses Upstash Redis for source and signal state. The optional Cloudflare collector is a separate preview experiment.

## Analytics

Havadis counts page views with Vercel Web Analytics, which uses no third-party cookies: a visit is counted with a hash created from the request, and that hash is discarded after 24 hours. Use Vercel's own terms when describing it, and never claim more than Vercel's privacy page states.

## Brand Commitments

- Name: Havadis.
- Both light and dark themes are first-class, following the OS setting.

## Evidence on Hand

Live feed data from the 29 sources, CISA KEV catalogue and FIRST EPSS. No testimonials, user counts or press; do not invent them.

## Product Principles

1. Triage speed first: the critical and exploited items must be findable in seconds.
2. Explain every judgement: importance always shows its reason.
3. Never overstate safety: missing enrichment reads as unavailable, never as "not exploited".
4. Private by default: reader state never leaves the browser.
5. Fast and static: the page works without client-side data fetching.

## Accessibility & Inclusion

WCAG 2.2 AA: one h1, labelled sections, focus never obscured, colour never the only carrier of importance.
