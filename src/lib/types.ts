/**
 * Shared contracts for the Havadis ingestion pipeline.
 *
 * These types are intentionally source-count-agnostic: Phase 1 wires exactly
 * one SourceConfig (Krebs on Security), but every shape here is designed so
 * Phase 2 can grow `SOURCES` to 13 entries without touching this file.
 */

/** The six source tiers from PROJECT.md's 13-source table. */
export type SourceTier =
  | "Government"
  | "Security Research"
  | "Enterprise Security"
  | "Threat Intelligence"
  | "Tech & General"
  | "Executive News";

/**
 * What kind of outlet a source is. Orthogonal to `SourceTier`: the tier is
 * the editorial grouping from PROJECT.md, the type is the publisher's role
 * (CISA is tier Government but type cert). Exactly one value per source
 * (Phase 5 D-01, D-02). `advisory` marks a vendor security advisory (PSIRT)
 * feed, which Phase 8 treats as a primary source and Phase 9 as a hard
 * external signal (Phase 7.1 D-01, D-05).
 */
export type SourceType = "news" | "research" | "vendor" | "cert" | "government" | "advisory";

/**
 * How often a source is polled (Phase 23 D-10, D-11): P0 is the fastest tier,
 * P3 the slowest. The default comes from the source type; a measured slow
 * posting cadence can demote it, never promote it.
 */
export type PollTier = "P0" | "P1" | "P2" | "P3";

/** The root element of a feed: RSS 2.0, Atom or RSS 1.0 (RDF). */
export type FeedProtocol = "rss" | "atom" | "rdf";

/** Both policies link to the publisher. Only snippet-and-link includes a summary. */
export type LicencePolicy = "snippet-and-link" | "title-and-link";

/**
 * Static configuration for one RSS/Atom source.
 *
 * Phase 23 SRC-09 maps onto the existing fields without renaming them:
 * category is `tier`, endpoint is `url` and language is `lang`.
 */
export type SourceConfig = {
  id: string;
  name: string;
  tier: SourceTier;
  /** Exactly one source type per source (Phase 5 D-01). */
  sourceType: SourceType;
  /** The organisation or person that publishes the feed, as it names itself. */
  publisher: string;
  /**
   * The publisher's own https site, authored here and never taken from feed
   * text, so the /sources link cannot carry a feed-supplied href.
   */
  homepage: string;
  /** The feed's root element, from a live probe. */
  protocol: FeedProtocol;
  /**
   * Lowercase ISO 3166-1 alpha-2 code (or "eu") of the jurisdiction a
   * government or CERT source speaks for; "global" for every other source.
   */
  region: string;
  /** How often the source is polled (D-11 default for its type, or demoted). */
  pollTier: PollTier;
  /** One line saying why the source holds its poll tier. */
  pollTierReason: string;
  /** False keeps the source in the registry but out of the ingest loop. */
  enabled: boolean;
  /**
   * Editorial weight, internal only (D-02): 1 for advisory, cert and
   * government sources, 2 for research and vendor, 3 for news.
   */
  priority: 1 | 2 | 3;
  /** Ranking multiplier, internal only (D-02); defaults to the tier's weight. */
  trustWeight: number;
  /** What may be republished; see `LicencePolicy`. */
  licencePolicy: LicencePolicy;
  /** Whether items may be shown on the front page at all. */
  redistribution: boolean;
  /** `YYYY-MM-DD` of the latest live probe of the feed. */
  verifiedAt: string;
  /** `YYYY-MM-DD` the source was first added to the registry. */
  addedAt: string;
  /**
   * Feed language. Only English sources are active (Phase 5 D-11); non-English
   * EU feeds stay out of config until SRC-05.
   */
  lang: "en";
  /**
   * Publisher-organisation slug (lowercase) that Phase 9 uses to count
   * independent source families for corroboration (SCO-05, D-04). When unsure,
   * keep families separate: over-splitting only under-counts corroboration.
   */
  family: string;
  /**
   * Phase 24 D-09: marks an outlet whose items are mostly re-reports of other
   * outlets' or vendors' disclosures, with little original reporting. Internal
   * only, never rendered; Phase 25 SRC-17 consumes it.
   */
  relation?: "rewriter";
  /**
   * `YYYY-MM-DD` of the Phase 24 D-04 robots and terms review of this feed.
   * Internal only, never rendered; required for every source added from
   * Phase 24 on.
   */
  termsCheckedAt?: string;
  url: string;
  /**
   * Per-source escape hatch, set only on live-probe evidence: admits one
   * extra content-type family (the header must contain the value) for a
   * feed whose server mislabels a valid RSS/Atom body. Omitting it (the
   * default) rejects such a response before the body is read. The XML parse
   * remains the authority, so a non-feed body is still invalid-feed. Krebs
   * uses "html"; Siemens ProductCERT (Phase 24 wave B, D-06) serves a valid
   * Atom feed as binary/octet-stream and will use "octet-stream".
   */
  allowContentType?: "html" | "octet-stream";
  /**
   * Positive-integer cap on how many articles this source may contribute
   * (Phase 5 D-07). Applied after the lookback window, keeping the newest.
   * Set only on feeds a live probe showed to flood (Phase 7.1 D-13).
   */
  maxItems?: number;
  /**
   * Raises this one source's body-size cap above `fetchSource.ts`'s shared
   * `MAX_BODY_BYTES`. A body over that default is too large for Next's Data
   * Cache, so the source is downloaded uncached on every crawl; set it only
   * on live-probe evidence that a high-value feed outgrew the default.
   */
  maxBodyBytes?: number;
  /**
   * A config-only include pattern for a mixed feed (Phase 7.1 D-14): articles
   * whose title does not match are dropped before the lookback and the cap.
   * It must start with `^`, must carry neither the `g` nor the `y` flag, and
   * is never built from feed text.
   */
  titleInclude?: RegExp;
  /**
   * A config-only deny pattern (Phase 24 D-07), used only where a deny-list
   * is the right shape (Risky Business "Sponsored:"): articles whose title
   * matches are dropped before the lookback and the cap. Same rules as
   * `titleInclude`: starts with `^`, carries neither the `g` nor the `y`
   * flag, never built from feed text. A title that matches both patterns is
   * dropped: the exclude wins.
   */
  titleExclude?: RegExp;
};

/** The common shape every feed item is normalized into. */
export type Article = {
  title: string;
  url: string;
  source: string;
  sourceTier: SourceTier;
  /**
   * Copied from the source config in `normalize` only, never derived from
   * feed text.
   */
  sourceType: SourceType;
  /** ISO 8601 published timestamp. */
  publishedAt: string;
  summary: string;
  /**
   * CVE IDs from the full feed text that are not subject CVEs: uppercase,
   * de-duplicated, first-appearance order, at most MENTIONED_CVE_CAP. Never
   * enriched, never a chip, never an importance input (ENR-09).
   */
  mentionedCves: string[];
};

/**
 * Discriminated result of a single source's fetch, the shape `fetchSource`
 * returns (`runIngest` consumes the richer `FetchOutcome` from `fetchFeed`).
 * Must never throw — every failure path resolves to the error variant instead of an uncaught rejection (see
 * CONTEXT.md D-03). `getFrontPage` now returns `SectionedFrontPageResult`
 * (Phase 3, 03-01) — this type stays the per-source result shape only.
 */
export type FrontPageResult =
  | { status: "ok"; articles: Article[] }
  | { status: "error"; reason: string };

/**
 * The 7 newspaper-style sections every article is classified into
 * (PROJECT.md's taxonomy, CLASSIFY-01/CLASSIFY-03). Declared here in D-12
 * display order for readability, but `SECTION_DISPLAY_ORDER` in
 * `config/sections.ts` — not this declaration order — is the runtime
 * authority for render order (D-05: evaluation order and display order are
 * two separate constants).
 */
export type Section =
  | "Vulnerabilities"
  | "Advisories"
  | "Ransomware"
  | "Breaches"
  | "Threat Intelligence"
  | "Tools/Techniques"
  | "Industry/Policy";

/**
 * An `Article` after classification. Derived, not a widening of `Article`
 * itself — `Article` stays exactly eight fields (the seventh, `sourceType`,
 * arrived in Phase 5, the eighth, `mentionedCves`, in Phase 23) because
 * `normalize`, `fetchSource` and `runIngest` all handle it and
 * `runIngest.test.ts` pins its key set to exactly those eight fields.
 */
/** How urgently a reader should see an article, strongest first. */
export type Importance = "critical" | "high" | "normal";

export type ClassifiedArticle = Article & {
  section: Section;
  /**
   * Urgency band and its one-sentence reason (null for normal). Placeholders
   * (normal, null) until `composeFrontPage` calls `assessStory` on the
   * clustered story; the reason is then `whyText(why)`.
   */
  importance: Importance;
  importanceReason: string | null;
  /** Stable, opaque story key for client-side read/flag state: the hash of the canonical URL of the story's earliest member (D-07). */
  id: string;
  /**
   * The SUBJECT CVEs: IDs found in this article's title and capped summary
   * (UI-03, D-13), uppercase, de-duplicated, kept in first-appearance order
   * with title IDs before summary IDs. Computed by `extractCves` in
   * `composeFrontPage`. The only list chips, enrichment, importance and feeds
   * read (ENR-09); `mentionedCves` is the secondary, unenriched list.
   */
  cves: string[];
};

/** One other outlet's copy of a story: its source name and the URL of that source's earliest copy (JSON-safe, D-08). */
export type StoryMember = { source: string; url: string };

/**
 * A clustered story (DUP-01, DUP-03, SRC-17): the lead article decorated with
 * the other outlets (`members`), the independent-publisher count and every id
 * an article of the story ever had (`memberIds`, story id first). JSON-safe by
 * contract (D-08): strings, numbers and arrays only.
 */
export type Story = ClassifiedArticle & {
  members: StoryMember[];
  independentPublishers: number;
  memberIds: string[];
  /** The "why it matters" sentence as structured parts from `assessStory`; null for a normal story. */
  why: WhyPart[] | null;
};

/** One non-empty section's ranked stories, in `SECTION_DISPLAY_ORDER` position. */
export type SectionGroup = { section: Section; articles: Story[] };

/** First observation, exploitation signals and material changes to the published record. */
export type ChangeType = "first" | "kev" | "ssvc-poc" | "ssvc-active" | "claim" | "correction" | "mitigation" | "withdrawn";

export type ChangeEvidence = {
  version: 1;
  vendors: string[];
  source: string;
  fields: string[];
  action?: string;
  guidance?: string;
  due?: string;
  critical?: boolean;
};

/**
 * One recorded change. `s` is a CVE id or a story id. `f` is the upstream fact that makes the
 * event unique: "" (first), the KEV dateAdded, "poc", "active", the claim speaker, or a revision digest. `at` is
 * the epoch ms the event was first recorded; it is not part of `id` (D-15).
 */
export type ChangeEvent = { id: string; t: ChangeType; s: string; f: string; at: number; evidence?: ChangeEvidence };

/** Whether change history could be read for this edition; `baselineAt` is the ISO time history began, null when unavailable (D-16, D-17). */
export type EditionHistory = { status: "ok" | "unavailable"; baselineAt: string | null; briefDays?: { day: string; n: number }[] };

/**
 * The discriminated result `getFrontPage` returns (Phase 3, 03-01). Must
 * never throw — same never-throws contract as `FrontPageResult` (CONTEXT.md
 * D-03). `articles` is always the flattening of `sections` in display
 * order, never computed independently (RESEARCH.md Open Question 1).
 *
 * `generatedAt` (ok variant only) is an ISO 8601 timestamp of when this
 * snapshot was composed, derived from the same single `now` the ranking used
 * (Phase 3 D-09, Phase 4 D-13). The error variant carries none and renders
 * no bar.
 */
export type SectionedFrontPageResult =
  | {
      status: "ok";
      /** The edition's stories (the lead article of each cluster), flattened from `sections`. */
      articles: Story[];
      /**
       * Older articles outside the edition for the /archive pages. Entries are stripped in `sourceWindows`:
       * `summary` is "" and `mentionedCves` is [], so CVEs found only in a summary are not recovered.
       */
      archive?: Article[];
      sections: SectionGroup[];
      generatedAt: string;
      /** The exploitation signals the bands were assessed from, for every subject CVE of the edition (D-03). */
      enrichment: EnrichmentSnapshot;
      /** Exploitation events recorded in the 72 h before `generatedAt` (D-21). */
      changes: ChangeEvent[];
      /** The change-history state of this edition (D-16, D-17). */
      history: EditionHistory;
      /** The CVE collector's own report: lag, skipped hours, window day counts and vendor counts (CVE-07, D-23). */
      cves: CveStatus;
      /**
       * One entry per enabled registry source: derived health only (never raw
       * upstream text), all `unknown` when no health store answered (SRC-14).
       */
      sources: SourceView[];
    }
  | { status: "error"; reason: string };

/** What `composeFrontPage` returns: the ok edition before the sources view is attached. */
export type ComposedFrontPage = Omit<Extract<SectionedFrontPageResult, { status: "ok" }>, "sources" | "cves">;

/** A source's derived health status (SRC-14). */
export type SourceStatus = "healthy" | "quiet" | "backing-off" | "degraded" | "unknown";

/** Coarse reason class of a failed fetch; never raw upstream text. */
export type ErrorReason =
  | "rate-limited"
  | "not-found"
  | "server-error"
  | "timeout"
  | "invalid-feed"
  | "other";

/** One source's public health view, as carried on the edition (SRC-14, SRC-15). */
export type SourceView = {
  id: string;
  status: SourceStatus;
  lastSuccessAt: string | null;
  lastNewItemAt: string | null;
  reason: ErrorReason | null;
  nextTryAt: string | null;
};

/**
 * One CISA KEV catalog entry, slimmed to what the UI and later phases need
 * (Phase 7). Both dates are `YYYY-MM-DD`; `due` is the empty string when the
 * catalog lists no due date. JSON-safe by contract (D-17): no Map, Set or Date.
 */
export type KevEntry = { added: string; due: string; ransomware: boolean; action?: string };

/**
 * The validated, slimmed KEV catalog the shared cache holds under
 * `havadis-kev-v1`. `entries` is keyed by anchored-validated CVE ID only.
 * `fetchedAt` is the ISO time the map was built, sampled inside the cached
 * callback (D-10).
 */
export type KevMap = {
  version: 1;
  fetchedAt: string;
  catalogVersion: string;
  entries: Record<string, KevEntry>;
};

/** The result of reading the KEV map: never throws, failure is `unavailable`. */
export type KevRead = { status: "ok"; map: KevMap } | { status: "unavailable" };

/**
 * One CVE's KEV standing. `not-listed` is constructed ONLY when a KEV map was
 * read (health `ok` or `stale`), never on a failed read: an outage must show
 * as `unavailable`, not as "not exploited" (ENR-03, D-09).
 */
export type KevState =
  | { state: "listed"; added: string; due: string; ransomware: boolean; action?: string }
  | { state: "not-listed" }
  | { state: "unavailable" };

/** One CVE's EPSS standing: a score, no published row yet, or the lookup failed. */
export type EpssState =
  | { state: "scored"; score: number; percentile: number; date: string }
  | { state: "no-row" }
  | { state: "unavailable" };

/** CISA's SSVC Exploitation decision point, exactly the three values CISA publishes. */
export type SsvcExploitation = "none" | "poc" | "active";

/**
 * One CVE's CISA SSVC standing (ENR-06, ENR-07). Four distinct states:
 * `assessed` carries CISA's three decision points; `not-assessed` means CISA
 * published no SSVC decision for the CVE; `skipped` means the CVE is KEV-listed
 * and was deliberately not looked up (D-05); `unavailable` means the lookup
 * failed, fell past the per-edition cap or returned an ambiguous record (D-06).
 * Neither `not-assessed` nor `unavailable` ever reads as `none` (ENR-07).
 */
export type SsvcState =
  | {
      state: "assessed";
      exploitation: SsvcExploitation;
      automatable: "yes" | "no";
      technicalImpact: "partial" | "total";
    }
  | { state: "not-assessed" }
  | { state: "skipped" }
  | { state: "unavailable" };

/** The only SSVC states ever stored in the shared cache: positively parsed answers, never failures. */
export type CacheableSsvcState = Extract<SsvcState, { state: "assessed" | "not-assessed" }>;

/**
 * One CVE's CVSS base score from its CVE record (D-19): scored by the CNA or
 * CISA-ADP, `unscored` when the record was read and carries no score, or
 * `unavailable` when the record was not read.
 */
export type CvssState =
  | { state: "scored"; score: number; source: "CNA" | "CISA-ADP"; version: "4.0" | "3.1" | "3.0" | "2.0" }
  | { state: "unscored" }
  | { state: "unavailable" };

/** The providers' standing for one CVE. */
export type CveEnrichment = { kev: KevState; epss: EpssState; ssvc: SsvcState; cvss: CvssState };

/** One run of the "why it matters" sentence: plain words, or a mono value token (a CVE id also carries `cve`). */
export type WhyRun = { text: string; mono?: true; cve?: string };

/** One part of the sentence; parts are joined with " · ". */
export type WhyPart = WhyRun[];

/** An attributed exploitation claim: who said it and whether the speaker is an authority (D-12, D-13). */
export type Claim = { speaker: string; authority: boolean };

/** A CVE-less incident kind (D-14). */
export type IncidentKind = "ransomware" | "breach" | "supply-chain";

/** How healthy each provider's data is, for the page notice (Plan 07-04). */
export type EnrichmentHealth = {
  kev: { status: "ok" | "stale" | "unavailable"; fetchedAt: string | null };
  epss: {
    status: "ok" | "partial" | "unavailable";
    requested: number;
    unavailable: number;
  };
  /** `requested` counts SSVC candidates (valid IDs minus KEV-skipped); not-assessed and skipped never count as unavailable. */
  ssvc: {
    status: "ok" | "partial" | "unavailable";
    requested: number;
    unavailable: number;
  };
};

/** The render-time join of the edition's CVEs with KEV, EPSS and SSVC. */
export type EnrichmentSnapshot = {
  byCve: Record<string, CveEnrichment>;
  health: EnrichmentHealth;
};

/**
 * What the CVE collector reports about itself (CVE-07, D-23). Carried by the edition; the rows
 * live in Upstash and reach the browser through the day routes. `skipped` holds ISO cuts of hourly
 * releases that were never read (a delay, not a loss); `missingDays` are window days before today
 * whose end-of-day release has not been read yet.
 */
export type CveStatus = {
  state: "ok" | "unavailable";
  windowDays: number;
  lastReadAt: string | null;
  okAt: string | null;
  /** Set only when the last run failed after a successful read. */
  failAt: string | null;
  skipped: string[];
  missingDays: string[];
  days: { day: string; n: number }[];
  counts24h: [string, number][];
  /** One key list per multi-vendor CVE. Null when overlap data is unavailable. */
  joint24h: string[][] | null;
  /** Every mapped vendor key with a row in the window and its count, so the selector renders on the server. */
  vendors: [string, number][];
  vendorCount: number;
};
