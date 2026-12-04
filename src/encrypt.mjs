// "stashpad encrypt" and "stashpad decrypt": convert a whole store, snapshots included.
// Each file is rewritten on its own with a temp file and a rename, and reading accepts both forms,
// so a run that stops halfway can simply be started again.
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { StoreError } from "./errors.mjs";
import { appendLine, writeAtomic } from "./fsx.mjs";
import { withStoreLock } from "./lock.mjs";
import { MARKER, SNAPSHOTS, assertWritable, hasSealedFiles, readStoreFormat, writeMarker } from "./safety.mjs";
import { STORE_FORMAT } from "./version.mjs";
import {
  boundEncryption,
  encryptionOf,
  envelopeOf,
  keyFor,
  newEncryption,
  openLineWith,
  openWith,
  passphraseFromEnv,
  placeOf,
  sealLineWith,
  sealWith,
} from "./vault.mjs";


const isFile = (path) => existsSync(path) && lstatSync(path).isFile();
const isDir = (path) => existsSync(path) && lstatSync(path).isDirectory();

// Every data file of one store root (the store itself or one snapshot folder).
function dataFiles(root) {
  const files = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if ((name.endsWith(".md") || name === "pins.json" || name === "anchors.json" || name === "links.json") && isFile(path)) files.push({ path, kind: "file" });
    if ((name === "audit.jsonl" || name === "feedback.jsonl" || name === "misses.jsonl") && isFile(path)) files.push({ path, kind: "lines" });
  }
  // Hook state: session files are sealed, the folder's .gitignore stays plain.
  const sessions = join(root, ".sessions");
  if (isDir(sessions)) {
    for (const name of readdirSync(sessions)) {
      const path = join(sessions, name);
      if (((name.startsWith("session-") && name.endsWith(".json")) || name === "last-shown.json") && isFile(path)) files.push({ path, kind: "file" });
      if (name === "shown.jsonl" && isFile(path)) files.push({ path, kind: "lines" });
    }
  }
  for (const sub of ["pending", "rejected", "sources", "handoffs"]) {
    const folder = join(root, sub);
    if (!isDir(folder)) continue;
    for (const name of readdirSync(folder)) {
      const path = join(folder, name);
      if (isFile(path) && !name.endsWith(".tmp")) files.push({ path, kind: "file" });
    }
  }
  return files;
}

function allRoots(dir) {
  const roots = [dir];
  const snaps = join(dir, SNAPSHOTS);
  if (isDir(snaps)) for (const name of readdirSync(snaps)) if (isDir(join(snaps, name))) roots.push(join(snaps, name));
  return roots;
}

function convert(dir, key, toSealed) {
  let changed = 0;
  for (const root of allRoots(dir)) {
    for (const { path, kind } of dataFiles(root)) {
      if (kind === "lines") {
        const lines = readFileSync(path, "utf8").split("\n");
        const next = lines.map((line) => {
          if (line.trim() === "") return line;
          const plain = openLineWith(key, line);
          return toSealed ? sealLineWith(key, plain) : plain;
        });
        const needs = lines.some((line) => line.trim() !== "" && line.startsWith("SEALED1:") !== toSealed);
        if (needs) {
          writeAtomic(path, next.join("\n"));
          changed += 1;
        }
        continue;
      }
      const raw = readFileSync(path);
      // Memories, waiting writes and rejected writes are bound to their place inside this root.
      const place = placeOf(root, path);
      if (toSealed) {
        if (envelopeOf(raw) !== 0) continue;
        writeAtomic(path, sealWith(key, raw, place));
        changed += 1;
      } else if (envelopeOf(raw) !== 0) {
        let opened;
        try {
          opened = openWith(key, raw, place);
        } catch (error) {
          throw new StoreError(`${path}: ${error.message} Nothing else was changed by this file; move it out of the store (or restore it from a snapshot) and run the command again.`);
        }
        writeAtomic(path, opened);
        changed += 1;
      }
    }
  }
  return changed;
}

export function encryptStore(dir, env = process.env) {
  if (!existsSync(dir)) throw new StoreError(`no store at ${dir}. Save a memory first, then encrypt.`);
  return withStoreLock(dir, () => {
    assertWritable(dir);
    const passphrase = passphraseFromEnv(env);
    if (!passphrase) throw new StoreError("set STASHPAD_PASSPHRASE or STASHPAD_KEY_FILE first. Keep that passphrase safe: without it the memories cannot be read.");
    const resumed = encryptionOf(dir) !== null;
    if (!resumed && hasSealedFiles(dir)) {
      throw new StoreError(
        'this store already holds sealed files, but its marker has no encryption settings. Run "stashpad migrate" to put the marker back first; a new key would make the sealed files unreadable.',
      );
    }
    if (!resumed) writeMarker(dir, readStoreFormat(dir) ?? STORE_FORMAT, { encryption: newEncryption(passphrase) });
    const key = keyFor(dir, { STASHPAD_PASSPHRASE: passphrase });
    const files = convert(dir, key, true);
    appendLine(join(dir, "audit.jsonl"), sealLineWith(key, JSON.stringify({ at: new Date().toISOString(), action: "encrypted", id: "store", reason: `${files} files sealed` })));
    return { files, resumed };
  });
}

export function decryptStore(dir, env = process.env) {
  if (!existsSync(dir)) throw new StoreError(`no store at ${dir}.`);
  return withStoreLock(dir, () => {
    assertWritable(dir);
    if (encryptionOf(dir) === null) throw new StoreError("this store is not encrypted.");
    const key = keyFor(dir, env);
    const files = convert(dir, key, false);
    writeMarker(dir, readStoreFormat(dir) ?? STORE_FORMAT, { encryption: undefined });
    appendLine(join(dir, "audit.jsonl"), JSON.stringify({ at: new Date().toISOString(), action: "decrypted", id: "store", reason: `${files} files opened` }));
    return { files };
  });
}

// For doctor: how many data files in the store and its snapshots are still plain in an encrypted store.
export function plainFilesInEncryptedStore(dir) {
  if (encryptionOf(dir) === null) return 0;
  let count = 0;
  for (const { path, kind } of allRoots(dir).flatMap((root) => dataFiles(root))) {
    if (kind === "lines") {
      if (readFileSync(path, "utf8").split("\n").some((l) => l.trim() !== "" && !l.startsWith("SEALED1:"))) count += 1;
    } else if (envelopeOf(readFileSync(path)) === 0) count += 1;
  }
  return count;
}

// Memories, waiting writes and rejected writes (snapshots included) that are still sealed with the
// old envelope, which is not bound to the place of the file. Paths relative to the store.
export function oldSealFiles(dir) {
  if (encryptionOf(dir) === null) return [];
  const found = [];
  for (const root of allRoots(dir)) {
    for (const { path, kind } of dataFiles(root)) {
      if (kind === "file" && placeOf(root, path) !== null && envelopeOf(readFileSync(path)) === 1) found.push(path);
    }
  }
  return found;
}

// Seals every old-envelope memory file again, bound to its place, and then records in the marker
// that this store only accepts bound memory files. Files are done one by one and the marker last,
// so a run that stops halfway is finished by running it again. Called by "stashpad migrate" while
// it holds the store lock. Returns how many files were sealed again.
export function bindStore(dir, env = process.env) {
  const enc = encryptionOf(dir);
  if (enc === null) return { files: 0, bound: false };
  const key = keyFor(dir, env);
  const todo = [];
  for (const root of allRoots(dir)) {
    for (const { path, kind } of dataFiles(root)) {
      const place = kind === "file" ? placeOf(root, path) : null;
      if (place === null) continue;
      const raw = readFileSync(path);
      if (envelopeOf(raw) !== 1) continue;
      // Everything is opened before anything is written: one file that does not open stops the run.
      let opened;
      try {
        opened = openWith(key, raw);
      } catch (error) {
        throw new StoreError(`${path}: ${error.message} Move this file out of the store (or restore it from a snapshot), then run "stashpad migrate" again.`);
      }
      todo.push({ path, place, opened });
    }
  }
  for (const { path, place, opened } of todo) writeAtomic(path, sealWith(key, opened, place));
  if (enc.envelope !== 2) writeMarker(dir, readStoreFormat(dir) ?? STORE_FORMAT, { encryption: boundEncryption(enc, key) });
  return { files: todo.length, bound: true };
}

export { MARKER };
