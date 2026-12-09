import type { NextConfig } from "next";
import { fixtureEditionEnabled, fixtureVariant } from "./src/lib/config/fixtureMode.ts";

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
};

export default nextConfig;
