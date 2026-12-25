import "server-only";
import { cacheLife } from "next/cache";
import { CINEMETA, json, normalizeTitle } from "./movies";
import { isMovieId, type Movie } from "./movie-types";

export type Episode = {
  season: number;
  number: number;
  title: string;
};

export async function listShows(q = "", page = 1): Promise<Movie[]> {
  "use cache";
  cacheLife("minutes");
  if (isMovieId(q)) {
    const show = await getShow(q);
    return show ? [show.title] : [];
  }
  const filter = q
    ? `search=${encodeURIComponent(q)}`
    : `skip=${(page - 1) * 50}`;
  const data = await json(`${CINEMETA}/catalog/series/top/${filter}.json`);
  if (!Array.isArray(data.metas)) throw new Error("Invalid series catalog");
  return data.metas.flatMap((raw) => {
    const show = raw ? normalizeTitle(raw, "series") : null;
    return show?.title ? [show] : [];
  });
}

export async function getShow(id: string) {
  "use cache";
  cacheLife("hours");
  if (!isMovieId(id)) return null;
  const { meta } = await json(`${CINEMETA}/meta/series/${id}.json`);
  if (!meta || typeof meta !== "object") return null;
  const raw = meta as Record<string, unknown>;
  const title = normalizeTitle(raw, "series");
  if (!title || title.id !== id) return null;
  const episodes = new Map<string, Episode>();
  const now = Date.now();
  for (const video of Array.isArray(raw.videos) ? raw.videos : []) {
    const season = Number(video?.season),
      number = Number(video?.episode ?? video?.number);
    if (![season, number].every((n) => Number.isSafeInteger(n) && n > 0))
      continue;
    if (Date.parse(video.released || video.firstAired) > now) continue;
    episodes.set(`${season}:${number}`, {
      season,
      number,
      title: typeof video.name === "string" ? video.name : "",
    });
  }
  return {
    title,
    episodes: [...episodes.values()].sort(
      (a, b) => a.season - b.season || a.number - b.number,
    ),
  };
}
