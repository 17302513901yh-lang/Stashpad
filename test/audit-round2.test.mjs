// Regression tests for the second audit of 0.6.0: protocol 2025-03-26, a restore into an encrypted
// store, the feedback answer against its output schema, consecutive search pages around a pin, the
// restore audit lines after a cut-short line, timeline option errors, the restore preview with a
// damaged file, export --out checks, and what search --json says about left-out results.
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { OUTPUT_SCHEMAS } from "../src/mcp-extras.mjs";
import { exportFull } from "../src/backup.mjs";
import { saveMemory } from "../src/store.mjs";

const PASS = "synthetic audit round two passphrase";
const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-audit2-")), "s");

function harness(env = {}) {
  const out = [];
  const err = [];
  return { out, err, io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env, cwd: tmpdir(), readStdin: async () => "" } };
}

// The passphrase is read from the process environment by the store code, so it is set there for the
// length of one command and put back afterwards.
async function cli(args, env = {}) {
  const h = harness(env);
  const before = process.env.STASHPAD_PASSPHRASE;
  if (env.STASHPAD_PASSPHRASE) process.env.STASHPAD_PASSPHRASE = env.STASHPAD_PASSPHRASE;
  else delete process.env.STASHPAD_PASSPHRASE;
  try {
    const code = await run(args, h.io);
    return { code, out: h.out.join("\n"), err: h.err.join("\n") };
  } finally {
    if (before === undefined) delete process.env.STASHPAD_PASSPHRASE;
    else process.env.STASHPAD_PASSPHRASE = before;
  }
}

async function save(dir, id, text, env = {}) {
  const r = await cli(["save", id, "--kind", "fact", "--source-type", "user", "--source-ref", "t", "--text", text, "--dir", dir], env);
  assert.equal(r.code, 0, r.err);
}

const mcp = (dir, method, params, protocolVersion = "2025-06-18") => handleMessage({ jsonrpc: "2.0", id: 1, method, params }, { dir, protocolVersion });

test("a client on protocol 2025-03-26 gets that version back, without structured output", () => {
  const dir = fresh();
  const init = handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }, { dir });
  assert.equal(init.result.protocolVersion, "2025-03-26");
  const tools = mcp(dir, "tools/list", {}, "2025-03-26").result.tools;
  assert.ok(tools.every((tool) => tool.outputSchema === undefined), "no output schemas before 2025-06-18");
});

test("import --restore into an encrypted store writes memories the store can read", async () => {
  const source = fresh();
  await save(source, "db-choice", "Postgres is the database for billing.");
  await save(source, "cache", "Redis caches the session tokens here.");
  const backup = join(mkdtempSync(join(tmpdir(), "stashpad-audit2-b-")), "full.json");
  writeFileSync(backup, exportFull(source).text);

  const env = { STASHPAD_PASSPHRASE: PASS };
  const dir = fresh();
  await save(dir, "seed", "A seed memory for the encrypted store.", env);
  assert.equal((await cli(["encrypt", "--dir", dir], env)).code, 0);
  const restored = await cli(["import", backup, "--restore", "--yes", "--dir", dir], env);
  assert.equal(restored.code, 0, restored.err);

  const got = await cli(["get", "db-choice", "--dir", dir], env);
  assert.equal(got.code, 0, got.err);
  assert.match(got.out, /Postgres is the database for billing/);
  const list = await cli(["list", "--dir", dir], env);
  assert.doesNotMatch(list.err, /skipped/);
  assert.match(list.out, /cache/);
  const found = await cli(["search", "Postgres", "--json", "--dir", dir], env);
  assert.deepEqual(JSON.parse(found.out).map((r) => r.id), ["db-choice"]);
});

test("the restore's audit lines start on a line of their own after a cut-short line", async () => {
  const source = fresh();
  await save(source, "db-choice", "Postgres is the database for billing.");
  const backup = join(mkdtempSync(join(tmpdir(), "stashpad-audit2-b-")), "full.json");
  writeFileSync(backup, exportFull(source).text);
  const dir = fresh();
  await save(dir, "other", "Some other memory that is here already.");
  appendFileSync(join(dir, "audit.jsonl"), '{"at":"2026-12-04T10:00:00.000Z","action":"saved","id":"cut');
  assert.equal((await cli(["import", backup, "--restore", "--yes", "--dir", dir])).code, 0);
  const history = await cli(["audit", "db-choice", "--dir", dir]);
  assert.equal(history.code, 0, history.err);
  assert.doesNotMatch(history.out, /No changes recorded/);
  assert.match(history.out, /saved/);
});

function matches(schema, value, path = "data") {
  if (schema.type === "object") {
    assert.equal(typeof value, "object", `${path} should be object`);
    assert.ok(value !== null && !Array.isArray(value), `${path} should be object`);
    for (const key of schema.required ?? []) assert.ok(key in value, `${path}.${key} is required`);
    for (const [key, sub] of Object.entries(schema.properties ?? {})) if (key in value) matches(sub, value[key], `${path}.${key}`);
  } else if (schema.type === "string") assert.equal(typeof value, "string", `${path} should be string`);
  else if (schema.type === "boolean") assert.equal(typeof value, "boolean", `${path} should be boolean`);
}

test("stashpad_feedback with signal wrong answers within its output schema, without a path", () => {
  const dir = fresh();
  saveMemory(dir, { id: "m1", kind: "fact", text: "The build runs on Node twenty.", sourceType: "user", sourceRef: "t" });
  const answer = mcp(dir, "tools/call", { name: "stashpad_feedback", arguments: { id: "m1", signal: "wrong", note: "outdated" } }).result;
  assert.notEqual(answer.isError, true);
  matches(OUTPUT_SCHEMAS.stashpad_feedback, answer.structuredContent);
  assert.deepEqual(answer.structuredContent.forget_request, { id: "forget-m1" });
  assert.ok(!JSON.stringify(answer).includes(dir), "no absolute path of the store in the answer");
  assert.ok(readdirSync(join(dir, "pending")).includes("forget-m1.json"));
});

test("paging stashpad_search walks every match once, also when a pin was pulled forward", async () => {
  const dir = fresh();
  await save(dir, "mem-a", "Kafka kafka kafka cluster setup.");
  await save(dir, "mem-p", "Kafka kafka topics named per team.");
  await save(dir, "mem-b", "Kafka kafka topics are named per each group.");
  for (let i = 1; i <= 4; i += 1) await save(dir, `filler-${i}`, `Unrelated filler note number ${i} about lunch.`);
  assert.equal((await cli(["pin", "mem-p", "--dir", dir])).code, 0);
  for (let i = 0; i < 2; i += 1) assert.equal((await cli(["feedback", "mem-b", "--signal", "helpful", "--dir", dir])).code, 0);

  const seen = [];
  let cursor;
  for (let page = 0; page < 5; page += 1) {
    const args = { query: "kafka", limit: 2, ...(cursor ? { cursor } : {}) };
    const answer = mcp(dir, "tools/call", { name: "stashpad_search", arguments: args }).result.structuredContent;
    seen.push(...answer.results.map((r) => r.id));
    cursor = answer.next_cursor;
    if (!cursor) break;
  }
  assert.deepEqual([...seen].sort(), ["mem-a", "mem-b", "mem-p"]);
  assert.deepEqual(seen.slice(0, 2).sort(), ["mem-a", "mem-p"], "the pin stays on the page its words gave it");
});

test("timeline answers wrong option values with a usage error (exit 2)", async () => {
  const dir = fresh();
  await save(dir, "a1", "Hello there, a first memory.");
  for (const args of [["--limit", "0"], ["--days", "0"], ["--since", "2026-13-45"], ["--until", "nope"], ["--since", "2026-12-05", "--until", "2026-12-01"]]) {
    const r = await cli(["timeline", ...args, "--dir", dir]);
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, /^--(limit|days|since|until) /);
  }
  const json = await cli(["timeline", "--since", "2026-13-45", "--json", "--dir", dir]);
  assert.equal(JSON.parse(json.err).exit_code, 2);
  assert.equal((await cli(["timeline", "--limit", "5", "--dir", dir])).code, 0);
});

test("the restore preview lists a damaged sealed file instead of failing", async () => {
  const env = { STASHPAD_PASSPHRASE: PASS };
  const dir = fresh();
  await save(dir, "one", "The first memory text here.", env);
  await save(dir, "two", "The second memory text here.", env);
  assert.equal((await cli(["encrypt", "--dir", dir], env)).code, 0);
  assert.equal((await cli(["snapshot", "--dir", dir], env)).code, 0);
  const snap = readdirSync(join(dir, ".snapshots")).sort().at(-1);
  const file = join(dir, "two.md");
  const sealed = readFileSync(file, "utf8");
  writeFileSync(file, `${sealed.slice(0, -10)}AAAAAAAAAA`);
  const preview = await cli(["restore", snap, "--dir", dir], env);
  assert.equal(preview.code, 0, preview.err);
  assert.match(preview.out, /two/);
  const json = await cli(["restore", snap, "--json", "--dir", dir], env);
  assert.equal(json.code, 0, json.err);
});

test("export --format full refuses a link that points nowhere, and vendor formats refuse a file as --out", async (t) => {
  const dir = fresh();
  await save(dir, "db", "The database is Postgres for this test.");
  const folder = mkdtempSync(join(tmpdir(), "stashpad-audit2-out-"));
  const link = join(folder, "dang.json");
  try {
    symlinkSync(join(folder, "nowhere", "x"), link);
  } catch {
    t.skip("this system does not allow making symbolic links");
    return;
  }
  const full = await cli(["export", "--format", "full", "--out", link, "--dir", dir]);
  assert.equal(full.code, 1);
  assert.equal(full.err, `refusing to overwrite ${link}. Choose another name.`);
  const fullJson = await cli(["export", "--format", "full", "--out", link, "--json", "--dir", dir]);
  assert.equal(JSON.parse(fullJson.err).exit_code, 1);

  const afile = join(folder, "afile");
  writeFileSync(afile, "");
  for (const format of ["obsidian", "claude-memory", "cursor-mdc"]) {
    const r = await cli(["export", "--format", format, "--out", afile, "--dir", dir]);
    assert.equal(r.code, 1, format);
    assert.match(r.err, /not a folder/);
    assert.doesNotMatch(r.err, /\n\s+at /, "no stack trace");
  }
});

test("search --json tells on stderr how many results --max-chars left out, and what a fuzzy answer used", async () => {
  const dir = fresh();
  for (let i = 1; i <= 6; i += 1) await save(dir, `k${i}`, `Kafka note number ${i}: the cluster keeps topics for team ${i} and more words to fill the line.`);
  const r = await cli(["search", "kafka", "--max-chars", "400", "--json", "--dir", dir]);
  assert.equal(r.code, 0);
  const results = JSON.parse(r.out);
  assert.ok(Array.isArray(results));
  const note = JSON.parse(r.err.split("\n").at(-1));
  assert.equal(note.note, "search");
  assert.equal(note.omitted, 6 - results.length);
  assert.ok(note.omitted > 0);

  await save(dir, "pg", "We keep data in Postgres.");
  const fuzzy = await cli(["search", "postgress", "--json", "--dir", dir]);
  const fnote = JSON.parse(fuzzy.err.split("\n").at(-1));
  assert.ok(Array.isArray(fnote.fuzzy.corrections) && fnote.fuzzy.corrections.length > 0);

  const plain = await cli(["search", "kafka", "--json", "--dir", dir]);
  assert.equal(plain.err, "", "nothing on stderr when nothing was left out");
});
