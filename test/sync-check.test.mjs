import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { auditAuthor, cleanAuthor } from "../src/author.mjs";
import { run } from "../src/cli.mjs";
import { runDoctor } from "../src/doctor.mjs";
import { gitBinary } from "../src/git.mjs";
import { readAudit, renderMemory, saveMemory } from "../src/store.mjs";
import { UNION_LINE, findConflictMarkers, findDivergence, setAuditAuthor, syncCheck } from "../src/synccheck.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-sync-test-")), "store");
const put = (dir, id, text, extra = {}) => saveMemory(dir, { id, kind: "fact", text, sourceType: "user", sourceRef: "test", ...extra });

function harness(env = {}) {
  const out = [];
  const err = [];
  return { io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env, cwd: process.cwd(), readStdin: async () => "" }, out, err };
}

const statusOf = (report, name) => report.checks.find((c) => c.name === name).status;

test("without --fix nothing is written; --fix adds the union merge line and the ignore lines once", () => {
  const dir = fresh();
  put(dir, "a", "The first fact about the build system.");
  const before = syncCheck(dir);
  assert.equal(statusOf(before, "merge driver"), "warn");
  assert.equal(statusOf(before, "ignored files"), "warn");
  assert.equal(before.healthy, true, "a missing setting is a warning, not damage");
  assert.equal(existsSync(join(dir, ".gitattributes")), false);

  const fixed = syncCheck(dir, { fix: true });
  assert.deepEqual(fixed.fixed, [`.gitattributes: ${UNION_LINE}`, ".gitignore: .stashpad.lock", ".gitignore: *.tmp"]);
  assert.equal(statusOf(fixed, "merge driver"), "ok");
  assert.equal(statusOf(fixed, "ignored files"), "ok");
  const attributes = readFileSync(join(dir, ".gitattributes"), "utf8");
  assert.deepEqual(syncCheck(dir, { fix: true }).fixed, [], "a second --fix changes nothing");
  assert.equal(readFileSync(join(dir, ".gitattributes"), "utf8"), attributes);
});

test("--fix keeps what a person already wrote in .gitattributes", () => {
  const dir = fresh();
  put(dir, "a", "The first fact about the build system.");
  writeFileSync(join(dir, ".gitattributes"), "*.md text eol=lf");
  syncCheck(dir, { fix: true });
  assert.equal(readFileSync(join(dir, ".gitattributes"), "utf8"), `*.md text eol=lf\n${UNION_LINE}\n`);
});

test("conflict markers in a memory file fail sync-check and doctor", async () => {
  const dir = fresh();
  put(dir, "a", "The first fact about the build system.");
  put(dir, "b", "A heading underline is fine.\n=======\nStill one memory.");
  assert.deepEqual(findConflictMarkers(dir), []);
  writeFileSync(join(dir, "a.md"), `<<<<<<< HEAD\n${readFileSync(join(dir, "a.md"), "utf8")}=======\nother side\n>>>>>>> feature\n`);
  assert.deepEqual(findConflictMarkers(dir), [{ file: "a.md", line: 1 }]);
  const report = syncCheck(dir);
  assert.equal(statusOf(report, "conflict markers"), "fail");
  assert.equal(report.healthy, false);

  const h = harness();
  assert.equal(await run(["sync-check", "--dir", dir, "--json"], h.io), 1);
  assert.equal(JSON.parse(h.out.join("\n")).markers[0].file, "a.md");

  const doctor = runDoctor(dir);
  assert.equal(doctor.checks.find((c) => c.name === "conflict markers").status, "fail");
  assert.equal(doctor.healthy, false);
});

test("a healthy store gets no extra doctor lines", () => {
  const dir = fresh();
  put(dir, "a", "The first fact about the build system.");
  const names = runDoctor(dir).checks.map((c) => c.name);
  assert.equal(names.includes("conflict markers"), false);
  assert.equal(names.includes("same id"), false);
});

test("same-id divergence: replaced twice, in the store and waiting, and saved twice in the merged log", () => {
  const dir = fresh();
  put(dir, "db-v1", "The project database is SQLite in one file.", { validFrom: "2026-01-01" });
  put(dir, "db-v2", "The project database is Postgres sixteen.", { supersedes: "db-v1" });
  assert.deepEqual(findDivergence(dir), []);

  // A second branch replaced the same old memory with another new one; the merge kept both files.
  const day = "2026-06-01";
  const meta = { id: "db-v2b", kind: "fact", created_at: day, valid_from: day, valid_to: null, supersedes: "db-v1", superseded_by: null, source_type: "user", source_ref: "test", trust: "user-stated", last_confirmed_at: day };
  writeFileSync(join(dir, "db-v2b.md"), renderMemory(meta, "The project database is MySQL eight."));
  // The same id waits in review while it is also in the store.
  mkdirSync(join(dir, "pending"), { recursive: true });
  writeFileSync(join(dir, "pending", "db-v2.md"), renderMemory({ ...meta, id: "db-v2", supersedes: null, source_type: "agent", trust: "agent-inferred" }, "The database might be Mongo."));
  // The union-merged audit log holds a second "saved" line for one id with another text.
  appendFileSync(join(dir, "audit.jsonl"), `${JSON.stringify({ at: "2026-06-01T00:00:00.000Z", action: "saved", id: "db-v2", hash: "ffffffffffffffff" })}\n`);

  const problems = findDivergence(dir).map((d) => `${d.id}:${d.problem}`).sort();
  assert.deepEqual(problems, ["db-v1:replaced-twice", "db-v2:in-store-and-waiting", "db-v2:saved-twice"]);
  const report = syncCheck(dir);
  assert.equal(statusOf(report, "same id"), "warn");
  assert.equal(runDoctor(dir).checks.find((c) => c.name === "same id").status, "warn");
});

test("the author on audit lines is off by default, and on with STASHPAD_AUTHOR or the store setting", () => {
  const dir = fresh();
  const saved = process.env.STASHPAD_AUTHOR;
  try {
    delete process.env.STASHPAD_AUTHOR;
    put(dir, "a", "The first fact about the build system.");
    assert.equal("by" in readAudit(dir).at(-1), false, "off by default");

    process.env.STASHPAD_AUTHOR = "Sam Example <sam@example.com>";
    put(dir, "b", "The second fact about the release process.");
    assert.equal(readAudit(dir).at(-1).by, "Sam Example", "the e-mail address is not kept");
    delete process.env.STASHPAD_AUTHOR;

    assert.deepEqual(setAuditAuthor(dir, true), { audit_author: true });
    assert.equal(JSON.parse(readFileSync(join(dir, ".stashpad-store.json"), "utf8")).audit_author, true);
    assert.deepEqual(auditAuthor(dir, { STASHPAD_AUTHOR: "Robin" }), { by: "Robin" });
    setAuditAuthor(dir, false);
    assert.equal("audit_author" in JSON.parse(readFileSync(join(dir, ".stashpad-store.json"), "utf8")), false);
    assert.deepEqual(auditAuthor(dir, { PATH: "" }), {});
  } finally {
    if (saved === undefined) delete process.env.STASHPAD_AUTHOR;
    else process.env.STASHPAD_AUTHOR = saved;
  }
});

test("cleanAuthor keeps one short line and drops control characters", () => {
  assert.equal(cleanAuthor("  Sam\u0000 Example\n"), "Sam Example");
  assert.equal(cleanAuthor("sam@example.com"), "sam");
  assert.equal(cleanAuthor("x".repeat(200)).length, 60);
  assert.equal(cleanAuthor("   "), null);
  assert.equal(cleanAuthor(42), null);
});

test("CLI: sync-check prints the checks and the guidance, --author is checked, audit shows who", async () => {
  const dir = fresh();
  put(dir, "a", "The first fact about the build system.");
  let h = harness();
  assert.equal(await run(["sync-check", "--dir", dir], h.io), 0);
  const text = h.out.join("\n");
  assert.match(text, /WARN {2}merge driver/);
  assert.match(text, /Sharing a store through git:/);
  assert.match(text, /No merge damage found\./);

  h = harness();
  assert.equal(await run(["sync-check", "--dir", dir, "--author", "maybe"], h.io), 2);
  h = harness();
  assert.equal(await run(["sync-check", "--dir", dir, "--fix", "--author", "on", "--json"], h.io), 0);
  const report = JSON.parse(h.out.join("\n"));
  assert.equal(report.fixed.length, 3);
  assert.ok(Array.isArray(report.guidance) && report.guidance.length > 3);

  appendFileSync(join(dir, "audit.jsonl"), `${JSON.stringify({ at: "2026-06-01T00:00:00.000Z", by: "Robin", action: "confirmed", id: "a", hash: "x" })}\n`);
  h = harness();
  assert.equal(await run(["audit", "a", "--dir", dir], h.io), 0);
  assert.match(h.out.join("\n"), /confirmed {2}a {2}by Robin/);
});

test("with the union line, git merges two branches that both appended to audit.jsonl", { skip: gitBinary() === null ? "git is not installed" : false }, () => {
  const repo = mkdtempSync(join(tmpdir(), "stashpad-sync-git-"));
  const dir = join(repo, ".stashpad", "memories");
  const git = (...args) => execFileSync(gitBinary(), ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", ...args], { cwd: repo, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  git("init", "-q");
  put(dir, "base", "The base fact that both branches start from.");
  syncCheck(dir, { fix: true });
  assert.equal(syncCheck(dir).in_git, true);
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  const trunk = git("rev-parse", "--abbrev-ref", "HEAD").trim();
  git("checkout", "-q", "-b", "feature");
  put(dir, "from-feature", "A fact that was saved on the feature branch.");
  git("add", "-A");
  git("commit", "-q", "-m", "feature");
  git("checkout", "-q", trunk);
  put(dir, "from-main", "A fact that was saved on the main branch.");
  git("add", "-A");
  git("commit", "-q", "-m", "main");
  git("merge", "-q", "--no-edit", "feature");
  const ids = readAudit(dir).map((e) => e.id);
  assert.ok(ids.includes("from-feature") && ids.includes("from-main"), "both sides' audit lines are kept");
  assert.equal(syncCheck(dir).healthy, true);
  assert.equal(existsSync(join(dir, ".stashpad.lock")), false);
});
