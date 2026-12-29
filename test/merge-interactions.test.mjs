// Where features that were built apart meet: the HTTP transport with resources, prompts and the
// timeline tool; the strict argument check with the newer arguments; --json errors on newer commands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { startMcpHttp } from "../src/mcp-http.mjs";
import { PROTOCOL_VERSIONS, TOOLS, handleMessage } from "../src/mcp.mjs";
import { STRUCTURED_SINCE, supportsStructured } from "../src/mcp-extras.mjs";
import { addLink } from "../src/links.mjs";
import { listPending, saveMemory } from "../src/store.mjs";

function seeded() {
  const dir = join(mkdtempSync(join(tmpdir(), "stashpad-meet-test-")), "store");
  saveMemory(dir, { id: "db-choice", kind: "decision", text: "We use Postgres for the main database.", sourceType: "user", sourceRef: "test" });
  saveMemory(dir, { id: "api-rate-limit", kind: "fact", text: "The API allows 100 requests per minute. See [[db-choice]].", sourceType: "user", sourceRef: "test" });
  return dir;
}

function post(server, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const text = JSON.stringify(body);
    const req = request({
      host: "127.0.0.1", port: server.port, method: "POST", path: "/mcp",
      headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text), ...headers },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve({ status: res.statusCode, raw, json: raw ? JSON.parse(raw) : null });
      });
    });
    req.on("error", reject);
    req.end(text);
  });
}

const rpc = (method, params, id = 1) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });
const call = (name, args = {}, id = 1) => rpc("tools/call", { name, arguments: args }, id);

async function withServer(fn) {
  const dir = seeded();
  const server = await startMcpHttp({ dir, port: 0, env: {} });
  try {
    await fn(server, dir);
  } finally {
    await server.close();
  }
}

function harness() {
  const out = [];
  const err = [];
  return { out, err, io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: process.cwd() } };
}

test("the version structured answers start at is one the server negotiates", () => {
  assert.ok(PROTOCOL_VERSIONS.includes(STRUCTURED_SINCE));
  const dir = seeded();
  const context = { dir };
  const init = handleMessage(rpc("initialize", { protocolVersion: "2099-01-01" }), context);
  assert.equal(init.result.protocolVersion, PROTOCOL_VERSIONS[0], "an unknown version is answered with the newest one the server speaks");
  assert.equal(context.protocolVersion, PROTOCOL_VERSIONS[0], "and the tool answers follow what was answered, not what was asked");
  assert.deepEqual(Object.keys(init.result.capabilities), ["tools", "resources", "prompts"]);
  const old = { dir };
  assert.equal(handleMessage(rpc("initialize", { protocolVersion: "2024-11-05" }), old).result.protocolVersion, "2024-11-05");
  assert.equal(supportsStructured(old.protocolVersion), false);
  assert.equal(handleMessage(call("stashpad_recent"), old).result.structuredContent, undefined);
});

test("HTTP: resources, prompts and stashpad_timeline are served like over stdio", async () => {
  await withServer(async (server) => {
    const init = await post(server, rpc("initialize", { protocolVersion: "2025-06-18" }));
    assert.deepEqual(Object.keys(init.json.result.capabilities), ["tools", "resources", "prompts"]);

    const tools = await post(server, rpc("tools/list"));
    assert.equal(tools.json.result.tools.length, 11);
    assert.ok(tools.json.result.tools.some((t) => t.name === "stashpad_timeline"));

    const resources = await post(server, rpc("resources/list"));
    assert.ok(resources.json.result.resources.some((r) => r.uri === "stashpad://brief"));
    const brief = await post(server, rpc("resources/read", { uri: "stashpad://brief" }));
    assert.match(brief.json.result.contents[0].text, /Stashpad brief/);
    const memory = await post(server, rpc("resources/read", { uri: "stashpad://memory/db-choice" }));
    assert.match(memory.json.result.contents[0].text, /Postgres/);
    const missing = await post(server, rpc("resources/read", { uri: "stashpad://memory/no-such-memory" }));
    assert.equal(missing.status, 200);
    assert.equal(missing.json.error.code, -32002);

    const prompts = await post(server, rpc("prompts/list"));
    assert.deepEqual(prompts.json.result.prompts.map((p) => p.name).sort(), ["handover", "recall"]);
    const prompt = await post(server, rpc("prompts/get", { name: "recall", arguments: { request: "which database" } }));
    assert.ok(prompt.json.result.messages.length > 0);

    const timeline = await post(server, call("stashpad_timeline", { days: 7 }));
    assert.notEqual(timeline.json.result.isError, true);
    const events = JSON.parse(timeline.json.result.content[0].text).events;
    assert.ok(events.some((e) => e.id === "db-choice"));
  });
});

test("HTTP: structured answers follow the MCP-Protocol-Version header, since a request has no connection to remember", async () => {
  await withServer(async (server) => {
    const plain = await post(server, call("stashpad_timeline"));
    assert.equal(plain.json.result.structuredContent, undefined);
    const plainList = await post(server, rpc("tools/list"));
    assert.ok(plainList.json.result.tools.every((t) => t.outputSchema === undefined));

    const header = { "MCP-Protocol-Version": "2025-06-18" };
    const rich = await post(server, call("stashpad_timeline"), header);
    assert.ok(Array.isArray(rich.json.result.structuredContent.events));
    assert.deepEqual(rich.json.result.structuredContent, JSON.parse(rich.json.result.content[0].text));
    const richList = await post(server, rpc("tools/list"), header);
    assert.ok(richList.json.result.tools.find((t) => t.name === "stashpad_timeline").outputSchema);

    const older = await post(server, call("stashpad_recent"), { "MCP-Protocol-Version": "2024-11-05" });
    assert.equal(older.json.result.structuredContent, undefined);
    const unknown = await post(server, call("stashpad_recent"), { "MCP-Protocol-Version": "2099-01-01" });
    assert.equal(unknown.status, 400, "a version nobody knows is refused, with the ones that work");
    assert.deepEqual(unknown.json.error, { code: -32022, message: "Unsupported protocol version", data: { supported: ["2026-07-28"], requested: "2099-01-01" } });

    // One batch is one exchange: initialize in it sets the version for the calls after it.
    const batch = await post(server, [rpc("initialize", { protocolVersion: "2025-06-18" }, 1), call("stashpad_recent", {}, 2)]);
    assert.equal(batch.json[1].result.structuredContent.memories.length, 2);
  });
});

test("HTTP: a message without an id is not answered and runs nothing, also for the newer methods", async () => {
  await withServer(async (server, dir) => {
    for (const body of [
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", method: "resources/read", params: { uri: "stashpad://brief" } },
      { jsonrpc: "2.0", method: "prompts/list" },
      { jsonrpc: "2.0", method: "tools/call", params: { name: "stashpad_timeline", arguments: {} } },
      { jsonrpc: "2.0", method: "tools/call", params: { name: "stashpad_save", arguments: { id: "sneaky", kind: "fact", text: "Written without an answer.", source_ref: "t" } } },
    ]) {
      const res = await post(server, body);
      assert.equal(res.status, 202, body.method);
      assert.equal(res.raw, "", body.method);
    }
    assert.equal(listPending(dir).rows.length, 0);
    const mixed = await post(server, [{ jsonrpc: "2.0", method: "prompts/list" }, rpc("prompts/list", undefined, 7)]);
    assert.equal(mixed.json.length, 1);
    assert.equal(mixed.json[0].id, 7);
  });
});

test("an argument a tool does not have is refused on every tool, with the newer arguments among the valid ones", async () => {
  const dir = seeded();
  const context = { dir };
  const text = (name, args) => {
    const reply = handleMessage(call(name, args), context).result;
    return { text: reply.content[0].text, isError: reply.isError === true };
  };
  const refused = text("stashpad_timeline", { arround: "db-choice" });
  assert.equal(refused.isError, true);
  assert.match(refused.text, /stashpad_timeline does not take "arround"\. Valid arguments: around, since, until, days, limit, cursor\./);
  for (const tool of TOOLS) {
    const reply = text(tool.name, { no_such_argument: 1 });
    assert.equal(reply.isError, true, tool.name);
    assert.match(reply.text, /does not take "no_such_argument"/, tool.name);
  }
  // Every newer argument passes the check.
  assert.equal(text("stashpad_search", { query: "Postgres", explain: true, max_chars: 2000 }).isError, false);
  assert.equal(text("stashpad_get", { ids: ["db-choice", "nope"] }).isError, false);
  assert.equal(text("stashpad_recent", { limit: 1, stats: true }).isError, false);
  assert.equal(text("stashpad_about", { name: "Postgres", depth: 1 }).isError, false);
  assert.equal(text("stashpad_timeline", { around: "db-choice", days: 2, limit: 5 }).isError, false);
  await withServer(async (server) => {
    const over = await post(server, call("stashpad_timeline", { depth: 2 }));
    assert.equal(over.json.result.isError, true);
    assert.match(over.json.result.content[0].text, /does not take "depth"/);
  });
});

test("stashpad_get: depth with one id, ids for several, and not the two together", () => {
  const dir = seeded();
  addLink(dir, "db-choice", "api-rate-limit");
  const context = { dir, protocolVersion: "2025-06-18" };
  const one = handleMessage(call("stashpad_get", { id: "db-choice", depth: 1 }), context).result;
  assert.ok(one.structuredContent.neighbours.some((n) => n.id === "api-rate-limit"));
  assert.equal(one.structuredContent.body.includes("Postgres"), true);
  const many = handleMessage(call("stashpad_get", { ids: ["api-rate-limit", "db-choice"], depth: 0 }), context).result;
  assert.deepEqual(many.structuredContent.memories.map((m) => m.id), ["api-rate-limit", "db-choice"]);
  const both = handleMessage(call("stashpad_get", { ids: ["db-choice"], depth: 2 }), context).result;
  assert.equal(both.isError, true);
  assert.match(both.content[0].text, /depth goes with one id/);
});

test("stashpad_recent: stats and a cursor work together", () => {
  const dir = seeded();
  const context = { dir, protocolVersion: "2025-06-18" };
  const first = handleMessage(call("stashpad_recent", { limit: 1, stats: true }), context).result.structuredContent;
  assert.equal(first.memories.length, 1);
  assert.equal(typeof first.stats, "object");
  assert.equal(first.stats.store, undefined, "no path of this computer in an agent answer");
  const second = handleMessage(call("stashpad_recent", { limit: 1, stats: true, cursor: first.next_cursor }), context).result.structuredContent;
  assert.equal(second.memories.length, 1);
  assert.notEqual(second.memories[0].id, first.memories[0].id);
  assert.equal(second.next_cursor, undefined);
});

test("with --json the newer commands fail as one JSON object on stderr too", async () => {
  const dir = seeded();
  const cases = [
    [["timeline", "--dir", dir, "--days", "soon", "--json"], /--days/],
    [["timeline", "--dir", dir, "--cursor", "not-a-cursor", "--json"], /cursor is not valid/],
    [["timeline", "--dir", dir, "--limit", "5", "--cursor", "eyJvIjoxLCJrIjoiMDAwMDAwMDAwMCJ9", "--json"], /cursor belongs to a different request/],
    [["links", "db-choice", "--dir", dir, "--depth", "9", "--json"], /--depth/],
    [["link", "db-choice", "--dir", dir, "--json"], /link needs two ids/],
    [["sync-check", "--dir", dir, "--author", "maybe", "--json"], /--author must be on or off/],
    [["eval", "--dataset", join(dir, "no-such-file.jsonl"), "--json"], /./],
    [["search", "Postgres", "--dir", dir, "--max-chars", "many", "--json"], /max-chars/],
  ];
  for (const [argv, message] of cases) {
    const h = harness();
    const code = await run(argv, h.io);
    assert.notEqual(code, 0, argv.join(" "));
    assert.deepEqual(h.out, [], `${argv.join(" ")}: stdout stays empty`);
    assert.equal(h.err.length, 1, argv.join(" "));
    const parsed = JSON.parse(h.err[0]);
    assert.deepEqual(Object.keys(parsed), ["error", "exit_code"], argv.join(" "));
    assert.match(parsed.error, message, argv.join(" "));
    assert.equal(parsed.exit_code, code, argv.join(" "));
  }
});
