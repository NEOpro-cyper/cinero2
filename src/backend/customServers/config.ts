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
 *                 Request paths use your SERVER NAMES (/api/ext/olympus/,
 *                 /api/ext/zeus/, …) — never upstream service names — so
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
    | "riko";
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

  // ── Olympus (Vidlink, own) ──
  // { sourceId, stream: { captions: [{ url, language, type: "srt" }], playlist },
  //   combinedPlaylistUrl, encrypted }
  // Playback uses combinedPlaylistUrl (HLS m3u8, CORS *) per owner request.
  {
    name: "Olympus",
    base: "/api/ext/olympus",
    path: "/api/ext/olympus/api/movie/{id}?data=en",
    tvPath: "/api/ext/olympus/api/tv/{id}/{season}/{episode}?data=en",
    responseType: "vidlink",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Zeus (Vidfast, server=1) ──
  {
    name: "Zeus",
    base: "/api/ext/zeus",
    path: "/api/ext/zeus/api/movie/{id}?server=1&worker=1&data=en",
    tvPath:
      "/api/ext/zeus/api/tv/{id}/{season}/{episode}?server=1&worker=1&data=en",
    responseType: "vidfast",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Ares (Movy, server=miami) ──
  {
    name: "Ares",
    base: "/api/ext/ares",
    path: "/api/ext/ares/api/movie/{id}?server=miami&worker=1&data=en",
    tvPath:
      "/api/ext/ares/api/tv/{id}/{season}/{episode}?server=miami&worker=1&data=en",
    responseType: "lordflix",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Chimera [Multi] (Vidrift resolver) ──
  // { url, source, servers: [{ name, type, url, direct, subtitles: [{ code, lang, label, url }] }], resolvedFrom }
  // Owner request: play ONLY the servers[] entry named "BigBang" (HLS + its
  // subs); the Orion · * entries are relative proxied paths needing a
  // referer — ignored. Handled by the "cipher" adapter.
  {
    name: "Chimera [Multi]",
    base: "/api/ext/chimera",
    path: "/api/ext/chimera/api/movie/{id}?worker=1&data=en",
    tvPath:
      "/api/ext/chimera/api/tv/{id}/{season}/{episode}?worker=1&data=en",
    responseType: "cipher",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Triton (Vidfast, server=2) ──
  {
    name: "Triton",
    base: "/api/ext/triton",
    path: "/api/ext/triton/api/movie/{id}?server=2&worker=1&data=en",
    tvPath:
      "/api/ext/triton/api/tv/{id}/{season}/{episode}?server=2&worker=1&data=en",
    responseType: "vidfast",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Helios (XPass, server=1) ──
  {
    name: "Helios",
    base: "/api/ext/helios",
    path: "/api/ext/helios/movie/{id}?server=1&worker=1&data=en",
    tvPath:
      "/api/ext/helios/tv/{id}/{season}/{episode}?server=1&worker=1&data=en",
    responseType: "xpass",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Hermes (Cinetaro CDN — atlantic embek) ──
  {
    name: "Hermes",
    base: "/api/ext/hermes",
    path: "/api/ext/hermes/api/embek?tmdb_id={id}&type=movie&worker=1&data=en",
    tvPath:
      "/api/ext/hermes/api/embek?tmdb_id={id}&type=tv&season={season}&episode={episode}&worker=1&data=en",
    responseType: "qualities",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Talos (VidRock, server=orion — HLS multi-quality) ──
  {
    name: "Talos",
    base: "/api/ext/talos",
    path: "/api/ext/talos/api/movie/{id}?server=orion&worker=1&data=en",
    tvPath:
      "/api/ext/talos/api/tv/{id}/{season}/{episode}?server=orion&worker=1&data=en",
    responseType: "sources",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Hydra (Vidnest) ──
  {
    name: "Hydra",
    base: "/api/ext/hydra",
    path: "/api/ext/hydra/api/movie/{id}?data=en",
    tvPath: "/api/ext/hydra/api/tv/{id}/{season}/{episode}?data=en",
    responseType: "vidnest",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Athena (Vidora / movies-api) ──
  // { result, type, title, tmdb_id, sources: [{ file_code, url (m3u8), source, tracks: [{ label, file (vtt) }] }] }
  {
    name: "Athena",
    base: "/api/ext/athena",
    path: "/api/ext/athena/api/movie/{id}?worker=1&data=en",
    tvPath:
      "/api/ext/athena/api/tv/{id}/{season}/{episode}?worker=1&data=en",
    responseType: "vidora",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  /* ── Previous servers (kept for reference) ──────────────────────────

  // ── Nest (Vidnest, old query style) ──
  {
    name: "Nest",
    base: "/api/ext/nest",
    path: "/api/ext/nest/api/movie/{id}?worker=1",
    tvPath: "/api/ext/nest/api/tv/{id}/{season}/{episode}?worker=1",
    responseType: "vidnest",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Luna (VidRock, server=luna — MP4/HLS multi-quality) ──
  {
    name: "Luna",
    base: "/api/ext/vidrock",
    path: "/api/ext/vidrock/api/movie/{id}?server=luna&worker=1",
    tvPath: "/api/ext/vidrock/api/tv/{id}/{season}/{episode}?server=luna&worker=1",
    responseType: "sources",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Space (Lordflix, server=Scout — old query style) ──
  {
    name: "Space",
    base: "/api/ext/lordflix",
    path: "/api/ext/lordflix/api/movie/{id}?server=Scout&worker=1",
    tvPath: "/api/ext/lordflix/api/tv/{id}/{season}/{episode}?server=Scout&worker=1",
    responseType: "lordflix",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Light (Lordflix, server=Lisbon — old query style) ──
  {
    name: "Light",
    base: "/api/ext/lordflix",
    path: "/api/ext/lordflix/api/movie/{id}?server=Lisbon&worker=1",
    tvPath: "/api/ext/lordflix/api/tv/{id}/{season}/{episode}?server=Lisbon&worker=1",
    responseType: "lordflix",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── CinetaroCDN (old name of Zenith, quality AUTO) ──
  {
    name: "CinetaroCDN",
    base: "/api/ext/cinetarocdn",
    path: "/api/ext/cinetarocdn/api/embek?tmdb_id={id}&type=movie",
    tvPath: "/api/ext/cinetarocdn/api/embek?tmdb_id={id}&type=tv&season={season}&episode={episode}",
    responseType: "qualities",
    quality: "AUTO",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Hable (Vidrift) ──
  // Response shape: { url: "https://...m3u8" } → handled by the "url" adapter.
  {
    name: "Hable",
    base: "/api/ext/hable",
    path: "/api/ext/hable/api/movie/{id}",
    tvPath: "/api/ext/hable/api/tv/{id}/{season}/{episode}",
    responseType: "url",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Kuro (Bingr Proxy API) ──
  {
    name: "Kuro",
    base: "/api/ext/bingr",
    path: "/api/ext/bingr/api/movie/{id}",
    tvPath: "/api/ext/bingr/api/tv/{id}/{season}/{episode}",
    responseType: "bingr",
    quality: "1080p",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Tiki (Aether Serv-3) ──
  {
    name: "Tiki",
    base: "/api/ext/aether",
    path: "/api/ext/aether/api/movie/{id}?server=4",
    tvPath: "/api/ext/aether/api/show/{id}/{season}/{episode}?server=4",
    responseType: "aether_tiki",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Popins (OpStream API v2) ──
  {
    name: "Popins",
    base: "/api/ext/opstream/api",
    path: "/api/ext/opstream/api/movie/{id}",
    tvPath: "/api/ext/opstream/api/tv/{id}/{season}/{episode}",
    responseType: "url",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  // ── Meridian (Aether Serv-2) ──
  {
    name: "Meridian",
    base: "/api/ext/aether",
    path: "/api/ext/aether/api/movie/{id}?server=2",
    tvPath: "/api/ext/aether/api/show/{id}/{season}/{episode}?server=2",
    responseType: "aether_meridian",
    timeout: 15000,
    mediaTypes: ["movie", "show"],
  },

  ──────────────────────────────────────────────────────────────────── */
];

export default SERVERS;
