# Contributing to Havadis

Thanks for helping. Havadis aims to be a calm, trustworthy front page, so changes are judged on whether they make the morning triage pass faster or more reliable.

## Ways to help

- **Suggest a source.** Open a [source request](https://github.com/mfkocalar/havadis/issues/new?template=source_request.yml). Good sources publish original security reporting or advisories, have a working RSS or Atom feed, and are not already covered.
- **Report a bug or a misclassified story.** Open a [bug report](https://github.com/mfkocalar/havadis/issues/new?template=bug_report.yml) with the story link and what you expected.
- **Send a pull request.** For anything larger than a fix, open an issue first so we can agree on the approach.

## Local setup

```bash
npm ci
npm run dev        # http://localhost:4000
```

Before you open a pull request:

```bash
npm run lint
npm run build:fixture && npm test
```

`npm test` reads the last production build. The fixture build supplies repeatable news and signal data. Use `npm run build` for a live feed build. For interface changes, run the [viewport checks](docs/operations.md#testing) and verify both News and Table views.

When you add a page, update [the route inventory](test/fixtures/routeTable.ts). Keep the [reader guide](README.md#read-an-edition), [product rules](PRODUCT.md) and [operations guide](docs/operations.md) aligned with changes to sorting, time windows or storage.

## Guidelines

- **Keep it deterministic.** Section and importance rules are keyword- and rule-based so every decision can be explained on the page. Add tests for any rule you change (`src/lib/pipeline/`).
- **Follow the design system.** Colour carries meaning only; read [DESIGN.md](DESIGN.md) before touching the UI. Contrast checks run in `npm test`.
- **Stay accessible.** Never convey state by colour alone; check keyboard use and both themes.
- **Keep reader preferences local.** Saved searches, marks, vendor choices and edition comparisons stay in the browser. Keep them out of analytics and server logs.
- **Small, focused commits** with [Conventional Commit](https://www.conventionalcommits.org) prefixes (`feat:`, `fix:`, `docs:`, …).

## Security issues

Please don't file them as issues; see [SECURITY.md](SECURITY.md).

## Review a feed before enabling it

For each addition, restored feed or URL change, record the source ID in [the review log](docs/source-reviews.json). Update the entry if the publisher changes its terms or Havadis changes how it uses the feed.

1. Verify the publisher lists the exact feed. Record its URL, the review date and a link to the terms, licence or official feed page. Check the applicable robots rules and note the result separately. A working feed or permissive robots file alone does not grant republication rights.
2. Check automated access, attribution, public display, RSS and JSON redistribution, commercial use and any limits. Record restrictions and the basis for the decision. Keep private permission correspondence out of the repository.
3. Choose `hold` for conflicting restrictions or unresolved access rights and leave the feed out of `SOURCES`. Use `title-and-link` for approved headline links without excerpts. Use `snippet-and-link` only when the review supports redistributing summaries. Set `termsCheckedAt` and `licencePolicy` to match the review.
4. Run `node --experimental-strip-types --test src/lib/config/sources.test.ts`. CI checks the review for new or re-reviewed feeds from 2026-12-24 onward. The reviewer evaluates the evidence.
