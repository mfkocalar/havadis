import { test } from "node:test";
import assert from "node:assert/strict";
import { bestClaim, detectClaim, detectIncident, type Detected } from "./claims.ts";

/**
 * Hermetic tests for the claim and incident text rules (IMP-03, D-12 to D-16).
 * The speaker is always the registry publisher of the article that made the
 * claim (A9, T-26-20).
 */

test("tracer: a vendor's 'actively exploited' is an authority claim spoken by the registry publisher", () => {
  const claim = detectClaim({
    title: "Zero-click flaw in Exchange actively exploited",
    summary: "",
    source: "Microsoft Security Blog",
    sourceType: "vendor",
  });
  assert.deepEqual(claim, { speaker: "Microsoft", authority: true });
});

test("a news source making the same claim is a news claim spoken by its own publisher", () => {
  const claim = detectClaim({
    title: "Hackers exploited in the wild: Exchange flaw",
    summary: "",
    source: "Bleeping Computer",
    sourceType: "news",
  });
  assert.deepEqual(claim, { speaker: "Bleeping Computer", authority: false });
});

test("a trailing parenthesised acronym prints as the acronym; an unregistered source prints its name (A9)", () => {
  const text = { title: "Fortinet flaw exploited in attacks", summary: "" };
  assert.equal(detectClaim({ ...text, source: "CISA Alerts", sourceType: "cert" })?.speaker, "CISA");
  assert.equal(detectClaim({ ...text, source: "Unregistered Outlet", sourceType: "news" })?.speaker, "Unregistered Outlet");
});

test("the claim can sit in the summary, and text without a claim phrase gives none", () => {
  const base = { source: "SecurityWeek", sourceType: "news" } as const;
  assert.ok(detectClaim({ ...base, title: "Veeam flaw", summary: "It is being actively exploited." }));
  assert.equal(detectClaim({ ...base, title: "Veeam flaw", summary: "Patches are available." }), null);
});

const det = (source: string, claim: Detected["claim"], publishedAt: string): Detected => ({
  claim,
  incident: null,
  publishedAt,
  source,
});

test("bestClaim: authority before news, then earliest publishedAt, then source name", () => {
  const news = { speaker: "N", authority: false };
  const auth = { speaker: "A", authority: true };
  assert.equal(bestClaim([]), null);
  assert.equal(bestClaim([det("a", null, "2026-01-01T00:00:00Z")]), null);
  assert.deepEqual(bestClaim([det("a", news, "2026-01-01T00:00:00Z"), det("b", auth, "2026-01-02T00:00:00Z")]), auth);
  const early = { speaker: "E", authority: true };
  const late = { speaker: "L", authority: true };
  assert.deepEqual(bestClaim([det("a", late, "2026-01-02T00:00:00Z"), det("b", early, "2026-01-01T00:00:00Z")]), early);
  const x = { speaker: "X", authority: true };
  const y = { speaker: "Y", authority: true };
  assert.deepEqual(bestClaim([det("b", y, "2026-01-01T00:00:00Z"), det("a", x, "2026-01-01T00:00:00Z")]), x);
});

const news = (title: string, summary = "") => ({ title, summary, source: "SecurityWeek", sourceType: "news" as const });
const claimOf = (title: string, summary = "") => detectClaim(news(title, summary));

test("every claim phrase family is a claim (D-15)", () => {
  for (const phrase of [
    "actively exploited",
    "exploited in the wild",
    "in-the-wild exploitation",
    "in the wild exploitation",
    "under active exploitation",
    "exploited in attacks",
    "exploited as a zero-day",
    "zero-day exploited",
    "zero day exploited",
    "0-day exploited",
    "0day exploited",
  ]) {
    assert.ok(claimOf(`Acme gateway flaw ${phrase} says report`), phrase);
  }
});

test("zero-day wording matches with an ASCII hyphen, U+2010 and U+2011, each variant (IMP-03 encoding)", () => {
  for (const hyphen of ["-", "\u2010", "\u2011"]) {
    for (const word of [`zero${hyphen}day`, `0${hyphen}day`, `Zero${hyphen}Day`, "0day", "Zero Day", "ZERO DAY"]) {
      assert.ok(claimOf(`Acme gateway ${word} exploited`), JSON.stringify(word));
    }
    assert.ok(claimOf(`Acme flaw actively${hyphen}exploited`) === null, "only the documented phrases match");
  }
});

test("negation, hedges and hypotheticals never produce a claim (IMP-03, D-16)", () => {
  for (const title of [
    "Citrix patches NetScaler flaw, says there is no evidence of exploitation in the wild",
    "Veeam flaw has not been exploited in the wild",
    "Vendor says the bug is not actively exploited",
    "Vendor denies the flaw is actively exploited",
    "The flaw could be exploited in attacks",
    "The flaw can be exploited in the wild, researchers say",
    "The flaw may be actively exploited soon",
    "Possible zero-day under investigation",
    "Reports of possible in-the-wild exploitation",
    "Vendor won't confirm the flaw is exploited in attacks",
  ]) {
    assert.equal(claimOf(title), null, title);
  }
  assert.equal(claimOf("Veeam flaw", "Researchers found no sign that it is actively exploited."), null);
});

test("a negator in another clause, or beyond the window, does not cancel a claim (A7)", () => {
  assert.ok(claimOf("Not all users are affected. The flaw is actively exploited"));
  assert.ok(claimOf("Vendor confirms: no patch needed for old builds; flaw actively exploited"));
  const far = `Not a single customer was notified of the incident ${"x".repeat(10)} and the flaw is actively exploited`;
  assert.ok(claimOf(far), "a negator more than 40 characters before is out of window");
});

test("a title ending in a question mark never claims, even with a claim phrase in the summary", () => {
  assert.equal(claimOf("Is the OpenEMR flaw exploited in the wild?"), null);
  assert.equal(claimOf("Attackers exploit OpenEMR flaws?", "It is actively exploited."), null);
});

test("Zero Day Initiative is not zero-day wording, and a leading ZDI (0Day) tag is not a claim (D-15, Pitfall 2)", () => {
  assert.equal(claimOf("Trend Micro's Zero Day Initiative publishes details of three Veeam flaws"), null);
  assert.equal(claimOf("Zero-Day Initiative reports a patched bug"), null);
  const zdi = (title: string) =>
    detectClaim({ title, summary: "", source: "Zero Day Initiative Published Advisories", sourceType: "advisory" });
  assert.equal(zdi("ZDI-26-1069: (0Day) BusyBox ftpd Directory Traversal Vulnerability"), null);
  assert.equal(zdi("(0Day) Firebird SQL SRP Authentication Bypass Vulnerability"), null);
  assert.ok(zdi("ZDI-26-1070: Acme server zero-day exploited in the wild"), "a claim after the tag still counts");
});

test("roundup titles never claim and never raise an incident (D-16)", () => {
  for (const title of [
    "Weekly Recap: SSHole Exploited, APT Root RCE, Robot Takeovers",
    "In Other News: Exploited Veeam Bugs, AI-Assisted Linux Hacking",
    "CISA Adds Three Known Exploited Vulnerabilities to Catalog",
    "Patch Tuesday for December: three zero-days exploited in attacks",
    "Week in review: zero-day exploited in attacks, ransomware attack on hospital",
  ]) {
    assert.equal(claimOf(title), null, title);
    assert.equal(detectIncident({ title, summary: "" }), null, title);
  }
});

test("patch now, honeypots and hedged exploit wording promote nothing (D-15)", () => {
  for (const title of [
    "Patch now: Citrix NetScaler flaw needs immediate update",
    "TeamViewer urges customers to patch max severity RCE chain",
    "Patch immediately, vendor says",
    "ArtexPot honeypot exploits ARTEX AI flaws to hack back attackers",
    "An attacker needs to exploit this vulnerability to gain access",
  ]) {
    assert.equal(claimOf(title), null, title);
  }
});

test("a CERT or government emergency directive is an authority claim spoken by the registry publisher (D-15)", () => {
  const title = "CISA issues Emergency Directive 26-03 ordering agencies to mitigate Fortinet FortiOS flaw";
  assert.deepEqual(detectClaim({ title, summary: "", source: "CISA Alerts", sourceType: "cert" }), {
    speaker: "CISA",
    authority: true,
  });
  assert.deepEqual(detectClaim({ title, summary: "", source: "CERT-EU Security Advisories", sourceType: "cert" }), {
    speaker: "CERT-EU",
    authority: true,
  });
  assert.equal(detectClaim({ title, summary: "", source: "SecurityWeek", sourceType: "news" }), null, "news is not a directive");
  assert.equal(
    detectClaim({
      title: "Cisco Informational for Emergency Distrust of eMudhra Root Certificate Authorities",
      summary: "",
      source: "Cisco Security Advisories",
      sourceType: "advisory",
    }),
    null
  );
});

test("incidents: narrow ransomware, breach and supply-chain wording (A8)", () => {
  const incident = (title: string, summary = "") => detectIncident({ title, summary });
  assert.equal(incident("Ransomware attack halts operations at regional hospital network"), "ransomware");
  assert.equal(incident("Ransomware gang claims attack on Midwest school district"), "ransomware");
  assert.equal(incident("School district hit by ransomware"), "ransomware");
  assert.equal(incident("Woolworths discloses data breach affecting up to 14 million Australians"), "breach");
  assert.equal(incident("DoorDash breached by attackers using AI, user data accessed"), "breach");
  assert.equal(incident("Retailer confirms data leak"), "breach");
  assert.equal(incident("Trojanized npm package hits hundreds of projects in supply chain attack"), "supply-chain");
  assert.equal(incident("Vendor reveals supply-chain compromise"), "supply-chain");
  assert.equal(incident("UK Advances Targeted Ransomware Payment Ban"), null, "policy is not an incident");
  assert.equal(incident("Binance denies data breach after alleged ShinyHunters claims"), null);
  assert.equal(incident("Company says no data breach occurred"), null);
  assert.equal(incident("Could the airline have been breached?"), null);
  assert.equal(incident("Quarterly earnings", "A ransomware attack was a possible cause."), null);
  assert.equal(incident("Quarterly earnings", "The firm was hit by ransomware."), "ransomware");
});

test("empty and whitespace-only title and summary give no claim and no incident (IMP-03 empty)", () => {
  for (const [title, summary] of [["", ""], ["   ", "\n\t "], ["", "  "]]) {
    assert.equal(claimOf(title, summary), null);
    assert.equal(detectIncident({ title, summary }), null);
  }
});

test("a 20,000-character adversarial input runs both detectors in under 50 ms each (T-26-19)", () => {
  const inputs = [
    "not actively exploited zero day exploited in the wild no evidence of ransomware attack breached ".repeat(220),
    "zero-day".repeat(2500),
    "a ".repeat(10_000),
    "exploited in ".repeat(1600),
    "!".repeat(20_000),
    `[${"x".repeat(20)}] ${"in the wild exploitation ".repeat(800)}`,
  ];
  // Best of 3: a backtracking blow-up is slow on every run, while a busy parallel test run only slows one.
  const best = (run: () => void): number =>
    Math.min(
      ...[0, 1, 2].map(() => {
        const t = performance.now();
        run();
        return performance.now() - t;
      })
    );
  for (const text of inputs) {
    for (const article of [
      { title: text.slice(0, 20_000), summary: "" },
      { title: "T", summary: text.slice(0, 20_000) },
    ]) {
      assert.ok(best(() => detectClaim({ ...article, source: "SecurityWeek", sourceType: "news" })) < 50, "detectClaim under 50 ms");
      assert.ok(best(() => detectIncident(article)) < 50, "detectIncident under 50 ms");
    }
  }
});

test("user-approved rule (26-08): a news source claims when exploited/exploiting is a verb about a flaw, or an attacker exploits", () => {
  for (const title of [
    "Acme backup bugs exploited for credential theft",
    "Acme gateway flaw exploited to steal tokens",
    "Exploited Acme SSL-VPN flaw lets attackers bypass MFA",
    "Hackers now exploiting critical Acme flaws patched in August",
    "Hackers exploit Acme OpenSSH flaw to breach Linux systems",
    "Attackers move swiftly to exploit flaws in Acme, open-source tool",
    "Threat actors exploit Acme gateway",
    "CVE-2026-1234 now exploited, says report",
  ]) {
    assert.deepEqual(claimOf(title), { speaker: "SecurityWeek", authority: false }, title);
  }
});

test("user-approved rule (26-08): the same wording from a vendor, advisory or CERT source is not a claim", () => {
  const title = "Acme gateway flaw exploited to steal tokens";
  for (const sourceType of ["vendor", "advisory", "cert", "government"] as const) {
    assert.equal(detectClaim({ title, summary: "", source: "Cisco Security Advisories", sourceType }), null, sourceType);
  }
});

test("user-approved rule (26-08): the KEV catalog name, honeypots, gaps, exploit code, hedges and questions stay out", () => {
  for (const title of [
    "CISA adds Acme Backup flaw to its Known Exploited Vulnerabilities catalog",
    "Acme honeypot exploits flaws to hack back attackers",
    "Acme tool hacks back: honeypot exploited vulnerabilities in attacker kit",
    "The Detection Gap AI-driven Attackers Are Exploiting—And How to Close It",
    "Attackers are exploiting the detection gap in your SOC",
    "Proof-of-concept exploit for Acme flaw published",
    "New exploits for Acme flaws appear on forums",
    "Hackers could exploit flaws in Acme",
    "Hackers may be exploiting Acme flaws",
    "An attacker needs to exploit this vulnerability to gain access",
    "Acme flaw possibly exploited",
    "Are hackers exploiting Acme flaws?",
    "No evidence that hackers exploited the Acme flaw",
    "Vendor says Acme bugs were not exploited",
    "Weekly Recap: Hackers exploit Acme flaws, bugs exploited",
  ]) {
    assert.equal(claimOf(title), null, title);
  }
});

test("G-26-4: zero-day wording is a claim only when tied to exploitation, under attack, in the wild or a CVE id", () => {
  for (const title of [
    "Acme zero-day tied to CVE-2026-1234 patched",
    "Exploited zero-day hits Acme routers",
    "A zero-day in the wild hits Acme routers",
    "Zero-day in Cloud Foundry exploited",
    "Critical zero-day in Application Gateway under attack",
  ]) {
    assert.ok(claimOf(title), title);
  }
  for (const title of [
    "Zero-day attacks against Microsoft Exchange servers",
    "Acme zero-day in Chrome patched",
    "Acme zero-day vulnerability in Exchange patched",
    "Researchers describe a new zero-day in a popular browser",
    "Zero-day in Chrome",
    "Zero-day in modern networks",
  ]) {
    assert.equal(claimOf(title), null, title);
  }
});

test("G-26-4: marketing, explainer, webinar and no-tie zero-day titles stay normal for vendor and advisory sources", () => {
  // A null claim gives a normal band, because a CVE-less story with no claim reads no signal (assessStory).
  for (const sourceType of ["vendor", "advisory"] as const) {
    for (const title of [
      "Stop zero-days before they reach your endpoints",
      "Why zero-day exploits are rising",
      "Webinar: defending against zero-day attacks",
      "Zero-day vulnerabilities explained: a guide",
      "How to defend against zero-day vulnerabilities in your network",
      "Defending against zero-day attacks against your organization",
      "How zero-day attacks against organizations are changing",
      "Zero-day vulnerabilities in APIs: 5 ways to stay safe",
      "Zero-day flaws in cloud environments: a checklist",
      "Zero-day vulnerabilities in browsers: a guide",
      "Zero-day in modern networks",
      "Zero-day in Chrome",
    ]) {
      assert.equal(detectClaim({ title, summary: "", source: "Cisco Security Advisories", sourceType }), null, `${sourceType}: ${title}`);
    }
  }
});

test("G-26-4: a real CERT zero-day advisory stays an authority claim through its CVE list (corpus row zero-day-vendor)", () => {
  const advisory = {
    title: "2026-023: Critical Zero-Day Vulnerability in Microsoft Exchange Server",
    summary: "",
    source: "CERT-EU Security Advisories",
    sourceType: "cert" as const,
  };
  assert.deepEqual(detectClaim({ ...advisory, cves: ["CVE-2026-145693"] }), { speaker: "CERT-EU", authority: true });
  assert.equal(detectClaim(advisory), null, "the title alone has no tie");
});

test("G-26-5: no followed by patch, fix, update or workaround is not a negator; true negations still cancel", () => {
  for (const title of [
    "Microsoft warns of actively exploited zero-day with no patch",
    "Actively exploited flaw in Foo has no fix yet",
    "Foo flaw exploited in the wild, no workaround or updates yet",
    "No patch yet: Foo flaw actively exploited",
    "Actively exploited Foo flaw, no official patch yet",
    "Actively exploited Foo flaw has no vendor fix",
    "Actively exploited Foo flaw is no-patch so far",
  ]) {
    assert.ok(claimOf(title), title);
  }
  for (const title of [
    "Foo flaw is not actively exploited, no patch yet",
    "No evidence the Foo flaw is actively exploited; no patch yet",
  ]) {
    assert.equal(claimOf(title), null, title);
  }
});
