import clsx from "clsx";
import { nvdUrl } from "@/lib/cveChips";
import type { WhyRun } from "@/lib/types";

/** The outlet and why-sentence link classes, shared by the front page and /advisories. */
export const OUTLET_LINK =
  "inline-flex min-h-6 items-center text-ink-muted underline decoration-identity underline-offset-4 transition-colors duration-150 hover:decoration-ink motion-reduce:transition-none rounded-control focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink";

/**
 * One run of the "why it matters" sentence as plain JSX text (D-22, D-23). A
 * `cve` run is a link only when `nvdUrl` re-validates the id; otherwise, like
 * any other value token, it is mono text. The href never comes from a string
 * built here.
 */
export function WhyRunView({ run }: { run: WhyRun }) {
  const href = run.cve === undefined ? null : nvdUrl(run.cve);
  if (href !== null) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={clsx(OUTLET_LINK, "font-mono")}>
        {run.text}
      </a>
    );
  }
  return run.mono === true || run.cve !== undefined ? <span className="font-mono">{run.text}</span> : <>{run.text}</>;
}

/** The row's left importance edge. */
export const EDGE_CLASSES = {
  critical: "border-l-crit",
  high: "border-l-high",
  normal: "border-l-transparent",
} as const;
