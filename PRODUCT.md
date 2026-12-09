# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Security practitioners (analysts, vulnerability managers, CERT/SOC staff, security leads). Their main job on Havadis is a daily morning triage pass: find out what is critical or actively exploited today, decide what needs action, flag or mark items read, and move on. Deeper reading happens on the source sites, not here.

## Product Purpose

Havadis is a public, source-independent daily security newspaper. It aggregates 80 curated cybersecurity feeds, groups each story's copies into one row that lists the other outlets when opened, sorts them into urgency-ordered sections, and scores each item's importance so a practitioner can triage the day's security news in one fast page. No accounts, no database. Success is a reader who finishes their triage pass quickly and is confident they did not miss something critical.

## Positioning

Source-independent aggregation with deterministic, explained triage: every item carries its importance (Critical / High / Normal) with the reason, CVE IDs linked to NVD, and its strongest CVE's signals in their own columns (CISA KEV date, FIRST EPSS probability, CVSS score). The page never claims a CVE is safe or unexploited; unavailable data is shown as unavailable.

Importance bands: Critical is known exploitation (a CISA KEV listing from the last 30 days, or an authority saying the flaw is exploited), High is a strong signal (an older KEV listing, a public proof of concept, an EPSS probability of 10% or more, or CVSS 9.0 or higher), Normal is everything else. Source health states on the sources page: Healthy, Quiet (nothing new for longer than the feed's own usual gap), Backing off (the last fetch failed or was refused), Degraded (three failures in a row, or no success for 72 hours) and Unknown (no health record). A source is never switched off automatically.

## Operating Context

- Read once a day, typically in the morning, on desktop and on phones (verified 360px to 1440px).
- Readers also consume the outbound RSS 2.0 and JSON feeds (whole page, by importance, by section) in their own readers or agents.
- Edition is rebuilt every 900 seconds; the console header shows when it was built.

## Capabilities and Constraints

- Seven urgency-ordered sections: Vulnerabilities, Advisories, Ransomware, Breaches, Threat Intelligence, Tools/Techniques, Industry/Policy.
- Source-type label per story (News, Research, Vendor, CERT, Government, Advisory); per-type lookback (72h CERT/government/vendor/advisory, 24h news/research).
- Client-side section filter with per-section counts; reader triage (All / High+ / Critical, unread only, flagged only; flag, mark read, mark all shown read) stored in localStorage only.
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
