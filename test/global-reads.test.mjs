// The read tools over MCP, and "search --with-global" and "context" on the command line, use the global
// store next to the project (#23). Every test makes its own global folder; none looks in the home folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { encryptStore } from "../src/encrypt.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { pinMemory } from "../src/pins.mjs";
import { shownReport } from "../src/shown.mjs";
import { listPending, saveMemory } from "../src/store.mjs";

const fresh = (tag) => join(mkdtempSync(join(tmpdir(), `stashpad-wide-${tag}-`)), "s");
const put = (dir, id, text, kind = "fact") => saveMemory(dir, { id, kind, text, sourceType: "user", sourceRef: "t" });
const rpc = (dir, globalDir, method, params) => handleMessage({ jsonrpc: "2.0", id: 1, method, params }, { dir, globalDir });
const call = (dir, globalDir, name, args = {}) => {
  const { result } = rpc(dir, globalDir, "tools/call", { name, arguments: args });
  return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text);
};

function stores() {
  const dir = fresh("p");
  const global = fresh("g");
  put(dir, "db", "This project keeps its data in Postgres.", "decision");
  put(dir, "deploy", "A deploy goes out on Tuesday, after the review of the release notes and the changelog.");
  put(global, "commits", "Commit messages are in English, imperative mood.", "preference");
  put(global, "lang", "Answer in Dutch with short sentences.", "preference");
  return { dir, global };
}

test("search finds a memory only the global store has, get reads it and recent lists it, each marked", () => {
  const { dir, global } = stores();
  const found = call(dir, global, "stashpad_search", { query: "commit messages" });
  assert.deepEqual(found.results.map((r) => [r.id, r.store]), [["commits", "global"]]);
  assert.equal(found.searched, 4);
  assert.equal(found.results[0].check, undefined, "a global memory is not about this project's code");
  assert.equal(call(dir, global, "stashpad_get", { id: "commits" }).store, "global");
  assert.match(call(dir, global, "stashpad_get", { id: "commits" }).body, /imperative/);
  const several = call(dir, global, "stashpad_get", { ids: ["db", "lang", "none"] });
  assert.deepEqual(several.memories.map((m) => [m.id, m.store]), [["db", undefined], ["lang", "global"]]);
  assert.match(several.not_found[0].error, /no memory named "none"/);
  const recent = call(dir, global, "stashpad_recent");
  assert.deepEqual(recent.memories.map((m) => `${m.id}:${m.store}`).sort(), ["commits:global", "db:project", "deploy:project", "lang:global"]);
});

test("both stores are ranked as one list: a strong global match goes above a weaker project match", () => {
  const { dir, global } = stores();
  put(global, "deploy-freeze", "Deploy freeze: no deploy in December.");
  assert.deepEqual(call(dir, global, "stashpad_search", { query: "deploy freeze" }).results.map((r) => r.id), ["deploy-freeze", "deploy"]);
  assert.deepEqual(call(dir, global, "stashpad_search", { query: "deploy review" }).results.map((r) => r.id), ["deploy", "deploy-freeze"]);
});

test("an id that is in both stores is the project's, also when the project ended it", () => {
  const { dir, global } = stores();
  put(global, "db", "Every project of mine uses SQLite.", "decision");
  assert.deepEqual(call(dir, global, "stashpad_search", { query: "SQLite" }).results, []);
  assert.match(call(dir, global, "stashpad_get", { id: "db" }).body, /Postgres/);
  put(dir, "db-v2", "This project moved to DuckDB.", "decision");
  saveMemory(dir, { id: "db-v3", kind: "decision", text: "This project keeps its data in MariaDB now.", sourceType: "user", sourceRef: "t", supersedes: "db" });
  assert.equal(call(dir, global, "stashpad_recent", { limit: 50 }).memories.some((m) => m.id === "db"), false);
  assert.equal(call(dir, global, "stashpad_context", { task: "query the SQLite database" }).text.includes("Every project of mine"), false);
});

test("context gives the global rules after the project's own, and its matches, marked as global", () => {
  const { dir, global } = stores();
  pinMemory(dir, "db");
  pinMemory(global, "lang");
  const { text, ids } = call(dir, global, "stashpad_context", { task: "write the commit messages for the deploy" });
  assert.deepEqual(ids.rules, ["db", "lang"]);
  assert.match(text, /- \[preference\] lang \(global\): Answer in Dutch/);
  assert.match(text, /- \[preference\] commits \(global\): Commit messages/);
  assert.match(text, /- \[decision\] db: This project/);
});

test("about, solved problems, the brief and the recall prompt know both stores too", () => {
  const { dir, global } = stores();
  put(global, "pg-tip", "Run `VACUUM` on Postgres after a large delete.");
  put(global, "fix-ebusy", "EBUSY: resource busy or locked on rename\nFix: retry the rename for two seconds\nDid not work: a longer timeout");
  assert.deepEqual(call(dir, global, "stashpad_about", { name: "Postgres" }).memories.map((m) => [m.id, m.store]), [["db", undefined], ["pg-tip", "global"]]);
  assert.equal(call(dir, global, "stashpad_about", { name: "VACUUM" }).found, true);
  const solved = call(dir, global, "stashpad_search", { solved: true, query: "Error: EBUSY: resource busy or locked, rename 'a' -> 'b'" });
  assert.equal(solved.results[0].solution.fix, "retry the rename for two seconds");
  const brief = rpc(dir, global, "resources/read", { uri: "stashpad://brief" }).result.contents[0].text;
  assert.match(brief, /db: [\s\S]*Global store \(all projects\):[\s\S]*lang: Answer in Dutch/);
  const prompt = rpc(dir, global, "prompts/get", { name: "recall", arguments: { request: "commit messages in English" } }).result.messages[0].content.text;
  assert.match(prompt, /commits: /);
});

test("every write goes to the project, and each store logs what was shown of it", () => {
  const { dir, global } = stores();
  const before = readdirSync(global).sort();
  rpc(dir, global, "tools/call", { name: "stashpad_save", arguments: { id: "note", kind: "fact", text: "The tests need a running database.", source_ref: "t" } });
  assert.match(call(dir, global, "stashpad_feedback", { id: "lang", signal: "stale" }).error, /"lang" is in the global store.*stashpad forget lang --global/);
  assert.match(call(dir, global, "stashpad_forget", { id: "lang", reason: "x" }).error, /agents only read/);
  assert.match(call(dir, global, "stashpad_forget", { id: "nowhere", reason: "x" }).error, /no memory named "nowhere"/);
  call(dir, global, "stashpad_search", { query: "nothing holds this word xyzzy" });
  assert.deepEqual(readdirSync(global).sort(), before, "a write, feedback and a miss leave the global store alone");
  assert.deepEqual(listPending(global).rows, []);
  assert.equal(listPending(dir).rows[0].id, "note");
  call(dir, global, "stashpad_recent");
  assert.deepEqual(shownReport(global).entries.at(-1).ids.sort(), ["commits", "lang"]);
  assert.deepEqual(shownReport(dir).entries.at(-1).ids.sort(), ["db", "deploy"]);
});

test("without a global store, or when it is the same folder, nothing changes", { skip: process.platform === "win32" }, () => {
  const { dir, global } = stores();
  const link = join(mkdtempSync(join(tmpdir(), "stashpad-wide-l-")), "s");
  symlinkSync(dir, link);
  const plain = call(dir, null, "stashpad_search", { query: "Postgres" });
  assert.equal(plain.results[0].store, undefined);
  for (const other of [dir, link, join(global, "none")]) assert.deepEqual(call(dir, other, "stashpad_search", { query: "Postgres" }), plain);
});

test("a global store that is encrypted never breaks the project's memory", () => {
  const { dir, global } = stores();
  encryptStore(global, { STASHPAD_PASSPHRASE: "a long enough passphrase" });
  assert.deepEqual(call(dir, global, "stashpad_search", { query: "Postgres" }).results.map((r) => r.id), ["db"]);
  assert.equal(call(dir, global, "stashpad_recent").memories.length, 2);
  assert.match(call(dir, global, "stashpad_context", { task: "query Postgres" }).text, /db: This project/);
  assert.match(rpc(dir, global, "resources/read", { uri: "stashpad://brief" }).result.contents[0].text, /db: /);
  assert.equal(call(dir, global, "stashpad_about", { name: "Postgres" }).memories.length, 1);
});

test("the command line: search adds the global store with --with-global, context has it by itself", async () => {
  const { dir, global } = stores();
  const cli = async (...argv) => {
    const out = [];
    const io = { stdout: (s) => out.push(s), stderr: () => {}, env: { STASHPAD_GLOBAL_DIR: global }, cwd: dir, readStdin: async () => "" };
    assert.equal(await run([...argv, "--dir", dir], io), 0);
    return out.join("\n");
  };
  assert.match(await cli("search", "commit messages"), /No match/);
  assert.match(await cli("search", "commit messages", "--with-global"), /commits \[global\] {2}preference/);
  assert.deepEqual(JSON.parse(await cli("search", "commit messages", "--with-global", "--json")).map((r) => r.store), ["global"]);
  assert.match(await cli("context", "write the commit messages"), /commits \(global\): Commit messages/);
});
