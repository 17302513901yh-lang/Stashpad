// Search by meaning: optional, local only, and never in the way of the word search.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { run } from "../src/cli.mjs";
import { taskContext } from "../src/context.mjs";
import { serveMcp } from "../src/mcp.mjs";
import { localAddress, meaningOf, meaningSettings, setMeaning } from "../src/meaning.mjs";
import { rankedSearch } from "../src/rank.mjs";
import { saveMemory } from "../src/store.mjs";

// All that was written. Since Node 26 one read() gives one chunk, not everything there is.
const everything = (stream) => {
  let text = "";
  for (let chunk = stream.read(); chunk !== null; chunk = stream.read()) text += chunk;
  return text;
};

// A model of three subjects: enough to say that "appearance" and "theme" are close.
const SUBJECTS = [/theme|dark|visual|appearance/i, /database|postgres|sqlite|rows/i, /deploy|release|ship/i];
const vector = (text) => [...SUBJECTS.map((s) => (text.match(new RegExp(s, "gi")) ?? []).length), 0.1];
let server;
let url;
let asked = [];
let broken = null;
before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const { input } = JSON.parse(body);
      asked.push(input);
      if (broken) return broken(res);
      res.end(JSON.stringify({ data: input.map((text, index) => ({ index, embedding: vector(text) })).reverse() }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}/v1`;
});
after(() => server.close());

function store() {
  const base = mkdtempSync(join(tmpdir(), "stashpad-meaning-"));
  const dir = join(base, "store");
  const env = { STASHPAD_CONFIG_DIR: join(base, "config"), STASHPAD_GLOBAL_DIR: join(base, "global") };
  const put = (id, text) => saveMemory(dir, { id, kind: "fact", text, sourceType: "user", sourceRef: "t" });
  put("ui-look", "The editor uses the dark theme everywhere.");
  put("db-choice", "Everything is kept in Postgres.");
  put("friday-rule", "We never deploy on a Friday.");
  asked = [];
  broken = null;
  const out = [];
  const err = [];
  return { base, dir, env, out, err, io: { env, cwd: base, stdout: (s) => out.push(s), stderr: (s) => err.push(s) } };
}
const on = (s) => run(["meaning", "--on", "--url", url, "--model", "test-model", "--dir", s.dir], s.io);

test("it is off by default: nothing is asked and nothing changes", async () => {
  const s = store();
  assert.equal(await meaningOf(s.dir, "visual appearance", { env: s.env }), null);
  assert.equal(await run(["search", "visual appearance", "--dir", s.dir], s.io), 0);
  assert.match(s.out.join("\n"), /No match/);
  assert.equal(asked.length, 0);
});

test("switched on, a question in other words finds the memory, marked as found by meaning", async () => {
  const s = store();
  assert.equal(await on(s), 0, s.err.join());
  assert.match(s.out.join("\n"), /3 memories in this store ready/);
  s.out.length = 0;
  await run(["search", "visual appearance", "--json", "--dir", s.dir], s.io);
  const [first] = JSON.parse(s.out[0]);
  assert.deepEqual([first.id, first.meaning, first.fuzzy], ["ui-look", true, undefined]);
  const meaning = await meaningOf(s.dir, "visual appearance", { env: s.env });
  assert.match(taskContext(s.dir, "visual appearance", { meaning }).text, /Perhaps[^\n]*\n- \[fact\] ui-look/);
  // The memories were embedded once; after that only the question is.
  assert.deepEqual(asked.at(-1), ["visual appearance"]);
});

test("the memory that holds every word asked for stays first", async () => {
  const s = store();
  await on(s);
  const meaning = { near: new Map([["ui-look", 1], ["db-choice", 0.9]]), missing: 0 };
  assert.equal(rankedSearch(s.dir, "deploy friday", { meaning }).results[0].id, "friday-rule");
});

test("a model that does not answer, or answers nonsense, leaves the word search as it was", async () => {
  const s = store();
  await on(s);
  for (const how of [(res) => (res.writeHead(500), res.end("no")), (res) => res.end("<html>"), (res) => res.end('{"data":[]}'), (res) => res.destroy(), (res) => (res.writeHead(302, { Location: "http://example.com/" }), res.end())]) {
    broken = how;
    s.out.length = s.err.length = 0;
    assert.equal(await run(["search", "postgres", "--dir", s.dir], s.io), 0);
    assert.match(s.out.join("\n"), /db-choice/);
    assert.match(s.err.join("\n"), /did not work/);
  }
  broken = () => {};
  const started = Date.now();
  assert.match((await meaningOf(s.dir, "postgres", { env: s.env, ms: 200 })).problem, /no answer in time/);
  assert.ok(Date.now() - started < 3000);
});

test("only an address on this computer is taken", () => {
  for (const good of ["http://127.0.0.1:11434/v1", "http://localhost:1234/v1/", "http://[::1]:8080/v1/embeddings"]) assert.ok(localAddress(good));
  assert.equal(localAddress("http://[::1]:8080/v1/embeddings"), "http://[::1]:8080/v1");
  for (const bad of ["https://api.openai.com/v1", "http://192.168.1.4:11434", "http://127.0.0.1.example.com", "http://localhost@example.com", "http://user:pw@localhost", "file:///etc/passwd", "nonsense"]) {
    assert.throws(() => localAddress(bad), /on this computer|not an address/, bad);
  }
  const s = store();
  mkdirSync(s.env.STASHPAD_CONFIG_DIR, { recursive: true });
  writeFileSync(join(s.env.STASHPAD_CONFIG_DIR, "meaning.json"), '{"url":"http://example.com/v1","model":"x"}');
  assert.equal(meaningSettings(s.env), null, "also not when the settings file says so");
});

test("switching on fails with the reason when there is no model, and stays off", async () => {
  const s = store();
  assert.equal(await run(["meaning", "--on", "--url", "http://127.0.0.1:1/v1", "--dir", s.dir], s.io), 1);
  assert.match(s.err.join("\n"), /stays off.*nothing listens there/);
  assert.equal(meaningSettings(s.env), null);
});

test("vectors hold no text, are not kept for an encrypted store, and go when it is switched off", async () => {
  const s = store();
  await on(s);
  const folder = join(s.env.STASHPAD_CONFIG_DIR, "vectors");
  const [file] = readdirSync(folder);
  assert.ok(!/postgres|theme|store/i.test(readFileSync(join(folder, file), "utf8").replace(/"[A-Za-z0-9+/=]{16,}"/g, "")));
  s.env.STASHPAD_PASSPHRASE = "a long enough passphrase for a test";
  assert.equal(await run(["encrypt", "--dir", s.dir], s.io), 0, s.err.join());
  assert.deepEqual(readdirSync(folder), []);
  const before = process.env.STASHPAD_PASSPHRASE;
  process.env.STASHPAD_PASSPHRASE = s.env.STASHPAD_PASSPHRASE;
  try {
    assert.equal((await meaningOf(s.dir, "visual appearance", { env: s.env })).near.get("ui-look"), 1);
  } finally {
    if (before === undefined) delete process.env.STASHPAD_PASSPHRASE;
    else process.env.STASHPAD_PASSPHRASE = before;
  }
  assert.deepEqual(readdirSync(folder), []);
  assert.equal(await run(["meaning", "--off"], s.io), 0);
  assert.equal(existsSync(folder), false);
});

test("over MCP the answers keep the order of the questions, and the last one is not lost", async () => {
  const s = store();
  await on(s);
  const old = process.env.STASHPAD_CONFIG_DIR;
  process.env.STASHPAD_CONFIG_DIR = s.env.STASHPAD_CONFIG_DIR;
  try {
    const input = new PassThrough();
    const output = new PassThrough();
    const served = serveMcp({ dir: s.dir, input, output });
    const ask = (id, name, args) => input.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })}\n`);
    ask(1, "stashpad_search", { query: "visual appearance" });
    ask(2, "stashpad_recent", {});
    ask(3, "stashpad_search", { query: "visual appearance" });
    input.end();
    await served;
    const replies = everything(output).trim().split("\n").map((line) => JSON.parse(line));
    assert.deepEqual(replies.map((r) => r.id), [1, 2, 3]);
    assert.equal(JSON.parse(replies[2].result.content[0].text).results[0].meaning, true);
  } finally {
    if (old === undefined) delete process.env.STASHPAD_CONFIG_DIR;
    else process.env.STASHPAD_CONFIG_DIR = old;
  }
});
