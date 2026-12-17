# Cloudflare collector sizing, 17 December 2026

## Scope

The private, short-lived Cron probe in `benchmark.ts` runs the existing collector with one publisher at a time, an empty state and an in-memory write. It serializes the payload but skips R2 network I/O. It has no fetch handler. The START binding is the first allowed UTC minute in epoch milliseconds. Each later minute selects a different publisher, then the code stops after eight slots. A delayed schedule may miss initial slots. The five-minute rounding is for group selection only.

This sample checks if even a single cold feed can fit the [Workers Free CPU budget](https://developers.cloudflare.com/workers/platform/limits/). It cannot predict total CPU for a full batch or measure cache-hit frequency. Wall time includes network waits and is not billable CPU.

## Monthly model

Assumptions for 30 days, one Cron invocation per minute, one group read and conditional write per invocation, and one shared edition refresh every 15 minutes. Actual refreshes depend on traffic and regeneration. The separate health Worker, other applications, Vercel, Redis and taxes are excluded.

| Measure | Calculation | Monthly volume |
| --- | --- | ---: |
| Cron invocations | 60 × 24 × 30 | 43,200 |
| Nominal publisher checks | 6,144 × 30 | 184,320 |
| R2 writes | 1 × 43,200 | 43,200 |
| R2 reads | 43,200 + 5 × 96 × 30 | 57,600 |

Publisher fetches are subrequests. The CPU allowance in [Workers Paid](https://developers.cloudflare.com/workers/platform/pricing/) is 30 million ms and the request allowance is 10 million per month for a $5 monthly minimum. With no competing usage the CPU allowance covers an average of about 694 ms per minute tick. This is a budget threshold, not an observed average. The [R2 Standard free allocation](https://developers.cloudflare.com/r2/pricing/) covers 1 million writes, 10 million reads and 10 GB-month. Five rotating objects under the reader's 2 MiB limit would occupy at most 10 MiB without history. A durable archive needs separate sizing.

## Cloudflare measurements

Real Cron events from the MFK account, captured with Wrangler tail. Both workers.dev and preview URLs were disabled. R2 was not enabled on this account (API code 10042). The first five minute slots produced no observed event during propagation. The collector's single-source runs below used the same parser and redirect logic as the application.

| Publisher | CPU ms | Wall ms | Outcome |
| --- | ---: | ---: | --- |
| SentinelLabs | 47 | 151 | OK |
| Cloudflare Blog Security | 56 | 77 | OK |
| SANS ISC | 33 | 197 | OK |

All three runs completed. Each exceeded the published 10 ms Free CPU budget. The mean was 45.3 ms per observed single-feed run. Applying that mean to 184,320 publisher checks gives about 8.36 million CPU ms per month as an illustrative scenario only. The sample omits large feeds, failed requests, conditional responses and R2 I/O. Use a paid pilot for full-batch measurements before making a production commitment.

The temporary schedule was cleared and the temporary Worker was deleted. Removal was verified against the account's script list. No plan, R2 or live application changes were made.
