import type { NextConfig } from "next";
import { fixtureEditionEnabled, fixtureVariant } from "./src/lib/config/fixtureMode.ts";
import { securityHeaders } from "./src/lib/config/securityHeaders.ts";

// A disallowed HAVADIS_FIXTURE_EDITION, or a HAVADIS_FIXTURE_VARIANT set without
// it (or with an unknown value), must fail `next build`, `next start` and
// `next dev` before anything compiles. The results are unused; the calls throw.
fixtureEditionEnabled();
fixtureVariant();

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentUpgrade: "security",
  },
  // Production builds only: next dev needs eval for React debugging.
  async headers() {
    return process.env.NODE_ENV === "production"
      ? [{ source: "/:path*", headers: securityHeaders() }]
      : [];
  },
};

export default nextConfig;
