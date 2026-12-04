// Regression tests for the MCP server, the review page and the command line: protocol version
// negotiation, notifications, unknown and oversized tool arguments, HTTP status codes for bad
// requests, export through a dangling link, and errors with --json.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { PassThrough } from "node:stream";
import { run } from "../src/cli.mjs";
import { PROTOCOL_VERSIONS, TOOLS, handleMessage, serveMcp } from "../src/mcp.mjs";
import { listPending, saveMemory } from "../src/store.mjs";
import { startUi } from "../src/ui.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-iface-")), "s");

function seeded() {
  const dir = fresh();
  saveMemory(dir, { id: "db", kind: "decision", text: "The database is Postgres for the test project.", sourceType: "user", sourceRef: "t" });
  return dir;
}

function harness() {
  const out = [];
  const err = [];
  return { out, err, io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: root, readStdin: async () => "" } };
}

const call = (dir, name, args, id = 1) => handleMessage({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }, { dir });

// --- MCP ---

test("initialize answers with a version the server speaks", () => {
  const init = (version) => handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version } }, { dir: fresh() }).result.protocolVersion;
  for (const version of PROTOCOL_VERSIONS) assert.equal(init(version), version, "a supported version is taken over");
  assert.equal(init("1999-01-01"), PROTOCOL_VERSIONS[0], "an unknown version gets the newest supported one");
  assert.equal(init("2099-12-31"), PROTOCOL_VERSIONS[0]);
  assert.equal(init(undefined), PROTOCOL_VERSIONS[0]);
  assert.equal(init({ not: "a string" }), PROTOCOL_VERSIONS[0]);
});

test("a message without an id is never answered and never runs a tool", () => {
  const dir = seeded();
  for (const method of ["initialize", "ping", "tools/list", "tools/call", "notifications/initialized", "no/such/method"]) {
    const params = method === "tools/call" ? { name: "stashpad_save", arguments: { id: "sneaky", kind: "fact", text: "Written by a notification, unseen.", source_ref: "x" } } : {};
    assert.equal(handleMessage({ jsonrpc: "2.0", method, params }, { dir }), null, method);
  }
  assert.equal(listPending(dir).rows.length, 0, "the tools/call notification did not queue anything");
  assert.equal(existsSync(join(dir, "pending")), false);
  // The same call with an id runs and is answered.
  const answered = call(dir, "stashpad_save", { id: "seen", kind: "fact", text: "Written by a real request, answered.", source_ref: "x" }, "req-1");
  assert.equal(answered.id, "req-1");
  assert.equal(listPending(dir).rows.length, 1);
});

test("an id that is not a string or a number is an invalid request", () => {
  for (const id of [null, {}, [1], true]) {
    const reply = handleMessage({ jsonrpc: "2.0", id, method: "tools/list" }, { dir: fresh() });
    assert.equal(reply.error.code, -32600);
    assert.equal(reply.id, null);
  }
});

test("over stdio a notification gets no line back", async () => {
  const dir = seeded();
  const input = new PassThrough();
  const output = new PassThrough();
  let text = "";
  output.on("data", (chunk) => (text += chunk));
  const done = serveMcp({ dir, input, output });
  input.write(`${JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: { name: "stashpad_forget", arguments: { id: "db", reason: "unseen" } } })}\n`);
  input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" })}\n`);
  input.end();
  await done;
  const lines = text.trim().split("\n");
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).id, 7);
  assert.equal(listPending(dir).rows.length, 0);
});

test("an unknown tool argument is refused with the valid names, for every tool", () => {
  const dir = seeded();
  for (const tool of TOOLS) {
    const result = call(dir, tool.name, { definitely_not_an_argument: 1 }).result;
    assert.equal(result.isError, true, tool.name);
    assert.match(result.content[0].text, new RegExp(`^${tool.name} does not take "definitely_not_an_argument"\\. Valid arguments: `), tool.name);
    for (const name of Object.keys(tool.inputSchema.properties)) assert.ok(result.content[0].text.includes(name), `${tool.name} names ${name}`);
  }
  // A typo that used to be dropped without a word: the limit was ignored.
  const typo = call(dir, "stashpad_search", { query: "database", limt: 1 }).result;
  assert.equal(typo.isError, true);
  assert.match(typo.content[0].text, /"limt".*Valid arguments: query, limit, kind, as_of/);
  assert.equal(call(dir, "stashpad_search", { query: "database", limit: 1 }).result.isError, undefined);
  assert.equal(call(dir, "stashpad_recent", [1, 2]).result.isError, true, "arguments must be an object");
});

test("a huge tool argument is refused at once and the server stays responsive", () => {
  const dir = seeded();
  const huge = "a_".repeat(100_000);
  const started = Date.now();
  const cases = [
    ["stashpad_forget", { id: "db", reason: huge }, /reason is 200000 characters; the limit is 4000/],
    ["stashpad_save", { id: "big", kind: "fact", text: "A short text with a huge source.", source_ref: huge }, /source_ref is 200000 characters/],
    ["stashpad_save", { id: "big", kind: "decision", text: "We pick the small option.", source_ref: "x", why: huge }, /why is 200000 characters/],
    ["stashpad_save", { id: "big", kind: "decision", text: "We pick the small option.", source_ref: "x", rejected: [huge] }, /rejected is 200000 characters/],
    ["stashpad_search", { query: huge }, /query is 200000 characters/],
    ["stashpad_about", { name: huge }, /name is 200000 characters/],
    ["stashpad_feedback", { id: "db", signal: "stale", note: huge }, /note is 200000 characters/],
    ["stashpad_handoff", { action: "leave", text: huge }, /text is 200000 characters/],
    ["stashpad_save", { id: "big", kind: "fact", text: "Too many files named here.", source_ref: "x", files: Array.from({ length: 51 }, (_, i) => `f${i}.txt`) }, /files holds 51 items; the limit is 50/],
  ];
  for (const [name, args, message] of cases) {
    const result = call(dir, name, args).result;
    assert.equal(result.isError, true, name);
    assert.match(result.content[0].text, message);
  }
  // Before the fix one such call kept the server busy for half a minute.
  assert.ok(Date.now() - started < 5_000, `took ${Date.now() - started} ms`);
  assert.equal(listPending(dir).rows.length, 0);
  // A reason inside the tool's limit but over the store's limit for reasons is refused by the store.
  const long = call(dir, "stashpad_forget", { id: "db", reason: "word ".repeat(600) }).result;
  assert.equal(long.isError, true);
  assert.match(long.content[0].text, /the reason is 3000 characters; the limit is 1000/);
});

// --- review page ---

function http(port, { method = "GET", path = "/", headers = {}, payload } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      let data = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve({ status: res.statusCode, text: data }));
    });
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

test("the review page answers malformed percent-encoding with 400", async () => {
  const ui = await startUi({ dir: seeded(), port: 0 });
  try {
    const headers = { "x-stashpad-token": ui.token };
    for (const path of ["/api/pending/%", "/api/pending/%E0%A4%A", "/api/pending/%zz"]) {
      const res = await http(ui.port, { path, headers });
      assert.equal(res.status, 400, path);
      assert.match(JSON.parse(res.text).error, /percent-encoding/);
    }
    assert.equal((await http(ui.port, { path: "/api/pending", headers })).status, 200, "the page still works afterwards");
  } finally {
    await ui.close();
  }
});

test("the review page answers an oversized body with 413 instead of dropping the connection", async () => {
  const dir = seeded();
  const ui = await startUi({ dir, port: 0 });
  try {
    const payload = JSON.stringify({ id: "db", reason: "x".repeat(300 * 1024) });
    const base = { "x-stashpad-token": ui.token, "content-type": "application/json" };
    // With a Content-Length the size is known before the body is read.
    const sized = await http(ui.port, { method: "POST", path: "/api/reject", headers: { ...base, "content-length": Buffer.byteLength(payload) }, payload });
    assert.equal(sized.status, 413);
    assert.match(JSON.parse(sized.text).error, /too large/);
    // Without one (chunked) the body is counted while it arrives.
    const chunked = await http(ui.port, { method: "POST", path: "/api/reject", headers: { ...base, "transfer-encoding": "chunked" }, payload });
    assert.equal(chunked.status, 413);
    const small = await http(ui.port, { method: "POST", path: "/api/reject", headers: { ...base }, payload: JSON.stringify({ id: "nothing-here" }) });
    assert.equal(small.status, 400, "a normal request after it is handled as usual");
  } finally {
    await ui.close();
  }
});

// --- command line ---

test("export --out through a link that points nowhere is refused with one line", async (t) => {
  const dir = seeded();
  const folder = mkdtempSync(join(tmpdir(), "stashpad-out-"));
  const link = join(folder, "backup.jsonl");
  try {
    symlinkSync(join(folder, "elsewhere", "target.jsonl"), link);
  } catch {
    t.skip("this system does not allow making symbolic links");
    return;
  }
  const h = harness();
  assert.equal(await run(["export", "--dir", dir, "--out", link], h.io), 1);
  assert.deepEqual(h.err, [`refusing to overwrite ${link}. Choose another name.`]);
  assert.deepEqual(h.out, []);
  assert.deepEqual(readdirSync(folder), ["backup.jsonl"], "nothing was written through the link");

  const json = harness();
  assert.equal(await run(["export", "--dir", dir, "--out", link, "--json"], json.io), 1);
  assert.deepEqual(JSON.parse(json.err[0]), { error: `refusing to overwrite ${link}. Choose another name.`, exit_code: 1 });
});

test("with --json every failure is one JSON object on stderr and nothing on stdout", async () => {
  const dir = seeded();
  const cases = [
    [["get", "no-such-memory", "--dir", dir, "--json"], 1, /no memory named "no-such-memory"/],
    [["accept", "nothing-waiting", "--dir", dir, "--json"], 1, /nothing waiting for review/],
    [["save", "db", "--dir", dir, "--kind", "fact", "--source-type", "user", "--source-ref", "t", "--text", "The same id again here.", "--json"], 1, /already exists/],
    [["list", "--dir", dir, "--since", "not-a-date", "--json"], 2, /--since/],
    [["frobnicate", "--dir", dir, "--json"], 2, /Unknown command "frobnicate"/],
    [["list", "--dir", dir, "--json", "--no-such-flag"], 2, /no-such-flag/],
    [["get", "--dir", dir, "--json"], 2, /get needs an id/],
  ];
  for (const [argv, code, message] of cases) {
    const h = harness();
    assert.equal(await run(argv, h.io), code, argv.join(" "));
    assert.deepEqual(h.out, [], `${argv.join(" ")}: stdout stays empty`);
    assert.equal(h.err.length, 1, argv.join(" "));
    const parsed = JSON.parse(h.err[0]);
    assert.deepEqual(Object.keys(parsed), ["error", "exit_code"]);
    assert.match(parsed.error, message);
    assert.equal(parsed.exit_code, code);
  }
  // Without --json the same failures stay plain sentences.
  const plain = harness();
  assert.equal(await run(["get", "no-such-memory", "--dir", dir], plain.io), 1);
  assert.match(plain.err[0], /^Error: no memory named "no-such-memory"/);
  const usage = harness();
  assert.equal(await run(["get", "--dir", dir], usage.io), 2);
  assert.match(usage.err[0], /^get needs an id.*\nRun "stashpad --help" for all commands\.$/);
});
