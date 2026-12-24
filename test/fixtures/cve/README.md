# CVE fixture: Patch Tuesday 2026-12-08

`patch-tuesday-2026-12-08.jsonl.gz` holds real CVE records, gzipped, one JSON record per line, sorted by CVE id. `src/lib/cve/budget.test.ts` builds a release zip from it in memory and runs the real collector on it.

CVE records are from the CVE Program's cvelistV5 repository, used under the CVE Terms of Use (https://www.cve.org/Legal/TermsOfUse).

## Source

The release `cve_2026-12-08_at_end_of_day` (asset `2026-12-08_delta_CVEs_at_end_of_day.zip`), 4,292 entries. Regenerate with:

    node --experimental-strip-types scripts/build-cve-fixture.ts

## Selection

| Kept | Rule | Records |
| --- | --- | ---: |
| New | state PUBLISHED and datePublished on 2026-12-08 | 2,752 |
| Re-touches | the first 300 by CVE id of the PUBLISHED records published before 2026-12-08 | 300 |
| Rejected | every REJECTED record | 4 |

The file holds 3,056 records. Of the 300 re-touches, 297 were published before the 2026-12-02 window start of a 7-day window ending on 2026-12-08 and 3 inside it, so the collector turns 2,755 of them into rows. Of the 4 REJECTED records, 2 have no datePublished and 2 were published before the window, so none becomes a row.

Each record keeps `dataType`, `dataVersion`, `cveMetadata`, `containers.cna` and, in `containers.adp`, only the entries of the CISA-ADP organisation (the ones `parseCvss` reads). Nothing else is kept.
