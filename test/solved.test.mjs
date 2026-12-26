import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildBrief } from "../src/brief.mjs";
import { run } from "../src/cli.mjs";
import { fixBody, fixLine, parseFix, standingText } from "../src/fixes.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { parseMemory } from "../src/memory-format.mjs";
import { recall } from "../src/recall.mjs";
import { cleanProblem, findSolved } from "../src/solved.mjs";
import { acceptPending, readMemory, saveMemory } from "../src/store.mjs";
import { checkOne } from "../src/verify.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-solved-")), "s");
const mcp = (dir, name, args) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { dir }).result;
const json = (result) => JSON.parse(result.content[0].text);
async function cli(dir, args, stdin = "") {
  const out = [];
  const err = [];
  const code = await run([...args, "--dir", dir], { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: tmpdir(), readStdin: async () => stdin });
  return { code, out: out.join("\n"), err: err.join("\n") };
}
const put = (dir, id, parts) => saveMemory(dir, { id, kind: "fact", text: fixBody(parts), sourceType: "user", sourceRef: "t" });
const EBUSY = { problem: "Uploads fail on Windows with EBUSY: resource busy or locked, rename", cause: "the virus scanner holds the file", fix: "retry the rename for two seconds", failed: ["a longer timeout; turning the watcher off"], when: "a local disk" };

test("the layout round-trips, and a plain memory is not a solved problem", () => {
  const body = fixBody(EBUSY);
  assert.equal(body, "Uploads fail on Windows with EBUSY: resource busy or locked, rename\nCause: the virus scanner holds the file\nFix: retry the rename for two seconds\nDid not work: a longer timeout; turning the watcher off\nHolds when: a local disk");
  assert.deepEqual(parseFix(body), { problem: EBUSY.problem, cause: EBUSY.cause, fix: EBUSY.fix, did_not_work: ["a longer timeout", "turning the watcher off"], holds_when: "a local disk" });
  assert.equal(parseFix("We use Postgres.\nWhy: several writers"), null);
  assert.equal(parseFix("Fix: something"), null);
  assert.equal(parseFix("A problem.\nCause: known"), null, "a cause alone is not enough");
  assert.match(fixLine(fixBody({ problem: "Tests hang", failed: ["a flag"] })), /^Tests hang -> not solved yet \(did not work: a flag\)$/);
  assert.throws(() => fixBody({ problem: "Tests hang" }), /what worked, or what did not work/);
  assert.throws(() => fixBody({ problem: "", fix: "x" }), /problem comes first/);
  assert.throws(() => fixBody({ problem: "a\nb", fix: "x" }), /one line/);
  assert.throws(() => fixBody({ problem: "Fix: a", fix: "x" }), /without a label/);
});

test("what differs every time is taken out of an error", () => {
  const clean = cleanProblem("\u001b[31m2026-01-02T10:11:12.123Z\u001b[0m Error: EBUSY: busy, rename '/home/me/app/tmp/a.md'\n    at renameSync (node:fs:1042:11)\n    at go (/home/me/app/src/x.mjs:3:4)\nid 550e8400-e29b-41d4-a716-446655440000 at 0xdeadbeef");
  assert.match(clean, /Error: EBUSY: busy, rename 'a\.md'/);
  assert.doesNotMatch(clean, /home|renameSync|2026|550e|deadbeef|\[31m/);
  const long = cleanProblem(`${"ok 1 - fine\n".repeat(50)}not ok 51 - upload\nError: ENOSPC: no space left\n${"ok 2 - fine\n".repeat(50)}`);
  assert.match(long, /ENOSPC/);
  assert.ok(long.length < 200, "only the telling lines");
  assert.equal(cleanProblem("  \n "), "");
});

test("a messy error finds the earlier fix; another error, and a word in common, do not", () => {
  const dir = fresh();
  put(dir, "ebusy", EBUSY);
  put(dir, "refused", { problem: "The worker cannot connect: ECONNREFUSED on the database port", fix: "start the database first" });
  put(dir, "types", { problem: "TS2345 on the config argument after the upgrade", fix: "pass the options as an object" });
  saveMemory(dir, { id: "plain", kind: "fact", text: "EBUSY means that a resource is busy or locked during a rename.", sourceType: "user", sourceRef: "t" });
  const { total, results } = findSolved(dir, "npm ERR! Error: EBUSY: resource busy or locked, rename 'C:\\Users\\x\\a.tmp' -> 'C:\\Users\\x\\a.md'\n    at Object.renameSync (node:fs:1042:11)");
  assert.equal(total, 3, "only solved problems are looked at");
  assert.deepEqual(results.map((r) => r.id), ["ebusy"]);
  assert.ok(results[0].match >= 0.6 && results[0].match <= 1);
  assert.equal(results[0].solution.fix, "retry the rename for two seconds");
  assert.deepEqual(findSolved(dir, "src/a.ts(3,4): error TS2345: Argument of type 'string' is not assignable to the config").results.map((r) => r.id), ["types"]);
  assert.deepEqual(findSolved(dir, "the database is slow today").results, []);
  assert.deepEqual(findSolved(dir, "ENOENT: no such file or directory, open 'x'").results, []);
  assert.deepEqual(findSolved(dir, "").results, []);
});

test("CLI: solved saves, seen finds it from stdin, and the error is not logged", async () => {
  const dir = fresh();
  const saved = await cli(dir, ["solved", EBUSY.problem, "--worked", EBUSY.fix, "--did-not-work", "a longer timeout", "--did-not-work", "turning the watcher off; a restart"]);
  assert.equal(saved.code, 0, saved.err);
  const id = "solved-uploads-fail-on-windows-with-ebusy";
  assert.ok(existsSync(join(dir, `${id}.md`)));
  assert.deepEqual(parseFix(parseMemory(readMemory(dir, id).text).body).did_not_work, ["a longer timeout", "turning the watcher off", "a restart"]);
  const seen = await cli(dir, ["seen", "-"], "Error: EBUSY: resource busy or locked, rename 'geheim-pad.txt'\n");
  assert.match(seen.out, /fix: {11}retry the rename/);
  assert.match(seen.out, /did not work: {2}a restart/);
  assert.match(seen.out, /does not prove/);
  const none = await cli(dir, ["seen", "zebra stampede"]);
  assert.equal(none.code, 0);
  assert.match(none.out, /^Not seen before: none of the 1 solved problems/);
  assert.ok(!existsSync(join(dir, "misses.jsonl")));
  assert.doesNotMatch(readFileSync(join(dir, ".sessions", "shown.jsonl"), "utf8"), /geheim-pad/);
  const asJson = JSON.parse((await cli(dir, ["seen", "EBUSY resource busy or locked rename", "--json"])).out);
  assert.equal(asJson.results[0].solution.did_not_work.length, 3);
  for (const wrong of [["solved"], ["solved", "x"], ["seen"], ["seen", "x", "--limit", "0"]]) assert.equal((await cli(dir, wrong)).code, 2, wrong.join(" "));
});

test("MCP: an agent proposes a solved problem, a person accepts it, and the next agent finds it", () => {
  const dir = fresh();
  const args = { id: "ebusy", kind: "fact", text: EBUSY.problem, worked: EBUSY.fix, did_not_work: ["a longer timeout"], cause: EBUSY.cause, source_ref: "this session" };
  assert.match(mcp(dir, "stashpad_save", args).content[0].text, /queued/);
  const error = "Error: EBUSY: resource busy or locked, rename";
  assert.deepEqual(json(mcp(dir, "stashpad_search", { query: error, solved: true })).results, [], "not before a person accepts it");
  acceptPending(dir, "ebusy");
  const found = json(mcp(dir, "stashpad_search", { query: error, solved: true }));
  assert.equal(found.results[0].id, "ebusy");
  assert.equal(found.results[0].trust, "agent-inferred");
  assert.deepEqual(found.results[0].solution.did_not_work, ["a longer timeout"]);
  assert.equal(mcp(dir, "stashpad_search", { query: error, solved: true, explain: true }).isError, true);
  assert.equal(mcp(dir, "stashpad_save", { ...args, id: "x", kind: "decision" }).isError, true);
  assert.equal(mcp(dir, "stashpad_save", { id: "y", kind: "fact", text: "A problem", cause: "x", source_ref: "r" }).isError, true);
});

test("recall and the brief show the fix and what did not work", () => {
  const dir = fresh();
  put(dir, "ebusy", EBUSY);
  assert.match(recall(dir, "the upload test fails with EBUSY on the rename, please fix it").text, /fix: retry the rename for two seconds \(did not work: a longer timeout; turning the watcher off/);
  assert.match(buildBrief(dir).text, /ebusy: Uploads fail .* -> fix: retry the rename/);
});

test("verify checks the fix, not the story: a file that is gone because of it is not a broken memory", () => {
  const root = mkdtempSync(join(tmpdir(), "stashpad-solved-repo-"));
  const dir = join(root, ".stashpad", "memories");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "x", scripts: { test: "node --test" } }));
  put(dir, "past", { problem: "The build fails: cannot find src/old.ts", fix: "run `npm run test` first", failed: ["`npm run rebuild`"], cause: "src/old.ts was moved" });
  put(dir, "stale", { problem: "The build fails on a clean checkout", fix: "run `npm run prepare-all` first" });
  assert.equal(checkOne(dir, "past", { cwd: root }).verdict, "confirmed");
  assert.equal(checkOne(dir, "stale", { cwd: root }).verdict, "broken");
  assert.equal(standingText("Just a text."), "Just a text.");
});
