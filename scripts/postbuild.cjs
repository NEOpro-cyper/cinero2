#!/usr/bin/env node
/**
 * postbuild — runs after `vite build`:
 *   1. Resolve the deployment stream key:
 *        STREAM_KEY env → data/stream-key.txt → generate + persist
 *   2. Inject it as the "cinekey" custom section into
 *      dist/wasm/crypto.wasm (the browser reads it from there — the
 *      key never appears in any JS bundle).
 *
 * server.js reads the same key (env → same file), so a build and the
 * server on the same machine always agree. For split deployments
 * (e.g. static build on Vercel + server elsewhere) set STREAM_KEY on
 * the build AND the server to the same value.
 */
const fs = require("fs");
const path = require("path");
const cryptoKey = require("./cryptoKey.cjs");

const ROOT = path.resolve(__dirname, "..");
const DIST_WASM = path.join(ROOT, "dist", "wasm", "crypto.wasm");

if (!fs.existsSync(DIST_WASM)) {
  // PWA/other builds may not include public/ — nothing to inject into.
  console.warn("[postbuild] dist/wasm/crypto.wasm not found — skipping key injection");
  process.exit(0);
}

const isProd = process.env.NODE_ENV === "production";
const { keyHex, source } = cryptoKey.resolveKey(process.env.STREAM_KEY, isProd);
const injected = cryptoKey.injectKeyIntoWasm(fs.readFileSync(DIST_WASM), keyHex);
fs.writeFileSync(DIST_WASM, injected);

console.log(
  `[postbuild] stream key injected into dist/wasm/crypto.wasm ` +
    `(source: ${source}, fp ${cryptoKey.fingerprintOf(keyHex)})`,
);
