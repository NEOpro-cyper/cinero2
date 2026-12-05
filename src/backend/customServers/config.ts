/**
 * ══════════════════════════════════════════════════════════════
 *  CINETARO API — SERVER CONFIGURATION
 * ══════════════════════════════════════════════════════════════
 *
 *  Add your servers here. The player will try them in order
 *  and auto-switch to the next one if a server fails.
 *
 *  FIELDS:
 *    name       — Display name in the player dropdown
 *    base       — Server API base URL. Use a RELATIVE /api/ext/... URL
 *                 so the browser never sees the real upstream host —
 *                 server.js reverse-proxies it to the real server.
 *                 Request paths use your SERVER NAMES (/api/ext/astro/,
 *                 /api/ext/cobalt/, …) — never upstream service names — so
 *                 the network tab only shows neutral names. server.js
 *                 maps each prefix to the real upstream host. The actual
 *                 sub-path + query are additionally encrypted into
 *                 /e/<blob> at fetch time (see fetcher.ts toOpaqueUrl),
 *                 so the network tab never reveals the fetch structure.
 *    proxy      — (optional) URL prefix to replace base in stream URLs
 *    referer    — (optional) Send Referer header when fetching
 *    timeout    — (optional) Fetch timeout in ms (default: 8000)
 *    headers    — (optional) Extra headers to send
 *    path       — (optional) URL path pattern. Variables: {id}, {season},
 *                 {episode}, {category}
 *                 Default: /tv/{id}/{season}/{episode}  or  /movie/{id}
 *    mediaTypes — (optional) Which media types this server handles.
 *                 Defaults to ["movie", "show"]. Anime-only servers
 *                 (Zimto) declare ["anime"].
 *
 *  EXAMPLE:
 *    {
 *      name: "My Server",
 *      base: "https://example.com/api",
 *      proxy: "https://my-proxy.workers.dev",
 *      referer: true,
 *      timeout: 10000,
 *    }
 *
 *  ANIME (Zimto — internal id "zoko"):
 *    Upstream URL pattern: .../api/ani/{sub|dub}/{malId}/{episode}?worker=1&data=en
 *    (proxied as /api/ext/zoko/api/ani/... so the real host stays hidden)
 *    {id}       → the MyAnimeList ID (from the Jikan metadata layer)
 *    {category} → "sub" or "dub" (from the player's Sub/Dub setting)
 *    {episode}  → episode number (1 for movies / single-episode anime)
 *
 * ══════════════════════════════════════════════════════════════
 */

export interface ServerConfig {
  name: string;
  base: string;
  proxy?: string;
  /** CORS proxy prefix prepended to stream URLs in the browser (e.g. "https://my-cors-proxy.workers.dev/") */
  streamProxy?: string;
  referer?: boolean;
  timeout?: number;
  path?: string;
  tvPath?: string;
  responseType?:
    | "stream"
    | "sources"
    | "streams"
    | "stream_url"
    | "qualities"
    | "source_string"
    | "aether_meridian"
    | "vidnest"
    | "aether_tiki"
    | "streamUrl"
    | "source_object"
    | "opstream"
    | "bingr"
    | "miroru"
    | "url"
    | "hable"
    | "lordflix"
    | "zoko"
    | "vidfast"
    | "xpass"
    | "vidora"
    | "vidlink"
    | "cipher"
    | "nova"
    | "riko"
    | "play4u"
    | "multimovies"
    | "vidly"
    | "vimo"
    | "skycdn";
  headers?: Record<string, string>;
  quality?: string;
  /**
   * Which media types this server can handle. Defaults to ["movie", "show"]
   * (i.e. TMDB-based servers). Anime-only servers (Zimto) declare ["anime"].
   *
   * When the player loads an anime (URL pattern: /media/mal-<id>-<slug>),
   * only servers with "anime" in their mediaTypes list are tried — movie/show
   * servers are skipped because they don't understand MAL ids.
   */
  mediaTypes?: Array<"movie" | "show" | "anime">;
}

const SERVERS: ServerConfig[] = [
  // ── Zimto (anime-only, internal id "zoko") — MAL-id streaming API ──
  // Anime only — uses MyAnimeList ids, would 404 for TMDB ids.
  // Skipped for movies/shows (see mediaTypes).
  //
  // Upstream URL pattern: /api/ani/{category}/{malId}/{episode}?worker=1&data=en
  //   {category} → "sub" or "dub" (from the player's Sub/Dub setting)
  //   {id}       → the MAL anime ID (set from meta.malId)
  //   {episode}  → episode number (1 for movies / single-episode anime)
  //
  // All requests go through the server-side reverse proxy at
  // /api/ext/zoko/* — the browser never sees zoko.speedoflight.buzz.
  //
  // Response shape: { ok, stream_url, subtitles: [{lang, label, src}], skip }
  // → handled by the "zoko" adapter.
  {
    name: "Zimto",
    base: "/api/ext/zoko",
    path: "/api/ext/zoko/api/ani/{category}/{id}/1?worker=1&data=en",
    tvPath: "/api/ext/zoko/api/ani/{category}/{id}/{episode}?worker=1&data=en",
    responseType: "zoko",
    timeout: 20000,
    mediaTypes: ["anime"],
  },

  // ── Kronos (Anivexa, "anikoto" path family — AniList IDs) ──
  // Anime-only. URL pattern (proxied via /api/ext/kronos/ so the real
  // host stays hidden):
  //   /watch/anikoto/{anilistId}/{sub|dub}/anikoto-{episode}?worker=1&data=en
  //   {anilistId} → the AniList ID (extracted from the anime URL id)
  //   {category}  → "sub" or "dub" (from the player's Sub/Dub setting)
  //   {episode}   → episode number
  //
  // With ?worker=1 the API returns every stream/subtitle URL already
  // prefixed with its own Cloudflare worker (Referer injected upstream,
  // CORS "*") — the player plays them directly.
  //
  // Response shape (handled by the "nova" adapter):
  //   { streams: [{ url, type: "hls", subtitles: [{ url, label, srclang,
  //     default }], intro: {start,end}, outro: {start,end} }],
  //     subtitles: [...] }
  // streams[] is ordered best-first — the adapter plays the top
  // type==="hls" entry. An empty streams array (usually dub
  // unavailable) is NOT an API failure — the player fails over.
  {
    name: "Kronos",
    base: "/api/ext/kronos",
    path: "/api/ext/kronos/watch/anikoto/{anilistId}/{category}/anikoto-{episode}?worker=1&data=en",
    tvPath:
      "/api/ext/kronos/watch/anikoto/{anilistId}/{category}/anikoto-{episode}?worker=1&data=en",
    responseType: "nova",
    timeout: 15000,
    mediaTypes: ["anime"],
  },

  // ── Nyx (Anivexa, "reanime" path family — AniList IDs) ──
  // Anime-only. URL pattern (proxied via /api/ext/nyx/):
  //   /watch/reanime/{anilistId}/{sub|dub}/reanime-{episode}?worker=1&data=en
  // Owner directive: play the API's top-level stream_url AS-IS (do not
  // pick from streams[]). Subtitles live at the TOP level:
  //   { stream_url, subtitles: [{ url, language, format, default }],
  //     intro, outro }
  // No stream_url (e.g. dub unavailable) = "no stream on this server"
  // — the player fails over to the next server.
  {
    name: "Nyx",
    base: "/api/ext/nyx",
    path: "/api/ext/nyx/watch/reanime/{anilistId}/{category}/reanime-{episode}?worker=1&data=en",
    tvPath:
      "/api/ext/nyx/watch/reanime/{anilistId}/{category}/reanime-{episode}?worker=1&data=en",
    responseType: "riko",
    timeout: 15000,
    mediaTypes: ["anime"],
  },

  // ══════════════════════════════════════════════════════════════
  //  Movie / Show servers (upstreams from cinextream-encypted,
  //  re-branded with local display names)
  //  Failover order matches the cinextream reference player.
  // ══════════════════════════════════════════════════════════════

  // ── Astro (VidRock, server=nova — HLS) ──
  {
    name: "Astro",
    base: "/api/ext/astro",
    path: "/api/ext/astro/api/movie/{id}?server=nova&worker=1&data=en",
    tvPath:
      "/api/ext/astro/api/tv/{id}/{season}/{episode}?server=nova&worker=1&data=en",
    responseType: "sources",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Cobalt (Play4U — single HLS m3u8) ──
  // { ok, type, title, stream: { m3u8, thumbs_vtt, thumbs_sprite,
  //   stream_id }, languages, qualities } → play stream.m3u8
  {
    name: "Cobalt",
    base: "/api/ext/cobalt",
    path: "/api/ext/cobalt/api/movie/{id}?worker=1&data=en",
    tvPath:
      "/api/ext/cobalt/api/tv/{id}/{season}/{episode}?worker=1&data=en",
    responseType: "play4u",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Drift (MultiMovies, server=vs) ──
  // { ok, servers: [{ platform, name, provider, ok, host, hls,
  //   file_title }] } → first ok entry's hls (HLS m3u8)
  {
    name: "Drift",
    base: "/api/ext/drift",
    path: "/api/ext/drift/api/movie/{id}?server=vs&worker=1&data=en",
    tvPath:
      "/api/ext/drift/api/tv/{id}/{season}/{episode}?server=vs&worker=1&data=en",
    responseType: "multimovies",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Ember (MultiMovies, server=td) ──
  {
    name: "Ember",
    base: "/api/ext/ember",
    path: "/api/ext/ember/api/movie/{id}?server=td&worker=1&data=en",
    tvPath:
      "/api/ext/ember/api/tv/{id}/{season}/{episode}?server=td&worker=1&data=en",
    responseType: "multimovies",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Flux (VidRock, server=Lyra — HLS) ──
  {
    name: "Flux",
    base: "/api/ext/flux",
    path: "/api/ext/flux/api/movie/{id}?server=Lyra&worker=1&data=en",
    tvPath:
      "/api/ext/flux/api/tv/{id}/{season}/{episode}?server=Lyra&worker=1&data=en",
    responseType: "sources",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Garnet (Vidly Edge — HLS, top-level subtitles) ──
  // { streams: [{ url (hls), quality, language, label }],
  //   subtitles: [{ url, lang, label }] }
  {
    name: "Garnet",
    base: "/api/ext/garnet",
    path: "/api/ext/garnet/api/movie/{id}?server=edge&worker=1&data=en",
    tvPath:
      "/api/ext/garnet/api/tv/{id}/{season}/{episode}?server=edge&worker=1&data=en",
    responseType: "vidly",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Halo (Vimo — Weyland, server=vault — movie 1080p HLS) ──
  // Vault upstream is movie-only today (TV reports "not available for
  // this title"); tvPath stays wired — the failover chain skips it
  // when the API returns no source.
  {
    name: "Halo",
    base: "/api/ext/halo",
    path: "/api/ext/halo/api/movie/{id}?server=vault&worker=1&data=en",
    tvPath:
      "/api/ext/halo/api/tv/{id}/{season}/{episode}?server=vault&worker=1&data=en",
    responseType: "vimo",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Ion (Vimo — Prometheus, server=astra) ──
  // { servers: [{ name, status, sources: [{ url, type, quality,
  //   language, label, subtitles: [{ url, lang, label }] }] }],
  //   sources: [...same fields...], encrypted }
  // Play the servers[] group's sources (top-level sources[] fallback).
  // Subtitle URLs can be host-relative ('/media/...') — resolved
  // against the server base by the "vimo" adapter.
  {
    name: "Ion",
    base: "/api/ext/ion",
    path: "/api/ext/ion/api/movie/{id}?server=astra&worker=1&data=en",
    tvPath:
      "/api/ext/ion/api/tv/{id}/{season}/{episode}?server=astra&worker=1&data=en",
    responseType: "vimo",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Juno — one direct MP4 per language (English default) ──
  // { ok, type, id, title, languages: [...], sources: { "Hindi": url,
  //   "English": url, ... } }
  {
    name: "Juno",
    base: "/api/ext/juno",
    path: "/api/ext/juno/api/movie/{id}?worker=1&data=en",
    tvPath:
      "/api/ext/juno/api/tv/{id}/{season}/{episode}?worker=1&data=en",
    responseType: "skycdn",
    timeout: 20000,
    mediaTypes: ["movie", "show"],
  },

  // ── Krypton (XPass, server=1) ──
  // { sources: [{ file, type, label, server }], subtitles: "https://...",
  //   selectedServer }
  {
    name: "Krypton",
    base: "/api/ext/krypton",
    path: "/api/ext/krypton/movie/{id}?server=1&worker=1&data=en",
    tvPath:
      "/api/ext/krypton/tv/{id}/{season}/{episode}?server=1&worker=1&data=en",
    responseType: "xpass",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Lumen (Vidnest) ──
  {
    name: "Lumen",
    base: "/api/ext/lumen",
    path: "/api/ext/lumen/api/movie/{id}?data=en",
    tvPath: "/api/ext/lumen/api/tv/{id}/{season}/{episode}?data=en",
    responseType: "vidnest",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },
];

export default SERVERS;
