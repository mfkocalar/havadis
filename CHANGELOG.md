# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow the rule below.

## Versioning

- Major: removing or renaming a feed URL or route, changing the guid scheme, or removing a feed field or changing its meaning.
- Minor: a new route, a new feed field, new sources or capabilities.
- Patch: fixes, content and UI adjustments.

From v2.1.0 on, releases are tagged vMAJOR.MINOR.PATCH and carry a CycloneDX SBOM and an attested source archive. The earlier tags are v1.0 and v2.0.

## [Unreleased]

### Added

- Security headers on every page, and a security contact at /.well-known/security.txt.
- Signed releases: each release carries a CycloneDX SBOM and a source archive with a verifiable attestation.

### Changed

- The feeds are kept fresh alongside the front page.
- CVE details are looked up for the most important stories first.
- The Data status notice says how many CVEs were not looked up.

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

[Unreleased]: https://github.com/mfkocalar/havadis/compare/v2.0...HEAD
[2.0.0]: https://github.com/mfkocalar/havadis/releases/tag/v2.0
[1.0.0]: https://github.com/mfkocalar/havadis/releases/tag/v1.0
