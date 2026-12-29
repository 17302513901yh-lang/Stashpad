import { test } from "node:test";
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { checkClientLaunch, checkPathNode } from "../src/clientcheck.mjs";
import { run } from "../src/cli.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function serverFixture(t, source) {
  const dir = mkdtempSync(join(tmpdir(), "stashpad-cc-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "server.mjs");
  writeFileSync(bin, source);
  return { bin, dir };
}

test("a silent server times out with a diagnostic", { timeout: 30000 }, async (t) => {
  const result = await checkClientLaunch(serverFixture(t, "process.stdin.resume();"));
  assert.equal(result.ok, false);
  assert.equal(result.tools, 0);
  assert.match(result.detail, /no answer within \d+ seconds/);
});

test("client distinguishes invalid output from a protocol error", async (t) => {
  for (const [line, diagnostic] of [
    ["unexpected log", /not MCP/],
    [JSON.stringify({ id: 1, error: { message: "initialization failed" } }), /initialization failed/],
  ]) {
    const result = await checkClientLaunch(serverFixture(t, `console.log(${JSON.stringify(line)}); process.stdin.resume();`));
    assert.equal(result.ok, false);
    assert.match(result.detail, diagnostic);
  }
});

test("the server starts like an agent app starts it and lists its tools", async () => {
  const result = await checkClientLaunch({ dir: join(mkdtempSync(join(tmpdir(), "stashpad-cc-")), "s") });
  assert.equal(result.ok, true, result.detail + result.stderr);
  assert.ok(result.tools >= 6);
});

test("a wrong command gives a clear reason instead of a hang", async () => {
  const result = await checkClientLaunch({ nodePath: join(tmpdir(), "no-such-node-binary") });
  assert.equal(result.ok, false);
  assert.match(result.detail, /could not start|stopped/);
});

test("a server that crashes on start is reported with its error output", async () => {
  const result = await checkClientLaunch({ bin: join(root, "package.json") });
  assert.equal(result.ok, false);
});

test("a server that is gone before the first message is reported, not thrown", async (t) => {
  const { bin } = serverFixture(t, "process.exit(3);");
  const spawn = childProcess.spawn;
  t.after(() => {
    childProcess.spawn = spawn;
    syncBuiltinESMExports();
  });
  // Hold this process until the server has stopped, so that every write finds a closed pipe.
  childProcess.spawn = (...args) => {
    const child = spawn(...args);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500);
    return child;
  };
  syncBuiltinESMExports();
  const result = await checkClientLaunch({ bin });
  assert.equal(result.ok, false);
  assert.match(result.detail, /stopped \(exit code 3\)/);
});

test("node on PATH is checked", () => {
  assert.equal(checkPathNode().ok, true);
  assert.equal(checkPathNode({ PATH: "" }).ok, false);
});

test("doctor --client reports the client start", async () => {
  const out = [];
  const io = { stdout: (s) => out.push(s), stderr: () => {}, env: process.env, cwd: root, readStdin: async () => "" };
  assert.equal(await run(["doctor", "--client", "--dir", join(mkdtempSync(join(tmpdir(), "stashpad-cc-")), "s")], io), 0);
  assert.match(out.join("\n"), /client start: the server answered/);
});
