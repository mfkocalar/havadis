import {
  CVE_LINK_CLASSES,
  EPSS_CLASSES,
  EPSS_NOT_SCORED_CLASSES,
  EPSS_STRONG_CLASSES,
  EXPLOITED_TAG_CLASSES,
  SEVERITY_TAG_CLASSES,
  UNKNOWN_TOKEN_CLASSES,
} from "@/lib/cveChipStyles";
import type { CveSignals, SignalTag } from "@/lib/signalTags";

/**
 * CVE links and their signal tags in an `ArticleCard`'s meta strip and CVE
 * panel (ENR-14, D-18 to D-23). A Server Component: plain JSX text only (T-01-07), no raw-HTML
 * prop. Every `href` comes from `planSignalTags`, which takes it from
 * `planCveChips`/`nvdUrl` (T-03-11); a tag is never a link. Every word comes
 * from the fixed vocabulary in `signalTags.ts`. No tag carries a hue.
 */

function tagClasses(tag: SignalTag): string {
  switch (tag.shape) {
    case "filled":
      return EXPLOITED_TAG_CLASSES;
    case "outlined":
      return SEVERITY_TAG_CLASSES;
    case "dashed":
      return UNKNOWN_TOKEN_CLASSES;
    default:
      if (tag.strong) return EPSS_STRONG_CLASSES;
      return tag.kind === "not-scored" ? EPSS_NOT_SCORED_CLASSES : EPSS_CLASSES;
  }
}

export function SignalTagView({ tag }: { tag: SignalTag }) {
  return (
    <span
      data-signal-tag={tag.signal}
      data-signal-kind={tag.kind}
      title={tag.title === "" ? undefined : tag.title}
      className={tagClasses(tag)}
    >
      {tag.kind === "unknown" ? (
        <>
          <span aria-hidden="true">{tag.label}</span>
          <span className="sr-only">{tag.srText}</span>
        </>
      ) : (
        <>
          {tag.srText !== "" ? <span className="sr-only">{tag.srText}</span> : null}
          {tag.label}
          {tag.value !== null ? (
            <>
              {" "}
              <span className="font-mono">{tag.value}</span>
            </>
          ) : null}
        </>
      )}
    </span>
  );
}

export function CveSignalRun({ cve }: { cve: CveSignals }) {
  return (
    <>
      <a href={cve.href} target="_blank" rel="noopener noreferrer" className={CVE_LINK_CLASSES}>
        {cve.id}
      </a>
      {cve.tags.map((tag, i) => (
        <SignalTagView key={`${tag.signal}-${i}`} tag={tag} />
      ))}
    </>
  );
}
