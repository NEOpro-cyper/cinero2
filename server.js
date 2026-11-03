#!/usr/bin/env node
/**
 * ══════════════════════════════════════════════════════════════════
 *  P-Stream standalone static server
 *  ─────────────────────────────────────────────────────────────────
 *  A zero-dependency Node.js static file server with SPA routing,
 *  for users who want to run P-Stream on a VPS without Docker or
 *  nginx.
 *
 *  Usage:
 *    1) Build the app:  pnpm install && pnpm run build
 *    2) Run this server: node server.js
 *       (or: PORT=8080 node server.js)
 *
 *  Environment variables:
 *    PORT        Port to listen on (default: 8080)
 *    HOST        Host to bind to (default: 0.0.0.0)
 *    DIST_DIR    Path to the built static files (default: ./dist)
 * ══════════════════════════════════════════════════════════════════
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const url = require("url");

const PORT = parseInt(process.env.PORT || "8080", 10);
const HOST = process.env.HOST || "0.0.0.0";
const DIST_DIR = path.resolve(process.env.DIST_DIR || "./dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
};

const NEVER_CACHE = new Set(["/index.html", "/config.js", "/manifest.json", "/manifest.webmanifest", "/sw.js"]);

if (!fs.existsSync(DIST_DIR)) {
  console.error(`ERROR: dist directory not found at ${DIST_DIR}`);
  console.error("Run `pnpm install && pnpm run build` first.");
  process.exit(1);
}

function safeJoin(base, target) {
  const targetPath = path.normalize(path.join(base, target));
  if (!targetPath.startsWith(base)) return null; // path traversal guard
  return targetPath;
}

// ── Metadata + streaming source reverse proxies ───────────────────
// The frontend NEVER talks to streaming upstreams directly:
//
//   • Anime metadata: fetched DIRECTLY from AniList's public GraphQL
//     API (https://graphql.anilist.co) by the browser — AniList fully
//     supports CORS, so no proxy route is needed. The old Jikan
//     (/api/ext/jikan/*) and official-MAL (/api/ext/mal/*) metadata
//     proxies were REMOVED together with those integrations.
//
//   • Streaming servers: customServers/config.ts defines sources with
//     RELATIVE base URLs like `/api/ext/lordflix/api`. This server
//     reverse-proxies them to the real (hidden) upstream APIs — the
//     browser never learns the real hostnames.
//
// Path mapping:  /api/ext/{server}/{rest}    →  {upstream}/{rest}
//                /api/ext/{server}/e/<blob>  →  {upstream}/<decrypted path+query>
// The client encrypts the real path+query into <blob> (cinekey wasm
// cipher) — the network tab only shows the neutral server name + an
// opaque blob, never the upstream API structure.
// Override any upstream with env vars to point at your own deployment.
//
// `tunnel: true` routes the request through the rotating proxy first
// (falls back to direct if the proxy fails).
//
// `timeout` (ms) is optional — defaults to 20000.
const STREAMING_PROXY_ROUTES = [
  // ── NOTE — neutral request paths ──────────────────────────────────
  // /api/ext/ prefixes use the SERVER DISPLAY NAMES (olympus, zeus, …)
  // so the browser's network tab shows neutral names and never reveals
  // which upstream service is being scraped. The env override names keep
  // their historical upstream names (VIDFAST_UPSTREAM, …) so existing
  // server-side env settings keep working unchanged.
  //
  // Zoko — anime streaming via MAL id: /api/mal/{sub|dub}/{id}/{episode}
  // (streaming only — anime METADATA always comes from AniList directly)
  { prefix: "/api/ext/zoko/",    upstream: process.env.ZOKO_UPSTREAM        || "https://zoko.speedoflight.buzz" },
  // Kronos (anikoto path family) — anivexa upstream, AniList IDs
  { prefix: "/api/ext/kronos/",  upstream: process.env.ANIVEXA_UPSTREAM     || "https://anivexa.45.43.92.254.sslip.io" },
  // Nyx (reanime path family) — same anivexa upstream as Kronos
  { prefix: "/api/ext/nyx/",     upstream: process.env.ANIVEXA_UPSTREAM     || "https://anivexa.45.43.92.254.sslip.io" },
  // Olympus — vidlink-own upstream
  { prefix: "/api/ext/olympus/", upstream: process.env.VIDLINK_UPSTREAM     || "https://vidlink-own.45.43.92.254.sslip.io" },
  // Zeus (?server=1) + Triton (?server=2) — vidfast upstream
  { prefix: "/api/ext/zeus/",    upstream: process.env.VIDFAST_UPSTREAM     || "https://vidfast.45.43.92.254.sslip.io" },
  { prefix: "/api/ext/triton/",  upstream: process.env.VIDFAST_UPSTREAM     || "https://vidfast.45.43.92.254.sslip.io" },
  // Ares (?server=miami) — movy upstream
  { prefix: "/api/ext/ares/",    upstream: process.env.MOVY_UPSTREAM        || "https://movy-bz.45.43.92.254.sslip.io" },
  // Chimera [Multi] (plays BigBang only) — vidrift resolver upstream
  { prefix: "/api/ext/chimera/", upstream: process.env.CIPHER_UPSTREAM      || "https://w7ooimb6vul9vcus77l7yf68.45.43.92.254.sslip.io" },
  // Helios (?server=1) — xpass upstream
  { prefix: "/api/ext/helios/",  upstream: process.env.XPASS_UPSTREAM       || "https://xpass-api.45.43.92.254.sslip.io" },
  // Hermes (embek endpoint) — atlantic / cinetaro CDN upstream
  { prefix: "/api/ext/hermes/",  upstream: process.env.CINETAROCDN_UPSTREAM || "https://atlantic.speedoflight.buzz" },
  // Talos (?server=orion) — vidrock upstream
  { prefix: "/api/ext/talos/",   upstream: process.env.VIDROCK_UPSTREAM     || "https://vidrock.speedoflight.buzz" },
  // Hydra — vidnest upstream
  { prefix: "/api/ext/hydra/",   upstream: process.env.NEST_UPSTREAM        || "https://upwvbg9nirhd0qn76tid7ces.45.43.92.254.sslip.io" },
  // Athena — movies-api (vidora) upstream
  { prefix: "/api/ext/athena/",  upstream: process.env.VIDORA_UPSTREAM      || "https://movies-api.45.43.92.254.sslip.io" },
  // ── Disabled legacy routes (kept for reference) ──
//  { prefix: "/api/ext/hable/",       upstream: process.env.HABLE_UPSTREAM       || "https://w7ooimb6vul9vcus77l7yf68.45.43.92.254.sslip.io" },
//  { prefix: "/api/ext/lordflix/",    upstream: process.env.LORDFLIX_UPSTREAM    || "https://lordflix.speedoflight.buzz" },
//  { prefix: "/api/ext/bingr/",       upstream: process.env.BINGR_UPSTREAM       || "https://r420jyawtqacmm8bfuychtuv.45.43.92.254.sslip.io" },
//  { prefix: "/api/ext/aether/",      upstream: process.env.AETHER_UPSTREAM      || "https://aether-api.45.43.92.254.sslip.io" },
// { prefix: "/api/ext/opstream/",    upstream: process.env.OPSTREAM_UPSTREAM    || "https://popcorn.speedoflight.buzz" },
];

// ── Rotating proxy (generic tunnel for rate-limited upstreams) ───
// Any route marked `tunnel: true` is routed through this rotating HTTP
// proxy (HTTP CONNECT) — the proxy assigns a fresh exit IP per request
// so per-IP rate limits effectively reset every time. (Previously used
// by the removed Jikan/MAL metadata routes; kept for optional use by
// any future rate-limited upstream.) If the proxy is unreachable or
// fails, we automatically fall back to a direct request.
//
// Configure via env var (recommended — no source edit needed):
//   ROTATING_PROXY_URL="http://user:pass@host:port"
//
// Leave empty (the default) to disable the proxy entirely.
const ROTATING_PROXY_URL =
  process.env.ROTATING_PROXY_URL || process.env.JIKAN_PROXY_URL || "";

// ── Redis cache (fast metadata responses, survives restarts) ─────
// Routes with a `cacheTtl` store their 200/JSON responses in redis.
// Same URL → instant reply from redis instead of another upstream
// roundtrip. Streaming routes (zoko etc.) are NEVER cached — their
// stream links can be short-lived. (No current route uses cacheTtl —
// anime metadata is fetched directly from AniList and cached
// client-side — but the mechanism stays available.)
//
// Configure via env (recommended):  REDIS_URL="redis://..."
// If redis is unreachable the app behaves exactly as before (just
// uncached) — every redis call is failure-tolerant.
const REDIS_URL =
  process.env.REDIS_URL || "redis://default:anilist24@r5q1yih3k7bih9kdnps5yk8k:6379/0";

let redis = null;
try {
  if (REDIS_URL) {
    const IORedis = require("ioredis");
    redis = new IORedis(REDIS_URL, {
      lazyConnect: true,       // connect on first use / explicit connect
      maxRetriesPerRequest: 1, // fail fast instead of queueing forever
      connectTimeout: 5000,
      enableOfflineQueue: false,
      retryStrategy: (times) => Math.min(times * 2000, 30000),
    });
    redis.on("error", () => {}); // reconnects are handled by ioredis
    redis.connect().catch(() => {});
  }
} catch (err) {
  console.warn("[redis] init failed — caching disabled:", err.message);
  redis = null;
}

/** Upper bound for redis-cached payloads (metadata JSON is tiny). */
const MAX_CACHE_BODY = 1024 * 1024; // 1 MB

// ── Scraper response encryption (cinekey) ─────────────────────────
// /api/ext/* JSON responses are encrypted with ChaCha20 (via the wasm
// module in public/wasm/crypto.wasm) so the stream URLs they resolve
// are not readable in the browser's network tab. The SAME wasm module
// decrypts inside the app — one implementation, zero drift.
//
// Key resolution:  STREAM_KEY env → data/stream-key.txt → generate+persist.
// Rotation:        Admin tools → "Stream key" card (POST
//                  /api/admin/rotate-stream-key) writes a new key file;
//                  rebuild + redeploy the frontend so the app bundle
//                  ships the matching key (injected into the wasm).
// Kill switch:     ENCRYPT_SCRAPERS=0 serves plaintext again.
const cryptoKey = require("./scripts/cryptoKey.cjs");

const ENCRYPTION = {
  enabled: process.env.ENCRYPT_SCRAPERS !== "0",
  keyHex: null,
  keySource: null,
  cipher: null,
};

/** Cap for buffering responses before encryption (scrape JSON is tiny). */
const MAX_ENCRYPT_BODY = 8 * 1024 * 1024; // 8 MB

async function initEncryption() {
  const isProd = process.env.NODE_ENV === "production";
  const { keyHex, source } = cryptoKey.resolveKey(process.env.STREAM_KEY, isProd);
  ENCRYPTION.keyHex = keyHex;
  ENCRYPTION.keySource = source;

  // The wasm cipher is needed for TWO things:
  //   1) encrypting /api/ext responses (the ENCRYPT_SCRAPERS switch), and
  //   2) decrypting opaque /e/<blob> request paths (always active),
  // so it loads even when response encryption is disabled.
  const wasmPathCandidates = [
    path.join(DIST_DIR, "wasm", "crypto.wasm"),
    path.join(__dirname, "public", "wasm", "crypto.wasm"),
  ];
  const wasmPath = wasmPathCandidates.find((p) => fs.existsSync(p));
  if (!wasmPath) {
    console.warn("[cinekey] crypto.wasm not found — encryption + opaque paths OFF");
    ENCRYPTION.enabled = false;
    return;
  }
  try {
    ENCRYPTION.cipher = await cryptoKey.loadCipher(wasmPath);
  } catch (err) {
    console.warn("[cinekey] wasm cipher failed to load — encryption + opaque paths OFF:", err.message);
    ENCRYPTION.enabled = false;
    return;
  }

  if (process.env.ENCRYPT_SCRAPERS === "0") {
    ENCRYPTION.enabled = false;
    console.log(
      "[cinekey] response encryption DISABLED (ENCRYPT_SCRAPERS=0) — opaque request paths still ON",
    );
    return;
  }
  ENCRYPTION.enabled = true;
  console.log(
    `[cinekey] scraper encryption ON — key from ${source} (fp ${cryptoKey.fingerprintOf(keyHex)})`,
  );
}

/** Serialize an encrypted v1 envelope to the client. */
function sendEncrypted(plainBuf, res, status = 200) {
  const keyBytes = Buffer.from(ENCRYPTION.keyHex, "hex");
  const env = ENCRYPTION.cipher.encryptBuffer(plainBuf, keyBytes);
  res.writeHead(status, {
    "Content-Type": "application/octet-stream",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
    "X-Crypto": "cine-1",
    "Content-Length": env.length,
  });
  res.end(env);
}

/** Buffer an upstream JSON response, encrypt it, cache plaintext, respond. */
function proxyEncrypted(upRes, res, cacheKey, cacheTtl) {
  const chunks = [];
  let size = 0;
  let overflow = false;
  upRes.on("data", (c) => {
    size += c.length;
    if (size <= MAX_ENCRYPT_BODY) chunks.push(c);
    else overflow = true;
  });
  upRes.on("end", () => {
    if (overflow) {
      console.error("[cinekey] upstream response too large to encrypt");
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Response too large to encrypt" }));
      return;
    }
    const plain = Buffer.concat(chunks);
    // Cache the PLAINTEXT so redis entries survive key rotations.
    if (cacheKey) {
      redis.set(cacheKey, plain.toString("utf-8"), "EX", cacheTtl).catch(() => {});
    }
    sendEncrypted(plain, res);
  });
  upRes.on("error", () => res.end());
}

/** Simple guard for the admin endpoints (ADMIN_KEY env, optional). */
function adminAuthorized(req) {
  const expected = process.env.ADMIN_KEY;
  if (!expected) return true; // no admin key configured — open (see DEPLOY.md)
  return req.headers["x-admin-key"] === expected;
}

function handleStreamKeyStatus(res) {
  const payload = {
    version: 1,
    enabled: ENCRYPTION.enabled && !!ENCRYPTION.cipher,
    fingerprint: ENCRYPTION.keyHex ? cryptoKey.fingerprintOf(ENCRYPTION.keyHex) : null,
    keySource: ENCRYPTION.keySource,
    adminKeyProtected: !!process.env.ADMIN_KEY,
  };
  res.writeHead(200, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*",
  });
  res.end(JSON.stringify(payload));
}

function handleRotateKey(req, res) {
  if (!adminAuthorized(req)) {
    res.writeHead(403, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Invalid admin key" }));
    return;
  }
  if (!ENCRYPTION.enabled || !ENCRYPTION.cipher) {
    res.writeHead(409, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Encryption is disabled (ENCRYPT_SCRAPERS=0 or wasm missing)" }));
    return;
  }
  try {
    const newKey = cryptoKey.writeKeyFile(cryptoKey.randomKeyHex());
    ENCRYPTION.keyHex = newKey;
    ENCRYPTION.keySource = "rotated";
    console.log(`[cinekey] key ROTATED (fp ${cryptoKey.fingerprintOf(newKey)})`);
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    });
    res.end(
      JSON.stringify({
        version: 1,
        key: newKey,
        fingerprint: cryptoKey.fingerprintOf(newKey),
        note:
          "Rebuild + redeploy the frontend so the app bundle ships this key. " +
          "Scraper responses use the new key immediately; clients on the old " +
          "build cannot decrypt until they get the new bundle.",
      }),
    );
  } catch (err) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: `Rotation failed: ${err.message}` }));
  }
}

/**
 * Tunnel an HTTPS request through an HTTP proxy using the CONNECT method.
 * Returns a socket that's already connected to the upstream; the caller
 * writes a normal HTTP request through it.
 *
 * Returns null if no proxy is configured. Throws on proxy failure.
 */
function connectViaProxy(targetUrl) {
  const http = require("http");
  const target = new URL(targetUrl);
  const proxyUrl = new URL(ROTATING_PROXY_URL);

  const targetPort = parseInt(target.port, 10) || (target.protocol === "https:" ? 443 : 80);
  const proxyAuth = proxyUrl.username
    ? "Basic " + Buffer.from(`${proxyUrl.username}:${proxyUrl.password}`).toString("base64")
    : "";

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Proxy CONNECT timeout")), 12000);

    const connectReq = http.request({
      host: proxyUrl.hostname,
      port: parseInt(proxyUrl.port, 10) || 80,
      method: "CONNECT",
      path: `${target.hostname}:${targetPort}`,
      headers: proxyAuth ? { "Proxy-Authorization": proxyAuth } : {},
    });

    connectReq.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    connectReq.on("connect", (proxyRes, socket) => {
      clearTimeout(timeout);
      if (proxyRes.statusCode !== 200) {
        reject(new Error(`Proxy CONNECT failed: ${proxyRes.statusCode}`));
        return;
      }
      resolve(socket);
    });

    connectReq.end();
  });
}

/**
 * Decrypt an opaque request-path blob from /api/ext/<server>/e/<blob>.
 * Envelope v1: [0x01][12-byte nonce][chacha20 ciphertext of "<path>?<query>"]
 * — the same cinekey envelope used for responses, base64url-encoded.
 * Returns the plain path+query, or null when the blob is invalid
 * (tampered, wrong key, or garbage). Legacy clear paths bypass this.
 */
function unwrapOpaquePath(blob) {
  if (!ENCRYPTION.cipher || !ENCRYPTION.keyHex) return null;
  try {
    let b64 = blob.replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4 !== 0) b64 += "=";
    const env = Buffer.from(b64, "base64");
    if (env.length < 1 + 12 || env[0] !== 0x01) return null;
    const plain = ENCRYPTION.cipher.decryptBuffer(env, Buffer.from(ENCRYPTION.keyHex, "hex"));
    const s = plain.toString("utf-8");
    // Must look like a sane URL path (+ optional query): printable ASCII,
    // starts with "/", no whitespace, bounded length.
    if (s.length < 2 || s.length > 2048 || !/^\/[!-~]*$/.test(s)) return null;
    return s;
  } catch {
    return null;
  }
}

async function serveStreamingProxy(route, subPath, req, res) {
  // CORS: allow SPA to call us from any origin
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, Authorization, Range");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  // Reconstruct the upstream URL — preserve the original query string.
  // `req.url` still contains the raw path + query (not yet parsed).
  const rawUrl = req.url || "";
  const qIdx = rawUrl.indexOf("?");
  let queryString = qIdx >= 0 ? rawUrl.slice(qIdx) : "";

  // ── Opaque request paths (cinekey) ──
  // The client never sends the real upstream path in clear: it encrypts
  // "<subPath>?<query>" into /e/<blob> so the network tab only shows the
  // server name. Unwrap it here. Legacy clear paths keep working.
  const opaqueMatch = subPath.match(/^\/e\/([A-Za-z0-9_-]+)$/);
  if (opaqueMatch) {
    const real = unwrapOpaquePath(opaqueMatch[1]);
    if (!real) {
      res.writeHead(400, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify({ error: "Invalid opaque request path" }));
      return;
    }
    const rIdx = real.indexOf("?");
    subPath = rIdx >= 0 ? real.slice(0, rIdx) : real;
    queryString = rIdx >= 0 ? real.slice(rIdx) : "";
  }

  // Encode any spaces / non-ASCII in the path, but keep the slashes.
  const safeSubPath = encodeURI(subPath);
  const targetUrl = route.upstream + safeSubPath + queryString;

  // ── Redis cache fast-path (GET on routes with a cacheTtl) ──
  // Serves the stored upstream answer instantly; on any redis failure
  // we just fall through to the normal uncached flow.
  const cacheKey =
    route.cacheTtl && req.method === "GET" && redis
      ? `cinero:${route.prefix.replace(/\//g, "")}:${safeSubPath}${queryString}`
      : null;
  if (cacheKey) {
    try {
      const hit = await redis.get(cacheKey);
      if (hit) {
        if (ENCRYPTION.enabled && ENCRYPTION.cipher) {
          // Redis stores plaintext — encrypt on the way out so entries
          // survive key rotations.
          sendEncrypted(Buffer.from(hit, "utf-8"), res);
        } else {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "Access-Control-Allow-Origin": "*",
            "X-Redis-Cache": "HIT",
          });
          res.end(hit);
        }
        return;
      }
    } catch {
      /* redis unavailable — continue uncached */
    }
  }

  // Forward request body (small JSON; safe to buffer)
  const chunks = [];
  let totalLen = 0;
  const MAX_BODY = 256 * 1024; // 256 KB cap
  let aborted = false;

  req.on("data", (chunk) => {
    if (aborted) return;
    totalLen += chunk.length;
    if (totalLen > MAX_BODY) {
      aborted = true;
      req.destroy();
      if (!res.headersSent) {
        res.writeHead(413, { "Content-Type": "text/plain" });
        res.end("Payload Too Large");
      }
      return;
    }
    chunks.push(chunk);
  });
  req.on("error", (err) => {
    console.error(`[streaming-proxy ${route.prefix}] request read error:`, err.message);
    if (!res.headersSent) {
      res.writeHead(400, { "Content-Type": "text/plain" });
      res.end("Bad Request");
    }
  });
  req.on("end", () => {
    if (aborted) return;
    const body = Buffer.concat(chunks);

    // Parse the upstream target so the same options work both through
    // the proxy tunnel and direct.
    const target = new URL(targetUrl);
    const lib = target.protocol === "https:" ? require("https") : require("http");

    // Forward selected headers; drop hop-by-hop ones.
    const inHeaders = req.headers || {};
    const outHeaders = {
      "User-Agent": inHeaders["user-agent"] || "p-stream-streaming-proxy/1.0",
      Accept: inHeaders["accept"] || "application/json, */*",
      "Accept-Language": inHeaders["accept-language"] || "en-US,en;q=0.9",
      Host: target.hostname,
    };
    if (inHeaders["content-type"]) {
      outHeaders["Content-Type"] = inHeaders["content-type"];
    }
    if (inHeaders["x-mal-client-id"]) {
      // Official MAL API v2 auth (X-MAL-CLIENT-ID) must reach upstream.
      outHeaders["X-MAL-CLIENT-ID"] = inHeaders["x-mal-client-id"];
    }
    if (inHeaders["range"]) {
      // Important for HLS byte-range requests on MP4 streams.
      outHeaders["Range"] = inHeaders["range"];
    }
    if (body.length > 0) {
      outHeaders["Content-Length"] = body.length;
    }

    function sendUpstream(socket) {
      const requestOpts = {
        method: req.method,
        hostname: target.hostname,
        port: parseInt(target.port, 10) || (target.protocol === "https:" ? 443 : 80),
        path: target.pathname + target.search,
        headers: outHeaders,
        timeout: route.timeout || 20000, // per-route; default 20s
      };
      if (socket) {
        // Reuse the proxy tunnel socket — no new TCP connection.
        requestOpts.socket = socket;
        requestOpts.agent = false;
        requestOpts.servername = target.hostname; // SNI for TLS
      }
      const upstreamReq = lib.request(requestOpts, (upRes) => {
        const upStatus = upRes.statusCode || 502;
        const upCt = (upRes.headers["content-type"] || "").toLowerCase();

        // Encrypted JSON scraping responses (the whole point of cinekey):
        // buffer, cache plaintext, respond with a ChaCha20 envelope.
        if (
          ENCRYPTION.enabled &&
          ENCRYPTION.cipher &&
          upStatus === 200 &&
          upCt.includes("json")
        ) {
          return proxyEncrypted(upRes, res, cacheKey, route.cacheTtl);
        }

        // Pass through status + content-type + relevant headers.
        const passHeaders = {
          "Content-Type": upRes.headers["content-type"] || "application/json",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        };
        // Pass through content-length + range-related headers for media.
        for (const h of ["content-length", "content-range", "accept-ranges", "etag", "last-modified"]) {
          if (upRes.headers[h]) passHeaders[h] = upRes.headers[h];
        }
        res.writeHead(upStatus, passHeaders);
        if (!ENCRYPTION.enabled && cacheKey && upStatus === 200) {
          // Legacy plaintext cache path (only used when encryption is off).
          const bodyChunks = [];
          let cachedSize = 0;
          let overflow = false;
          upRes.on("data", (c) => {
            cachedSize += c.length;
            if (cachedSize <= MAX_CACHE_BODY) bodyChunks.push(c);
            else overflow = true;
          });
          upRes.on("end", () => {
            res.end();
            if (!overflow) {
              const payload = Buffer.concat(bodyChunks).toString("utf-8");
              redis
                .set(cacheKey, payload, "EX", route.cacheTtl)
                .catch(() => {});
            }
          });
          upRes.on("error", () => res.end());
        } else {
          upRes.pipe(res);
        }
      });
      upstreamReq.on("timeout", () => {
        console.error(`[streaming-proxy ${route.prefix}] upstream timeout: ${targetUrl}`);
        upstreamReq.destroy();
        if (!res.headersSent) {
          res.writeHead(504, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "Upstream timeout", upstream: route.upstream }));
        }
      });
      upstreamReq.on("error", (err) => {
        console.error(`[streaming-proxy ${route.prefix}] upstream error${socket ? " (via proxy)" : " (direct)"}:`, err.message);
        if (!res.headersSent) {
          // 502 = bad gateway — player will treat source as failed and fall through.
          res.writeHead(502, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: `Upstream error: ${err.message}`, upstream: route.upstream }));
        } else {
          res.end();
        }
      });
      if (body.length > 0) upstreamReq.write(body);
      upstreamReq.end();
    }

    // Routes marked `tunnel: true` go through the rotating proxy
    // first to bypass per-IP rate limits; on any proxy failure we fall
    // back to a direct request so the app keeps working.
    if (route.tunnel && ROTATING_PROXY_URL) {
      connectViaProxy(targetUrl)
        .then((socket) => sendUpstream(socket))
        .catch((err) => {
          console.warn(`[streaming-proxy ${route.prefix}] proxy failed, falling back to direct:`, err.message);
          sendUpstream(null);
        });
    } else {
      sendUpstream(null);
    }
  });
}

function serve(req, res) {
  const parsed = url.parse(req.url, true);
  let pathname = decodeURIComponent(parsed.pathname || "/");

  // Normalize: strip trailing slash (except root)
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }

  // Streaming source reverse proxies — must be handled BEFORE the SPA fallback
  for (const route of STREAMING_PROXY_ROUTES) {
    if (pathname.startsWith(route.prefix)) {
      const subPath = pathname.slice(route.prefix.length - 1); // keep leading "/"
      return serveStreamingProxy(route, subPath, req, res);
    }
  }

  // Admin endpoints for the scraper-encryption key (cinekey)
  if (pathname === "/api/admin/stream-key") {
    return handleStreamKeyStatus(res);
  }
  if (pathname === "/api/admin/rotate-stream-key" && req.method === "POST") {
    return handleRotateKey(req, res);
  }

  // Never-cache routes
  const isNeverCache = NEVER_CACHE.has(pathname);

  // Try the actual file
  let filePath = safeJoin(DIST_DIR, pathname);
  if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    return sendFile(res, filePath, isNeverCache);
  }

  // Try index.html inside the directory
  if (filePath && fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
    const idx = path.join(filePath, "index.html");
    if (fs.existsSync(idx)) return sendFile(res, idx, true);
  }

  // SPA fallback: serve /index.html for any unknown route
  const fallback = path.join(DIST_DIR, "index.html");
  if (fs.existsSync(fallback)) return sendFile(res, fallback, true);

  res.statusCode = 404;
  res.setHeader("Content-Type", "text/plain");
  res.end("Not Found");
}

function sendFile(res, filePath, neverCache) {
  const ext = path.extname(filePath).toLowerCase();
  const mime = MIME_TYPES[ext] || "application/octet-stream";

  try {
    const stat = fs.statSync(filePath);
    res.statusCode = 200;
    res.setHeader("Content-Type", mime);
    res.setHeader("Content-Length", stat.size);

    if (neverCache) {
      res.setHeader("Cache-Control", "public, max-age=0, s-maxage=0, must-revalidate");
    } else if (ext === ".js" || ext === ".mjs" || ext === ".css" || ext === ".woff" || ext === ".woff2" || ext === ".wasm") {
      // Fingerprinted assets under /assets/ are safe to cache for a year
      if (filePath.includes("/assets/")) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else if (ext === ".wasm") {
        // The crypto wasm carries the (rotatable) deployment key — never
        // let browsers hold a stale copy after a rotation + rebuild.
        res.setHeader("Cache-Control", "no-store");
      } else {
        res.setHeader("Cache-Control", "public, max-age=86400");
      }
    } else if (ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".gif" || ext === ".webp" || ext === ".svg" || ext === ".ico") {
      res.setHeader("Cache-Control", "public, max-age=604800");
    } else {
      res.setHeader("Cache-Control", "public, max-age=0, must-revalidate");
    }

    // Security headers
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("X-XSS-Protection", "1; mode=block");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");

    const stream = fs.createReadStream(filePath);
    stream.on("error", (err) => {
      console.error(`Read error for ${filePath}:`, err);
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "text/plain");
        res.end("Internal Server Error");
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  } catch (err) {
    console.error(`Stat error for ${filePath}:`, err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "text/plain");
    res.end("Internal Server Error");
  }
}

const server = http.createServer((req, res) => {
  // CORS preflight for the optional /proxy endpoint
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    });
    res.end();
    return;
  }
  serve(req, res);
});

server.listen(PORT, HOST, () => {
  console.log(`P-Stream static server listening on http://${HOST}:${PORT}`);
  console.log(`Serving files from: ${DIST_DIR}`);
  console.log(`Press Ctrl+C to stop.`);
});

initEncryption().catch((err) =>
  console.warn("[cinekey] init error — encryption OFF:", err.message),
);

// Graceful shutdown
function shutdown(sig) {
  console.log(`\n${sig} received, shutting down...`);
  server.close(() => {
    console.log("Server closed.");
    process.exit(0);
  });
  // Force-close after 5s if connections are stuck
  setTimeout(() => process.exit(1), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
