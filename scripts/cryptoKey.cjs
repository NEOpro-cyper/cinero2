/**
 * cinekey — shared key + envelope helpers (CommonJS, zero deps).
 *
 * Used by:
 *   • server.js            — load wasm, encrypt /api/ext responses, rotate key
 *   • scripts/postbuild.cjs— inject the deployment key into dist wasm
 *   • scripts/test-*.cjs   — end-to-end verification
 *
 * Envelope format v1: [ 0x01 ][ 12-byte nonce ][ ChaCha20 ciphertext ]
 * Key file:           data/stream-key.txt (64 hex chars = 32 bytes, gitignored)
 * Key precedence:     STREAM_KEY env → key file → (prod) generate + persist
 *                     → (dev) DEFAULT_DEV_KEY
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.resolve(__dirname, "..");
const KEY_FILE = path.join(ROOT, "data", "stream-key.txt");
const NONCE_LEN = 12;
const KEY_LEN = 32;
const VERSION = 0x01;
const CUSTOM_SECTION_NAME = "cinekey";
/** 32-byte dev fallback so local dev works before the first rotation. */
const DEFAULT_DEV_KEY =
  "63696e65666f726b2d6465762d6b65792d303132333435363738396162636465";

// ── key handling ───────────────────────────────────────────────────

function randomKeyHex() {
  return crypto.randomBytes(KEY_LEN).toString("hex");
}

function normalizeKeyHex(hex) {
  const clean = String(hex || "").trim().toLowerCase().replace(/[^0-9a-f]/g, "");
  if (clean.length !== KEY_LEN * 2) return null;
  return clean;
}

function fingerprintOf(keyHex) {
  const buf = Buffer.from(keyHex, "hex");
  return crypto.createHash("sha256").update(buf).digest("hex").slice(0, 8);
}

/**
 * Resolve the active key.
 * envKey:  process.env.STREAM_KEY (optional override)
 * isProd:  production resolves unknown keys by generating + persisting
 */
function resolveKey(envKey, isProd) {
  const fromEnv = normalizeKeyHex(envKey);
  if (fromEnv) return { keyHex: fromEnv, source: "env" };
  try {
    const fromFile = normalizeKeyHex(fs.readFileSync(KEY_FILE, "utf8"));
    if (fromFile) return { keyHex: fromFile, source: "file" };
  } catch {
    /* no key file yet */
  }
  if (isProd) {
    const generated = writeKeyFile(randomKeyHex());
    return { keyHex: generated, source: "generated" };
  }
  return { keyHex: DEFAULT_DEV_KEY, source: "dev-default" };
}

/** Persist a key to the key file (returns the normalized hex). */
function writeKeyHex(keyHex) {
  const clean = normalizeKeyHex(keyHex);
  if (!clean) throw new Error("stream key must be exactly 64 hex chars (32 bytes)");
  fs.mkdirSync(path.dirname(KEY_FILE), { recursive: true });
  fs.writeFileSync(KEY_FILE, clean + "\n", { mode: 0o600 });
  return clean;
}
// alias with the clearer name used by the rotation endpoint
const writeKeyFile = writeKeyHex;

// ── wasm binary custom-section handling ────────────────────────────

function readLeb128(buf, offset) {
  let result = 0;
  let shift = 0;
  let pos = offset;
  for (;;) {
    const byte = buf[pos];
    pos += 1;
    result += (byte & 0x7f) * Math.pow(2, shift);
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result, next: pos };
}

function writeLeb128(value) {
  const out = [];
  let v = value;
  do {
    let byte = v & 0x7f;
    v = Math.floor(v / 128);
    if (v > 0) byte |= 0x80;
    out.push(byte);
  } while (v > 0);
  return Buffer.from(out);
}

/** Extract the payload of the "cinekey" custom section, if present. */
function readCustomSection(wasmBuf, name = CUSTOM_SECTION_NAME) {
  if (wasmBuf.length < 8) return null;
  if (wasmBuf[0] !== 0x00 || wasmBuf[1] !== 0x61 || wasmBuf[2] !== 0x73 || wasmBuf[3] !== 0x6d) {
    return null; // not a wasm binary
  }
  let pos = 8;
  while (pos < wasmBuf.length) {
    const id = wasmBuf[pos];
    pos += 1;
    const { value: size, next } = readLeb128(wasmBuf, pos);
    pos = next;
    if (id === 0) {
      // custom section: name (len-prefixed) then payload
      const { value: nameLen, next: nameStart } = readLeb128(wasmBuf, pos);
      const nameEnd = nameStart + nameLen;
      const sectionName = wasmBuf.slice(nameStart, nameEnd).toString("utf8");
      const payloadStart = nameEnd;
      const payloadEnd = pos + size;
      if (sectionName === name) {
        return wasmBuf.slice(payloadStart, payloadEnd);
      }
    }
    pos += size;
  }
  return null;
}

/** Append a custom section (name + payload) to a wasm binary. */
function appendCustomSection(wasmBuf, payload, name = CUSTOM_SECTION_NAME) {
  const nameBuf = Buffer.from(name, "utf8");
  const body = Buffer.concat([writeLeb128(nameBuf.length), nameBuf, payload]);
  return Buffer.concat([wasmBuf, Buffer.from([0x00]), writeLeb128(body.length), body]);
}

/** Inject a hex key into a wasm binary (idempotent-ish: appends; readers use the LAST match). */
function injectKeyIntoWasm(wasmBuf, keyHex) {
  const clean = normalizeKeyHex(keyHex);
  if (!clean) throw new Error("invalid key hex for wasm injection");
  return appendCustomSection(wasmBuf, Buffer.from(clean, "hex"));
}

/**
 * Read the key from a wasm binary's custom sections. Later sections
 * win, so re-injection naturally overrides an earlier key.
 */
function keyFromWasm(wasmBuf) {
  const payload = readCustomSection(wasmBuf);
  if (!payload || payload.length !== KEY_LEN) return null;
  return payload.toString("hex");
}

// ── wasm cipher loading + envelope helpers ─────────────────────────

/**
 * Load the ChaCha20 wasm module and return { encryptBuffer, decryptBuffer }.
 * Works identically in Node (server) and — via the TS twin — in browsers.
 */
async function loadCipher(wasmPath) {
  const wasmBuf = fs.readFileSync(wasmPath);
  const { instance } = await WebAssembly.instantiate(wasmBuf, {});
  const ex = instance.exports;

  function writeBytes(bytes) {
    const ptr = ex.alloc(bytes.length);
    const mem = new Uint8Array(ex.memory.buffer);
    mem.set(bytes, ptr);
    return ptr;
  }

  function xorWithKeystream(keyBytes, nonceBytes, bufBytes, counter = 1) {
    const keyPtr = writeBytes(keyBytes);
    const noncePtr = writeBytes(nonceBytes);
    const bufPtr = writeBytes(bufBytes);
    ex.chacha20_xor(keyPtr, noncePtr, bufPtr, bufBytes.length, counter);
    return new Uint8Array(ex.memory.buffer).slice(bufPtr, bufPtr + bufBytes.length);
  }

  return {
    exports: ex,
    /** Buffer -> envelope Buffer: [0x01, nonce(12), ciphertext] */
    encryptBuffer(plainBuf, keyBytes) {
      const nonce = crypto.randomBytes(NONCE_LEN);
      const ct = xorWithKeystream(keyBytes, nonce, plainBuf, 1);
      return Buffer.concat([Buffer.from([VERSION]), nonce, Buffer.from(ct)]);
    },
    /** envelope Buffer -> plain Buffer (throws on bad envelope) */
    decryptBuffer(envBuf, keyBytes) {
      if (envBuf.length < 1 + NONCE_LEN || envBuf[0] !== VERSION) {
        throw new Error("not a cinekey v1 envelope");
      }
      const nonce = envBuf.slice(1, 1 + NONCE_LEN);
      const ct = envBuf.slice(1 + NONCE_LEN);
      const plain = xorWithKeystream(keyBytes, nonce, ct, 1);
      return Buffer.from(plain);
    },
  };
}

module.exports = {
  ROOT,
  KEY_FILE,
  KEY_LEN,
  NONCE_LEN,
  VERSION,
  CUSTOM_SECTION_NAME,
  DEFAULT_DEV_KEY,
  randomKeyHex,
  normalizeKeyHex,
  fingerprintOf,
  resolveKey,
  writeKeyFile,
  writeKeyHex,
  readCustomSection,
  appendCustomSection,
  injectKeyIntoWasm,
  keyFromWasm,
  loadCipher,
};
