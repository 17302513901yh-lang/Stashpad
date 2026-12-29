import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { startMcpHttp } from "../src/mcp-http.mjs";
import { INSTRUCTIONS, MODERN_VERSIONS, PROTOCOL_VERSIONS } from "../src/mcp-protocol.mjs";
import { TOOLS, handleMessage, serveMcp } from "../src/mcp.mjs";
import { listPending, saveMemory } from "../src/store.mjs";
import { VERSION } from "../src/version.mjs";

// All that was written. Since Node 26 one read() gives one chunk, not everything there is.
const everything = (stream) => {
  let text = "";
  for (let chunk = stream.read(); chunk !== null; chunk = stream.read()) text += chunk;
  return text;
};

const MODERN = "2026-07-28";
const envelope = (version = MODERN) => ({
  "io.modelcontextprotocol/protocolVersion": version,
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
  "io.modelcontextprotocol/clientCapabilities": {},
});
const modern = (method, params = {}, id = 1, version = MODERN) => ({ jsonrpc: "2.0", id, method, params: { ...params, _meta: envelope(version) } });

function seeded() {
  const dir = join(mkdtempSync(join(tmpdir(), "stashpad-protocol-")), "store");
  saveMemory(dir, { id: "db-choice", kind: "decision", text: "We use Postgres for the main database.", sourceType: "user", sourceRef: "test" });
  return dir;
}

test("a modern request needs no initialize: tools/call answers at once, complete and signed", () => {
  const context = { dir: seeded() };
  const { result } = handleMessage(modern("tools/call", { name: "stashpad_search", arguments: { query: "Postgres" } }), context);
  assert.equal(result.resultType, "complete");
  assert.deepEqual(result._meta["io.modelcontextprotocol/serverInfo"], { name: "stashpad", version: VERSION });
  assert.equal(result.structuredContent.results[0].id, "db-choice");
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(result.ttlMs, undefined, "a tool answer is not to be cached");
  assert.equal(context.protocolVersion, undefined, "a modern request leaves the connection as it was");
});

test("server/discover names the modern versions, the capabilities and what the memory is for", () => {
  const { result } = handleMessage(modern("server/discover"), { dir: seeded() });
  assert.deepEqual(result.supportedVersions, MODERN_VERSIONS);
  assert.deepEqual(result.capabilities, { tools: {}, resources: {}, prompts: {} });
  assert.equal(result.instructions, INSTRUCTIONS);
  assert.equal(result.cacheScope, "public");
  assert.ok(result.ttlMs > 0);
});

test("every cacheable answer says how long it holds; what comes from the store is private and stale at once", () => {
  const dir = seeded();
  for (const method of ["tools/list", "prompts/list", "resources/templates/list"]) {
    const { result } = handleMessage(modern(method), { dir });
    assert.ok(result.ttlMs > 0 && result.cacheScope === "public" && result.resultType === "complete", method);
  }
  for (const [method, params] of [["resources/list", {}], ["resources/read", { uri: "stashpad://brief" }]]) {
    const { result } = handleMessage(modern(method, params), { dir });
    assert.ok(result.ttlMs === 0 && result.cacheScope === "private", method);
  }
  assert.deepEqual(handleMessage(modern("tools/list"), { dir }).result.tools, TOOLS);
});

test("a version nobody knows, missing capabilities and methods that are gone each get their own error", () => {
  const dir = seeded();
  const unknown = handleMessage(modern("tools/list", {}, 5, "1900-01-01"), { dir });
  assert.deepEqual(unknown, { jsonrpc: "2.0", id: 5, error: { code: -32022, message: "Unsupported protocol version", data: { supported: MODERN_VERSIONS, requested: "1900-01-01" } } });
  const bare = modern("tools/list");
  delete bare.params._meta["io.modelcontextprotocol/clientCapabilities"];
  assert.equal(handleMessage(bare, { dir }).error.code, -32602);
  assert.equal(handleMessage(modern("tools/list", {}, 1, 42), { dir }).error.code, -32602);
  for (const method of ["initialize", "ping", "subscriptions/listen", "nope"]) assert.equal(handleMessage(modern(method), { dir }).error.code, -32601, method);
  assert.equal(handleMessage(modern("resources/read", { uri: "stashpad://memory/none" }), { dir }).error.code, -32602, "not found is invalid params now");
  assert.equal(handleMessage({ jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "stashpad://memory/none" } }, { dir }).error.code, -32002, "and is not for an older client");
});

test("a modern message without an id is not answered and runs nothing", () => {
  const dir = seeded();
  const message = modern("tools/call", { name: "stashpad_save", arguments: { id: "sneaky", kind: "fact", text: "Written without an answer.", source_ref: "t" } });
  delete message.id;
  assert.equal(handleMessage(message, { dir }), null);
  assert.equal(listPending(dir).rows.length, 0);
});

test("initialize takes over each older version, tells what the memory is for, and never answers with a modern one", () => {
  const init = (version) => handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: version } }, { dir: seeded() }).result;
  for (const version of PROTOCOL_VERSIONS) assert.equal(init(version).protocolVersion, version);
  assert.equal(init(MODERN).protocolVersion, PROTOCOL_VERSIONS[0]);
  assert.equal(init(PROTOCOL_VERSIONS[0]).instructions, INSTRUCTIONS);
  assert.ok(INSTRUCTIONS.length < 1200, "every session of every agent pays for these lines");
  for (const [tool] of INSTRUCTIONS.matchAll(/stashpad_\w+/g)) assert.ok(TOOLS.some((t) => t.name === tool), tool);
});

test("stdio: both generations on one connection, one message per line", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const served = serveMcp({ dir: seeded(), input, output });
  const send = (message) => input.write(`${JSON.stringify(message)}\n`);
  send(modern("server/discover", {}, "d"));
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
  send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  send(modern("tools/list", {}, 3));
  send({ jsonrpc: "2.0", id: 4, method: "tools/list" });
  input.end();
  await served;
  const replies = everything(output).trim().split("\n").map((line) => JSON.parse(line));
  assert.deepEqual(replies.map((r) => r.id), ["d", 1, 2, 3, 4]);
  assert.equal(replies[2].result.tools[0].outputSchema, undefined);
  assert.ok(replies[3].result.tools[0].outputSchema);
  assert.equal(replies[4].result.tools[0].outputSchema, undefined, "the modern request in between did not change the older client's version");
  assert.equal(replies[4].result.resultType, undefined);
});

test("HTTP: the headers must say what the body says, and the status says what went wrong", async () => {
  const server = await startMcpHttp({ dir: seeded(), port: 0, env: {} });
  const post = async (body, headers = {}) => {
    const res = await fetch(server.url, { method: "POST", headers: { Authorization: `Bearer ${server.token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
    return { status: res.status, json: await res.json() };
  };
  const headers = (method, name = null, version = MODERN) => ({ "MCP-Protocol-Version": version, "Mcp-Method": method, ...(name ? { "Mcp-Name": name } : {}) });
  const search = modern("tools/call", { name: "stashpad_search", arguments: { query: "Postgres" } });
  try {
    const good = await post(search, headers("tools/call", "stashpad_search"));
    assert.equal(good.status, 200);
    assert.equal(good.json.result.structuredContent.results[0].id, "db-choice");
    const encoded = `=?base64?${Buffer.from("stashpad_search").toString("base64")}?=`;
    assert.equal((await post(search, headers("tools/call", encoded))).status, 200);

    for (const wrong of [{}, headers("tools/list", "stashpad_search"), headers("tools/call"), headers("tools/call", "stashpad_get"), headers("tools/call", "stashpad_search", "2025-11-25"), { "MCP-Protocol-Version": MODERN }]) {
      const res = await post(search, wrong);
      assert.equal(res.status, 400, JSON.stringify(wrong));
      assert.equal(res.json.error.code, -32020, JSON.stringify(wrong));
    }
    const old = await post(modern("tools/list", {}, 1, "2027-01-01"), headers("tools/list", null, "2027-01-01"));
    assert.deepEqual([old.status, old.json.error.code], [400, -32022]);
    const none = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, headers("tools/list"));
    assert.deepEqual([none.status, none.json.error.code], [400, -32602], "a modern header without the _meta");
    const gone = await post(modern("ping"), headers("ping"));
    assert.deepEqual([gone.status, gone.json.error.code], [404, -32601]);
    const missing = await post(modern("resources/read", { uri: "stashpad://memory/none" }), headers("resources/read", "stashpad://memory/none"));
    assert.deepEqual([missing.status, missing.json.error.code], [200, -32602]);
    assert.equal((await post([search])).status, 400, "no batches");
    assert.equal((await post({ jsonrpc: "2.0", id: 1, method: "ping" })).status, 200, "an older client is served as before");
  } finally {
    await server.close();
  }
});

test("answers carry no indentation an agent would pay for", () => {
  const { result } = handleMessage(modern("tools/call", { name: "stashpad_get", arguments: { id: "db-choice" } }), { dir: seeded() });
  assert.equal(result.content[0].text, JSON.stringify(result.structuredContent));
});
