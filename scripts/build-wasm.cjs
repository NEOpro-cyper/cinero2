#!/usr/bin/env node
/** Compile wasm/crypto.ts (AssemblyScript) → public/wasm/crypto.wasm */
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "public", "wasm");
fs.mkdirSync(OUT_DIR, { recursive: true });

execSync(
  "npx -y -p assemblyscript asc wasm/crypto.ts -O3 --runtime minimal --noAssert -o public/wasm/crypto.wasm",
  { cwd: ROOT, stdio: "inherit" },
);

const stat = fs.statSync(path.join(OUT_DIR, "crypto.wasm"));
console.log(`built public/wasm/crypto.wasm (${stat.size} bytes)`);
