import { ArticleTime } from "@/components/ArticleTime";
import { PageIntro } from "@/components/PageIntro";
import { Channels } from "@/components/Channels";
import { formatUtcDateTime } from "@/lib/formatUtcTime";
import { getSnapshot } from "@/lib/snapshot";
import { vendorOverview, vendors } from "@/lib/vendors";
import { VendorList } from "./VendorList";

export const metadata = {
  title: "Vendor Advisories",
  description: "Follow official security bulletins from selected vendors in this browser.",
};

export default async function Advisories() {
  const { bulletins, generatedAt, sources } = await getSnapshot();
  const options = vendorOverview(sources, bulletins);

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-3 pb-16 text-ink sm:px-6 md:pt-4">
      <Channels current="/advisories" />
      <div className="my-5">
        <PageIntro title="Vendor Advisories" updated={`Updated ${formatUtcDateTime(generatedAt)}`}>
          Official bulletins from {options.filter((o) => o.count > 0).length} vendors. Follow publishers here without changing your news feed.
          Check affected versions in the original notices.
        </PageIntro>
      </div>
      <VendorList vendors={options} rows={bulletins.map(({ vendorId, title, url, publishedAt }, index) => ({
        vendorId,
        content: (
          <li key={index} className="grid gap-1 border-b border-rule py-4 md:grid-cols-[12rem_1fr] md:gap-4">
            <div className="text-meta text-ink-muted">
              <p className="font-semibold text-ink">{vendors.find((v) => v.id === vendorId)?.name}</p>
              <ArticleTime iso={publishedAt} />
            </div>
            <div className="min-w-0 wrap-anywhere">
              <a href={url} target="_blank" rel="noopener noreferrer" className="text-body font-semibold underline-offset-4 hover:underline hover:decoration-identity">{title}</a>
            </div>
          </li>
        ),
      }))} />
    </main>
  );
}
