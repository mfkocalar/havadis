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
      <VendorList noticeLines={noticeLines} generatedAt={generatedAt} cves={cves} health={enrichment.health} incomplete={cveIncomplete(cves, generatedAt)} />
    </main>
  );
}
