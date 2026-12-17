export function Channels({ current }: { current: "/" | "/advisories" }) {
  return (
    <nav aria-label="Channels" className="flex gap-5 text-meta sm:gap-7 sm:text-body font-semibold text-ink-muted">
      {["/", "/advisories"].map((href) => (
        <a key={href} href={href} aria-current={current === href ? "page" : undefined}
          className="inline-flex min-h-11 items-center hover:text-ink aria-[current=page]:underline decoration-identity decoration-2 underline-offset-8 aria-[current=page]:text-ink">
          {href === "/" ? "Security News" : "Vendor Advisories"}
        </a>
      ))}
    </nav>
  );
}
