// Regression tests for store bugs found in an audit: a cut-short audit line, missing length limits,
// a slow secret scan, review and import reading the store once per item, the import queue limit,
// source_ref quotes, a byte order mark, and new files that were not written in one step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { syncBuiltinESMExports } from "node:module";
import fs, { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { run } from "../src/cli.mjs";
import { runDoctor } from "../src/doctor.mjs";
import { writeNew } from "../src/fsx.mjs";
import { importMemories } from "../src/importer.mjs";
import { parseMemory, renderScalar } from "../src/memory-format.mjs";
import { MAX_REASON_CHARS, MAX_REF_CHARS, MAX_WAITING, findSecrets, redactSecrets } from "../src/security.mjs";
import {
  StoreError,
  listMemories,
  listPending,
  queueForget,
  readAudit,
  readAuditLog,
  readMemory,
  rejectPending,
  saveMemory,
  searchMemories,
} from "../src/store.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-hard-")), "s");
const user = (id, text, extra = {}) => ({ id, kind: "fact", text, sourceType: "user", sourceRef: "t", ...extra });

function harness() {
  const out = [];
  const err = [];
  return { out, err, io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: root, readStdin: async () => "" } };
}

// --- a cut-short audit line ---

test("a half-written audit line is skipped and counted, and the next entry starts on its own line", async () => {
  const dir = fresh();
  saveMemory(dir, user("one", "The first note is about apples."));
  // A crash in the middle of an append: half a line and no newline at the end.
  appendFileSync(join(dir, "audit.jsonl"), '{"at":"2026-01-01T00:00:00.000Z","action":"sav');
  assert.equal(readAudit(dir).length, 1, "the good entry is still read");
  assert.deepEqual({ entries: readAuditLog(dir).entries.length, unreadable: readAuditLog(dir).unreadable }, { entries: 1, unreadable: 1 });

  saveMemory(dir, user("two", "The second note is about pears."));
  const log = readAuditLog(dir);
  assert.deepEqual(log.entries.map((e) => e.id), ["one", "two"], "the new entry was not glued to the half line");
  assert.equal(log.unreadable, 1);

  const h = harness();
  assert.equal(await run(["audit", "--dir", dir, "--json"], h.io), 0);
  assert.equal(JSON.parse(h.out[0]).length, 2);

  const check = runDoctor(dir).checks.find((c) => c.name === "audit log");
  assert.equal(check.status, "warn");
  assert.match(check.detail, /1 line\(s\) of audit\.jsonl cannot be read/);
});

test("a healthy audit log gets no doctor warning", () => {
  const dir = fresh();
  saveMemory(dir, user("one", "The first note is about apples."));
  assert.equal(runDoctor(dir).checks.find((c) => c.name === "audit log"), undefined);
});

// --- length limits ---

test("source_ref and reasons have a length limit, checked before anything is scanned or written", () => {
  const dir = fresh();
  saveMemory(dir, user("db", "The database is Postgres for the test project."));
  const huge = "a_".repeat(100_000);

  const started = Date.now();
  assert.throws(() => saveMemory(dir, user("big-ref", "A note with a very long source.", { sourceRef: huge })), (e) => e instanceof StoreError && new RegExp(`source-ref is 200000 characters; the limit is ${MAX_REF_CHARS}`).test(e.message));
  assert.throws(() => queueForget(dir, "db", huge), (e) => e instanceof StoreError && new RegExp(`the reason is 200000 characters; the limit is ${MAX_REASON_CHARS}`).test(e.message));
  saveMemory(dir, { id: "wait", kind: "fact", text: "An agent note that waits for review here.", sourceType: "agent", sourceRef: "t" });
  assert.throws(() => rejectPending(dir, "wait", huge), (e) => e instanceof StoreError && /the reason is 200000 characters/.test(e.message));
  assert.ok(Date.now() - started < 5_000, "refused by length, not after a long scan");

  assert.equal(existsSync(join(dir, "big-ref.md")), false);
  assert.equal(existsSync(join(dir, "pending", "forget-db.json")), false);
  assert.equal(existsSync(join(dir, "pending", "wait.md")), true, "the refused reject left the waiting write alone");
  // A text at the limit still works.
  saveMemory(dir, user("ok-ref", "A note with the longest allowed source.", { sourceRef: "r".repeat(MAX_REF_CHARS) }));
  queueForget(dir, "db", "x".repeat(MAX_REASON_CHARS));
});

test("an empty reason for an ending request is refused", () => {
  const dir = fresh();
  saveMemory(dir, user("db", "The database is Postgres for the test project."));
  assert.throws(() => queueForget(dir, "db", "   "), /a reason is needed/);
});

test("the secret scan takes linear time on long repetitive text", () => {
  const cases = {
    "a_ repeated": "a_".repeat(100_000),
    "word-word-": "ab-".repeat(70_000),
    "curl repeated": "curl a ".repeat(30_000),
    "mysql repeated": "mysql a ".repeat(30_000),
    "token repeated": "token_".repeat(40_000),
    "jwt starts": "eyJaaaaaaaa-".repeat(20_000),
    "my password is": "my password is ".repeat(14_000),
  };
  for (const [name, text] of Object.entries(cases)) {
    const started = Date.now();
    findSecrets(text);
    redactSecrets(text);
    const took = Date.now() - started;
    // Each of these took 2 to 38 seconds before the fix, and takes a few milliseconds now.
    assert.ok(took < 2_000, `${name}: ${text.length} characters took ${took} ms`);
  }
});

test("the linear patterns still find the same secrets", () => {
  const found = (text) => findSecrets(text);
  assert.ok(found("DB_PASSWORD=hunter2hunter2").includes("password, secret, token or key assignment"));
  assert.ok(found("aws_secret_access_key = abcdefghij").includes("password, secret, token or key assignment"));
  assert.ok(found("my-app-token: abcdef123456").includes("password, secret, token or key assignment"));
  assert.ok(found("mysql -h db.example -u root -phunter22").includes("password on a command line"));
  assert.ok(found("curl -s -u admin:hunter22 https://example.test").includes("password on a command line"));
  // Also right after another word that starts like one.
  assert.equal(redactSecrets("eyJaaaaaaaa-eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abc-DEF_123").text, "eyJaaaaaaaa-[REDACTED]");
  assert.deepEqual(found("the password policy is described in the handbook"), []);
  // The name in front of the value stays readable when a handoff is redacted.
  assert.equal(redactSecrets("export DB_PASSWORD=hunter2hunter2 now").text, "export DB_PASSWORD=[REDACTED] now");
});

// --- review and import read the store once ---

function bigStore(memories) {
  const dir = fresh();
  for (let i = 0; i < memories; i += 1) {
    saveMemory(dir, user(`m${i}`, `Memory ${i} unique${i * 7919} about topic${i % 50} and subject${i % 31} in area${i % 17}.`));
  }
  return dir;
}

// How often the store touches one memory file while fn runs. Counted, not timed: a busy computer makes
// a time jump about, and a cached read is quick but still a visit to every file.
function visits(dir, id, fn) {
  const path = join(dir, `${id}.md`);
  const originals = {};
  let count = 0;
  for (const name of ["readFileSync", "openSync", "statSync", "lstatSync", "existsSync"]) {
    originals[name] = fs[name];
    fs[name] = (target, ...rest) => {
      if (String(target) === path) count += 1;
      return originals[name](target, ...rest);
    };
  }
  syncBuiltinESMExports();
  try {
    fn();
  } finally {
    Object.assign(fs, originals);
    syncBuiltinESMExports();
  }
  return count;
}

test("review reads the store once, not once per waiting write", () => {
  const dir = bigStore(60);
  for (let i = 0; i < 60; i += 1) {
    saveMemory(dir, { id: `w${i}`, kind: "fact", text: `Waiting ${i} special${i * 104729} about topic${i % 50} and subject${i % 31}.`, sourceType: "agent", sourceRef: "t" });
  }
  const once = visits(dir, "m7", () => listMemories(dir));
  assert.ok(once > 0, "a read of the store is counted");
  const review = visits(dir, "m7", () => assert.equal(listPending(dir).rows.length, 60));
  // Before the fix this was about 60 full reads of the store; now it is one read plus the queue.
  assert.ok(review <= once * 4, `review visited a memory ${review} times, one read of the store ${once} times`);
  assert.ok(listPending(dir).rows.some((row) => row.conflicts.length > 0), "conflicts are still found");
});

test("an import reads the store once and reports what was queued and skipped", () => {
  const dir = bigStore(60);
  const lines = [];
  for (let i = 0; i < 80; i += 1) lines.push(JSON.stringify({ id: `imp${i}`, kind: "fact", text: `Imported ${i} special${i * 104729} about gadget${i} and widget${i * 3}.` }));
  lines.push(JSON.stringify({ id: "imp-copy", kind: "fact", text: "Imported 5 special523645 about gadget5 and widget15." }));
  lines.push("{ not json");
  const once = visits(dir, "m7", () => listMemories(dir));
  assert.ok(once > 0, "a read of the store is counted");
  let result;
  const during = visits(dir, "m7", () => (result = importMemories(dir, lines.join("\n"), { format: "jsonl", sourceRef: "import test" })));
  assert.equal(result.queued.length, 80);
  assert.equal(result.total, 82);
  assert.equal(result.queue_full, 0);
  assert.deepEqual(result.skipped.map((s) => s.id).sort(), ["imp-copy", "line 82"], "a copy of an item earlier in the same file is still caught");
  // Before the fix every item read the whole store twice.
  assert.ok(during <= once * 4, `import visited a memory ${during} times, one read of the store ${once} times`);
});

test("an import that hits the review limit says how many items were left out and why", async () => {
  const dir = fresh();
  const file = join(dirname(dir), "many.jsonl");
  const lines = [];
  for (let i = 0; i < MAX_WAITING + 15; i += 1) lines.push(JSON.stringify({ id: `n${i}`, kind: "fact", text: `Note ${i} special${i * 104729} about gadget${i} and widget${i * 3}.` }));
  writeFileSync(file, lines.join("\n"));

  const h = harness();
  assert.equal(await run(["import", file, "--dir", dir, "--json"], h.io), 0);
  const report = JSON.parse(h.out[0]);
  assert.equal(report.queued, MAX_WAITING);
  assert.equal(report.total, MAX_WAITING + 15);
  assert.equal(report.queue_full, 15);
  assert.equal(report.queue_limit, MAX_WAITING);
  assert.equal(report.skipped.length, 15);
  assert.equal(report.skipped_count, 15);
  assert.match(h.err.join("\n"), new RegExp(`The review queue is full \\(${MAX_WAITING} waiting\\): 15 of ${MAX_WAITING + 15} items were not queued`));

  const plain = harness();
  assert.equal(await run(["import", file, "--dir", dir], plain.io), 1, "nothing new could be queued");
  assert.match(plain.out.join("\n"), /Queued 0 memories for review/);
  assert.match(plain.out.join("\n"), new RegExp(`${MAX_WAITING + 15} of the ${MAX_WAITING + 15} items in the file were skipped`));
  assert.ok(plain.err.length < 30, "a long list of skipped items is cut short");
});

// --- source_ref quotes and a byte order mark ---

test("a source_ref inside double quotes comes back exactly as it was given", () => {
  const dir = fresh();
  for (const [id, ref] of [["quoted", '"Design review, 3 May"'], ["word-null", "null"], ["one-quote", '"half open'], ["inner", 'said "yes" twice']]) {
    saveMemory(dir, user(id, `A note for the source ${id} case.`, { sourceRef: ref }));
    assert.equal(parseMemory(readMemory(dir, id).text).meta.source_ref, ref, id);
  }
  assert.equal(readAudit(dir).find((e) => e.id === "quoted").source_ref, '"Design review, 3 May"');
  assert.equal(listMemories(dir).skipped.length, 0);
});

test("files written before the fix read the same as before", () => {
  const dir = fresh();
  saveMemory(dir, user("plain", "A note with a plain source line.", { sourceRef: "a chat on Monday" }));
  const text = readFileSync(join(dir, "plain.md"), "utf8");
  assert.ok(text.includes("\nsource_ref: a chat on Monday\n"), "an ordinary value is written without quotes, as before");
  // An older file with a quoted value keeps reading without its quotes.
  writeFileSync(join(dir, "plain.md"), text.replace("source_ref: a chat on Monday", 'source_ref: "a chat on Monday"'));
  assert.equal(parseMemory(readMemory(dir, "plain").text).meta.source_ref, "a chat on Monday");
  assert.equal(renderScalar("a chat on Monday"), "a chat on Monday");
  assert.equal(renderScalar(null), "null");
});

test("a memory file saved by an editor with a byte order mark is still read", () => {
  const dir = fresh();
  saveMemory(dir, user("bom", "The editor note mentions kumquats."));
  const path = join(dir, "bom.md");
  writeFileSync(path, `﻿${readFileSync(path, "utf8")}`);
  const { rows, skipped } = listMemories(dir);
  assert.deepEqual(skipped, []);
  assert.deepEqual(rows.map((r) => r.id), ["bom"]);
  assert.equal(searchMemories(dir, "kumquats").results[0].id, "bom");
  assert.equal(runDoctor(dir).checks.find((c) => c.name === "memories").status, "ok");
});

// --- new files are written in one step ---

test("a new file appears whole or not at all, and an existing one is never replaced", () => {
  const folder = mkdtempSync(join(tmpdir(), "stashpad-new-"));
  const path = join(folder, "note.md");
  writeNew(path, "first");
  assert.equal(readFileSync(path, "utf8"), "first");
  assert.throws(() => writeNew(path, "second"), (e) => e.code === "EEXIST");
  assert.equal(readFileSync(path, "utf8"), "first");
  assert.deepEqual(readdirSync(folder), ["note.md"], "no temp file is left behind");
});

test("a temp file left by a crash does not block the same save and is not read as a memory", () => {
  const dir = fresh();
  mkdirSync(join(dir, "pending"), { recursive: true });
  // What a crash between writing and naming leaves behind: only temp files, never <id>.md itself.
  writeFileSync(join(dir, "retry.md.4242.deadbeef.tmp"), "---\nid: ret");
  writeFileSync(join(dir, "pending", "later.md.4242.deadbeef.tmp"), "---\nid: lat");
  saveMemory(dir, user("retry", "Saved again after the crash."));
  saveMemory(dir, { id: "later", kind: "fact", text: "Proposed again after the crash.", sourceType: "agent", sourceRef: "t" });
  assert.deepEqual(listMemories(dir), { rows: listMemories(dir).rows, skipped: [] });
  assert.deepEqual(listMemories(dir).rows.map((r) => r.id), ["retry"]);
  assert.deepEqual(listPending(dir).rows.map((r) => r.id), ["later"]);
  assert.deepEqual(listPending(dir).skipped, []);
});
