import type { ReactNode } from "react";

export function PageIntro({ title, children, updated }: {
  title: string;
  children: ReactNode;
  updated?: string;
}) {
  return (
    <div className="lead-story relative overflow-hidden rounded-2xl bg-surface px-5 py-6 sm:p-8">
      <div className="relative max-w-prose xl:max-w-[66%]">
        <h1 className="text-display font-semibold text-balance text-ink">{title}</h1>
        <div className="mt-2 text-body leading-relaxed text-pretty text-ink-muted">{children}</div>
        {updated && <p className="mt-4 text-meta font-medium text-ink">{updated}</p>}
      </div>
    </div>
  );
}
