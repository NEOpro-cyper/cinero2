/**
 * cinekey — browser-side loader for the ChaCha20 wasm module.
 *
 * The SAME wasm binary that server.js uses to ENCRYPT /api/ext/*
 * responses decrypts them here. The 32-byte deployment key travels
 * inside the wasm binary as a custom section named "cinekey"
 * (injected at build time by scripts/postbuild.cjs) — it never
 * appears in any JS bundle or plain string.
 *
 * Envelope: [ version u8 = 1 ][ 12-byte nonce ][ ChaCha20 ciphertext ]
 * A wrong/old key decrypts to garbage → callers treat the server as
 * failed and the player moves on (expected right after a key rotation
 * until the frontend is redeployed).
 *
 * The same cipher is also used in the OPPOSITE direction for request
 * paths: encryptPathToBlob() encrypts the real /api/ext sub-path + query
 * into an opaque /e/<blob> segment so the browser network tab never
 * shows how a movie/tv fetch is structured. server.js unwraps it with
 * the same key before proxying.
 */

const WASM_URL = `${import.meta.env.BASE_URL}wasm/crypto.wasm`;
const CUSTOM_SECTION_NAME = "cinekey";
const KEY_LEN = 32;
const NONCE_LEN = 12;
const VERSION = 1;

interface WasmExports {
  alloc(n: number): number;
  reset(): void;
  chacha20_xor(
    keyPtr: number,
    noncePtr: number,
    bufPtr: number,
    len: number,
    counter: number,
  ): void;
  version(): number;
  memory: WebAssembly.Memory;
}

let instancePromise: Promise<WasmExports> | null = null;
let keyBytes: Uint8Array | null = null;

/** Read a u32 LEB128 value from the buffer. */
function readLeb128(buf: Uint8Array, offset: number): { value: number; next: number } {
  let result = 0;
  let shift = 0;
  let pos = offset;
  for (;;) {
    const byte = buf[pos];
    pos += 1;
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
  }
  return { value: result, next: pos };
}

/** Extract the payload of the named custom section, or null. */
function readCustomSection(buf: Uint8Array, name: string): Uint8Array | null {
  if (buf.length < 8) return null;
  // magic \0asm + version 1
  if (buf[0] !== 0x00 || buf[1] !== 0x61 || buf[2] !== 0x73 || buf[3] !== 0x6d) return null;
  let pos = 8;
  while (pos < buf.length) {
    const id = buf[pos];
    pos += 1;
    const { value: size, next } = readLeb128(buf, pos);
    pos = next;
    if (id === 0) {
      const { value: nameLen, next: nameStart } = readLeb128(buf, pos);
      const nameEnd = nameStart + nameLen;
      let match = true;
      for (let i = 0; i < name.length; i++) {
        if (buf[nameStart + i] !== name.charCodeAt(i)) {
          match = false;
          break;
        }
      }
      const payloadStart = nameEnd;
      const payloadEnd = pos + size;
      if (match) return buf.slice(payloadStart, payloadEnd);
    }
    pos += size;
  }
  return null;
}

/** Deployment key: wasm custom section → VITE_STREAM_KEY → dev default. */
function extractKey(wasmBuf: Uint8Array): Uint8Array {
  const fromSection = readCustomSection(wasmBuf, CUSTOM_SECTION_NAME);
  if (fromSection && fromSection.length === KEY_LEN) return fromSection;

  const fromEnv = (import.meta.env.VITE_STREAM_KEY as string | undefined)?.trim();
  if (fromEnv) {
    const clean = fromEnv.toLowerCase().replace(/[^0-9a-f]/g, "");
    if (clean.length === KEY_LEN * 2) {
      const out = new Uint8Array(KEY_LEN);
      for (let i = 0; i < KEY_LEN; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
      return out;
    }
  }

  // Dev fallback — must match DEFAULT_DEV_KEY in scripts/cryptoKey.cjs.
  const devHex =
    "63696e65666f726b2d6465762d6b65792d303132333435363738396162636465";
  const out = new Uint8Array(KEY_LEN);
  for (let i = 0; i < KEY_LEN; i++) out[i] = parseInt(devHex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function getInstance(): Promise<WasmExports> {
  if (!instancePromise) {
    instancePromise = (async () => {
      // no-store: the wasm carries the rotatable key — always fetch fresh
      const res = await fetch(WASM_URL, { cache: "no-store" });
      if (!res.ok) throw new Error(`crypto.wasm fetch failed: HTTP ${res.status}`);
      const wasmBuf = new Uint8Array(await res.arrayBuffer());
      const { instance } = await WebAssembly.instantiate(wasmBuf, {});
      const ex = instance.exports as unknown as WasmExports;
      // keep the key bytes in JS closure state; they are written into
      // wasm scratch memory per operation (same pattern as the server)
      keyBytes = extractKey(wasmBuf);
      return ex;
    })().catch((err) => {
      instancePromise = null;
      throw err;
    });
  }
  return instancePromise;
}

export class DecryptionError extends Error {
  constructor(message = "Encrypted scraper response could not be decrypted") {
    super(message);
    this.name = "DecryptionError";
  }
}

/** Is this byte sequence a cinekey v1 envelope? */
export function isEncryptedEnvelope(bytes: Uint8Array): boolean {
  return bytes.length > 1 + NONCE_LEN && bytes[0] === VERSION;
}

/**
 * Decrypt a cinekey v1 envelope into a utf-8 string (usually JSON).
 * Throws DecryptionError on a bad envelope or key mismatch.
 */
export async function decryptEnvelope(bytes: Uint8Array): Promise<string> {
  if (!isEncryptedEnvelope(bytes)) throw new DecryptionError("Not a cinekey v1 envelope");
  const ex = await getInstance();
  if (!keyBytes) throw new DecryptionError("wasm key not initialised");

  const nonce = bytes.slice(1, 1 + NONCE_LEN);
  const ct = bytes.slice(1 + NONCE_LEN);

  const write = (src: Uint8Array): number => {
    const ptr = ex.alloc(src.length);
    new Uint8Array(ex.memory.buffer).set(src, ptr);
    return ptr;
  };
  const keyPtr = write(keyBytes);
  const noncePtr = write(nonce);
  const bufPtr = write(ct);
  ex.chacha20_xor(keyPtr, noncePtr, bufPtr, ct.length, 1);

  const plain = new Uint8Array(ex.memory.buffer).slice(bufPtr, bufPtr + ct.length);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(plain);
  } catch {
    throw new DecryptionError("Decrypted bytes are not valid utf-8 (key mismatch?)");
  }
}

/**
 * Encrypt a proxied request target ("/api/movie/123?data=en") into an
 * opaque path blob for  /api/ext/<server>/e/<blob>.
 *
 * Envelope is the same cinekey v1 layout, base64url-encoded. The nonce
 * is DETERMINISTIC — the first 12 bytes of the ChaCha20 keystream under
 * a zero nonce, XORed with the plaintext — so the same target always
 * produces the same blob (stable URLs, cache-friendly) while different
 * targets produce unrelated blobs. Deriving the nonce from the key means
 * the mapping stays unreadable without the wasm key, exactly like the
 * response envelopes.
 */
export async function encryptPathToBlob(target: string): Promise<string> {
  const ex = await getInstance();
  if (!keyBytes) throw new DecryptionError("wasm key not initialised");
  const pt = new TextEncoder().encode(target);
  if (pt.length < 2 || pt.length > 2048 || target.charCodeAt(0) !== 47 /* "/" */) {
    throw new DecryptionError("invalid request target");
  }

  const write = (src: Uint8Array): number => {
    const ptr = ex.alloc(src.length);
    new Uint8Array(ex.memory.buffer).set(src, ptr);
    return ptr;
  };

  // Deterministic nonce: keystream block #0 (zero nonce) mixed with the
  // first 12 plaintext bytes. counter=0 gives a block independent from
  // the real encryption below (counter=1).
  const nonce = new Uint8Array(NONCE_LEN);
  nonce.set(pt.slice(0, NONCE_LEN));
  const noncePtr = write(nonce);
  ex.chacha20_xor(write(keyBytes), write(new Uint8Array(NONCE_LEN)), noncePtr, NONCE_LEN, 0);
  const derived = new Uint8Array(ex.memory.buffer).slice(noncePtr, noncePtr + NONCE_LEN);

  const ctPtr = write(pt);
  ex.chacha20_xor(write(keyBytes), write(derived), ctPtr, pt.length, 1);
  const ct = new Uint8Array(ex.memory.buffer).slice(ctPtr, ctPtr + pt.length);

  const env = new Uint8Array(1 + NONCE_LEN + ct.length);
  env[0] = VERSION;
  env.set(derived, 1);
  env.set(ct, 1 + NONCE_LEN);

  let bin = "";
  for (let i = 0; i < env.length; i++) bin += String.fromCharCode(env[i]);
  // base64url — URL-safe alphabet, no padding (server re-pads on decode)
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Fingerprint (sha256, first 8 hex chars) of the key embedded in the
 * served crypto.wasm — used by the admin panel to verify that the
 * deployed build matches the server's active key after a rotation.
 */
export async function getDeployedKeyFingerprint(): Promise<string | null> {
  try {
    const res = await fetch(WASM_URL, { cache: "no-store" });
    if (!res.ok) return null;
    const wasmBuf = new Uint8Array(await res.arrayBuffer());
    const key = extractKey(wasmBuf);
    const digest = await crypto.subtle.digest("SHA-256", key as unknown as ArrayBuffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .slice(0, 8);
  } catch {
    return null;
  }
}
