import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LOCK_FILE, withStoreLock } from "../src/lock.mjs";
import { saveMemory, StoreError } from "../src/store.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-lock-")), "s");

function writer(dir, prefix, count) {
  const code = `
    import { saveMemory } from ${JSON.stringify(pathToFileURL(join(root, "src", "store.mjs")).href)};
    for (let i = 0; i < ${count}; i += 1) {
      saveMemory(${JSON.stringify(dir)}, { id: "${prefix}-" + i, kind: "fact", text: "Parallel note ${prefix} number " + i + " about topic " + i, sourceType: "user", sourceRef: "lock test" });
    }`;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", code], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(err))));
  });
}

test("several processes can write at the same time without losing a memory", async () => {
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  await Promise.all([writer(dir, "a", 15), writer(dir, "b", 15), writer(dir, "c", 15)]);
  const files = readdirSync(dir).filter((n) => n.endsWith(".md"));
  assert.equal(files.length, 45);
  assert.equal(existsSync(join(dir, LOCK_FILE)), false);
});

test("a lock left by a process that is gone is broken", () => {
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: 999999999, at: Date.now(), token: "old" }));
  saveMemory(dir, { id: "after", kind: "fact", text: "Saved after a stale lock was found.", sourceType: "user", sourceRef: "t" });
  assert.equal(existsSync(join(dir, LOCK_FILE)), false);
});

test("a lock held by a live process makes a write wait, then fail with a clear message", () => {
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: process.pid, at: Date.now(), token: "someone-else" }));
  process.env.STASHPAD_LOCK_WAIT_MS = "200";
  try {
    assert.throws(
      () => saveMemory(dir, { id: "blocked", kind: "fact", text: "This write should wait for the lock.", sourceType: "user", sourceRef: "t" }),
      (error) => error instanceof StoreError && /busy/.test(error.message),
    );
    assert.equal(existsSync(join(dir, LOCK_FILE)), true, "someone else's lock is left alone");
  } finally {
    delete process.env.STASHPAD_LOCK_WAIT_MS;
  }
});

test("the lock is re-entrant inside one process", () => {
  const dir = fresh();
  const result = withStoreLock(dir, () => withStoreLock(dir, () => 42));
  assert.equal(result, 42);
  assert.equal(existsSync(join(dir, LOCK_FILE)), false);
});

test("a lock file that was just created but not yet written is not broken", () => {
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, LOCK_FILE), ""); // another process between create and write
  process.env.STASHPAD_LOCK_WAIT_MS = "150";
  try {
    assert.throws(() => saveMemory(dir, { id: "x", kind: "fact", text: "Must wait for the half-written lock.", sourceType: "user", sourceRef: "t" }), /busy/);
    assert.equal(existsSync(join(dir, LOCK_FILE)), true);
  } finally {
    delete process.env.STASHPAD_LOCK_WAIT_MS;
  }
});

test("many processes at once still lose nothing (stress)", async () => {
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  await Promise.all(["d", "e", "f", "g", "h", "i"].map((p) => writer(dir, p, 10)));
  assert.equal(readdirSync(dir).filter((n) => n.endsWith(".md")).length, 60);
  assert.equal(readdirSync(dir).some((n) => n.endsWith(".tmp") || n.endsWith(".break")), false);
});

// Regression: a lock older than 30 seconds was broken although its process was still writing.
test("an old lock is not broken while the process that holds it still runs", async () => {
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  await new Promise((done) => holder.once("spawn", done));
  writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: holder.pid, host: hostname(), at: Date.now() - 10 * 60_000, token: "long-writer" }));
  process.env.STASHPAD_LOCK_WAIT_MS = "200";
  try {
    assert.throws(() => saveMemory(dir, { id: "late", kind: "fact", text: "Must wait for the long writer.", sourceType: "user", sourceRef: "t" }), /busy/);
    assert.equal(existsSync(join(dir, LOCK_FILE)), true, "the live holder keeps its lock");
    // Once the holder is gone the same lock is broken at once.
    const gone = new Promise((done) => holder.once("exit", done));
    holder.kill();
    await gone;
    saveMemory(dir, { id: "late", kind: "fact", text: "Saved after the long writer went away.", sourceType: "user", sourceRef: "t" });
    assert.equal(existsSync(join(dir, LOCK_FILE)), false);
  } finally {
    delete process.env.STASHPAD_LOCK_WAIT_MS;
    holder.kill();
  }
});

test("a lock from another computer is judged by its age, because its process cannot be checked", () => {
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  const lock = (at) => writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: process.pid, host: "some-other-computer.invalid", at, token: "remote" }));
  process.env.STASHPAD_LOCK_WAIT_MS = "200";
  try {
    lock(Date.now());
    assert.throws(() => saveMemory(dir, { id: "r1", kind: "fact", text: "A fresh remote lock is respected.", sourceType: "user", sourceRef: "t" }), /busy/);
    lock(Date.now() - 10 * 60_000);
    saveMemory(dir, { id: "r1", kind: "fact", text: "An old remote lock is broken.", sourceType: "user", sourceRef: "t" });
    assert.equal(existsSync(join(dir, LOCK_FILE)), false);
  } finally {
    delete process.env.STASHPAD_LOCK_WAIT_MS;
  }
});
