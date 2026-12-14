# Havadis roadmap

Last reviewed: 2026-12-14

Havadis is growing into a daily security triage product: what changed, why it matters, whether it relates to the technologies you use, and what your team should review next.

The public edition remains free and usable without an account. These are development priorities, not delivery dates or claims about features available today.

## Now — v2.1: Reliability & Trust

- Measure the age of the actual edition across the website and feeds; detect stale or missing data.
- Prioritize important CVEs within the enrichment budget and show missing coverage honestly.
- Improve release provenance, repository protections and browser security controls.
- Evaluate hosting against measured needs before deciding on a move.

Ready when freshness monitoring detects failures, priority lookups pass representative tests, and the release and security requirements are verified.

## Next — v2.2: Relevant Changes

- Keep Security News and Vendor Advisories as separate, independently usable channels.
- In Vendor Advisories, browse all supported vendors or select vendors used by your organization to see only their official security advisories. Selection is optional and browser-local initially; no account, SBOM or software-version inventory is required.
- Show unsupported vendors and unavailable sources explicitly. Vendor selection does not filter the news channel.
- Explain each match; distinguish a product match from confirmed version impact.
- Keep a minimal history of CVE and story changes, with evidence and timestamps.
- Show a daily brief of relevant new developments, including exploitation and remediation updates when supported by sources.
- Gather feedback on irrelevant results and missed important developments.

Ready when relevance is evaluated with practitioners and meaningful changes can be distinguished from repeated coverage. Missing source data must never look like reduced risk.

## Next — v2.3: Delivery & Pilot

- Deliver a daily brief through one channel selected with pilot teams.
- Offer important-change notifications with duplicate suppression, delivery monitoring and opt-out controls.
- Run a four-week pilot with five teams to measure relevance, time saved and continued use.

Notifications depend on reliable history and scheduling. Server-side subscriptions will be optional and require explicit setup; existing browser-only preferences will not be uploaded automatically.

## Later — v3.0: Team workflow, conditional on demand

- Shared technology profiles and triage decisions, with owners and notes.
- Link findings to an existing task system and record their outcome.
- Introduce paid team workspaces only after the pilot demonstrates recurring value and willingness to pay.

The public edition remains the entry point. Pricing and a managed-service-provider edition are hypotheses to validate, not announced offers.

## Not planned for these milestones

- A broad replacement for SIEM, vulnerability scanners or full threat intelligence platforms.
- Automatic remediation or claims that a product-name match proves exposure.
- Four messaging integrations at once, a mobile app or a PWA before demand is shown.
- AI-generated priority decisions, unsupported recommendations or news-volume-as-attack-frequency claims.
- A large historical search interface, threat graphs, enterprise SSO or self-hosted packaging before the core workflow is validated.
- More feeds solely to increase the source count.

## Help shape the roadmap

Open a [GitHub issue](https://github.com/mfkocalar/havadis/issues) describing your workflow, a missed or irrelevant story, or the channel your team uses. Explain the decision Havadis would help you make. Please do not include private asset inventories or credentials. Report security issues through [SECURITY.md](SECURITY.md).
