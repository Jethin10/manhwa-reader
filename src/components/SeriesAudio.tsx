"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { PLAY4U } from "@/lib/movie-providers";

const languages = { te: "తెలుగు · Telugu", en: "English" };
type Language = keyof typeof languages;
const preference = "mr:series-audio";
type Tracks = Partial<Record<Language, number>>;

function preferred(): Language {
  try {
    return localStorage.getItem(preference) === "en" ? "en" : "te";
  } catch {
    return "te";
  }
}

export function SeriesAudio({
  frame,
  startAt,
  season,
  episode,
}: {
  frame: RefObject<HTMLIFrameElement | null>;
  startAt: number;
  season: number;
  episode: number;
}) {
  const [tracks, setTracks] = useState<Tracks>({});
  const [active, setActive] = useState(-1);
  const [notice, setNotice] = useState(
    "Start playback to check available audio.",
  );
  const requested = useRef(false);
  const send = useCallback(
    (command: string, fields: Record<string, number> = {}) => {
      frame.current?.contentWindow?.postMessage(
        { type: "PLAYER_COMMAND", command, ...fields },
        PLAY4U.origin,
      );
    },
    [frame],
  );
  useEffect(() => {
    let resumed = false;
    function receive(event: MessageEvent) {
      if (
        event.origin !== PLAY4U.origin ||
        event.source !== frame.current?.contentWindow
      )
        return;
      const message = event.data;
      if (message?.type !== "PLAYER_EVENT" || message.source !== "play4u")
        return;
      const data = message.data;
      if (
        data?.imdbId !== "tt4574334" ||
        Number(data.season) !== season ||
        Number(data.episode) !== episode
      )
        return;
      if (data.event === "ready" || data.event === "play") {
        send("getTracks");
        if (data.event === "play" && !resumed && startAt > 0) {
          resumed = true;
          send("seek", { time: startAt });
        }
      }
      if (data.event === "audiochange" && Number.isInteger(data.index)) {
        setActive(data.index);
      }
      if (data.event !== "tracks" || !Array.isArray(data.audio)) return;
      const available: Tracks = {};
      for (const track of data.audio) {
        if (!Number.isInteger(track?.index) || track.index < 0) continue;
        const code = String(track.lang).toLowerCase().split(/[-_]/)[0];
        const name = String(track.name);
        if (["te", "tel"].includes(code) || /telugu|తెలుగు/i.test(name))
          available.te = track.index;
        else if (["en", "eng"].includes(code) || /english/i.test(name))
          available.en = track.index;
        if (track.active) setActive(track.index);
      }
      setTracks(available);
      setNotice(
        available.te === undefined
          ? "This stream hasn’t reported a Telugu track. Check Audio inside the player."
          : "",
      );
      const index = available[preferred()];
      if (!requested.current && index !== undefined) {
        requested.current = true;
        send("setAudio", { index });
      }
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [frame, season, episode, startAt, send]);
  return (
    <div className="mt-3 space-y-2">
      <div
        role="group"
        aria-label="Spoken audio"
        className="flex flex-wrap items-center gap-2"
      >
        <span className="t-footnote text-secondary">Audio</span>
        {(["te", "en"] as const).map((lang) => {
          const index = tracks[lang];
          return (
            <button
              key={lang}
              disabled={index === undefined}
              aria-pressed={index === active}
              className={`btn disabled:opacity-50 ${index === active ? "btn-primary" : "btn-gray"}`}
              onClick={() => {
                if (index === undefined) return;
                try {
                  localStorage.setItem(preference, lang);
                } catch {}
                send("setAudio", { index });
              }}
            >
              {languages[lang]}
            </button>
          );
        })}
      </div>
      {notice && (
        <p role="status" className="t-footnote text-secondary">
          {notice}
        </p>
      )}
    </div>
  );
}
