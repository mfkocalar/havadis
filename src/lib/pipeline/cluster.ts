import {
  CLUSTER_WINDOW_HOURS,
  MAX_CANDIDATES_PER_UNIT,
  MAX_CLUSTER_SIZE,
  TRUST_RANK,
} from "../config/clusterLexicon.ts";
import { SOURCES } from "../config/sources.ts";
import type { ClassifiedArticle, Importance, Story } from "../types.ts";
import { canonicalizeUrl } from "./canonicalizeUrl.ts";
import { isDistinctive, matches, toMatchSide } from "./clusterRules.ts";
import type { MatchSide } from "./clusterRules.ts";
import { articleId, storyId } from "./storyId.ts";

/**
 * Story clustering as one pure function (DUP-01, DUP-02, DUP-03, SRC-17).
 *
 * Exact copies (one canonical URL) are one unit. Units are walked in time
 * order and each is compared only with a cluster's ANCHOR, its earliest unit,
 * never with later members and never by union-find over fuzzy edges (D-02), so
 * a chain A~B, B~C leaves C alone. The lead is chosen after membership is
 * final and does not affect it. The story id is the hash of the earliest
 * member's canonical URL (D-07). No clock: time comes only from `now`, and no
 * tie ends on input position (a shuffled input gives the same output).
 */

export type CapHit = { id: string; n: number };
export type ClusterResult = { stories: Story[]; capHits: CapHit[]; comparisons: number };

// Registry lookups by unique source name; a name outside the registry is its own family and no rewriter (D-17).
const BY_NAME = new Map(SOURCES.map((s) => [s.name, s]));
const isRewriter = (source: string): boolean => BY_NAME.get(source)?.relation === "rewriter";
const familyOf = (source: string): string => BY_NAME.get(source)?.family ?? source;

const WINDOW_MS = CLUSTER_WINDOW_HOURS * 3_600_000;
const IMPORTANCE_RANK: Record<Importance, number> = { critical: 2, high: 1, normal: 0 };

type Copy = { a: ClassifiedArticle; canon: string; time: number };
type Unit = { canon: string; copies: Copy[]; anchor: Copy; side: MatchSide };
type Cluster = { id: string; order: number; units: Unit[]; anchor: Unit };

const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Ascending with +Infinity last; avoids Infinity - Infinity. */
const cmpTime = (a: number, b: number): number => (a === b ? 0 : a < b ? -1 : 1);
const rank = (a: ClassifiedArticle): number => TRUST_RANK[a.sourceType];

/** Earliest copy of a unit: time, then trust rank, then source name, then title, then raw url (never input position). */
function cmpAnchorCopy(x: Copy, y: Copy): number {
  return (
    cmpTime(x.time, y.time) ||
    rank(x.a) - rank(y.a) ||
    cmpStr(x.a.source, y.a.source) ||
    cmpStr(x.a.title, y.a.title) ||
    cmpStr(x.a.url, y.a.url)
  );
}

/** Member order for cves and ids: effective time, canonical URL, source, title. */
const cmpMember = (x: Copy, y: Copy): number =>
  cmpTime(x.time, y.time) || cmpStr(x.canon, y.canon) || cmpStr(x.a.source, y.a.source) || cmpStr(x.a.title, y.a.title);

/** Lead order (D-01): trust rank, effective time, canonical URL, source name. */
const cmpLead = (x: Copy, y: Copy): number =>
  rank(x.a) - rank(y.a) || cmpTime(x.time, y.time) || cmpStr(x.canon, y.canon) || cmpStr(x.a.source, y.a.source) || cmpStr(x.a.title, y.a.title);

function buildStory(c: Cluster): Story {
  const copies = c.units.flatMap((u) => u.copies);
  const ordered = [...copies].sort(cmpMember);
  // D-23: a rewriter never leads unless every copy is a rewriter.
  const eligible = copies.filter((x) => !isRewriter(x.a.source));
  const lead = [...(eligible.length > 0 ? eligible : copies)].sort(cmpLead)[0];
  const leadFirst = [lead, ...ordered.filter((x) => x !== lead)];

  const bySource = new Map<string, Copy>();
  for (const x of ordered) if (x.a.source !== lead.a.source && !bySource.has(x.a.source)) bySource.set(x.a.source, x);
  const members = [...bySource.values()]
    .sort((x, y) => rank(x.a) - rank(y.a) || cmpTime(x.time, y.time) || cmpStr(x.a.source, y.a.source))
    .map((x) => ({ source: x.a.source, url: x.a.url }));

  const families = new Set(copies.filter((x) => !isRewriter(x.a.source)).map((x) => familyOf(x.a.source)));

  let strongest = lead;
  for (const x of leadFirst) if (IMPORTANCE_RANK[x.a.importance] > IMPORTANCE_RANK[strongest.a.importance]) strongest = x;

  const id = c.id;
  const memberIds = [...new Set([id, ...leadFirst.flatMap((x) => [storyId(x.a.url), articleId(x.a.url)])])];

  return {
    ...lead.a,
    id,
    cves: [...new Set(leadFirst.flatMap((x) => x.a.cves))],
    importance: strongest.a.importance,
    importanceReason: strongest.a.importanceReason,
    members,
    independentPublishers: families.size,
    memberIds,
    why: null,
  };
}

export function clusterStories(articles: readonly ClassifiedArticle[], now: number): ClusterResult {
  // (a) units: exact copies by canonical URL
  const byCanon = new Map<string, Copy[]>();
  for (const a of articles) {
    const canon = canonicalizeUrl(a.url);
    const copy: Copy = { a, canon, time: toMatchSide(a, now).time };
    const list = byCanon.get(canon);
    if (list) list.push(copy);
    else byCanon.set(canon, [copy]);
  }
  const units: Unit[] = [...byCanon].map(([canon, copies]) => {
    const anchor = [...copies].sort(cmpAnchorCopy)[0];
    return { canon, copies, anchor, side: toMatchSide(anchor.a, now) };
  });

  // (b) order: anchor time (+Infinity last), then canonical URL
  units.sort((x, y) => cmpTime(x.side.time, y.side.time) || cmpStr(x.canon, y.canon));

  // (c) edition document frequency over unit anchors
  const df = new Map<string, number>();
  for (const u of units) for (const t of u.side.tokens) df.set(t, (df.get(t) ?? 0) + 1);

  // (d) walk
  const clusters: Cluster[] = [];
  const postings = new Map<string, Cluster[]>(); // creation order, ascending anchor time
  const capHits: CapHit[] = [];
  let comparisons = 0;

  const keysOf = (side: MatchSide): string[] => [
    ...side.cves.map((c) => `cve:${c}`),
    ...side.tokens.filter((t) => isDistinctive(t, df)).map((t) => `tok:${t}`),
  ];

  for (const unit of units) {
    const side = unit.side;
    const found = (): void => {
      const cluster: Cluster = { id: storyId(unit.anchor.a.url), order: clusters.length, units: [unit], anchor: unit };
      clusters.push(cluster);
      if (side.roundup || !Number.isFinite(side.time)) return;
      for (const k of new Set(keysOf(side))) {
        const list = postings.get(k);
        if (list) list.push(cluster);
        else postings.set(k, [cluster]);
      }
    };
    if (side.roundup || !Number.isFinite(side.time)) {
      found();
      continue;
    }

    const candidates = new Set<Cluster>();
    outer: for (const k of new Set(keysOf(side))) {
      const list = postings.get(k);
      if (!list) continue;
      for (let i = list.length - 1; i >= 0; i--) {
        if (side.time - list[i].anchor.side.time > WINDOW_MS) break; // older ones are older still
        candidates.add(list[i]);
        if (candidates.size >= MAX_CANDIDATES_PER_UNIT) break outer;
      }
    }

    const passing: { cluster: Cluster; kind: "cve" | "title"; score: number; order: number }[] = [];
    for (const cluster of candidates) {
      comparisons++;
      const m = matches(side, cluster.anchor.side, df);
      if (m) passing.push({ cluster, kind: m.kind, score: m.score, order: cluster.order });
    }
    passing.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === "cve" ? -1 : 1) || y.score - x.score || x.order - y.order);

    let joined = false;
    for (const p of passing) {
      if (p.cluster.units.length < MAX_CLUSTER_SIZE) {
        p.cluster.units.push(unit);
        joined = true;
        break;
      }
      capHits.push({ id: p.cluster.id, n: p.cluster.units.length });
    }
    if (!joined) found();
  }

  return { stories: clusters.map(buildStory), capHits, comparisons };
}
