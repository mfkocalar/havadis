# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow the rule below.

## Versioning

- Major: removing or renaming a feed URL or route, changing the guid scheme, or removing a feed field or changing its meaning.
- Minor: a new route, a new feed field, new sources or capabilities.
- Patch: fixes, content and UI adjustments.

From v2.1.0 on, releases are tagged vMAJOR.MINOR.PATCH and carry a CycloneDX SBOM and an attested source archive. The earlier tags are v1.0 and v2.0.

## [Unreleased]

## [2.1.0] - 2026-12-20

### Added

- Vendor Advisories at `/advisories`, with vendor selections saved in the browser.
- Morning Briefing ranks up to five unread stories. What Changed compares new stories and priority changes with the previous edition seen in this browser.
- One-hour to 24-hour filters and three-day and seven-day archives, subject to publisher feed coverage.
- An optional Cloudflare collector pilot for isolated previews. It is disabled by default.

- Security headers on every page, and a security contact at /.well-known/security.txt.
- Signed releases: each release carries a CycloneDX SBOM and a source archive with a verifiable attestation.
- A share button on each story row. It falls back to copying the link when the share sheet is unavailable.

### Changed

- The news feed opens newest first and remembers the chosen sort order. The lead story still uses priority.
- Publication times use the reader’s local clock after the page loads. Future-dated items are excluded.
- Updated the Havadis identity, mobile layouts, source directory, feeds and About page.

- The feeds are kept fresh alongside the front page.
- CVE details are looked up for the most important stories first.
- The Data status notice says how many CVEs were not looked up.
- The front page and feeds refresh every 30 minutes instead of every 15.
- Headlines and inline CVE signals stay visible during data outages.

## [2.0.0] - 2026-12-09

### Added

- 80 first-party sources, with a /sources page that shows the health of each feed.
- Stories reported by several outlets are clustered into one, with an "also reported by" line.
- Importance bands (Critical, High, normal) built from KEV, EPSS, SSVC and CVSS, with a one-line "why it matters".
- A new analyst-console front page with one importance accent and two-line rows.
- RSS feeds per section.
- Branded 404 and error pages, and social preview images.

## [1.0.0] - 2026-10-01

### Added

- First public release: a daily security newspaper built from 13 RSS feeds, sorted into urgency-ordered sections.

[Unreleased]: https://github.com/mfkocalar/havadis/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/mfkocalar/havadis/releases/tag/v2.1.0
[2.0.0]: https://github.com/mfkocalar/havadis/releases/tag/v2.0
[1.0.0]: https://github.com/mfkocalar/havadis/releases/tag/v1.0
