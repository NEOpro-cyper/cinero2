/**
 * cinekey — ChaCha20 (RFC 8439) keystream XOR, compiled to WebAssembly.
 *
 * This module is the SINGLE source of crypto truth for both sides of the
 * scraper-response encryption:
 *   • server.js loads this .wasm to ENCRYPT /api/ext/* JSON responses
 *   • the browser loads the same .wasm to DECRYPT them
 * Sharing one implementation guarantees byte-identical behaviour.
 *
 * Wire format (built by the JS wrappers, not here):
 *   [ version u8 = 1 ][ 12-byte nonce ][ ChaCha20 ciphertext ]
 * The 32-byte key is NOT stored in this module — the caller writes it
 * into linear memory via `alloc`. At build time the deployment key is
 * injected into the wasm binary as a custom section named "cinekey"
 * (see scripts/cryptoKey.cjs).
 *
 * Exports:
 *   alloc(n)          -> pointer to n bytes of scratch memory (bump, wraps)
 *   reset()           -> rewind the scratch allocator
 *   chacha20_xor(keyPtr, noncePtr, bufPtr, len, counter)
 *                     -> XORs buf in place with the ChaCha20 keystream
 *   version()         -> 1 (envelope version implemented here)
 */

const SCRATCH_SIZE: usize = 16 * 1024 * 1024; // 16 MB scratch for request/response buffers
const SCRATCH: usize = memory.data(SCRATCH_SIZE);
let scratchOff: usize = 0;

/** Scratch area used for the 16-word ChaCha state (64 bytes). */
const STATE: usize = memory.data(64);
/** Scratch area used for the per-block working copy (64 bytes). */
const WORK: usize = memory.data(64);

/** Bump allocator over the 8 MB static region. Wraps when exhausted. */
export function alloc(n: usize): usize {
  const aligned: usize = (n + 15) & ~15;
  if (scratchOff + aligned > SCRATCH_SIZE) scratchOff = 0;
  const p: usize = SCRATCH + scratchOff;
  scratchOff += aligned;
  return p;
}

/** Rewind the scratch allocator (call between requests if you like). */
export function reset(): void {
  scratchOff = 0;
}

/** Envelope version this module implements. */
export function version(): u32 {
  return 1;
}

@inline
function qr(a: u32, b: u32, c: u32, d: u32): void {
  // operates on WORK (per-block copy) so STATE stays pristine
  let sa: u32 = load<u32>(WORK + (<usize>a << 2));
  let sb: u32 = load<u32>(WORK + (<usize>b << 2));
  let sc: u32 = load<u32>(WORK + (<usize>c << 2));
  let sd: u32 = load<u32>(WORK + (<usize>d << 2));

  sa += sb; sd ^= sa; sd = (sd << 16) | (sd >> 16);
  sc += sd; sb ^= sc; sb = (sb << 12) | (sb >> 20);
  sa += sb; sd ^= sa; sd = (sd << 8) | (sd >> 24);
  sc += sd; sb ^= sc; sb = (sb << 7) | (sb >> 25);

  store<u32>(WORK + (<usize>a << 2), sa);
  store<u32>(WORK + (<usize>b << 2), sb);
  store<u32>(WORK + (<usize>c << 2), sc);
  store<u32>(WORK + (<usize>d << 2), sd);
}

/**
 * XOR `len` bytes at `bufPtr` in place with the ChaCha20 keystream for
 * (key, nonce, counter). Decrypt == encrypt (stream XOR).
 */
export function chacha20_xor(
  keyPtr: usize,
  noncePtr: usize,
  bufPtr: usize,
  len: usize,
  counter: u32,
): void {
  // state[0..3]  = "expand 32-byte k" constants
  store<u32>(STATE + 0, 0x61707865);
  store<u32>(STATE + 4, 0x3320646e);
  store<u32>(STATE + 8, 0x79622d32);
  store<u32>(STATE + 12, 0x6b206574);

  // state[4..11] = key (little-endian u32 words)
  for (let i: u32 = 0; i < 8; i++) {
    store<u32>(STATE + 16 + (<usize>i << 2), load<u32>(keyPtr + (<usize>i << 2)));
  }

  // state[12] = block counter, state[13..15] = nonce
  store<u32>(STATE + 48, counter);
  for (let i: u32 = 0; i < 3; i++) {
    store<u32>(STATE + 52 + (<usize>i << 2), load<u32>(noncePtr + (<usize>i << 2)));
  }

  let off: usize = 0;
  let ctr: u32 = counter;

  while (off < len) {
    // working copy of the state
    for (let i: u32 = 0; i < 16; i++) {
      store<u32>(WORK + (<usize>i << 2), load<u32>(STATE + (<usize>i << 2)));
    }

    // 20 rounds = 10 double rounds
    for (let r: u32 = 0; r < 10; r++) {
      qr(0, 4, 8, 12);
      qr(1, 5, 9, 13);
      qr(2, 6, 10, 14);
      qr(3, 7, 11, 15);
      qr(0, 5, 10, 15);
      qr(1, 6, 11, 12);
      qr(2, 7, 8, 13);
      qr(3, 4, 9, 14);
    }

    // add the original state, serialize little-endian, XOR into the buffer
    for (let i: u32 = 0; i < 16; i++) {
      const sum: u32 =
        load<u32>(WORK + (<usize>i << 2)) + load<u32>(STATE + (<usize>i << 2));
      const base: usize = off + (<usize>i << 2);
      for (let j: u32 = 0; j < 4; j++) {
        const idx: usize = base + <usize>j;
        if (idx < len) {
          const kb: u8 = <u8>(sum >> (j << 3));
          store<u8>(bufPtr + idx, load<u8>(bufPtr + idx) ^ kb);
        }
      }
    }

    ctr += 1; // u32 wrap is fine (RFC limits message length anyway)
    off += 64;
    store<u32>(STATE + 48, ctr);
  }
}
