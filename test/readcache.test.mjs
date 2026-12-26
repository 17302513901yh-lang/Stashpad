import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { encryptStore } from "../src/encrypt.mjs";
import { rankedSearch } from "../src/rank.mjs";
import { SETTLE_MS, clearReadCache, readPass, statOf } from "../src/readcache.mjs";
import { readEntries, saveMemory } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-cache-")), "s");
const put = (dir, id, text) => saveMemory(dir, { id, kind: "fact", text, sourceType: "user", sourceRef: "t" });
const ids = (dir, words) => rankedSearch(dir, words, { fuzzy: false }).results.map((r) => r.id);
const edit = (dir, id, from, to) => writeFileSync(join(dir, `${id}.md`), readFileSync(join(dir, `${id}.md`), "utf8").replace(from, to));

test("an unchanged memory is read once per process, and a change by hand is seen in the next search", async () => {
  const dir = fresh();
  put(dir, "one", "The falcon service listens on port 4000.");
  put(dir, "two", "The walnut service listens on port 5000.");
  await sleep(SETTLE_MS + 300);
  readEntries(dir);
  const first = readEntries(dir).entries;
  const again = readEntries(dir).entries;
  assert.equal(again[0], first[0], "the same object: the file was not read again");
  assert.notEqual(again, first, "the list itself is new for every caller");

  // Same number of bytes, written in place.
  const size = statSync(join(dir, "one.md")).size;
  edit(dir, "one", "falcon", "osprey");
  assert.equal(statSync(join(dir, "one.md")).size, size);
  assert.deepEqual(ids(dir, "osprey"), ["one"]);
  assert.deepEqual(ids(dir, "falcon"), []);
  // Twice in a row, with no time in between: the file times may be the same.
  edit(dir, "one", "osprey", "falcon");
  assert.deepEqual(ids(dir, "falcon"), ["one"]);
  assert.deepEqual(ids(dir, "osprey"), []);

  // Added, removed, renamed over, and broken by hand.
  put(dir, "three", "The marble service listens on port 6000.");
  assert.deepEqual(ids(dir, "marble"), ["three"]);
  rmSync(join(dir, "three.md"));
  assert.deepEqual(ids(dir, "marble"), []);
  writeFileSync(join(dir, "new.tmp"), readFileSync(join(dir, "two.md"), "utf8").replace("walnut", "cherry"));
  renameSync(join(dir, "new.tmp"), join(dir, "two.md"));
  assert.deepEqual(ids(dir, "cherry"), ["two"]);
  writeFileSync(join(dir, "two.md"), "no frontmatter");
  const broken = readEntries(dir);
  assert.deepEqual(broken.entries.map((e) => e.id), ["one"]);
  assert.equal(broken.skipped[0].file, "two.md");
});

test("a memory handed out twice cannot be changed by one of its readers", () => {
  const dir = fresh();
  put(dir, "one", "The falcon service listens on port 4000.");
  const [entry] = readEntries(dir).entries;
  assert.throws(() => { entry.meta.trust = "user-stated-by-me"; }, TypeError);
  assert.throws(() => { entry.body = "other"; }, TypeError);
});

test("a file that only just changed is read again, whatever its times say", () => {
  clearReadCache();
  const dir = mkdtempSync(join(tmpdir(), "stashpad-pass-"));
  writeFileSync(join(dir, "a"), "x");
  const now = statOf(join(dir, "a"));
  const old = { size: 1, mtimeMs: 1000, ctimeMs: 1000, ino: 7 };
  let reads = 0;
  const ask = (info) => {
    const pass = readPass(dir);
    pass.get("a", info, () => ({ n: (reads += 1) }));
    pass.done();
  };
  ask(now);
  ask(now);
  assert.equal(reads, 2, "changed a moment ago: not trusted yet");
  ask(old);
  ask(old);
  assert.equal(reads, 3, "settled: kept");
  for (const change of [{ size: 2 }, { mtimeMs: 1001 }, { ctimeMs: 1001 }, { ino: 8 }]) ask({ ...old, ...change });
  assert.equal(reads, 7, "every difference counts");
  const future = { ...old, mtimeMs: Date.now() + 86400000 };
  ask(future);
  ask(future);
  assert.equal(reads, 9, "a time in the future is never trusted");
});

test("an encrypted store is never kept in memory, and nothing is written next to a plain one", async () => {
  const dir = fresh();
  put(dir, "one", "The falcon service listens on port 4000.");
  const before = readdirSync(dir).sort();
  await sleep(SETTLE_MS + 300);
  readEntries(dir);
  readEntries(dir);
  assert.deepEqual(readdirSync(dir).sort(), before);
  const saved = process.env.STASHPAD_PASSPHRASE;
  process.env.STASHPAD_PASSPHRASE = "a long test passphrase";
  try {
    encryptStore(dir);
    await sleep(SETTLE_MS + 300);
    const a = readEntries(dir).entries[0];
    assert.notEqual(readEntries(dir).entries[0], a);
    delete process.env.STASHPAD_PASSPHRASE;
    assert.throws(() => readEntries(dir), /encrypted/);
  } finally {
    if (saved === undefined) delete process.env.STASHPAD_PASSPHRASE;
    else process.env.STASHPAD_PASSPHRASE = saved;
  }
});
