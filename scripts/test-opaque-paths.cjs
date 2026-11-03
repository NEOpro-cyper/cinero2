/**
 * Opaque request-path test (cinekey request hiding).
 *
 * The browser encrypts the real upstream path+query into
 *   /api/ext/<server>/e/<blob>
 * so the network tab never shows the fetch structure. This test:
 *   1. mirrors the client (src/utils/wasmCrypto.ts encryptPathToBlob)
 *      using the SAME wasm binary via scripts/cryptoKey.cjs,
 *   2. fires blobs at server.js against a mock upstream and asserts the
 *      upstream received the EXACT original path+query,
 *   3. asserts blobs are deterministic per target and differ across
 *      targets,
 *   4. asserts legacy clear paths still proxy (rollback safety),
 *   5. asserts garbage blobs get a clean 400.
 */
const { spawn } = require("child_process");
const http = require("http");
const crypto = require("crypto");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const MOCK_PORT = 46940;
const SRV_PORT = 46941;
const KEY = crypto.randomBytes(32).toString("hex");
const PAYLOAD = JSON.stringify({ ok: true, streams: ["https://cdn.example/hls.m3u8"] });

const seen = []; // req.url values received by the mock upstream
const mock = http.createServer((req, res) => {
  seen.push(req.url);
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(PAYLOAD);
});

function request(urlStr) {
  return new Promise((resolve, reject) => {
    http.get(urlStr, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () =>
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
      );
    }).on("error", reject);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await new Promise((r) => mock.listen(MOCK_PORT, r));

  const srv = spawn("node", ["server.js"], {
    cwd: REPO,
    env: {
      ...process.env,
      PORT: String(SRV_PORT),
      STREAM_KEY: KEY,
      NODE_ENV: "production",
      VIDLINK_UPSTREAM: `http://127.0.0.1:${MOCK_PORT}`,
      VIDFAST_UPSTREAM: `http://127.0.0.1:${MOCK_PORT}`,
      ANIVEXA_UPSTREAM: `http://127.0.0.1:${MOCK_PORT}`,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  srv.stderr.on("data", () => {});
  let log = "";
  srv.stdout.on("data", (d) => (log += d.toString()));
  for (let i = 0; i < 50 && !log.includes("listening on"); i++) await wait(100);

  // ── mirror of the client-side encryptPathToBlob (same wasm) ──
  const { loadCipher } = require(path.join(REPO, "scripts", "cryptoKey.cjs"));
  const cipher = await loadCipher(path.join(REPO, "public", "wasm", "crypto.wasm"));
  const ex = cipher.exports;
  const keyBytes = Buffer.from(KEY, "hex");

  const write = (buf) => {
    const p = ex.alloc(buf.length);
    new Uint8Array(ex.memory.buffer).set(buf, p);
    return p;
  };

  function encryptBlob(target) {
    const pt = Buffer.from(target, "utf8");
    // deterministic nonce: keystream(counter=0, zero nonce) XOR pt[0..12)
    const nonce = Buffer.alloc(12);
    pt.copy(nonce, 0, 0, Math.min(12, pt.length));
    const noncePtr = write(nonce);
    ex.chacha20_xor(write(keyBytes), write(Buffer.alloc(12)), noncePtr, 12, 0);
    const derived = Buffer.from(new Uint8Array(ex.memory.buffer).slice(noncePtr, noncePtr + 12));
    // real envelope: keystream(counter=1, derived nonce)
    const bufPtr = write(pt);
    ex.chacha20_xor(write(keyBytes), write(derived), bufPtr, pt.length, 1);
    const ct = Buffer.from(new Uint8Array(ex.memory.buffer).slice(bufPtr, bufPtr + pt.length));
    const env = Buffer.concat([Buffer.from([1]), derived, ct]);
    return env.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  let failed = false;
  const check = (ok, label, extra) => {
    console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : ` — ${extra}`}`);
    if (!ok) failed = true;
  };

  // 1+2. blob unwraps to the exact upstream path+query, response decrypts
  const cases = [
    ["/api/ext/olympus", "/api/movie/1507696?data=en"],
    ["/api/ext/zeus", "/api/tv/1507696/1/8?server=1&worker=1&data=en"],
    ["/api/ext/kronos", "/watch/anikoto/99/sub/anikoto-1?worker=1&data=en"],
  ];
  for (const [base, target] of cases) {
    const blob = encryptBlob(target);
    const res = await request(`http://127.0.0.1:${SRV_PORT}${base}/e/${blob}`);
    const ct = res.headers["content-type"] || "";
    let plain = "";
    try {
      plain = cipher.decryptBuffer(res.body, keyBytes).toString("utf8");
    } catch (e) {
      plain = `DECRYPT FAIL: ${e.message}`;
    }
    const upstreamSaw = seen[seen.length - 1];
    check(
      res.status === 200 &&
        ct.includes("application/octet-stream") &&
        plain === PAYLOAD &&
        upstreamSaw === target,
      `${base}/e/${blob.slice(0, 16)}… → upstream saw "${upstreamSaw}"`,
      `status=${res.status} ct=${ct} upstream="${upstreamSaw}" decrypt="${plain.slice(0, 60)}"`,
    );
  }

  // 3. deterministic per target, different across targets
  check(encryptBlob("/api/movie/1?data=en") === encryptBlob("/api/movie/1?data=en"),
    "same target → same blob (stable, cache-friendly)");
  check(encryptBlob("/api/movie/1?data=en") !== encryptBlob("/api/movie/2?data=en"),
    "different targets → different blobs");

  // 4. legacy clear path still proxies (stale-client / rollback safety)
  const legacy = await request(
    `http://127.0.0.1:${SRV_PORT}/api/ext/olympus/api/movie/1507696?data=en`,
  );
  const legacySaw = seen[seen.length - 1];
  check(
    legacy.status === 200 &&
      (legacy.headers["content-type"] || "").includes("octet-stream") &&
      legacySaw === "/api/movie/1507696?data=en",
    "legacy clear path still proxies",
    `status=${legacy.status} upstream="${legacySaw}"`,
  );

  // 5. garbage blob → 400 (never forwarded upstream)
  const seenBefore = seen.length;
  const bad = await request(`http://127.0.0.1:${SRV_PORT}/api/ext/olympus/e/AAAAAAAAAAAAAAAAAAAA`);
  check(bad.status === 400 && seen.length === seenBefore,
    "garbage blob → 400, nothing forwarded upstream",
    `status=${bad.status} upstreamCalls=${seen.length - seenBefore}`);

  srv.kill("SIGTERM");
  mock.close();
  console.log(failed ? "OPAQUE PATH TESTS FAILED" : "ALL OPAQUE PATH TESTS PASSED");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
