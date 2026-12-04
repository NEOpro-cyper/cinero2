/**
 * Per-responseType adapters.
 *
 * Each adapter takes the raw parsed JSON returned by a server and converts
 * it to a NormalizedStream that the rest of the P-Stream player can consume.
 *
 * Adapters are intentionally defensive: they probe multiple known shapes
 * for each responseType and fall back to a deep-scan for any URL-like
 * field if the documented shape isn't found. This keeps the player working
 * even when an upstream API changes its response format slightly.
 */

import type {
  NormalizedCaption,
  NormalizedFileQuality,
  NormalizedStream,
} from "./types";

/* ------------------------------------------------------------------ */
/*  helpers                                                            */
/* ------------------------------------------------------------------ */

const HLS_EXT_RE = /\.m3u8(\?|$)/i;
const MP4_EXT_RE = /\.mp4(\?|$)/i;

function isString(v: unknown): v is string {
  return typeof v === "string" && v.length > 0;
}

function looksLikeUrl(v: unknown): v is string {
  if (!isString(v)) return false;
  return /^https?:\/\//i.test(v);
}

function isHlsUrl(url: string): boolean {
  return HLS_EXT_RE.test(url) || /m3u8/i.test(url);
}

function isMp4Url(url: string): boolean {
  return MP4_EXT_RE.test(url) || /mp4/i.test(url);
}

/** Normalize "1080p", "1080", "FHD", "Full HD", etc. → "1080" */
function normalizeQuality(input: unknown): string {
  if (typeof input !== "string" && typeof input !== "number") return "unknown";
  const s = String(input).toLowerCase().trim();
  if (!s) return "unknown";
  if (/4k|2160|uhd/.test(s)) return "4k";
  if (/1080|fhd|full\s*hd/.test(s)) return "1080";
  if (/720|hd\b|hdready/.test(s)) return "720";
  if (/480|sd|vga/.test(s)) return "480";
  if (/360|nhd|low/.test(s)) return "360";
  return "unknown";
}

/**
 * Numeric rank for a quality label — higher is better.
 * Used for sorting streams by quality (descending) so we pick the
 * best available. String comparison doesn't work because "1080" <
 * "720" lexicographically.
 */
function qualityRank(input: unknown): number {
  const q = normalizeQuality(input);
  switch (q) {
    case "4k":
      return 5;
    case "1080":
      return 4;
    case "720":
      return 3;
    case "480":
      return 2;
    case "360":
      return 1;
    default:
      return 0;
  }
}

/** Pick a single best URL from an object by walking common keys. */
function findFirstUrl(obj: any): string | undefined {
  if (!obj || typeof obj !== "object") return undefined;
  const keys = [
    "url",
    "streamUrl",
    "stream_url",
    "link",
    "src",
    "file",
    "playlist",
    "playbackUrl",
    "manifest",
  ];
  for (const k of keys) {
    if (looksLikeUrl(obj[k])) return obj[k] as string;
  }
  return undefined;
}

/** Deep-walk an object looking for the first HLS or MP4 URL string. */
function deepFindStreamUrl(obj: any, depth = 0): string | undefined {
  if (depth > 6) return undefined;
  if (!obj) return undefined;
  if (looksLikeUrl(obj)) {
    if (isHlsUrl(obj) || isMp4Url(obj)) return obj;
    return undefined;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const hit = deepFindStreamUrl(item, depth + 1);
      if (hit) return hit;
    }
    return undefined;
  }
  if (typeof obj === "object") {
    const direct = findFirstUrl(obj);
    if (direct && (isHlsUrl(direct) || isMp4Url(direct))) return direct;
    for (const k of Object.keys(obj)) {
      const hit = deepFindStreamUrl(obj[k], depth + 1);
      if (hit) return hit;
    }
  }
  return undefined;
}

/** Walk an object/array and harvest every {url, quality, headers, language, type} blob. */
interface RawSource {
  url?: string;
  quality?: string;
  language?: string;
  type?: string;
  headers?: Record<string, string>;
  name?: string;
  label?: string;
}
function collectRawSources(
  obj: any,
  out: RawSource[] = [],
  depth = 0,
): RawSource[] {
  if (depth > 8 || !obj) return out;
  if (Array.isArray(obj)) {
    for (const item of obj) collectRawSources(item, out, depth + 1);
    return out;
  }
  if (typeof obj === "object") {
    const url = findFirstUrl(obj);
    if (url) {
      out.push({
        url,
        quality: obj.quality ?? obj.resolution ?? obj.height,
        language: obj.language ?? obj.lang,
        type: obj.type ?? obj.mimeType ?? obj.mime,
        headers:
          obj.headers && typeof obj.headers === "object"
            ? obj.headers
            : undefined,
        name: obj.name ?? obj.label ?? obj.title,
        label: obj.label ?? obj.name ?? obj.title,
      });
    }
    for (const k of Object.keys(obj)) {
      // avoid recursing into primitives / huge strings
      if (typeof obj[k] === "object") collectRawSources(obj[k], out, depth + 1);
    }
  }
  return out;
}

function collectRawCaptions(
  obj: any,
  out: NormalizedCaption[] = [],
  depth = 0,
): NormalizedCaption[] {
  if (depth > 8 || !obj) return out;
  if (Array.isArray(obj)) {
    for (const item of obj) collectRawCaptions(item, out, depth + 1);
    return out;
  }
  if (typeof obj === "object") {
    const url = looksLikeUrl(obj.url)
      ? obj.url
      : looksLikeUrl(obj.src)
        ? obj.src
        : looksLikeUrl(obj.link)
          ? obj.link
          : undefined;
    if (url && /\.(vtt|srt|ass|ssa|sub)(\?|$)/i.test(url)) {
      out.push({
        id: `cap-${out.length}-${(obj.language ?? obj.lang ?? "und") as string}`,
        language: String(obj.language ?? obj.lang ?? "und"),
        url,
        type: obj.type,
        display: obj.label ?? obj.name ?? obj.language,
      });
    } else if (
      url &&
      /subtitle|caption|sub/i.test(JSON.stringify(obj).slice(0, 200))
    ) {
      out.push({
        id: `cap-${out.length}-${(obj.language ?? obj.lang ?? "und") as string}`,
        language: String(obj.language ?? obj.lang ?? "und"),
        url,
        type: obj.type,
        display: obj.label ?? obj.name ?? obj.language,
      });
    }
    for (const k of Object.keys(obj)) {
      if (typeof obj[k] === "object")
        collectRawCaptions(obj[k], out, depth + 1);
    }
  }
  return out;
}

function hlsFromUrl(
  url: string,
  opts: {
    headers?: Record<string, string>;
    captions?: NormalizedCaption[];
    label?: string;
  } = {},
): NormalizedStream {
  return {
    type: "hls",
    url,
    headers: opts.headers,
    preferredHeaders: opts.headers,
    captions: opts.captions ?? [],
    label: opts.label,
  };
}

function fileFromQualities(
  qs: NormalizedFileQuality[],
  opts: {
    headers?: Record<string, string>;
    captions?: NormalizedCaption[];
    label?: string;
  } = {},
): NormalizedStream {
  return {
    type: "file",
    qualities: qs,
    headers: opts.headers,
    preferredHeaders: opts.headers,
    captions: opts.captions ?? [],
    label: opts.label,
  };
}

/** Build a NormalizedStream from a flat list of RawSources (multi-quality aware). */
function fromRawSources(
  raw: RawSource[],
  captions: NormalizedCaption[],
): NormalizedStream | undefined {
  if (raw.length === 0) return undefined;

  // Group by stream type (HLS vs MP4). Prefer HLS if any HLS exists.
  const hlsSources = raw.filter((r) => r.url && isHlsUrl(r.url));
  const mp4Sources = raw.filter((r) => r.url && isMp4Url(r.url));
  const otherSources = raw.filter(
    (r) => r.url && !isHlsUrl(r.url) && !isMp4Url(r.url),
  );

  if (hlsSources.length > 0) {
    // Pick the highest-quality HLS variant.
    // Use qualityRank (numeric) — string localeCompare is broken for
    // numeric qualities ("1080" < "720" lexicographically).
    const sorted = [...hlsSources].sort(
      (a, b) => qualityRank(b.quality) - qualityRank(a.quality),
    );
    const best = sorted[0];
    return hlsFromUrl(best.url!, {
      headers: best.headers,
      captions,
      label: best.label ?? best.name,
    });
  }

  if (mp4Sources.length > 0) {
    const qs: NormalizedFileQuality[] = mp4Sources.map((r) => ({
      quality: normalizeQuality(r.quality),
      url: r.url!,
      type: "mp4" as const,
    }));
    // Dedup by quality, keeping the first.
    const seen = new Set<string>();
    const deduped = qs.filter((q) => {
      if (seen.has(q.quality)) return false;
      seen.add(q.quality);
      return true;
    });
    return fileFromQualities(deduped, { captions });
  }

  // Unknown stream types — treat as HLS if URL looks like a manifest, else bail.
  if (otherSources.length > 0 && otherSources[0].url) {
    return hlsFromUrl(otherSources[0].url, { captions });
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/*  per-responseType adapters                                         */
/* ------------------------------------------------------------------ */

/**
 * `opstream` — OpStream API v2 (Armor)
 * Response shape (probed):
 *   {
 *     success: true,
 *     type: "movie"|"tv",
 *     tmdbId, title, server, kind: "hls",
 *     streamUrl: "https://...",
 *     captions: [{ url, label }],
 *     availableServers: [...]
 *   }
 */
function adaptOpstream(json: any): NormalizedStream | undefined {
  if (!json || json.success === false) return undefined;
  const url = looksLikeUrl(json.streamUrl) ? json.streamUrl : undefined;
  if (!url) return undefined;
  const captions: NormalizedCaption[] = Array.isArray(json.captions)
    ? json.captions
        .map((c: any, i: number) => ({
          id: `opstream-cap-${i}`,
          language: String(c.label ?? c.language ?? "und"),
          url: c.url,
          display: c.label,
        }))
        .filter((c: NormalizedCaption) => looksLikeUrl(c.url))
    : [];
  return hlsFromUrl(url, { captions, label: json.title });
}

/**
 * `bingr` — Bingr Proxy API (Kuro)
 * Response shape (probed):
 *   {
 *     type, tmdbId, title, year, poster,
 *     servers: [{
 *       no, id, name, status, httpStatus,
 *       sources: [{
 *         url, quality, language, type:"application/x-mpegurl",
 *         label, name, headers:{Referer:...}
 *       }, ...],
 *       subtitles: [{ url, label, lang }]
 *     }, ...]
 *   }
 */
function adaptBingr(json: any): NormalizedStream | undefined {
  if (!json || !Array.isArray(json.servers)) return undefined;
  const raw: RawSource[] = [];
  const captions: NormalizedCaption[] = [];
  for (const server of json.servers) {
    if (server && Array.isArray(server.sources)) {
      for (const s of server.sources) {
        if (!looksLikeUrl(s?.url)) continue;
        raw.push({
          url: s.url,
          quality: s.quality,
          language: s.language,
          type: s.type,
          headers:
            s.headers && typeof s.headers === "object" ? s.headers : undefined,
          name: s.name ?? s.label,
          label: s.label ?? s.name,
        });
      }
    }
    if (server && Array.isArray(server.subtitles)) {
      for (const sub of server.subtitles) {
        if (!looksLikeUrl(sub?.url)) continue;
        captions.push({
          id: `bingr-cap-${captions.length}`,
          language: String(sub.lang ?? sub.label ?? sub.language ?? "und"),
          url: sub.url,
          display: sub.label ?? sub.language,
        });
      }
    }
  }
  return fromRawSources(raw, captions);
}

/**
 * `aether_tiki` — Aether API server=4 (Tiki)
 * Response shape (probed):
 *   {
 *     ok: true, server: 4, serverName, source,
 *     data: {
 *       success, title, type, tmdb_id, season, episode,
 *       streams: [{ name, url, type:"hls" }]
 *     }
 *   }
 */
function adaptAetherTiki(json: any): NormalizedStream | undefined {
  const data = json?.data ?? json;
  if (!data) return undefined;
  const streams = Array.isArray(data.streams) ? data.streams : [];
  if (streams.length === 0) return undefined;
  const raw: RawSource[] = streams
    .filter((s: any) => looksLikeUrl(s?.url))
    .map((s: any) => ({
      url: s.url,
      quality: s.quality,
      type: s.type,
      name: s.name,
      label: s.name,
    }));
  return fromRawSources(raw, []);
}

/**
 * `aether_meridian` — Aether API server=2 (Meridian)
 * Response shape (probed):
 *   {
 *     ok: true, server: 2, serverName:"meridian", source,
 *     data: {
 *       title,
 *       url: "https://...",  // HLS m3u8 (already proxied)
 *       subtitles: [{ language, url, type:"vtt" }]
 *     }
 *   }
 */
function adaptAetherMeridian(json: any): NormalizedStream | undefined {
  const data = json?.data ?? json;
  if (!data) return undefined;
  const url = looksLikeUrl(data.url) ? data.url : findFirstUrl(data);
  if (!url) return undefined;
  const captions: NormalizedCaption[] = Array.isArray(data.subtitles)
    ? data.subtitles
        .filter((s: any) => looksLikeUrl(s?.url))
        .map((s: any, i: number) => ({
          id: `meridian-cap-${i}`,
          language: String(s.language ?? "und"),
          url: s.url,
          type: s.type,
          display: s.language,
        }))
    : [];
  return hlsFromUrl(url, { captions, label: data.title });
}

/**
 * `vidnest` — Vidnest API (Nest)
 * Probed response was an error: {"error":"Upstream error","status":402,...}
 * Best-guess success shape (based on similar APIs):
 *   {
 *     sources: [{ url, quality, type:"mp4"|"hls", label }],
 *     // OR
 *     streams: [{ url, name, type:"hls" }]
 *   }
 * Adapter falls back to deep-scan if shape doesn't match.
 */
function adaptVidnest(json: any): NormalizedStream | undefined {
  if (json?.error) return undefined;
  const raw = collectRawSources(json);
  const captions = collectRawCaptions(json);
  return fromRawSources(raw, captions);
}

/**
 * `sources` — VidRock / Atlas
 * Response shape (probed):
 *   {
 *     tmdbId, type:"movie", totalServers, availableSources,
 *     sources: [{ name, url, language, flag, type:"hls" }]
 *   }
 */
function adaptSources(json: any): NormalizedStream | undefined {
  if (json?.error) return undefined;
  const list = Array.isArray(json?.sources)
    ? json.sources
    : Array.isArray(json)
      ? json
      : [];
  const raw: RawSource[] = list
    .filter((s: any) => looksLikeUrl(s?.url))
    .map((s: any) => ({
      url: s.url,
      quality: s.quality,
      type: s.type,
      name: s.name,
      label: s.name ?? s.label,
    }));
  return fromRawSources(raw, []);
}

/**
 * `qualities` — CinetaroCDN
 * Host didn't resolve from sandbox (likely geo-locked). Expected shape:
 *   {
 *     qualities: { "1080p": "url", "720p": "url", "480p": "url" }
 *     // OR
 *     sources: [{ quality:"1080p", url:"..." }]
 *   }
 * Adapter handles both, falls back to deep-scan.
 */
function adaptQualities(json: any): NormalizedStream | undefined {
  if (json?.error) return undefined;
  const qs: NormalizedFileQuality[] = [];

  // Shape 1: { qualities: { "1080p": "url" } }
  if (
    json?.qualities &&
    typeof json.qualities === "object" &&
    !Array.isArray(json.qualities)
  ) {
    for (const [q, url] of Object.entries(json.qualities)) {
      if (looksLikeUrl(url)) {
        qs.push({
          quality: normalizeQuality(q),
          url: url as string,
          type: "mp4",
        });
      }
    }
  }
  // Shape 2: { sources: [{ quality, url }] }
  if (qs.length === 0 && Array.isArray(json?.sources)) {
    for (const s of json.sources) {
      if (looksLikeUrl(s?.url)) {
        qs.push({
          quality: normalizeQuality(s.quality),
          url: s.url,
          type: "mp4",
        });
      }
    }
  }
  // Shape 3: { url: "..." } (HLS single stream)
  if (qs.length === 0) {
    const raw = collectRawSources(json);
    return fromRawSources(raw, collectRawCaptions(json));
  }
  return fileFromQualities(qs, { captions: collectRawCaptions(json) });
}

/**
 * `stream` — Single direct stream URL.
 * Expected: { stream: "https://...m3u8" }  OR  { url: "..." }  OR  plain string
 */
function adaptStream(json: any): NormalizedStream | undefined {
  const url = looksLikeUrl(json?.stream)
    ? json.stream
    : looksLikeUrl(json?.url)
      ? json.url
      : looksLikeUrl(json?.streamUrl)
        ? json.streamUrl
        : looksLikeUrl(json)
          ? json
          : deepFindStreamUrl(json);
  if (!url) return undefined;
  if (isHlsUrl(url))
    return hlsFromUrl(url, { captions: collectRawCaptions(json) });
  if (isMp4Url(url)) {
    return fileFromQualities([{ quality: "unknown", url, type: "mp4" }], {
      captions: collectRawCaptions(json),
    });
  }
  return hlsFromUrl(url, { captions: collectRawCaptions(json) });
}

/**
 * `streams` — Array of stream URLs.
 * Expected: { streams: ["url1", "url2"] }  OR  [{ url:"..." }, ...]
 */
function adaptStreams(json: any): NormalizedStream | undefined {
  const list = Array.isArray(json?.streams)
    ? json.streams
    : Array.isArray(json)
      ? json
      : [];
  const raw: RawSource[] = list
    .map((s: any) =>
      looksLikeUrl(s)
        ? { url: s }
        : { url: s?.url, quality: s?.quality, name: s?.name, label: s?.label },
    )
    .filter((r: RawSource) => looksLikeUrl(r.url));
  return fromRawSources(raw, collectRawCaptions(json));
}

/**
 * `stream_url` / `streamUrl` — Object containing a streamUrl field.
 */
function adaptStreamUrl(json: any): NormalizedStream | undefined {
  const url = looksLikeUrl(json?.streamUrl)
    ? json.streamUrl
    : looksLikeUrl(json?.stream_url)
      ? json.stream_url
      : looksLikeUrl(json?.url)
        ? json.url
        : deepFindStreamUrl(json);
  if (!url) return undefined;
  if (isHlsUrl(url))
    return hlsFromUrl(url, { captions: collectRawCaptions(json) });
  if (isMp4Url(url)) {
    return fileFromQualities([{ quality: "unknown", url, type: "mp4" }], {
      captions: collectRawCaptions(json),
    });
  }
  return hlsFromUrl(url, { captions: collectRawCaptions(json) });
}

/**
 * `source_string` — Plain text URL string (3rParty).
 */
function adaptSourceString(text: unknown): NormalizedStream | undefined {
  if (looksLikeUrl(text)) {
    if (isHlsUrl(text)) return hlsFromUrl(text);
    if (isMp4Url(text))
      return fileFromQualities([
        { quality: "unknown", url: text, type: "mp4" },
      ]);
    return hlsFromUrl(text);
  }
  return undefined;
}

/**
 * `source_object` — Object with source data (Pacific/Orion/Nova).
 * Expected: { source: "https://..." }  OR  { url: "..." }
 */
function adaptSourceObject(json: any): NormalizedStream | undefined {
  const url = looksLikeUrl(json?.source)
    ? json.source
    : deepFindStreamUrl(json);
  if (!url) return undefined;
  if (isHlsUrl(url))
    return hlsFromUrl(url, { captions: collectRawCaptions(json) });
  if (isMp4Url(url)) {
    return fileFromQualities([{ quality: "unknown", url, type: "mp4" }], {
      captions: collectRawCaptions(json),
    });
  }
  return hlsFromUrl(url, { captions: collectRawCaptions(json) });
}

/**
 * `miroru` — Miroru Proxy API (anime streaming).
 *
 * Response shape:
 *   {
 *     success: true,
 *     data: {
 *       malId, episode, provider, category,
 *       streams: [{
 *         url:       "https://vault-09.uwucdn.top/.../uwu.m3u8",   // direct
 *         proxyUrl:  "https://...workers.dev/https://s1.piltover.li/.../pl.m3u8",
 *         type:      "hls" | "embed",
 *         quality:   "1080p" | "720p" | "360p" | ...,
 *         resolution:{ width, height },
 *         codec:     "h264",
 *         fansub:    "Arid",
 *         referer:   "https://kwik.cx/",
 *         isActive:  true | false
 *       }, ...],
 *       streamUrl: "https://...workers.dev/..."  // top-level preferred URL
 *     }
 *   }
 *
 * Selection rule (per user request):
 *   Pick the stream URL that contains "workers.dev" in it. The Cloudflare
 *   Worker proxy URL is preferred because it:
 *     1. Handles CORS in the browser (no proxy needed)
 *     2. Is already a Cloudflare-cached proxy for the underlying m3u8
 *     3. Doesn't leak the user's IP to the upstream CDN
 *
 * Order of preference:
 *   1. The HLS stream whose proxyUrl contains "workers.dev" (highest quality)
 *   2. The top-level data.streamUrl if it contains "workers.dev"
 *   3. Fall back to the highest-quality HLS stream with any URL
 *   4. Fall back to deep scan
 */
function adaptMiroru(json: any): NormalizedStream | undefined {
  if (!json || json.success === false) return undefined;
  const data = json.data ?? json;
  if (!data) return undefined;

  const streams: any[] = Array.isArray(data.streams) ? data.streams : [];

  // Helper: extract the URL with "workers.dev" from a stream entry.
  // Miroru returns BOTH a direct `url` (e.g. uwucdn.top) and a
  // `proxyUrl` (Cloudflare Worker proxy). We prefer the worker URL
  // when present, otherwise fall back to the direct URL.
  const pickWorkerUrl = (s: any): string | undefined => {
    if (!s) return undefined;
    // Prefer proxyUrl if it contains workers.dev
    if (typeof s.proxyUrl === "string" && /workers\.dev/i.test(s.proxyUrl)) {
      return s.proxyUrl;
    }
    // Otherwise check the direct url
    if (typeof s.url === "string" && /workers\.dev/i.test(s.url)) {
      return s.url;
    }
    // If neither contains workers.dev, prefer proxyUrl (still a proxy)
    if (typeof s.proxyUrl === "string" && looksLikeUrl(s.proxyUrl)) {
      return s.proxyUrl;
    }
    // Last resort: direct url
    if (typeof s.url === "string" && looksLikeUrl(s.url)) {
      return s.url;
    }
    return undefined;
  };

  // 1. Find HLS streams that have a workers.dev URL, sorted by quality desc.
  // Use qualityRank (numeric) — string localeCompare would put "720"
  // above "1080" because "7" > "1" lexicographically.
  const hlsWithWorkers = streams
    .filter((s) => s?.type === "hls")
    .map((s) => ({ stream: s, url: pickWorkerUrl(s) }))
    .filter((x) => x.url && /workers\.dev/i.test(x.url))
    .sort(
      (a, b) => qualityRank(b.stream.quality) - qualityRank(a.stream.quality),
    );

  if (hlsWithWorkers.length > 0) {
    const best = hlsWithWorkers[0];
    const headers: Record<string, string> = {};
    if (best.stream.referer) headers.Referer = best.stream.referer;
    return hlsFromUrl(best.url!, {
      headers: Object.keys(headers).length ? headers : undefined,
      captions: [],
      label: `Miroru ${best.stream.quality ?? "best"}`,
    });
  }

  // 2. Top-level streamUrl field if it contains workers.dev
  if (
    typeof data.streamUrl === "string" &&
    /workers\.dev/i.test(data.streamUrl) &&
    looksLikeUrl(data.streamUrl)
  ) {
    return hlsFromUrl(data.streamUrl, {
      captions: [],
      label: "Miroru (streamUrl)",
    });
  }

  // 3. Fall back to highest-quality HLS stream with any usable URL
  const anyHls = streams
    .filter((s) => s?.type === "hls")
    .map((s) => ({ stream: s, url: pickWorkerUrl(s) }))
    .filter((x) => x.url)
    .sort(
      (a, b) => qualityRank(b.stream.quality) - qualityRank(a.stream.quality),
    );
  if (anyHls.length > 0) {
    const best = anyHls[0];
    const headers: Record<string, string> = {};
    if (best.stream.referer) headers.Referer = best.stream.referer;
    return hlsFromUrl(best.url!, {
      headers: Object.keys(headers).length ? headers : undefined,
      captions: [],
      label: `Miroru ${best.stream.quality ?? "best"}`,
    });
  }

  // 4. Last resort: deep scan
  return fromRawSources(collectRawSources(data), collectRawCaptions(data));
}

/**
 * `url` — Plain URL servers (Hable/Vidrift, Popins/OpStream).
 *
 * Response shape (JSON object with a single URL field):
 *   { "url": "https://media.vidrift.in/movie_550/vod.m3u8" }
 * ...or a bare URL string:
 *   "https://media.vidrift.in/movie_550/vod.m3u8"
 *
 * The URL may be HLS (m3u8) or MP4 — detected by extension. Non-URL
 * fields (poster, subtitles, etc.) are scanned for captions defensively.
 */
function adaptUrl(json: unknown): NormalizedStream | undefined {
  // Bare string body — the URL itself.
  if (isString(json) && looksLikeUrl(json)) {
    const url = json;
    if (isMp4Url(url)) {
      return fileFromQualities([{ quality: "unknown", url, type: "mp4" }], {
        label: "URL",
      });
    }
    return hlsFromUrl(url, { label: "URL" });
  }

  if (!json || typeof json !== "object") return undefined;
  const data = json as Record<string, any>;

  // Probe the common URL field names, then deep-scan as fallback.
  const url =
    (looksLikeUrl(data.url) && data.url) ||
    (looksLikeUrl(data.stream_url) && data.stream_url) ||
    (looksLikeUrl(data.streamUrl) && data.streamUrl) ||
    (looksLikeUrl(data.link) && data.link) ||
    deepFindStreamUrl(data);

  if (!url) return undefined;

  const captions = collectRawCaptions(data);
  if (isMp4Url(url)) {
    return fileFromQualities([{ quality: "unknown", url, type: "mp4" }], {
      captions,
      label: "URL",
    });
  }
  return hlsFromUrl(url, { captions, label: "URL" });
}

/**
 * `hable` — Hable/Vidrift variant of the plain-URL shape.
 * Currently identical to `url`; kept as a separate responseType so the
 * server config can distinguish them if the upstream diverges.
 */
function adaptHable(json: unknown): NormalizedStream | undefined {
  return adaptUrl(json);
}

/**
 * `lordflix` — Lordflix API.
 *
 * Response shape:
 *   {
 *     "success": true,
 *     "kind": "movie",
 *     "tmdbId": "550",
 *     "server": "Nebula",
 *     "4k": false,
 *     "stream": [{
 *       "type": "hls",
 *       "id": "primary",
 *       "playlist": "https://proxyjoy.../master.m3u8",
 *       "captions": []
 *     }],
 *     "playlist": "https://proxyjoy.../master.m3u8",
 *     "captions": []
 *   }
 *
 * Selection: prefer the first `stream[]` entry with a usable playlist
 * (hls → HLS stream, mp4/file → file stream); fall back to the
 * top-level `playlist` / `url` fields; finally deep-scan.
 */
function adaptLordflix(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.success === false) {
    return undefined;
  }
  const data = json;

  const captionsFor = (arr: any): NormalizedCaption[] =>
    Array.isArray(arr) ? collectRawCaptions(arr) : [];

  // 1. stream[] entries
  const streams: any[] = Array.isArray(data.stream) ? data.stream : [];
  for (const s of streams) {
    if (!s) continue;
    const url =
      (looksLikeUrl(s.playlist) && s.playlist) ||
      (looksLikeUrl(s.url) && s.url) ||
      (looksLikeUrl(s.link) && s.link) ||
      undefined;
    if (!url) continue;
    const captions = captionsFor(s.captions);
    const type = String(s.type ?? "").toLowerCase();
    if (type === "file" || isMp4Url(url)) {
      return fileFromQualities(
        [{ quality: normalizeQuality(s.quality), url, type: "mp4" }],
        { captions, label: `Lordflix · ${data.server ?? s.id ?? "stream"}` },
      );
    }
    return hlsFromUrl(url, {
      captions,
      label: `Lordflix · ${data.server ?? s.id ?? "stream"}`,
    });
  }

  // 2. Top-level playlist / url fields
  const topLevel =
    (looksLikeUrl(data.playlist) && data.playlist) ||
    (looksLikeUrl(data.url) && data.url) ||
    undefined;
  if (topLevel) {
    const captions = captionsFor(data.captions);
    if (isMp4Url(topLevel)) {
      return fileFromQualities(
        [{ quality: "unknown", url: topLevel, type: "mp4" }],
        { captions, label: "Lordflix" },
      );
    }
    return hlsFromUrl(topLevel, { captions, label: "Lordflix" });
  }

  // 3. Deep scan
  return fromRawSources(collectRawSources(data), collectRawCaptions(data));
}

/**
 * `zoko` — Zimto anime streaming API (display name "Zimto", internal
 * id "zoko"; requests go to /api/ani/{category}/{malId}/{episode}).
 *
 * Response shape:
 *   {
 *     "ok": true,
 *     "input": { "source": "mal", "type": "sub", "id": "21", "episode": "4" },
 *     "stream_url": "https://...workers.dev/https://hls2.../master.m3u8",
 *     "poster": "",
 *     "subtitles": [{ "lang": "en", "label": "English", "default": true,
 *                    "src": "https://...vtt" }],
 *     "download_url": "https://zokoanime.video/download/mal/21/4/sub",
 *     "skip": { "intro": { "start": 0, "end": 111 },
 *               "outro": { "start": 1373, "end": 1447 } }
 *   }
 *
 * stream_url is an HLS master playlist (already CORS-proxied through a
 * Cloudflare worker). Subtitles are VTT URLs — mapped to captions with
 * hasCorsRestrictions (the fetcher re-applies the global CORS proxy).
 */
function adaptZoko(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.ok === false) return undefined;
  const data = json;

  const url =
    (looksLikeUrl(data.stream_url) && data.stream_url) ||
    (looksLikeUrl(data.streamUrl) && data.streamUrl) ||
    (looksLikeUrl(data.url) && data.url) ||
    undefined;
  if (!url) return undefined;

  const captions: NormalizedCaption[] = Array.isArray(data.subtitles)
    ? data.subtitles
        .filter((s: any) => s && looksLikeUrl(s.src))
        .map((s: any, i: number) => ({
          id: `zoko-cap-${i}`,
          language: String(s.lang ?? s.language ?? "en"),
          url: s.src,
          display: s.label ?? s.lang ?? "Subtitles",
          hasCorsRestrictions: false,
          // Zimto flags the intended track with `default: true` — keep it
          // so the player can auto-select the right subtitle.
          isDefault: !!(s.default ?? s.isDefault),
        }))
    : [];

  return hlsFromUrl(url, { captions, label: "Zoko" });
}

/**
 * `vidfast` — Vidfast API (Interstellar ?server=1 / Nova ?server=2).
 *
 * Upstream currently returns `{ success:false, error:"enc-dec stage 2 ..." }`
 * in some regions, so this adapter is intentionally tolerant. Expected
 * success shapes handled:
 *   { success: true, url | streamUrl | stream_url | stream | link: "<hls/mp4>" }
 *   { success: true, sources: [{ url | file, quality, type }] }
 */
function adaptVidfast(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object") return undefined;
  if (json.success === false || json.result === false || json.error)
    return undefined;

  const url =
    (looksLikeUrl(json.url) && json.url) ||
    (looksLikeUrl(json.streamUrl) && json.streamUrl) ||
    (looksLikeUrl(json.stream_url) && json.stream_url) ||
    (looksLikeUrl(json.stream) && json.stream) ||
    (looksLikeUrl(json.link) && json.link) ||
    undefined;
  if (url) {
    const rawCaps = Array.isArray(json.captions)
      ? json.captions
      : Array.isArray(json.subtitles)
        ? json.subtitles
        : [];
    const captions = collectRawCaptions(rawCaps);
    const label = json.server ? `Vidfast · ${json.server}` : "Vidfast";
    if (isMp4Url(url)) {
      return fileFromQualities(
        [{ quality: normalizeQuality(json.quality), url, type: "mp4" }],
        { captions, label },
      );
    }
    return hlsFromUrl(url, { captions, label });
  }

  // sources[] shape fallback
  const list = Array.isArray(json.sources) ? json.sources : [];
  const raw: RawSource[] = list
    .filter((s: any) => looksLikeUrl(s?.url ?? s?.file))
    .map((s: any) => ({
      url: s.url ?? s.file,
      quality: s.quality,
      type: s.type,
      name: s.name,
      label: s.label ?? s.name,
    }));
  return fromRawSources(raw, collectRawCaptions(json));
}

/**
 * `xpass` — XPass API (Pulsar).
 * Response shape (probed):
 *   {
 *     mode: "single", tmdb_id, selectedServer: "TIK 1",
 *     servers: [{ name, url }],   // playlist.json endpoints
 *     sources: [{ file, type: "hls", label, server, id }],
 *     subtitles: "https://sub.1x2.space/api/movie/{id}"
 *   }
 * sources[].file is the ready-to-play (already proxied) HLS manifest.
 */
function adaptXpass(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object") return undefined;
  if (json.success === false || json.error) return undefined;

  // 1. sources[] — preferred (file is already playable HLS)
  const sources: any[] = Array.isArray(json.sources) ? json.sources : [];
  for (const s of sources) {
    const url =
      (looksLikeUrl(s?.file) && s.file) ||
      (looksLikeUrl(s?.url) && s.url) ||
      undefined;
    if (!url) continue;
    const label = `XPass · ${
      s.server ?? s.label ?? json.selectedServer ?? "stream"
    }`;
    const type = String(s?.type ?? "").toLowerCase();
    if (type === "file" || isMp4Url(url)) {
      return fileFromQualities(
        [{ quality: normalizeQuality(s.quality ?? s.label), url, type: "mp4" }],
        { label },
      );
    }
    return hlsFromUrl(url, { label });
  }

  // 2. servers[] fallback — prefer the API's selectedServer
  const servers: any[] = Array.isArray(json.servers) ? json.servers : [];
  const chosen =
    servers.find(
      (s) => s?.name === json.selectedServer && looksLikeUrl(s?.url),
    ) || servers.find((s) => looksLikeUrl(s?.url));
  if (chosen) {
    return hlsFromUrl(chosen.url, {
      label: `XPass · ${chosen.name ?? json.selectedServer ?? "server"}`,
    });
  }
  return undefined;
}

/**
 * `vidora` — Vidora / movies-api (Quasar).
 * Response shape (probed):
 *   {
 *     result: true, type: "movie", title, tmdb_id, imdb_id, year,
 *     sources: [{ file_code, url: "<m3u8 via worker>", source: "vidora",
 *                tracks: [{ label, file (vtt) }] }]
 *   }
 * On failure: { result: false, message: "Movie not yet encoded", ... }
 * The source url has no .m3u8 extension — treat it as HLS by default.
 */
function adaptVidora(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.result === false) return undefined;

  const sources: any[] = Array.isArray(json.sources) ? json.sources : [];
  for (const s of sources) {
    const url =
      (looksLikeUrl(s?.url) && s.url) ||
      (looksLikeUrl(s?.file) && s.file) ||
      undefined;
    if (!url) continue;
    const captions: NormalizedCaption[] = Array.isArray(s?.tracks)
      ? s.tracks
          .map((t: any, i: number): NormalizedCaption | undefined => {
            const f = t?.file ?? t?.src ?? t?.url;
            if (!looksLikeUrl(f)) return undefined;
            return {
              id: `vidora-cap-${i}`,
              language: String(t?.lang ?? t?.language ?? t?.label ?? "und"),
              url: f,
              display: t?.label ?? t?.language,
            };
          })
          .filter((c: any): c is NormalizedCaption => !!c)
      : [];
    const label = `Vidora · ${s.source ?? json.title ?? "stream"}`;
    if (isMp4Url(url)) {
      return fileFromQualities(
        [{ quality: normalizeQuality(s.quality), url, type: "mp4" }],
        { captions, label },
      );
    }
    return hlsFromUrl(url, { captions, label });
  }
  return undefined;
}

/**
 * `vidlink` — Vidlink (own deployment, Olympus).
 * Response shape (owner-documented):
 *   {
 *     sourceId,
 *     stream: { captions: [{ url, language, type: "srt" }], playlist },
 *     combinedPlaylistUrl,   // HLS m3u8, CORS * — preferred playback URL
 *     encrypted
 *   }
 * Owner request: play combinedPlaylistUrl. The upstream resolver can also
 * answer { error: "vidlink.pro returned 429 ..." } when rate-limited —
 * treated as a miss so the player auto-switches to the next server.
 */
function adaptVidlink(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.error) return undefined;

  const url =
    (looksLikeUrl(json.combinedPlaylistUrl) && json.combinedPlaylistUrl) ||
    (looksLikeUrl(json.playlist) && json.playlist) ||
    (looksLikeUrl(json?.stream?.playlist) && json.stream.playlist) ||
    (looksLikeUrl(json.url) && json.url) ||
    undefined;
  if (!url) return undefined;

  const rawCaps = Array.isArray(json?.stream?.captions)
    ? json.stream.captions
    : Array.isArray(json.captions)
      ? json.captions
      : [];
  const captions: NormalizedCaption[] = rawCaps
    .map((c: any, i: number): NormalizedCaption | undefined => {
      if (!looksLikeUrl(c?.url) && !looksLikeUrl(c?.file)) return undefined;
      return {
        id: `vidlink-cap-${i}`,
        language: String(c?.language ?? c?.lang ?? "und"),
        url: c.url ?? c.file,
        display: c?.label ?? c?.language,
      };
    })
    .filter((c: any): c is NormalizedCaption => !!c);

  return hlsFromUrl(url, { captions, label: "Vidlink" });
}

/**
 * `cipher` — Vidrift resolver (Chimera [Multi]).
 * Response shape (probed live):
 *   {
 *     url, source: "bigbang",
 *     servers: [{ name: "BigBang", type: "hls", url, direct, proxy,
 *                 referer, expiresAt,
 *                 subtitles: [{ code, lang, label, url }] }],
 *     resolvedFrom
 *   }
 * Owner request: play ONLY the servers[] entry named "BigBang" (HLS + its
 * subtitles). Other entries (e.g. "Orion · *") are relative proxied paths
 * that need a Referer header — ignored.
 */
function adaptCipher(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.error) return undefined;

  const servers: any[] = Array.isArray(json.servers) ? json.servers : [];
  const big = servers.find(
    (s) => s?.name === "BigBang" && looksLikeUrl(s?.url),
  );
  if (!big) return undefined;

  const subtitles: any[] = Array.isArray(big.subtitles) ? big.subtitles : [];
  const captions: NormalizedCaption[] = subtitles
    .map((t: any, i: number): NormalizedCaption | undefined => {
      const u = t?.url ?? t?.file;
      if (!looksLikeUrl(u)) return undefined;
      return {
        id: `cipher-cap-${i}`,
        language: String(t?.lang ?? t?.code ?? "und"),
        url: u,
        display: t?.label ?? t?.lang,
      };
    })
    .filter((c: any): c is NormalizedCaption => !!c);

  return hlsFromUrl(big.url, { captions, label: "Cipher · BigBang" });
}

/**
 * `nova` — Anivexa "anikoto" path family (Kronos, AniList IDs).
 * Response shape (from the cinextream reference implementation):
 *   {
 *     streams: [{ url, type: "hls",
 *                 subtitles: [{ url, label, srclang, default }],
 *                 intro: {start,end}, outro: {start,end} }],
 *     subtitles: [{ url, label, srclang, default }]
 *   }
 * streams[] is ordered best-first — play the top type==="hls" entry.
 * Subtitles: prefer the winner's own tracks, else the top-level list;
 * drop preview/thumbnails sprite tracks (they are not captions).
 * With ?worker=1 all URLs are already worker-proxied (Referer injected
 * upstream, CORS "*") so they play directly.
 */
function adaptNova(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.error) return undefined;

  const streams: any[] = Array.isArray(json.streams) ? json.streams : [];
  const winner = streams.find(
    (s) =>
      s &&
      String(s?.type ?? "").toLowerCase() === "hls" &&
      looksLikeUrl(s?.url),
  );
  if (!winner) return undefined;

  const rawCaps =
    Array.isArray(winner.subtitles) && winner.subtitles.length
      ? winner.subtitles
      : Array.isArray(json.subtitles)
        ? json.subtitles
        : [];
  const captions: NormalizedCaption[] = rawCaps
    .map((s: any, i: number): NormalizedCaption | undefined => {
      const u = s?.url ?? s?.src;
      if (!looksLikeUrl(u)) return undefined;
      // drop preview/thumbnails sprite tracks — they are not captions
      if (/\/preview\/|thumbnails/i.test(u)) return undefined;
      return {
        id: `nova-cap-${i}`,
        language: String(s?.srclang ?? s?.language ?? s?.lang ?? "en"),
        url: u,
        display: s?.label ?? s?.srclang,
        isDefault: !!(s?.default ?? s?.isDefault),
      };
    })
    .filter((c: any): c is NormalizedCaption => !!c);

  return hlsFromUrl(winner.url, { captions, label: "Kronos" });
}

/**
 * `riko` — Anivexa "reanime" path family (Nyx, AniList IDs).
 * Response shape (from the cinextream reference implementation):
 *   {
 *     stream_url: "<hls>",
 *     subtitles: [{ url, language, format, default }],
 *     intro: { start, end, title } | null,
 *     outro: { start, end, title } | null
 *   }
 * Owner directive: play the top-level stream_url AS-IS (do NOT pick
 * from streams[]). Subtitles live at the top level. No stream_url
 * (e.g. dub unavailable) = no stream on this server.
 */
function adaptRiko(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.error) return undefined;

  const url = looksLikeUrl(json.stream_url) ? json.stream_url : undefined;
  if (!url) return undefined;

  const rawCaps: any[] = Array.isArray(json.subtitles) ? json.subtitles : [];
  const captions: NormalizedCaption[] = rawCaps
    .map((s: any, i: number): NormalizedCaption | undefined => {
      const u = s?.url ?? s?.src;
      if (!looksLikeUrl(u)) return undefined;
      // drop preview/thumbnails sprite tracks — they are not captions
      if (/\/preview\/|thumbnails/i.test(u)) return undefined;
      return {
        id: `riko-cap-${i}`,
        language: String(s?.language ?? s?.srclang ?? s?.lang ?? "en"),
        url: u,
        display: s?.label ?? s?.language,
        isDefault: !!(s?.default ?? s?.isDefault),
      };
    })
    .filter((c: any): c is NormalizedCaption => !!c);

  return hlsFromUrl(url, { captions, label: "Nyx" });
}

/**
 * `play4u` — Play4U API (Tiddle).
 * Response shape (from the cinextream reference implementation):
 *   { ok, type, title, stream: { m3u8, thumbs_vtt, thumbs_sprite,
 *     stream_id }, languages, qualities }
 * Single HLS m3u8 — play stream.m3u8.
 */
function adaptPlay4u(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.ok === false) return undefined;
  const url = json?.stream?.m3u8;
  if (!looksLikeUrl(url)) return undefined;
  return hlsFromUrl(url, { label: json?.title });
}

/**
 * `multimovies` — MultiMovies API (Viking, Fmax).
 * Response shape (from the cinextream reference implementation):
 *   { ok, servers: [{ platform, name, provider, ok, host, hls,
 *     file_title }] }
 * Play the first ok entry's hls (HLS m3u8).
 */
function adaptMultimovies(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.ok === false) return undefined;
  const servers: any[] = Array.isArray(json.servers) ? json.servers : [];
  const winner = servers.find(
    (s) => s && s.ok !== false && looksLikeUrl(s?.hls),
  );
  if (!winner) return undefined;
  return hlsFromUrl(winner.hls, { label: winner.name ?? winner.file_title });
}

/**
 * `vidly` — Vidly API (Siddle / edge — also covers prism-style
 * multi-language variants).
 * Response shape (from the cinextream reference implementation):
 *   { streams: [{ url, type: "hls", quality, language, label }],
 *     subtitles: [{ url, lang, label }] }
 * Streams are grouped per language (English preferred), each group
 * sorted best-quality first; the best variant of the active language
 * is played. Top-level subtitles feed the caption menu (English
 * default).
 */
function adaptVidly(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object") return undefined;
  const streams: any[] = Array.isArray(json.streams)
    ? json.streams.filter((s: any) => s && looksLikeUrl(s?.url))
    : [];
  if (!streams.length) return undefined;

  const captions: NormalizedCaption[] = (Array.isArray(json.subtitles)
    ? json.subtitles
    : []
  )
    .map((s: any, i: number): NormalizedCaption | undefined => {
      if (!looksLikeUrl(s?.url)) return undefined;
      return {
        id: `vidly-cap-${i}`,
        language: String(s?.lang ?? s?.label ?? "und"),
        url: s.url,
        display: s?.label ?? s?.lang,
        isDefault: /^english/i.test(String(s?.lang ?? s?.label ?? "")),
      };
    })
    .filter((c: any): c is NormalizedCaption => !!c);

  // Group per language (language ?? label), English first.
  const groups = new Map<
    string,
    { label: string; variants: { url: string; quality: unknown }[] }
  >();
  for (const s of streams) {
    const label = String(s.language ?? s.label ?? "Default").trim() || "Default";
    const key = label.toLowerCase();
    if (!groups.has(key)) groups.set(key, { label, variants: [] });
    groups.get(key)!.variants.push({ url: s.url, quality: s.quality });
  }

  const sorted = [...groups.entries()].sort(([a], [b]) => {
    if (a === "english") return -1;
    if (b === "english") return 1;
    return 0;
  });
  const active = sorted[0]?.[1];
  if (!active) return undefined;

  // Best-quality variant of the active language.
  const best = [...active.variants].sort(
    (a, b) => qualityRank(b.quality) - qualityRank(a.quality),
  )[0];
  if (!best?.url) return undefined;
  return hlsFromUrl(best.url, { captions, label: active.label });
}

/**
 * `vimo` — Vimo API (Miso / Weyland, Vimo / Prometheus).
 * Response shape (from the cinextream reference implementation):
 *   { servers: [{ name, status, sources: [{ url, type, quality,
 *     language, label, subtitles: [{ url, lang, label }] }] }],
 *     sources: [...same fields...], encrypted }
 * Play the servers[] group's sources (top-level sources[] fallback).
 * Subtitle URLs can be host-relative ('/media/...') — resolved against
 * the server base URL (passed via `baseUrl`).
 */
function adaptVimo(json: any, baseUrl?: string): NormalizedStream | undefined {
  if (!json || typeof json !== "object") return undefined;

  const serverGroups: any[] = Array.isArray(json.servers) ? json.servers : [];
  const group = serverGroups.find(
    (s: any) => s && s.status !== "error" && Array.isArray(s?.sources) && s.sources.length,
  );
  const sources: any[] = group ? group.sources : Array.isArray(json.sources) ? json.sources : [];
  if (!sources.length) return undefined;

  const rawCaps: any[] = sources[0]?.subtitles ?? [];
  const captions: NormalizedCaption[] = rawCaps
    .map((t: any, i: number): NormalizedCaption | undefined => {
      let u = String(t?.url ?? "");
      if (!u) return undefined;
      // host-relative subtitle path → resolve against the server base
      if (u.startsWith("/") && baseUrl) u = `${baseUrl}${u}`;
      if (!looksLikeUrl(u)) return undefined;
      return {
        id: `vimo-cap-${i}`,
        language: String(t?.lang ?? t?.language ?? "und"),
        url: u,
        display: t?.label ?? t?.lang,
        isDefault: /^english/i.test(String(t?.lang ?? t?.label ?? "")),
      };
    })
    .filter((c: any): c is NormalizedCaption => !!c);

  return fromRawSources(
    sources.map((s: any) => ({
      url: s?.url,
      quality: s?.quality,
      language: s?.language,
      type: s?.type,
      label: s?.label ?? s?.name,
    })).filter((r: RawSource) => looksLikeUrl(r.url)),
    captions,
  );
}

/**
 * `skycdn` — Skycdn API.
 * Response shape (from the cinextream reference implementation):
 *   { ok, type, id, title, languages: [...], sources: { "Hindi": url,
 *     "English": url, ... } }
 * One direct MP4 per language — English default. The cinextream player
 * appends '#.mp4' so the pseudo-extension marks the URL as MP4; we do
 * the same so the player treats it as a direct file.
 */
function adaptSkycdn(json: any): NormalizedStream | undefined {
  if (!json || typeof json !== "object" || json.ok === false) return undefined;
  const sources = json?.sources;
  if (!sources || typeof sources !== "object") return undefined;

  const keys: string[] = [];
  const seen = new Set<string>();
  for (const lang of Array.isArray(json.languages) ? json.languages : []) {
    const k = String(lang ?? "").trim();
    if (k && isString(sources[k]) && !seen.has(k.toLowerCase())) {
      seen.add(k.toLowerCase());
      keys.push(k);
    }
  }
  for (const k of Object.keys(sources)) {
    if (isString(sources[k]) && !seen.has(k.toLowerCase())) {
      seen.add(k.toLowerCase());
      keys.push(k);
    }
  }
  if (!keys.length) return undefined;

  const active =
    keys.find((k) => k.toLowerCase() === "english") ?? keys[0]!;
  const url = `${sources[active]}#.mp4`;
  return fileFromQualities(
    [{ quality: normalizeQuality(json?.quality ?? "1080p"), url, type: "mp4" }],
    { label: active },
  );
}

/* ------------------------------------------------------------------ */
/*  dispatcher                                                         */
/* ------------------------------------------------------------------ */

export function adaptResponse(
  responseType: string | undefined,
  body: unknown,
  baseUrl?: string,
): NormalizedStream | undefined {
  switch (responseType) {
    case "opstream":
      return adaptOpstream(body);
    case "bingr":
      return adaptBingr(body);
    case "aether_tiki":
      return adaptAetherTiki(body);
    case "aether_meridian":
      return adaptAetherMeridian(body);
    case "vidnest":
      return adaptVidnest(body);
    case "sources":
      return adaptSources(body);
    case "qualities":
      return adaptQualities(body);
    case "stream":
      return adaptStream(body);
    case "streams":
      return adaptStreams(body);
    case "stream_url":
    case "streamUrl":
      return adaptStreamUrl(body);
    case "source_string":
      return adaptSourceString(body);
    case "source_object":
      return adaptSourceObject(body);
    case "miroru":
      return adaptMiroru(body);
    case "url":
      return adaptUrl(body);
    case "hable":
      return adaptHable(body);
    case "lordflix":
      return adaptLordflix(body);
    case "zoko":
      return adaptZoko(body);
    case "vidfast":
      return adaptVidfast(body);
    case "xpass":
      return adaptXpass(body);
    case "vidora":
      return adaptVidora(body);
    case "vidlink":
      return adaptVidlink(body);
    case "cipher":
      return adaptCipher(body);
    case "nova":
      return adaptNova(body);
    case "riko":
      return adaptRiko(body);
    case "play4u":
      return adaptPlay4u(body);
    case "multimovies":
      return adaptMultimovies(body);
    case "vidly":
      return adaptVidly(body);
    case "vimo":
      return adaptVimo(body, baseUrl);
    case "skycdn":
      return adaptSkycdn(body);
    default:
      // Unknown responseType — try a series of fallbacks.
      return (
        adaptStream(body) ??
        adaptStreamUrl(body) ??
        adaptSources(body) ??
        adaptQualities(body) ??
        adaptSourceString(body)
      );
  }
}
