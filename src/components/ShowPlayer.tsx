"use client";
import Link from "next/link";
import {
  useEffect,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { isMovieId, type Movie } from "@/lib/movie-types";
import type { Episode } from "@/lib/web-series";
import {
  MOVIE_PROVIDERS,
  PLAY4U,
  type MoviePlayerEvent,
} from "@/lib/movie-providers";
import { useMoviePreferences } from "@/lib/movie-library";
import { useCaughtStreams, openEpisodeAudio } from "@/lib/native-movies";
import { MovieFrame } from "./MoviePlayer";
import { Shelf, ShelfItem } from "./Shelf";
import { TitleCard } from "./TitleCard";

const storageKey = "mr:web-series-history";
type HistoryItem = Pick<Movie, "id" | "title" | "poster"> &
  Pick<Episode, "season" | "number"> & { time: number; duration: number };
function readHistory(): HistoryItem[] {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return rows.filter(
      (r: HistoryItem) =>
        isMovieId(r?.id) &&
        typeof r.title === "string" &&
        typeof r.poster === "string" &&
        [r.season, r.number, r.time, r.duration].every(
          (n) => Number.isFinite(n) && n >= 0,
        ),
    );
  } catch {
    return [];
  }
}
const subscribe = () => () => {};
function useReady() {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
function label(e: Pick<Episode, "season" | "number">) {
  return `S${e.season} E${e.number}`;
}

export function ShowHistory() {
  const ready = useReady();
  const prefs = useMoviePreferences();
  if (!ready || !prefs.rememberProgress) return null;
  const rows = readHistory();
  if (!rows.length) return null;
  return (
    <Shelf title="Continue Watching">
      {rows.map((row) => (
        <ShelfItem key={row.id}>
          <TitleCard
            title={row.title}
            cover={row.poster}
            href={`/web-series/${row.id}`}
            direct
            meta={[label(row)]}
            progress={row.duration ? row.time / row.duration : undefined}
          />
        </ShelfItem>
      ))}
    </Shelf>
  );
}

type Props = { show: Movie; episodes: Episode[] };
export function ShowPlayer(props: Props) {
  const ready = useReady();
  const prefs = useMoviePreferences();
  if (!props.episodes.length) return <p>No released episodes yet.</p>;
  if (!ready) return null;
  return (
    <Episodes
      {...props}
      saved={
        prefs.rememberProgress
          ? readHistory().find((r) => r.id === props.show.id)
          : undefined
      }
    />
  );
}

function Episodes({ show, episodes, saved }: Props & { saved?: HistoryItem }) {
  const prefs = useMoviePreferences();
  const providers = MOVIE_PROVIDERS.filter(
    (p) =>
      ["vidlink", "cinesrc"].includes(p.id) &&
      !prefs.disabledProviders.includes(p.id),
  );
  if (show.id === "tt4574334") providers.unshift(PLAY4U);
  const [source, setSource] = useState(
    show.id === "tt4574334" ? PLAY4U.id : prefs.preferredProvider,
  );
  const provider =
    providers.find((p) => p.id === source) ??
    providers.find((p) => p.id === "vidlink") ??
    providers[0];
  const resume = episodes.find((e) => saved && label(e) === label(saved));
  const [season, setSeason] = useState((resume ?? episodes[0]).season);
  const [current, setCurrent] = useState<Episode>();
  const [startAt, setStartAt] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const next = current && episodes[episodes.indexOf(current) + 1];
  const latest = useRef(0);
  const position = useRef(0);
  const [native, setNative] = useState(false);
  const streams = useCaughtStreams(
    !!current && !native && provider !== PLAY4U,
    current && provider ? label(current) + provider.id : "",
  );
  // A master playlist carries all audio groups. A single rendition may omit them.
  const playbackId = (streams.find((s) => s.variants?.length) ?? streams[0])
    ?.playbackId;
  const onEvent = useCallback(
    ({ event, time, duration }: MoviePlayerEvent) => {
      if (time !== undefined) position.current = time;
      if (!current || !prefs.rememberProgress || event === "error") return;
      if (event !== "ended" && (!time || time < 1)) return;
      if (event === "timeupdate" && Date.now() - latest.current < 4000) return;
      latest.current = Date.now();
      const rows = readHistory().filter((r) => r.id !== show.id);
      const target = event === "ended" ? next : current;
      if (target)
        rows.unshift({
          id: show.id,
          title: show.title,
          poster: show.poster,
          season: target.season,
          number: target.number,
          time: event === "ended" ? 0 : (time ?? 0),
          duration: event === "ended" ? 0 : (duration ?? 0),
        });
      try {
        localStorage.setItem(storageKey, JSON.stringify(rows.slice(0, 50)));
      } catch {}
    },
    [current, next, prefs.rememberProgress, show],
  );
  useEffect(() => {
    if (!native) return;
    function returned(event: Event) {
      const { time, duration, ended } = (event as CustomEvent).detail;
      if (!Number.isFinite(time) || !Number.isFinite(duration)) return;
      onEvent({ event: ended ? "ended" : "pause", time, duration });
      setStartAt(ended ? 0 : time);
      if (ended) setCurrent(undefined);
      setNative(false);
    }
    window.addEventListener("mr:episode-return", returned);
    return () => window.removeEventListener("mr:episode-return", returned);
  }, [native, onEvent]);
  function play(e: Episode) {
    const row =
      prefs.rememberProgress &&
      readHistory().find((r) => r.id === show.id && label(r) === label(e));
    position.current = row ? row.time : 0;
    setStartAt(position.current);
    setSeason(e.season);
    setCurrent(e);
    latest.current = 0;
    requestAnimationFrame(() =>
      stage.current?.scrollIntoView({ block: "start" }),
    );
  }
  const playable = !!show.tmdbId && !!provider;
  return (
    <div className="space-y-5">
      <div ref={stage} className="scroll-mt-20 space-y-3">
        {!show.tmdbId ? (
          <p>Playback isn’t available for this title.</p>
        ) : !provider ? (
          <Link className="text-accent" href="/movies/providers">
            Enable VidLink or CineSrc in playback settings
          </Link>
        ) : current ? (
          <>
            <h2 className="t-title3">
              {label(current)} · {current.title}
            </h2>
            {!native && (
              <MovieFrame
                key={label(current) + provider.id}
                movie={show}
                provider={provider}
                options={{
                  ...prefs,
                  autoplay: provider !== PLAY4U,
                  startAt,
                  episode: current,
                }}
                timeout={prefs.timeout}
                command={null}
                unsandboxed={false}
                guardNavigation={false}
                onEvent={onEvent}
              />
            )}
            {provider === PLAY4U ? null : playbackId ? (
              <button
                className="btn btn-gray"
                onClick={() => {
                  if (openEpisodeAudio(playbackId, position.current))
                    setNative(true);
                }}
              >
                Audio · తెలుగు / English
              </button>
            ) : (
              <p className="t-footnote text-secondary">
                For Telugu or English, check Audio in the player settings. Dubs
                vary by episode and provider.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {providers.map((p) => (
                <button
                  key={p.id}
                  aria-pressed={provider === p}
                  className={`btn ${provider === p ? "btn-primary" : "btn-gray"}`}
                  onClick={() => {
                    setSource(p.id);
                    play(current);
                  }}
                >
                  {p.name}
                </button>
              ))}
              {next && (
                <button
                  className="btn btn-gray ml-auto"
                  onClick={() => play(next)}
                >
                  Next episode ›
                </button>
              )}
            </div>
          </>
        ) : (
          <button
            className="btn btn-primary"
            onClick={() => play(resume ?? episodes[0])}
          >
            {resume
              ? `Continue ${label(resume)}`
              : `Play ${label(episodes[0])}`}
          </button>
        )}
      </div>
      <div className="flex items-center justify-between">
        <h2 className="t-title2">Episodes</h2>
        <select
          aria-label="Season"
          className="btn btn-gray"
          value={season}
          onChange={(e) => setSeason(Number(e.target.value))}
        >
          {[...new Set(episodes.map((e) => e.season))].map((n) => (
            <option key={n} value={n}>
              Season {n}
            </option>
          ))}
        </select>
      </div>
      <div className="divide-y divide-hairline">
        {episodes
          .filter((e) => e.season === season)
          .map((e) => (
            <button
              key={e.number}
              disabled={!playable}
              aria-current={current === e ? "true" : undefined}
              className="flex w-full items-center gap-4 rounded-lg px-3 py-4 text-left hover:bg-white/5 aria-current:bg-white/10 aria-current:text-accent"
              onClick={() => play(e)}
            >
              <span className="t-footnote text-secondary tabular-nums">
                {e.number}
              </span>
              {e.title || `Episode ${e.number}`}
              {playable && (
                <span aria-hidden className="ml-auto text-xs">
                  ▶
                </span>
              )}
            </button>
          ))}
      </div>
    </div>
  );
}
