// Optional encryption at rest for a store. Off by default: a plain store keeps plain Markdown files.
// When a store is encrypted (see "stashpad encrypt"), every memory, waiting write, rejected write,
// raw source copy, audit line and snapshot is sealed with AES-256-GCM. The key comes from a
// passphrase (scrypt, salt kept in the store marker) given in STASHPAD_PASSPHRASE or in a file named
// by STASHPAD_KEY_FILE. The passphrase itself is never written anywhere.
// Memories, waiting writes and rejected writes are sealed with envelope 2, which binds the content
// to the place of the file (its role and its path inside the store), so a sealed file that is moved
// or copied to another place no longer opens. Envelope 1 (no binding) is still read in stores made
// before this, until "stashpad migrate" re-seals them; it stays in use for every other sealed file.
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { StoreError } from "./errors.mjs";

export const SEAL_PREFIX = "STASHPAD-SEALED-1:";
export const SEAL_PREFIX_2 = "STASHPAD-SEALED-2:";
const CHECK_AAD = "stashpad key check 2";
const SNAPSHOT_FOLDER = ".snapshots";
const BAD_MARKER = (dir) =>
  `${join(dir, MARKER)} cannot be read. Run "stashpad migrate": it puts the marker back from its backup (${MARKER_BACKUP}). Do not delete it by hand if the store is encrypted.`;
const MOVED =
  "a sealed file could not be opened: the passphrase is wrong, or the file was changed, moved or copied from another place.";
export const MARKER_BACKUP = ".stashpad-store.backup.json";
const NO_MARKER =
  'this store holds sealed files but its marker has no encryption settings. Run "stashpad doctor": it says how to put the marker back from its backup or a snapshot. Do not delete or recreate the marker by hand.';
const LINE_PREFIX = "SEALED1:";
const MARKER = ".stashpad-store.json";
const CHECK_TEXT = "stashpad key check";
// scrypt cost for new stores (OWASP advice: N=2^17, r=8, p=1). Each store keeps its own settings.
const KDF = { N: 2 ** 17, r: 8, p: 1 };
const MAXMEM = 512 * 1024 * 1024;
const keys = new Map(); // salt -> key, so scrypt runs once per process

export function encryptionOf(dir) {
  const path = join(dir, MARKER);
  if (!existsSync(path) || !lstatSync(path).isFile()) return null;
  try {
    const data = JSON.parse(readFileSync(path, "utf8"));
    return data?.encryption ?? null;
  } catch {
    return null;
  }
}

const isCount = (value, max) => Number.isInteger(value) && value >= 1 && value <= max;

// Whether an encryption block from the marker has the shape this code wrote. A marker damaged by
// hand or by a bad sync must give a clear message, not a stack trace from the key derivation.
export function isUsableEncryption(enc) {
  if (typeof enc !== "object" || enc === null || Array.isArray(enc)) return false;
  if (typeof enc.salt !== "string" || !/^[A-Za-z0-9+/]{8,}={0,2}$/.test(enc.salt)) return false;
  if (typeof enc.check !== "string" || enc.check.length < 38) return false;
  const N = enc.N ?? enc.n ?? KDF.N;
  const r = enc.r ?? KDF.r;
  const p = enc.p ?? KDF.p;
  if (!isCount(N, 2 ** 24) || N < 2 || (N & (N - 1)) !== 0 || !isCount(r, 64) || !isCount(p, 64)) return false;
  return enc.envelope === undefined || enc.envelope === 2;
}

// The place of a store file, for binding sealed content to it: its role and its path inside the
// store, with forward slashes. A snapshot is a copy of the store, so a file in a snapshot has the
// same place as in the store itself. Null for files that are not bound (everything but memories,
// waiting writes and rejected writes) and for paths outside the store.
export function placeOf(dir, path) {
  let parts = relative(resolve(dir), resolve(path)).split(sep);
  if (parts[0] === SNAPSHOT_FOLDER && parts.length > 2) parts = parts.slice(2);
  if (parts.some((part) => part === "" || part === "..")) return null;
  let role = null;
  if (parts.length === 1 && parts[0].endsWith(".md")) role = "memory";
  else if (parts.length === 2 && (parts[0] === "pending" || parts[0] === "rejected")) role = parts[0];
  return role === null ? null : `${role}\u0000${parts.join("/")}`;
}

export function passphraseFromEnv(env = process.env) {
  if (env.STASHPAD_KEY_FILE) {
    try {
      return readFileSync(env.STASHPAD_KEY_FILE, "utf8").replace(/\r?\n$/, "");
    } catch (error) {
      throw new StoreError(`cannot read the key file in STASHPAD_KEY_FILE (${error.code ?? error.message}).`);
    }
  }
  return env.STASHPAD_PASSPHRASE ?? null;
}

function deriveKey(passphrase, saltB64, params = KDF) {
  const N = params.N ?? params.n ?? KDF.N;
  const r = params.r ?? KDF.r;
  const p = params.p ?? KDF.p;
  const id = `${saltB64}\u0000${N}\u0000${r}\u0000${p}\u0000${passphrase}`;
  const cached = keys.get(id);
  if (cached) return cached;
  const key = scryptSync(passphrase, Buffer.from(saltB64, "base64"), 32, { N, r, p, maxmem: MAXMEM });
  keys.set(id, key);
  return key;
}

// A second key for naming source copies, so the sealing key is used for one job only.
export function namingKey(key) {
  return Buffer.from(hkdfSync("sha256", key, Buffer.alloc(0), "stashpad source names", 32));
}

function sealBytes(key, bytes, aad = null) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  if (aad !== null) cipher.setAAD(Buffer.from(aad, "utf8"));
  const body = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString("base64");
}

function openBytes(key, b64, aad = null) {
  const raw = Buffer.from(b64, "base64");
  try {
    if (raw.length < 28) throw new Error("too short");
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    if (aad !== null) decipher.setAAD(Buffer.from(aad, "utf8"));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]);
  } catch {
    throw new StoreError(aad === null ? "a sealed file could not be opened: the passphrase is wrong or the file was changed." : MOVED);
  }
}

// A new encryption block for the marker: salt and a check value to recognise a wrong passphrase.
export function newEncryption(passphrase) {
  if (typeof passphrase !== "string" || passphrase.length < 12) {
    throw new StoreError("the passphrase must be at least 12 characters. Set STASHPAD_PASSPHRASE or STASHPAD_KEY_FILE.");
  }
  const salt = randomBytes(16).toString("base64");
  const key = deriveKey(passphrase, salt);
  // envelope 2: memories are bound to their place, and unbound (envelope 1) memory files are refused.
  // The check value is bound too, so the setting cannot be taken out of the marker unnoticed.
  return { cipher: "aes-256-gcm", kdf: "scrypt", n: KDF.N, r: KDF.r, p: KDF.p, salt, envelope: 2, check: sealBytes(key, Buffer.from(CHECK_TEXT), CHECK_AAD) };
}

// The encryption block of a store whose memory files were all re-sealed with envelope 2.
export function boundEncryption(enc, key) {
  return { ...enc, envelope: 2, check: sealBytes(key, Buffer.from(CHECK_TEXT), CHECK_AAD) };
}

// The key for an encrypted store, or null for a plain one. Throws with a clear message when the
// passphrase is missing or wrong.
export function keyFor(dir, env = process.env) {
  const enc = encryptionOf(dir);
  if (enc === null) return null;
  const passphrase = passphraseFromEnv(env);
  if (!passphrase) {
    throw new StoreError("this store is encrypted. Set STASHPAD_PASSPHRASE (or STASHPAD_KEY_FILE) to open it.");
  }
  if (!isUsableEncryption(enc)) throw new StoreError(BAD_MARKER(dir));
  const key = deriveKey(passphrase, enc.salt, enc);
  let ok = false;
  try {
    ok = timingSafeEqual(openBytes(key, enc.check, enc.envelope === 2 ? CHECK_AAD : null), Buffer.from(CHECK_TEXT));
  } catch {
    ok = false;
  }
  if (!ok) throw new StoreError("wrong passphrase for this encrypted store.");
  return key;
}

export const isSealed = (text) => typeof text === "string" && text.startsWith(SEAL_PREFIX);
const isSealed2 = (text) => typeof text === "string" && text.startsWith(SEAL_PREFIX_2);
export const isSealedAny = (text) => isSealed(text) || isSealed2(text);

// Text content of a store file, opened when sealed.
export function openText(dir, content, env = process.env) {
  const text = Buffer.isBuffer(content) ? content.toString("utf8") : content;
  // Envelope 2 is bound to a path and is only opened through readData or readMemoryData.
  if (isSealed2(text)) throw new StoreError(MOVED);
  if (!isSealed(text)) return text;
  const key = keyFor(dir, env);
  if (key === null) throw new StoreError(NO_MARKER);
  return openBytes(key, text.slice(SEAL_PREFIX.length)).toString("utf8");
}

export function openRaw(dir, buffer) {
  const head = buffer.subarray(0, SEAL_PREFIX.length).toString("utf8");
  if (head !== SEAL_PREFIX) return buffer;
  const key = keyFor(dir);
  if (key === null) throw new StoreError(NO_MARKER);
  return openBytes(key, buffer.subarray(SEAL_PREFIX.length).toString("utf8"));
}

// What to write for a store file: sealed when the store is encrypted, unchanged otherwise.
export function sealFor(dir, content, key = keyFor(dir)) {
  if (key === null) return content;
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  return SEAL_PREFIX + sealBytes(key, bytes);
}

// What to write for a file at this path: like sealFor, and bound to the place when the file is a
// memory, a waiting write or a rejected write.
export function sealAt(dir, path, content, key = keyFor(dir)) {
  if (key === null) return content;
  const place = placeOf(dir, path);
  if (place === null) return sealFor(dir, content, key);
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  return SEAL_PREFIX_2 + sealBytes(key, bytes, place);
}

function openPlaced(dir, path, text, key) {
  if (key === null) throw new StoreError(NO_MARKER);
  const place = placeOf(dir, path);
  if (place === null) throw new StoreError(MOVED);
  return openBytes(key, text.slice(SEAL_PREFIX_2.length), place).toString("utf8");
}

export function readData(dir, path, env = process.env) {
  const text = readFileSync(path, "utf8");
  if (isSealed2(text)) return openPlaced(dir, path, text, keyFor(dir, env));
  return openText(dir, text, env);
}

// What reading a store's memory files needs: its encryption settings and key (null for a plain
// store). Throws when the passphrase is missing or wrong, so that is told apart from one bad file.
export function storeAccess(dir, env = process.env) {
  const key = keyFor(dir, env);
  return { key, bound: key !== null && encryptionOf(dir)?.envelope === 2 };
}

export const PLAIN_IN_ENCRYPTED =
  'plain text file in an encrypted store: not read, because Stashpad did not write it. If it is yours, run "stashpad encrypt" to seal it; if not, delete it.';
export const OLD_SEAL_IN_BOUND =
  "sealed without a link to its place, in a store where every memory is bound to its place: not read. It was moved or copied here from an older copy of the store.";

// Text of a memory, waiting write or rejected write. Stricter than readData: in an encrypted store
// a plain file is refused, and so is a sealed file that is not bound to this place once the store
// has been re-sealed (envelope 2). A plain store reads plain files as before.
export function readMemoryData(dir, path, access = storeAccess(dir)) {
  const text = readFileSync(path, "utf8");
  if (isSealed2(text)) return openPlaced(dir, path, text, access.key);
  if (isSealed(text)) {
    if (access.key === null) throw new StoreError(NO_MARKER);
    if (access.bound) throw new StoreError(OLD_SEAL_IN_BOUND);
    return openBytes(access.key, text.slice(SEAL_PREFIX.length)).toString("utf8");
  }
  if (access.key !== null) throw new StoreError(PLAIN_IN_ENCRYPTED);
  return text;
}

// One audit line: sealed on its own, so the log can still be appended to.
export function sealLine(dir, line, key = keyFor(dir)) {
  return key === null ? line : LINE_PREFIX + sealBytes(key, Buffer.from(line, "utf8"));
}

export function openLine(dir, line) {
  if (!line.startsWith(LINE_PREFIX)) return line;
  const key = keyFor(dir);
  if (key === null) throw new StoreError(NO_MARKER);
  return openBytes(key, line.slice(LINE_PREFIX.length)).toString("utf8");
}

export const isSealedLine = (line) => line.startsWith(LINE_PREFIX);

// Low-level helpers for converting a whole store with a known key (see encrypt.mjs).
// place: from placeOf, or null for a file that is not bound to its place.
export function sealWith(key, content, place = null) {
  const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  return place === null ? SEAL_PREFIX + sealBytes(key, bytes) : SEAL_PREFIX_2 + sealBytes(key, bytes, place);
}
// Which envelope a file's bytes use: 1, 2, or 0 for a file that is not sealed.
export function envelopeOf(buffer) {
  const head = buffer.subarray(0, SEAL_PREFIX.length).toString("utf8");
  return head === SEAL_PREFIX ? 1 : head === SEAL_PREFIX_2 ? 2 : 0;
}
export function openWith(key, buffer, place = null) {
  const envelope = envelopeOf(buffer);
  if (envelope === 0) return null; // not sealed
  const body = buffer.subarray(SEAL_PREFIX.length).toString("utf8");
  if (envelope === 2 && place === null) throw new StoreError(MOVED);
  return openBytes(key, body, envelope === 2 ? place : null);
}
export const sealLineWith = (key, line) => LINE_PREFIX + sealBytes(key, Buffer.from(line, "utf8"));
export const openLineWith = (key, line) => (line.startsWith(LINE_PREFIX) ? openBytes(key, line.slice(LINE_PREFIX.length)).toString("utf8") : line);
