import { lookbackSentence } from "@/lib/lookback";

/**
 * The zero-article front page (D-29): one slate container that says what is
 * missing and where to look next. The lookback numbers come from
 * `lookbackSentence()` (config, never typed here) and the copy claims nothing
 * about source health or any failure reason (T-01-10, T-27-24).
 */
export function EmptyState() {
  return (
    <section
      aria-labelledby="empty-heading"
      className="mt-16 -mx-4 border-y border-rule bg-surface px-4 py-8 sm:mx-0 sm:rounded-control sm:border-x"
    >
      <h2 id="empty-heading" className="text-heading font-semibold text-ink">
        No stories in the lookback window
      </h2>
      <p className="mt-2 max-w-prose text-body text-ink">
        {lookbackSentence()} No source has published inside those windows, or none could be read. See which sources are
        healthy and when each last answered.
      </p>
      <p className="mt-4">
        <a
          href="/sources"
          className="inline-flex min-h-6 items-center rounded-control text-body font-semibold text-ink underline decoration-identity underline-offset-4 hover:decoration-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          See source status
        </a>
      </p>
    </section>
  );
}
