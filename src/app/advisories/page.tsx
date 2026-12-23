import { PageIntro } from "@/components/PageIntro";
import { Channels } from "@/components/Channels";
import { cveIncomplete, cveNoticeLines } from "@/lib/cve/notice";
import { formatUtcDateTime } from "@/lib/formatUtcTime";
import { getSnapshot } from "@/lib/snapshot";
import { VendorList } from "./VendorList";

export const metadata = {
  title: "Vendor Advisories",
  description: "Follow CVE records for selected vendors, with exploitation signals, in this browser.",
};

export default async function Advisories() {
  const { cves, generatedAt, enrichment } = await getSnapshot();
  const noticeLines = cveNoticeLines(cves, generatedAt, enrichment.health);
  const notices = (
    <ul className="space-y-1">
      {noticeLines.map((line) => <li key={line}>{line}</li>)}
    </ul>
  );
  const vendors = `${cves.vendorCount} ${cves.vendorCount === 1 ? "vendor" : "vendors"}`;

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-3 pb-16 text-ink sm:px-6 md:pt-4">
      <Channels current="/advisories" />
      <div className="my-5">
        <PageIntro
          title="Vendor Advisories"
          updated={cves.lastReadAt === null ? "CVE read time unavailable" : `Records observed up to ${formatUtcDateTime(cves.lastReadAt)}`}
        >
          {`CVE records for ${vendors}, read from the public CVE List as each hourly release appears. Follow the vendors you run. Check affected versions in the vendor's own notice.`}
        </PageIntro>
      </div>
      {noticeLines.length > 0 && (
        <section aria-label="Data status" className="mb-5 rounded-control bg-surface px-3 py-2 text-meta text-ink-muted">
          {noticeLines.length === 1 ? notices : (
            <details>
              <summary className="min-h-6 cursor-pointer font-semibold leading-6 text-ink">Some CVE data is missing or stale</summary>
              {notices}
            </details>
          )}
        </section>
      )}
      <VendorList generatedAt={generatedAt} cves={cves} health={enrichment.health} incomplete={cveIncomplete(cves, generatedAt)} />
    </main>
  );
}
