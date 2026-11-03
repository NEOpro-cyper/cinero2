#!/usr/bin/env node
/**
 * End-to-end test of the cinekey scraper-encryption system:
 *   1. mock upstream (plain JSON) → server.js /api/ext proxy
 *   2. response must be a cinekey v1 envelope (binary, not JSON)
 *   3. wasm decrypt with the ACTIVE key must restore the JSON
 *   4. admin status + rotation must behave (open when no ADMIN_KEY,
 *      guarded when set; old key breaks, new key works)
 *   5. ENCRYPT_SCRAPERS=0 kill switch serves plaintext again
 *
 * NOTE: kill any leaked `node server.js` processes before running:
 *   pkill -f "node server.js"
 */
const http = require("http");
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const cryptoKey = require("./cryptoKey.cjs");

const MOCK_PORT = 45981;
const SRV_PORT = 45982;
const KEY_B = "b".repeat(64);

const MOCK_JSON = JSON.stringify({
  sourceId: "zoko",
  stream: { playlist: "https://example.invalid/hls/master.m3u8" },
  captions: [{ lang: "en", url: "https://example.invalid/subs/en.srt" }],
});

function startMock() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(MOCK_JSON);
    });
    srv.listen(MOCK_PORT, () => resolve(srv));
  });
}

function startServer(env) {
  const { spawn } = require("child_process");
  const child = spawn("node", ["server.js"], {
    cwd: path.resolve(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(SRV_PORT),
      ZOKO_UPSTREAM: `http://127.0.0.1:${MOCK_PORT}`,
      REDIS_URL: "",
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (d) => process.stdout.write(`  [srv] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`  [srv!] ${d}`));
  return child;
}

function request(pathName, opts = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: SRV_PORT,
        path: pathName,
        method: opts.method || "GET",
        headers: opts.headers || {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function waitReady() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await request("/api/admin/stream-key");
      if (r.status === 200) {
        const data = JSON.parse(r.body.toString());
        if (data.enabled === true) return data;
        if (data.enabled === false && i > 20)
          throw new Error("encryption did not come up: " + r.body);
      }
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("server never became ready with encryption enabled");
}

async function decryptWithKey(envBuf, keyHex) {
  const cipher = await cryptoKey.loadCipher(
    path.join(__dirname, "..", "public", "wasm", "crypto.wasm"),
  );
  return cipher.decryptBuffer(envBuf, Buffer.from(keyHex, "hex")).toString("utf-8");
}

(async () => {
  let child = null;
  const mock = await startMock();
  try {
    const distWasm = fs.readFileSync(path.join(__dirname, "..", "dist", "wasm", "crypto.wasm"));
    const BUILD_KEY = cryptoKey.keyFromWasm(distWasm);
    assert.ok(BUILD_KEY, "dist wasm carries an injected key");
    // Simulate the real build/server flow: the key file (what postbuild
    // persists) must hold the same key the dist wasm carries.
    cryptoKey.writeKeyFile(BUILD_KEY);

    // ── phase 1: encryption ON with the build-resolved key ──
    child = startServer({});
    const status1 = await waitReady();
    assert.strictEqual(status1.enabled, true, "status reports enabled");
    assert.strictEqual(
      status1.fingerprint,
      cryptoKey.fingerprintOf(BUILD_KEY),
      "server key fingerprint = build-injected key",
    );
    console.log("✓ status endpoint reports enabled + build/server key agreement");

    const res1 = await request("/api/ext/zoko/api/mal/sub/123/1");
    assert.strictEqual(res1.status, 200, "proxy responds 200");
    assert.strictEqual(res1.headers["content-type"], "application/octet-stream", "wire type is binary");
    assert.strictEqual(res1.headers["x-crypto"], "cine-1", "crypto header present");
    assert.strictEqual(res1.body[0], 1, "version byte = 1");
    assert.ok(!res1.body.toString("utf-8").includes("playlist"), "raw body does NOT leak the playlist URL");
    console.log("✓ /api/ext response is an encrypted envelope, no plaintext leak in wire");

    const plain1 = await decryptWithKey(res1.body, BUILD_KEY);
    assert.strictEqual(plain1, MOCK_JSON, "decrypt with ACTIVE key restores exact JSON");
    console.log("✓ wasm decrypt with active key → exact original JSON");

    // ── phase 2: rotation ──
    const rot1 = await request("/api/admin/rotate-stream-key", { method: "POST" });
    assert.strictEqual(rot1.status, 200, "rotation allowed without ADMIN_KEY when unset");
    const rot1Data = JSON.parse(rot1.body.toString());
    assert.notStrictEqual(rot1Data.key, BUILD_KEY, "new key differs");
    console.log("✓ key rotated (open mode — set ADMIN_KEY to lock this)");

    const res2 = await request("/api/ext/zoko/api/mal/sub/123/1");
    const withNew = await decryptWithKey(res2.body, rot1Data.key).catch(() => null);
    assert.strictEqual(withNew, MOCK_JSON, "new key decrypts fine");
    const withOld = await decryptWithKey(res2.body, BUILD_KEY).catch(() => null);
    assert.notStrictEqual(withOld, MOCK_JSON, "OLD key no longer decrypts (broken as expected)");
    console.log("✓ rotation: new key works, old key broken (the accepted trade-off)");

    // ── phase 3: ADMIN_KEY guard ──
    child.kill();
    child = startServer({ STREAM_KEY: KEY_B, ADMIN_KEY: "sekrit" });
    await waitReady();
    const rot2 = await request("/api/admin/rotate-stream-key", { method: "POST" });
    assert.strictEqual(rot2.status, 403, "rotation rejected without admin key");
    const rot3 = await request("/api/admin/rotate-stream-key", {
      method: "POST",
      headers: { "x-admin-key": "wrong" },
    });
    assert.strictEqual(rot3.status, 403, "rotation rejected with wrong admin key");
    const rot4 = await request("/api/admin/rotate-stream-key", {
      method: "POST",
      headers: { "x-admin-key": "sekrit" },
    });
    assert.strictEqual(rot4.status, 200, "rotation allowed with correct admin key");
    console.log("✓ ADMIN_KEY guard works (403 / 403 / 200)");

    const keyFile = fs.readFileSync(cryptoKey.KEY_FILE, "utf8").trim();
    assert.strictEqual(
      cryptoKey.normalizeKeyHex(keyFile),
      JSON.parse(rot4.body.toString()).key,
      "rotation persisted to key file",
    );
    fs.rmSync(cryptoKey.KEY_FILE, { force: true });
    console.log("✓ rotated key persisted to data/stream-key.txt (then cleaned up)");

    child.kill();
    child = null;

    // ── phase 4: kill switch ──
    child = startServer({ STREAM_KEY: KEY_B, ENCRYPT_SCRAPERS: "0" });
    await new Promise((r) => setTimeout(r, 1200));
    const res3 = await request("/api/ext/zoko/api/mal/sub/123/1");
    assert.strictEqual(res3.headers["content-type"], "application/json", "kill switch serves JSON");
    assert.strictEqual(res3.body.toString(), MOCK_JSON, "kill switch serves plaintext");
    child.kill();
    child = null;
    console.log("✓ ENCRYPT_SCRAPERS=0 kill switch serves plaintext");

    console.log("\nALL E2E TESTS PASSED");
  } finally {
    if (child) child.kill();
    mock.close();
  }
  process.exit(0);
})().catch((err) => {
  console.error("E2E FAILED:", err.message);
  process.exit(1);
});
