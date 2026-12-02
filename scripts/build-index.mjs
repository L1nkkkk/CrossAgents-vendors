// Scans vendors/*, computes SHA-256 for every shipped file, writes index.json (schema v1),
// and signs index.json -> index.json.sig in standard Minisign Ed25519 format using
// ~/.tauri/crossagents.key (or TAURI_SIGNING_PRIVATE_KEY).
//
// Usage:
//   node scripts/build-index.mjs            # generate index.json + index.json.sig
//   node scripts/build-index.mjs --no-sign  # generate index.json only

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const VENDORS_DIR = path.join(ROOT, "vendors");
const INDEX_PATH = path.join(ROOT, "index.json");
const SIG_PATH = path.join(ROOT, "index.json.sig");

const NO_SIGN = process.argv.includes("--no-sign");
const EXCLUDED_FILES = new Set(["vendor.json", ".DS_Store", "Thumbs.db"]);
const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function die(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function walkFiles(dir, relBase = "") {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name.startsWith(".") && entry.name !== ".well-known") continue;
    const rel = relBase ? `${relBase}/${entry.name}` : entry.name;
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(abs, rel));
    } else if (entry.isFile()) {
      if (relBase === "" && EXCLUDED_FILES.has(entry.name)) continue;
      out.push({ rel, abs });
    }
  }
  return out;
}

function buildIndex() {
  if (!fs.existsSync(VENDORS_DIR)) die(`missing ${VENDORS_DIR}`);
  const dirs = fs
    .readdirSync(VENDORS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort((a, b) => a.localeCompare(b));

  const vendors = [];
  for (const name of dirs) {
    if (!SLUG_RE.test(name)) die(`invalid vendor directory name: ${name}`);
    const dir = path.join(VENDORS_DIR, name);
    const metaPath = path.join(dir, "vendor.json");
    if (!fs.existsSync(metaPath)) die(`vendors/${name}/vendor.json is missing`);
    const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    if (!meta.version || typeof meta.version !== "string") {
      die(`vendors/${name}/vendor.json must declare a string "version"`);
    }
    const kind = meta.kind === "overlay" ? "overlay" : "vendor";
    const files = walkFiles(dir);
    if (!files.some((f) => f.rel === "plugin.toml")) {
      die(`vendors/${name}/plugin.toml is missing`);
    }
    const fileEntries = files.map(({ rel, abs }) => ({
      path: rel,
      url: `vendors/${name}/${rel}`,
      sha256: sha256Hex(fs.readFileSync(abs)),
    }));
    const entry = {
      name,
      version: meta.version,
      display_name: meta.display_name ?? name,
      ...(meta.description ? { description: meta.description } : {}),
      kind,
      ...(meta.min_hub_version ? { min_hub_version: meta.min_hub_version } : {}),
      files: fileEntries,
    };
    vendors.push(entry);
  }

  return {
    schema: 1,
    generated_at: new Date().toISOString(),
    vendors,
  };
}

/** Decrypts a standard Minisign / rsign2 secret key (base64-wrapped or 2-line text). */
function loadMinisignSecretKey() {
  const keyPath = process.env.TAURI_SIGNING_PRIVATE_KEY_PATH ?? path.join(os.homedir(), ".tauri", "crossagents.key");
  const raw = (process.env.TAURI_SIGNING_PRIVATE_KEY ?? (fs.existsSync(keyPath) ? fs.readFileSync(keyPath, "utf8") : "")).trim();
  if (!raw) {
    die(`signing key not found (set TAURI_SIGNING_PRIVATE_KEY or place key at ${keyPath})`);
  }
  const text = raw.includes("\n") ? raw : Buffer.from(raw, "base64").toString("utf8").trim();
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) die("invalid minisign secret key format");
  const blob = Buffer.from(lines[1], "base64");
  if (blob.length !== 158) die(`unexpected minisign secret key length: ${blob.length}`);
  const sigAlg = blob.subarray(0, 2).toString("ascii");
  const kdfAlg = blob.subarray(2, 4).toString("ascii");
  if (sigAlg !== "Ed") die(`unsupported minisign sig algorithm: ${sigAlg}`);

  let payload;
  if (kdfAlg === "Sc") {
    const salt = blob.subarray(6, 38);
    const ops = Number(blob.readBigUInt64LE(38));
    const mem = Number(blob.readBigUInt64LE(46));
    const r = 8;
    let N;
    let p;
    if (ops < mem / 32) {
      p = 1;
      const maxN = Math.floor(ops / (r * 4));
      N = 1;
      while (N * 2 <= maxN) N *= 2;
    } else {
      const maxN = Math.floor(mem / (r * 128));
      N = 1;
      while (N * 2 <= maxN) N *= 2;
      p = Math.max(1, Math.floor(ops / (4 * r * N)));
    }
    const password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "";
    const stream = crypto.scryptSync(password, salt, 104, { N, r, p, maxmem: mem * 2 });
    payload = Buffer.alloc(104);
    for (let i = 0; i < 104; i++) payload[i] = blob[54 + i] ^ stream[i];
  } else if (kdfAlg === "\0\0") {
    payload = blob.subarray(54, 158);
  } else {
    die(`unsupported minisign KDF algorithm: ${kdfAlg}`);
  }

  const keyId = payload.subarray(0, 8);
  const seed = payload.subarray(8, 40);
  const pk = payload.subarray(40, 72);
  const pkcs8Prefix = Buffer.from("302e020100300506032b657004220420", "hex");
  const privateKey = crypto.createPrivateKey({
    key: Buffer.concat([pkcs8Prefix, seed]),
    format: "der",
    type: "pkcs8",
  });
  const derivedPk = crypto.createPublicKey(privateKey).export({ format: "der", type: "spki" }).subarray(-32);
  if (!derivedPk.equals(pk)) {
    die("minisign key decryption failed (wrong password or corrupt key)");
  }
  return { keyId, privateKey };
}

/** Signs bytes in standard Minisign prehashed mode ("ED" + BLAKE2b-512 + trusted comment). */
function signMinisign(bytes, fileName) {
  const { keyId, privateKey } = loadMinisignSecretKey();
  const digest = crypto.createHash("blake2b512").update(bytes).digest();
  const sig = crypto.sign(null, digest, privateKey);
  const sigBlob = Buffer.concat([Buffer.from("ED", "ascii"), keyId, sig]);
  const ts = Math.floor(Date.now() / 1000);
  const trustedComment = `timestamp:${ts}\tfile:${fileName}\thashed`;
  const globalSig = crypto.sign(null, Buffer.concat([sig, Buffer.from(trustedComment, "utf8")]), privateKey);
  const keyHex = Buffer.from(keyId).reverse().toString("hex").toUpperCase();
  return [
    `untrusted comment: signature from CrossAgents vendor key ${keyHex}`,
    sigBlob.toString("base64"),
    `trusted comment: ${trustedComment}`,
    globalSig.toString("base64"),
    "",
  ].join("\n");
}

const index = buildIndex();
const indexJson = JSON.stringify(index, null, 2) + "\n";
fs.writeFileSync(INDEX_PATH, indexJson, "utf8");
console.log(`Wrote ${INDEX_PATH} (${index.vendors.length} vendor(s))`);

if (!NO_SIGN) {
  const sig = signMinisign(Buffer.from(indexJson, "utf8"), "index.json");
  fs.writeFileSync(SIG_PATH, sig, "utf8");
  console.log(`Signed ${SIG_PATH}`);
}
