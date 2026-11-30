import type { SourceView } from "../types.ts";

/**
 * Source-status semantics (SRC-14). This file owns how a source's health is
 * derived; Plan 23-05 adds the state machine here. Until a health store
 * answers, every source is `unknown` with no times.
 */
export function unknownSourceView(id: string): SourceView {
  return {
    id,
    status: "unknown",
    lastSuccessAt: null,
    lastNewItemAt: null,
    reason: null,
    nextTryAt: null,
  };
}
