import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_MCP_BODY_BYTES, mcpToken, startMcpHttp } from "../src/mcp-http.mjs";
import { TOOLS } from "../src/mcp.mjs";
import { listPending, saveMemory } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-http-test-")), "store");

// A raw request, so the test can send any Host, Origin or body.
function send(server, { method = "POST", path = "/mcp", headers = {}, body = undefined, token = server.token } = {}) {
  return new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const req = request({
      host: "127.0.0.1", port: server.port, method, path,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(text === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }),
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try {
          json = raw ? JSON.parse(raw) : null;
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    req.on("error", reject);
    if (text !== undefined) req.write(text);
    req.end();
  });
}

const rpc = (method, params, id = 1) => ({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) });

async function withServer(fn, env = {}) {
  const dir = fresh();
  saveMemory(dir, { id: "db-choice", kind: "decision", text: "We use Postgres for the main database.", sourceType: "user", sourceRef: "test" });
  const server = await startMcpHttp({ dir, port: 0, env });
  try {
    await fn(server, dir);
  } finally {
    await server.close();
  }
}

test("the HTTP transport serves the same tools as stdio: initialize, tools/list, tools/call", async () => {
  await withServer(async (server, dir) => {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/);
    const init = await send(server, { body: rpc("initialize", { protocolVersion: "2025-06-18" }) });
    assert.equal(init.status, 200);
    assert.match(init.headers["content-type"], /^application\/json/);
    assert.equal(init.json.result.serverInfo.name, "stashpad");

    const list = await send(server, { body: rpc("tools/list") });
    assert.deepEqual(list.json.result.tools.map((t) => t.name), TOOLS.map((t) => t.name));

    const found = await send(server, { body: rpc("tools/call", { name: "stashpad_search", arguments: { query: "Postgres" } }) });
    assert.equal(JSON.parse(found.json.result.content[0].text).results[0].id, "db-choice");

    const saved = await send(server, { body: rpc("tools/call", { name: "stashpad_save", arguments: { id: "from-http", kind: "fact", text: "A note proposed over the HTTP transport.", source_ref: "test" } }) });
    assert.match(saved.json.result.content[0].text, /not stored until a person accepts/);
    assert.equal(listPending(dir).rows[0].id, "from-http", "a write over HTTP waits for a person, like any agent write");
  });
});

test("a notification gets 202 with no body; a batch gets one answer per request", async () => {
  await withServer(async (server) => {
    const note = await send(server, { body: { jsonrpc: "2.0", method: "notifications/initialized" } });
    assert.equal(note.status, 202);
    assert.equal(note.raw, "");
    const batch = await send(server, { body: [rpc("ping", null, 1), { jsonrpc: "2.0", method: "notifications/initialized" }, rpc("tools/list", null, 2)] });
    assert.equal(batch.status, 200);
    assert.deepEqual(batch.json.map((r) => r.id), [1, 2]);
    assert.equal((await send(server, { body: [] })).status, 400);
  });
});

test("every request needs the bearer token", async () => {
  await withServer(async (server) => {
    const none = await send(server, { body: rpc("tools/list"), token: null });
    assert.equal(none.status, 401);
    assert.match(none.headers["www-authenticate"], /^Bearer/);
    assert.equal(none.json.result, undefined);
    assert.equal((await send(server, { body: rpc("tools/list"), token: "wrong-token-wrong-token-wrong" })).status, 401);
    assert.equal((await send(server, { body: rpc("tools/list"), token: null, headers: { Authorization: `Basic ${server.token}` } })).status, 401);
    assert.equal((await send(server, { body: rpc("tools/list"), token: null, headers: { "X-Stashpad-Token": server.token } })).status, 401);
    assert.equal((await send(server, { method: "GET", token: null })).status, 401, "no answer without the token, whatever the method");
  });
});

test("a foreign Host or Origin is refused, even with the right token", async () => {
  await withServer(async (server) => {
    assert.equal((await send(server, { body: rpc("tools/list"), headers: { Host: "evil.example.com" } })).status, 403);
    assert.equal((await send(server, { body: rpc("tools/list"), headers: { Host: `evil.example.com:${server.port}` } })).status, 403);
    assert.equal((await send(server, { body: rpc("tools/list"), headers: { Origin: "https://evil.example.com" } })).status, 403);
    assert.equal((await send(server, { body: rpc("tools/list"), headers: { Origin: "null" } })).status, 403);
    assert.equal((await send(server, { body: rpc("tools/list"), headers: { Origin: `http://127.0.0.1:${server.port}` } })).status, 200);
    assert.equal((await send(server, { body: rpc("tools/list"), headers: { Host: `localhost:${server.port}` } })).status, 200);
  });
});

test("only POST /mcp with JSON under the size limit is served", async () => {
  await withServer(async (server) => {
    const get = await send(server, { method: "GET" });
    assert.equal(get.status, 405);
    assert.equal(get.headers.allow, "POST");
    assert.equal((await send(server, { method: "DELETE" })).status, 405);
    assert.equal((await send(server, { path: "/", body: rpc("ping") })).status, 404);
    assert.equal((await send(server, { path: "/api/pending", method: "GET" })).status, 404);
    assert.equal((await send(server, { body: "{not json" })).status, 400);
    assert.equal((await send(server, { body: JSON.stringify(rpc("ping")), headers: { "Content-Type": "text/plain" } })).status, 415);
    const big = await send(server, { body: rpc("tools/call", { name: "stashpad_search", arguments: { query: "x".repeat(MAX_MCP_BODY_BYTES) } }) }).catch((error) => ({ status: 413, reset: error.code }));
    assert.equal(big.status, 413, "refused (a client that is still sending may see the connection close instead)");
    assert.equal((await send(server, { body: rpc("ping") })).status, 200, "the server still answers after a refused request");
  });
});

test("the server listens on 127.0.0.1 only", async () => {
  await withServer(async (server) => {
    assert.match(server.url, /^http:\/\/127\.0\.0\.1:/);
  });
});

test("the token is random for each start, or taken from STASHPAD_MCP_TOKEN when it is long enough", async () => {
  const a = mcpToken({});
  const b = mcpToken({});
  assert.equal(a.from, "random");
  assert.notEqual(a.token, b.token);
  assert.ok(a.token.length >= 32);
  assert.throws(() => mcpToken({ STASHPAD_MCP_TOKEN: "short" }), /at least 24 characters/);
  assert.throws(() => mcpToken({ STASHPAD_MCP_TOKEN: "has spaces in it but is long enough" }), /no spaces/);
  const fixed = "a-fixed-token-for-this-test-only-0001";
  await withServer(async (server) => {
    assert.equal(server.token, fixed);
    assert.equal(server.token_from, "STASHPAD_MCP_TOKEN");
    assert.equal((await send(server, { body: rpc("ping") })).status, 200);
  }, { STASHPAD_MCP_TOKEN: fixed });
});
