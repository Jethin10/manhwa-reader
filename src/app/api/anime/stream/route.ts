import {
  allowedStreamUrl,
  getEdges,
  getStreamPlaylist,
  rewritePlaylist,
  verifyStreamUrl,
} from "@/lib/anime-media";
import { relayEnabled, relayUrl } from "@/lib/relay";
import { BROWSER_UA } from "@/lib/source-http";

const RELAY_FOR = 60 * 60_000;
const relayHosts = new Map<string, number>();

const MAX_CACHE = 96 * 1024 * 1024,
  MAX_ITEM = 8 * 1024 * 1024;
const cache = new Map<
  string,
  { bytes: Uint8Array; type: string; at: number }
>();
let cacheSize = 0;
function keep(key: string, bytes: Uint8Array, type: string) {
  if (bytes.byteLength > MAX_ITEM || cache.has(key)) return;
  while (cacheSize + bytes.byteLength > MAX_CACHE && cache.size) {
    const first = cache.keys().next().value!;
    cacheSize -= cache.get(first)!.bytes.byteLength;
    cache.delete(first);
  }
  cache.set(key, { bytes, type, at: Date.now() });
  cacheSize += bytes.byteLength;
}
async function remember(
  body: ReadableStream<Uint8Array>,
  key: string,
  type: string,
) {
  const reader = body.getReader(),
    parts: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > MAX_ITEM) {
        await reader.cancel();
        return;
      }
      parts.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    keep(key, bytes, type);
  } catch {
    /* A cancelled transfer is not cached. */
  }
}
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  let url: URL;
  try {
    url = new URL(params.get("u") ?? "");
  } catch {
    return new Response("Invalid stream URL", { status: 400 });
  }
  const edge = params.get("edge") ?? "";
  if (!verifyStreamUrl(url, params.get("sig") ?? "", edge))
    return new Response("Stream not allowed", { status: 403 });
  const range = request.headers.get("Range");
  const hit = !range ? cache.get(url.href) : undefined;
  if (hit && Date.now() - hit.at < 120000) {
    cache.delete(url.href);
    cache.set(url.href, hit);
    return new Response(new Uint8Array(hit.bytes), {
      headers: {
        "Content-Type": hit.type,
        "Cache-Control": "private, max-age=120",
        "X-Stream-Cache": "HIT",
      },
    });
  }
  if (hit) {
    cacheSize -= hit.bytes.byteLength;
    cache.delete(url.href);
  }
  try {
    if (url.pathname.endsWith(".m3u8"))
      return new Response(
        rewritePlaylist(await getStreamPlaylist(url.href), url.href, edge),
        {
          headers: {
            "Content-Type": "application/vnd.apple.mpegurl",
            "Cache-Control": "private, max-age=15",
          },
        },
      );
    const fetchUpstream = (target: URL, viaRelay: boolean) =>
      fetch(
        viaRelay
          ? relayUrl(target.href, {
              referer: "https://zokoanime.video/",
              headers: { Origin: "https://zokoanime.video" },
              ttl: 300,
            })
          : target,
        {
          headers: viaRelay
            ? { ...(range ? { Range: range } : {}) }
            : {
                Origin: "https://zokoanime.video",
                Referer: "https://zokoanime.video/",
                "User-Agent": BROWSER_UA,
                ...(range ? { Range: range } : {}),
              },
          redirect: viaRelay ? "follow" : "error",
          signal: AbortSignal.any([
            request.signal,
            AbortSignal.timeout(viaRelay ? 25000 : 10000),
          ]),
        },
      );
    const tryTarget = async (target: URL) => {
      const preferRelay =
        relayEnabled() && (relayHosts.get(target.hostname) ?? 0) > Date.now();
      let res: Response;
      try {
        res = await fetchUpstream(target, preferRelay);
        if (
          !preferRelay &&
          relayEnabled() &&
          (res.status === 403 || res.status === 429 || res.status >= 500)
        ) {
          await res.body?.cancel().catch(() => {});
          res = await fetchUpstream(target, true);
          if (res.ok) relayHosts.set(target.hostname, Date.now() + RELAY_FOR);
        }
      } catch (err) {
        if (preferRelay || !relayEnabled() || request.signal.aborted) throw err;
        res = await fetchUpstream(target, true);
        if (res.ok) relayHosts.set(target.hostname, Date.now() + RELAY_FOR);
      }
      return res;
    };
    let upstream = await tryTarget(url);
    if (!upstream.ok && upstream.status !== 404 && upstream.status !== 410) {
      const edges = await getEdges().catch(() => []);
      const alt = edges
        .map((e) => {
          try {
            const mirror = new URL(url.href);
            mirror.host = new URL(e.base).host;
            return mirror.host !== url.host && allowedStreamUrl(mirror)
              ? mirror
              : null;
          } catch {
            return null;
          }
        })
        .find((m): m is URL => m !== null);
      if (alt) {
        await upstream.body?.cancel().catch(() => {});
        upstream = await tryTarget(alt);
      }
    }
    if (!upstream.ok || !upstream.body)
      return new Response("Playback host is unavailable", {
        status: upstream.status === 404 || upstream.status === 410 ? 404 : 502,
        headers: {
          "X-Upstream-Status": String(upstream.status),
          "X-Relay": relayEnabled() ? "1" : "0",
        },
      });
    const type =
      upstream.headers.get("Content-Type") ?? "application/octet-stream";
    if (/mpegurl/i.test(type) || url.pathname.endsWith(".m3u8")) {
      const text = await upstream.text();
      if (!text.startsWith("#EXTM3U"))
        return new Response("Invalid playlist", { status: 502 });
      return new Response(rewritePlaylist(text, url.href, edge), {
        headers: {
          "Content-Type": "application/vnd.apple.mpegurl",
          "Cache-Control": "private, max-age=15",
        },
      });
    }
    const headers = new Headers({
      "Content-Type": type,
      "Cache-Control": "private, max-age=120",
    });
    for (const key of ["Content-Length", "Content-Range", "Accept-Ranges"]) {
      const v = upstream.headers.get(key);
      if (v) headers.set(key, v);
    }
    if (!range && upstream.status === 200) {
      const [client, memory] = upstream.body.tee();
      void remember(memory, url.href, type);
      return new Response(client, { status: upstream.status, headers });
    }
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    return new Response("Playback connection interrupted", {
      status: 502,
      headers: {
        "X-Stream-Error":
          err instanceof Error ? err.message.slice(0, 120) : "unknown",
        "X-Relay": relayEnabled() ? "1" : "0",
      },
    });
  }
}
