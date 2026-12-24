"use client";

import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { readerActions, useReaderState } from "@/components/useReaderState";
import { CONTROL_FOCUS_CLASSES } from "@/lib/filterControlStyles";
import { isMarked } from "@/lib/readerState";

/**
 * A card's Flag and Read toggles: unboxed icons, ink-subtle at rest and ink on
 * row hover or focus; pressed is a filled shape (flag, check in a circle), so
 * state never rests on colour. Both are native buttons with `aria-pressed`;
 * the shared visible label is completed by `aria-describedby` pointing at the
 * card's own headline, so each button announces which story it acts on
 * without the feed title ever being passed into this client component.
 */

const BUTTON_CLASSES =
  "-my-1 inline-flex size-8 items-center justify-center rounded-control transition-colors duration-150 hover:text-ink group-hover/row:text-ink group-focus-within/row:text-ink";

export function ArticleActions({ ids, cves, titleId }: { ids: readonly string[]; cves: readonly string[]; titleId: string }) {
  const { read, flags, prefs } = useReaderState();
  const isRead = isMarked(read, ids);
  const isFlagged = isMarked(flags, ids);
  const [copy, setCopy] = useState<"idle" | "copied" | "failed">("idle");
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(resetTimer.current), []);

  // Native share sheet where the browser has one (mobile), else copy the link.
  // Title and link are read from the card's headline, so no feed text becomes a prop.
  async function share() {
    const link = document.getElementById(titleId)?.querySelector("a");
    if (!link) return;
    const data = { title: link.textContent ?? "", url: link.href };
    if (navigator.share) {
      try {
        await navigator.share(data);
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return; // the reader dismissed the sheet
        // any other failure (e.g. NotAllowedError) falls through to copying the link
      }
    }
    let result: "copied" | "failed" = "copied";
    try {
      await navigator.clipboard.writeText(data.url);
    } catch {
      result = "failed"; // no clipboard API (insecure context) or permission denied
    }
    setCopy(result);
    clearTimeout(resetTimer.current);
    resetTimer.current = setTimeout(() => setCopy("idle"), 1500);
  }
  const copyMessage = copy === "copied" ? "Link copied" : copy === "failed" ? "Copy failed" : "";

  return (
    <div className="flex shrink-0 items-center">
      <button
        type="button"
        aria-pressed={isFlagged}
        aria-describedby={titleId}
        aria-keyshortcuts={prefs.keyShortcuts ? "f" : undefined}
        data-action="flag"
        title={isFlagged ? "Remove flag" : "Flag for follow-up"}
        onClick={() => readerActions.toggleFlag(ids, cves)}
        className={clsx(
          BUTTON_CLASSES,
          CONTROL_FOCUS_CLASSES,
          isFlagged ? "text-ink" : "text-ink-subtle",
        )}
      >
        <span className="sr-only">Flag</span>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill={isFlagged ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
          <path d="M4.5 17.5V3.5m0 0h9.25l-2 3.5 2 3.5H4.5" />
        </svg>
      </button>
      <button
        type="button"
        aria-pressed={isRead}
        aria-describedby={titleId}
        aria-keyshortcuts={prefs.keyShortcuts ? "r" : undefined}
        data-action="read"
        title={isRead ? "Mark as unread" : "Mark as read"}
        onClick={() => readerActions.toggleRead(ids)}
        className={clsx(
          BUTTON_CLASSES,
          CONTROL_FOCUS_CLASSES,
          isRead ? "text-ink" : "text-ink-subtle",
        )}
      >
        <span className="sr-only">Read</span>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          {isRead && <circle cx="10" cy="10" r="8" fill="currentColor" stroke="none" />}
          <path d="M5.5 10.5l3 3 6-6.5" className={isRead ? "stroke-ground" : undefined} />
        </svg>
      </button>
      <button
        type="button"
        aria-describedby={titleId}
        data-action="share"
        title={copyMessage || "Share link"}
        onClick={share}
        className={clsx(BUTTON_CLASSES, CONTROL_FOCUS_CLASSES, copy === "idle" ? "text-ink-subtle" : "text-ink")}
      >
        <span className="sr-only">Share</span>
        <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          {copy === "copied" ? <path d="M5.5 10.5l3 3 6-6.5" /> : copy === "failed" ? <path d="M6 6l8 8M14 6l-8 8" /> : <path d="M10 12.5V3m0 0L6.5 6.5M10 3l3.5 3.5M5 10H4v7h12v-7h-1" />}
        </svg>
      </button>
      <span className="sr-only" aria-live="polite">{copyMessage}</span>
    </div>
  );
}
