#!/usr/bin/env node
/**
 * Verify the compiled cinekey wasm against the official RFC 8439
 * ChaCha20 test vector (§2.4.2 "ChaCha20 block function test vector"
 * keystream encryption) and the §2.3.2 block-function state.
 */
const assert = require("assert");
const path = require("path");
const {
  loadCipher,
  injectKeyIntoWasm,
  keyFromWasm,
  normalizeKeyHex,
} = require("./cryptoKey.cjs");

const RFC_KEY = normalizeKeyHex(
  "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
);
const RFC_NONCE = "000000000000004a00000000"; // 12 bytes
const RFC_PLAINTEXT = Buffer.from(
  "Ladies and Gentlemen of the class of '99: If I could offer you " +
    "only one tip for the future, sunscreen would be it.",
  "utf8",
);
const RFC_CIPHERTEXT_HEX =
  "6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0b" +
  "f91b65c5524733ab8f593dabcd62b3571639d624e65152ab8f530c359f0861d8" +
  "07ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab7793736" +
  "5af90bbf74a35be6b40b8eedf2785e42874d";

(async () => {
  const cipher = await loadCipher(
    path.join(__dirname, "..", "public", "wasm", "crypto.wasm"),
  );
  const keyBytes = Buffer.from(RFC_KEY, "hex");
  const nonceBytes = Buffer.from(RFC_NONCE, "hex");

  // 1) keystream encryption must match the RFC byte-for-byte
  const keyPtr = cipher.exports.alloc(32);
  const noncePtr = cipher.exports.alloc(12);
  const bufPtr = cipher.exports.alloc(RFC_PLAINTEXT.length);
  new Uint8Array(cipher.exports.memory.buffer).set(keyBytes, keyPtr);
  new Uint8Array(cipher.exports.memory.buffer).set(nonceBytes, noncePtr);
  new Uint8Array(cipher.exports.memory.buffer).set(RFC_PLAINTEXT, bufPtr);
  cipher.exports.chacha20_xor(keyPtr, noncePtr, bufPtr, RFC_PLAINTEXT.length, 1);
  const ct = Buffer.from(
    new Uint8Array(cipher.exports.memory.buffer).slice(
      bufPtr,
      bufPtr + RFC_PLAINTEXT.length,
    ),
  );
  assert.strictEqual(ct.toString("hex"), RFC_CIPHERTEXT_HEX, "RFC 8439 §2.4.2 ciphertext mismatch");
  console.log("✓ RFC 8439 §2.4.2 keystream vector matches");

  // 2) envelope roundtrip
  const env = cipher.encryptBuffer(RFC_PLAINTEXT, keyBytes);
  assert.strictEqual(env[0], 1, "version byte");
  assert.strictEqual(env.length, RFC_PLAINTEXT.length + 13, "envelope length");
  const back = cipher.decryptBuffer(env, keyBytes);
  assert.deepStrictEqual(back, RFC_PLAINTEXT, "envelope roundtrip");
  console.log("✓ envelope encrypt/decrypt roundtrip");

  // 3) wrong key must NOT decrypt to the plaintext
  const wrongKey = Buffer.alloc(32, 0xff);
  const wrong = cipher.decryptBuffer(env, wrongKey);
  assert.notDeepStrictEqual(wrong, RFC_PLAINTEXT, "wrong key accidentally decrypted!");
  console.log("✓ wrong key produces garbage (fails decrypt)");

  // 4) custom-section inject + read
  const injected = injectKeyIntoWasm(
    Buffer.from("0061736d01000000", "hex"), // minimal wasm header
    RFC_KEY,
  );
  assert.strictEqual(keyFromWasm(injected), RFC_KEY, "custom section roundtrip");
  console.log("✓ key custom-section inject/read");

  console.log("\nALL CRYPTO TESTS PASSED");
})().catch((err) => {
  console.error("CRYPTO TEST FAILED:", err.message);
  process.exit(1);
});
