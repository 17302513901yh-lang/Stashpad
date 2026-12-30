// The unhappy paths of git.mjs and author.mjs: no repository, no git, a detached head, a .git file that
// points elsewhere, and an author that is off or has no name. Where a person sees a message, it is
// checked through the command that prints it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { auditAuthor, authorName, authorSetting } from "../src/author.mjs";
import { run } from "../src/cli.mjs";
import { currentBranch, gitBinary, gitBlobs, gitChangedSince, gitOpenFiles, gitStatus } from "../src/git.mjs";
import { saveMemory } from "../src/store.mjs";
import { setAuditAuthor } from "../src/synccheck.mjs";

const folders = [];
const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "stashpad-unhappy-"));
  folders.push(dir);
  return dir;
};
test.after(() => {
  for (const dir of folders) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

// The git settings, name and repository of this computer must not decide a result.
const home = fresh();
writeFileSync(join(home, "gitconfig"), "");
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(GIT_.*|STASHPAD_.*|HOME|USERPROFILE)$/i.test(key)));
Object.assign(env, { HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: join(home, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" });
const noGit = Object.fromEntries(Object.entries(env).filter(([key]) => key.toUpperCase() !== "PATH"));

const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, stdio: "ignore" });

// A project folder with a store in it, and with one commit when `repo` is true.
function project({ repo = false } = {}) {
  const root = fresh();
  const dir = join(root, ".stashpad");
  saveMemory(dir, { id: "note", kind: "fact", text: "The first note is about apples.", sourceType: "user", sourceRef: "t" });
  if (repo) {
    git(root, "init", "-q");
    git(root, "add", ".");
    git(root, "-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "first");
  }
  return { root, dir };
}

async function cli(argv, { root, dir }, useEnv) {
  const out = [];
  const err = [];
  const io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: useEnv, cwd: root, readStdin: async () => "" };
  const code = await run([...argv, "--dir", dir], io);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const CANNOT_LIST = "Error: git could not list the changed files here. Run verify without --changed to check every memory.";

test("a folder without git: verify --changed says what to do instead", async () => {
  const p = project();
  assert.equal(gitStatus(p.root, { env }), null);
  assert.equal(currentBranch(p.root), null);
  assert.equal(gitOpenFiles(p.root, { env }), null);
  assert.equal(gitChangedSince(p.root, "main", { env }), null);
  assert.equal(gitBlobs(p.root, ["a".repeat(40)], { env }).size, 0);

  const changed = await cli(["verify", "--changed"], p, env);
  assert.deepEqual([changed.code, changed.err], [1, CANNOT_LIST]);
  assert.equal((await cli(["verify"], p, env)).code, 0);
});

test("a git that is missing: the same message, and the branch is still read from the files", async () => {
  const p = project({ repo: true });
  git(p.root, "symbolic-ref", "HEAD", "refs/heads/topic");
  assert.equal(gitBinary(noGit), null);
  assert.equal(gitBinary({ PATH: ["relative", ".", ""].join(delimiter) }), null);
  assert.equal(gitStatus(p.root, { env: noGit }), null);
  assert.equal(currentBranch(p.root), "topic");

  for (const argv of [["verify", "--changed"], ["verify", "--since", "HEAD"]]) {
    const result = await cli(argv, p, noGit);
    assert.deepEqual([result.code, result.err], [1, CANNOT_LIST], argv.join(" "));
  }
});

test("a detached head: no branch is named, and changed files are still found", async () => {
  const p = project({ repo: true });
  git(p.root, "checkout", "-q", "--detach");
  writeFileSync(join(p.root, "new.txt"), "new\n");
  assert.equal(currentBranch(p.root), null);
  assert.deepEqual(gitStatus(p.root, { env }), { branch: null, files: ["new.txt"] });

  const result = await cli(["verify", "--changed", "--json"], p, env);
  assert.deepEqual([result.code, JSON.parse(result.out).changed_files], [0, 1]);
});

test("a .git file is followed to its folder, and a broken one names no branch", () => {
  const root = fresh();
  const work = join(root, "work");
  const real = join(root, "real");
  mkdirSync(work);
  mkdirSync(real);
  writeFileSync(join(real, "HEAD"), "ref: refs/heads/side\n");
  const branchFor = (text) => {
    writeFileSync(join(work, ".git"), text);
    return currentBranch(work);
  };
  assert.equal(branchFor(`gitdir: ${real}\n`), "side");
  assert.equal(branchFor("gitdir: ../real\n"), "side");
  assert.equal(branchFor("gitdir: ../gone\n"), null);
  assert.equal(branchFor("not a pointer\n"), null);
});

test("sync-check says whether the author is off, has no name, or is written", async () => {
  const p = project({ repo: true });
  const detail = async (useEnv) => {
    const result = await cli(["sync-check", "--json"], p, useEnv);
    return JSON.parse(result.out).checks.find((c) => c.name === "audit author").detail;
  };
  git(p.root, "config", "user.name", "Local Test");
  assert.equal(await detail(env), 'off (optional: "stashpad sync-check --author on")');
  assert.deepEqual(auditAuthor(p.dir, env), {});

  setAuditAuthor(p.dir, true);
  assert.equal(await detail(env), 'audit lines carry "by": "Local Test"');
  assert.deepEqual(auditAuthor(p.dir, env), { by: "Local Test" });

  const unnamed = "on, but git config user.name is not set, so no name is written";
  assert.equal(await detail(noGit), unnamed);
  git(p.root, "config", "--unset", "user.name");
  assert.equal(await detail(env), unnamed);
  assert.deepEqual(auditAuthor(p.dir, env), {});
});

test("a store setting that cannot be read counts as off", () => {
  const dir = fresh();
  writeFileSync(join(dir, ".stashpad-store.json"), "{");
  assert.equal(authorSetting(dir), false);
  assert.equal(authorName(dir, env), null);
  assert.deepEqual(auditAuthor(dir, env), {});
});
