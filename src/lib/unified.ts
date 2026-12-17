import "server-only";
import { cacheLife } from "next/cache";
import { after } from "next/server";
import { cache } from "react";
import {
  getAllUploads,
  getSeries,
  providers,
  withTimeout,
  type Chapter,
} from "./catalog";
import {
  PROVIDERS,
  providerOf,
  qualityOf,
  sourceOf,
  type ProviderId,
} from "./sources";
import { chapterKey, sameTitle } from "./titles";
import {
  measureSources,
  type CopyQuality,
  type SourceQuality,
} from "./page-quality";
import { errorText } from "./format";

export type SourceSummary = {
  id: string;
  provider: ProviderId;
  name: string;
  chapters: number;
  latest: string | null;
  primary: boolean;
  /** Chapters this source supplies to the merged list. */
  used: number;
  error?: string;
  /** Measured from its images, compared with the other sources on the same chapters. */
  measured?: CopyQuality;
};

const latin = (t: string) => /^[\x20-\x7e]+$/.test(t);

class NoMatchError extends Error {}

/** The same title on every other source, found by title search and matched on normalized titles. */
export async function findMirrors(id: string): Promise<string[]> {
  // Shared by every server instance: finding a series on five sites takes seconds.
  "use cache: remote";
  const series = await getSeries(id);
  const seen = new Set<string>();
  const queries = [series.title, ...series.altTitles.filter(latin)]
    .map((q) => q.trim())
    .filter((q) => {
      const k = q.toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 3);
  // Every title variant is searched at once, and a slow source only loses its own match.
  const found = await Promise.allSettled(
    PROVIDERS.filter((p) => p.id !== providerOf(id)).map((p) =>
      withTimeout(
        Promise.any(
          queries.map(async (q) => {
            const page = await providers[p.id].browse({
              q,
              type: "all",
              limit: 12,
            });
            const hit = page.series.find((s) => sameTitle(s, series));
            if (!hit) throw new NoMatchError();
            return hit.id;
          }),
        ),
        // MangaKatana can take ~10 s from a cold server; still beats losing the source.
        12000,
        p.name,
      ),
    ),
  );
  // If any source timed out or errored (not a clean "no match"), retry soon instead of
  // caching a missing mirror for hours.
  const failed = found.some((r) => {
    if (r.status !== "rejected") return false;
    if (r.reason instanceof AggregateError) {
      return r.reason.errors.some((e) => !(e instanceof NoMatchError));
    }
    return !(r.reason instanceof NoMatchError);
  });
  if (failed) cacheLife({ stale: 30, revalidate: 60, expire: 120 });
  else cacheLife("hours");
  return found.flatMap((r) =>
    r.status === "fulfilled" && r.value ? [r.value] : [],
  );
}

const isEnglish = (c: Chapter) => !c.language || c.language === "en";

/**
 * Which copy of a chapter to open. Hosted pages beat links to official sites. Then the
 * sharpest copy as measured from its images (src/lib/page-quality.ts); sources not yet
 * measured fall back to their usual quality order, and a source whose pages failed goes last.
 * The series' own source breaks ties.
 */
function rank(c: Chapter, primary: string, measured: SourceQuality = {}) {
  const q = measured[providerOf(c.id)];
  const quality = !q ? qualityOf(c.id) * 10 : q.broken ? -100 : 100 + q.score;
  return (
    (c.externalUrl ? 0 : 1_000_000) +
    quality * 2 +
    (providerOf(c.id) === providerOf(primary) ? 1 : 0)
  );
}

/**
 * The chapters to compare sources on: two chapter numbers that several sources carry,
 * a little behind the newest (fresh releases are sometimes re-uploaded), each source's copy.
 */
function comparisonSamples(uploads: Chapter[]) {
  const byKey = new Map<string, Map<ProviderId, string>>();
  for (const u of uploads) {
    const key = chapterKey(u.number);
    if (!key || u.externalUrl) continue;
    const copies = byKey.get(key) ?? new Map<ProviderId, string>();
    if (!copies.has(providerOf(u.id))) copies.set(providerOf(u.id), u.id);
    byKey.set(key, copies);
  }
  const shared = [...byKey.entries()]
    .filter(([, copies]) => copies.size >= 2)
    .sort((a, b) => (parseFloat(b[0]) || 0) - (parseFloat(a[0]) || 0));
  const settled = shared.slice(shared.length > 6 ? 3 : 0);
  const picked = settled.slice(0, 2);
  // Every source that shares chapters gets measured: a source missing from those two (say
  // MangaDex with only a few chapters) adds one more chapter it shares with the others.
  const covered = new Set(picked.flatMap(([, copies]) => [...copies.keys()]));
  for (const [key, copies] of [...settled, ...shared]) {
    if (picked.length >= 4) break;
    if (picked.some(([k]) => k === key)) continue;
    if ([...copies.keys()].some((p) => !covered.has(p))) {
      picked.push([key, copies]);
      for (const p of copies.keys()) covered.add(p);
    }
  }
  return picked.flatMap(([, copies]) =>
    [...copies.entries()].map(([provider, chapterId]) => ({ provider, chapterId })),
  );
}

/** Measured source quality if it's ready quickly; otherwise it finishes in the background. */
async function sourceQuality(id: string, uploads: Chapter[]): Promise<SourceQuality> {
  const samples = comparisonSamples(uploads);
  if (!samples.length) return {};
  const job = measureSources(id, samples);
  const quick = await Promise.race([
    job.catch(() => ({}) as SourceQuality),
    new Promise<null>((r) => setTimeout(() => r(null), 1500)),
  ]);
  if (quick) return quick;
  // First visit to this series: rank by the usual order now, measured from the next visit.
  try {
    after(() => job.catch(() => {}));
  } catch {
    /* outside a request */
  }
  return {};
}

/**
 * One chapter list built from every source that carries the title. Each chapter comes from the
 * best-quality source that has it, and every other copy stays available as an alternate version.
 */
export const getMergedChapters = cache(async (id: string) => {
  // Start immediately and attach rejection handling before waiting on mirror searches.
  const primary = Promise.allSettled([
    // MangaDex returns uploads in pages of 500. Long-running series such as Blue Lock
    // can need several sequential requests, so a short page-load timeout silently drops
    // the primary source's complete chapter list.
    withTimeout(getAllUploads(id), 60000, sourceOf(id)),
  ]);
  const mirrors = await findMirrors(id).catch(() => [] as string[]);
  const ids = [id, ...mirrors];
  const [own, alternates] = await Promise.all([
    primary,
    Promise.allSettled(
      mirrors.map((x) => withTimeout(getAllUploads(x), 20000, sourceOf(x))),
    ),
  ]);
  const lists = [...own, ...alternates];
  const uploads: Chapter[] = [];
  const sources: SourceSummary[] = ids.map((x, i) => {
    const r = lists[i];
    const list = r.status === "fulfilled" ? r.value.filter(isEnglish) : [];
    for (const c of list) uploads.push({ ...c, source: sourceOf(x) });
    const numbers = list
      .map((c) => parseFloat(c.number ?? ""))
      .filter(Number.isFinite);
    return {
      id: x,
      provider: providerOf(x),
      name: sourceOf(x),
      chapters: new Set(list.map((c) => chapterKey(c.number) ?? c.id)).size,
      latest: numbers.length ? String(Math.max(...numbers)) : null,
      primary: x === id,
      used: 0,
      error:
        r.status === "rejected"
          ? errorText(r.reason, "Unavailable")
          : undefined,
    };
  });
  if (lists[0].status === "rejected" && !uploads.length) throw lists[0].reason;

  const measured = await sourceQuality(id, uploads);
  for (const s of sources) s.measured = measured[s.provider];
  const best = new Map<string, Chapter>();
  for (const c of uploads) {
    // Unnumbered extras only make sense within their own source.
    const key =
      chapterKey(c.number) ??
      (providerOf(c.id) === providerOf(id) ? c.id : null);
    if (!key) continue;
    const prev = best.get(key);
    if (!prev || rank(c, id, measured) > rank(prev, id, measured))
      best.set(key, c);
  }
  const chapters = [...best.values()].sort(
    (a, b) =>
      (parseFloat(b.number ?? "") || -1) - (parseFloat(a.number ?? "") || -1),
  );
  for (const c of chapters) {
    const s = sources.find((x) => x.provider === providerOf(c.id));
    if (s) s.used++;
  }
  return {
    chapters,
    uploads,
    measured,
    sources: sources.sort((a, b) => b.chapters - a.chapters),
  };
});

/** Every readable copy of one chapter number, best first. */
export function versionsOf(
  uploads: Chapter[],
  number: string | null,
  primary: string,
  measured: SourceQuality = {},
) {
  const key = chapterKey(number);
  if (!key) return [];
  return uploads
    .filter((u) => !u.externalUrl && isEnglish(u) && chapterKey(u.number) === key)
    .sort((a, b) => rank(b, primary, measured) - rank(a, primary, measured));
}
