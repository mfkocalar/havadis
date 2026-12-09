import type { CveEnrichment, EnrichmentHealth } from "./types.ts";

/** RED stub: every function returns the empty answer so the matrix fails on its assertions. */
export type SignalName = "kev" | "ssvc" | "epss" | "cvss";
export type SignalKind = "exploited" | "poc" | "probability" | "not-scored" | "severity" | "unknown" | "none";
export type SignalShape = "filled" | "plain" | "outlined" | "dashed" | "none";
export type SignalTag = {
  signal: SignalName;
  kind: SignalKind;
  shape: SignalShape;
  label: string;
  value: string | null;
  text: string;
  srText: string;
  title: string;
  strong: boolean;
};
export type SignalContext = { renderYear: string; kevStaleFetchedAt: string | null };
export type CveSignals = { id: string; href: string; tags: SignalTag[] };

export function signalContext(_health: EnrichmentHealth, _generatedAt: string): SignalContext {
  return { renderYear: "", kevStaleFetchedAt: null };
}

export function signalCell(signal: SignalName, _entry: CveEnrichment | null, _ctx: SignalContext): SignalTag {
  return { signal, kind: "none", shape: "none", label: "", value: null, text: "", srText: "", title: "", strong: false };
}

export function cveTags(_entry: CveEnrichment | null, _ctx: SignalContext): SignalTag[] {
  return [];
}

export function planSignalTags(
  _cves: readonly string[],
  _byCve: Readonly<Record<string, CveEnrichment>> | undefined,
  _ctx: SignalContext
): { strongest: CveSignals | null; others: CveSignals[]; overflow: number } {
  return { strongest: null, others: [], overflow: 0 };
}
