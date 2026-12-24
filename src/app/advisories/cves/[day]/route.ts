import type { NextRequest } from "next/server";
import { dayResponse } from "@/lib/cve/dayRoute";

/**
 * One day of CVE rows as JSON (CVE-08, D-23). Dynamic on purpose: rows are not part of the ISR edition,
 * so the CDN caches each response by its Cache-Control and a request costs one Upstash read at most.
 * GET only, so Next answers 405 for every other method.
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, { params }: RouteContext<"/advisories/cves/[day]">) {
  const { day } = await params;
  return dayResponse({ day, search: request.nextUrl.search }, Date.now(), {});
}
