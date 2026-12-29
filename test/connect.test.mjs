// "stashpad connect" writes in files of other programs, so these tests are mostly about what must not change.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { run } from "../src/cli.mjs";
import { APPS, places, userFile } from "../src/clients.mjs";
import { applyConnect, planConnect, tomlBlock } from "../src/connect.mjs";

const bin = realpathSync(new URL("../bin/stashpad.mjs", import.meta.url));

function computer({ project = true } = {}) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "stashpad-connect-")));
  const home = join(base, "home");
  const cwd = join(base, "work");
  mkdirSync(home);
  mkdirSync(project ? join(cwd, ".git") : cwd, { recursive: true });
  const env = { PATH: process.env.PATH, STASHPAD_CONFIG_DIR: join(base, "config"), STASHPAD_GLOBAL_DIR: join(base, "global") };
  const calls = [];
  const runCommand = (command, args) => (calls.push([command, ...args]), { ok: true, detail: "" });
  return { base, home, cwd, env, calls, options: { home, cwd, env, platform: "linux", runCommand } };
}
const put = (path, text) => (mkdirSync(dirname(path), { recursive: true }), writeFileSync(path, text), path);
const step = (pc, id, more = {}) => planConnect({ ...pc.options, names: [id], ...more }).plan[0];
const doIt = (pc, id, more = {}) => applyConnect(planConnect({ ...pc.options, names: [id], ...more }).plan, pc.options)[0];

test("every app can be connected, is then seen as connected, and can be undone", () => {
  for (const app of APPS.filter((a) => a.format === "json" || a.format === "toml")) {
    const pc = computer();
    const done = doIt(pc, app.id);
    assert.equal(done.done, true, `${app.id}: ${done.error ?? done.detail}`);
    const text = readFileSync(done.file, "utf8");
    assert.ok(text.includes(JSON.stringify(bin)), `${app.id} starts this Stashpad`);
    assert.equal(step(pc, app.id).status, "connected", app.id);
    assert.equal(doIt(pc, app.id, { undo: true }).done, true, app.id);
    assert.ok(!readFileSync(done.file, "utf8").includes("stashpad.mjs"), app.id);
    assert.equal(step(pc, app.id, { undo: true }).status, "absent", app.id);
  }
});

test("only the stashpad entry is added; the rest of the file, its layout and its mode stay", () => {
  const pc = computer();
  const before = `{\n    "theme": "dark",\n    "mcpServers": {\n        "other": {\n            "command": "x",\n            "env": {\n                "KEY": "secret-1"\n            }\n        }\n    }\n}`;
  const file = put(join(pc.home, ".gemini", "settings.json"), before);
  if (process.platform !== "win32") chmodSync(file, 0o600);
  const done = doIt(pc, "gemini");
  const after = readFileSync(file, "utf8");
  const doc = JSON.parse(after);
  assert.deepEqual(Object.keys(doc.mcpServers), ["other", "stashpad"]);
  assert.equal(readFileSync(done.backup, "utf8"), before);
  assert.ok(!done.backup.startsWith(pc.home) && !done.backup.startsWith(pc.cwd));
  if (process.platform !== "win32") {
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(statSync(done.backup).mode & 0o777, 0o600);
  }
  doIt(pc, "gemini", { undo: true });
  assert.equal(readFileSync(file, "utf8"), before);
});

test("the plan writes nothing, and --json never shows someone's settings", async () => {
  const pc = computer();
  const file = put(join(pc.home, ".gemini", "settings.json"), '{"mcpServers":{"other":{"env":{"KEY":"secret-1"}}}}');
  const out = [];
  const io = { ...pc.options, stdout: (s) => out.push(s), stderr: (s) => out.push(s) };
  assert.equal(await run(["connect"], io), 0);
  assert.equal(await run(["connect", "--json"], io), 0);
  assert.equal(readFileSync(file, "utf8"), '{"mcpServers":{"other":{"env":{"KEY":"secret-1"}}}}');
  assert.match(out.join("\n"), /Gemini CLI: add/);
  assert.match(out.join("\n"), /Nothing is changed yet/);
  assert.ok(!out.join("\n").includes("secret-1"));
  assert.equal(existsSync(pc.env.STASHPAD_CONFIG_DIR), false);
});

test("connect --yes writes, checks that the server starts, and says how to go back", async () => {
  const pc = computer();
  mkdirSync(join(pc.home, ".gemini"), { recursive: true });
  const out = [];
  const io = { ...pc.options, stdout: (s) => out.push(s), stderr: (s) => out.push(s) };
  assert.equal(await run(["connect", "gemini", "--yes"], io), 0, out.join("\n"));
  assert.match(out.join("\n"), /added.*settings\.json[\s\S]*answered with \d+ tools[\s\S]*--undo --yes/);
  assert.equal(await run(["connect", "nonsense"], io), 2);
  assert.equal(await run(["connect", "gemini", "--dir", "x", "--global"], io), 2);
});

test("a file with comments, a list, or a number that would be rounded is left alone and the block is given", () => {
  for (const text of ['{\n  // mine\n  "a": 1\n}', "[]", '{"id": 12345678901234567890}', '{"mcpServers": []}', "{ broken"]) {
    const pc = computer();
    const file = put(join(pc.home, ".gemini", "settings.json"), text);
    const got = doIt(pc, "gemini");
    assert.equal(got.status, "manual", text);
    assert.equal(JSON.parse(got.paste).mcpServers.stashpad.args.at(-1), "mcp");
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("an entry named stashpad that starts something else is never replaced or removed", () => {
  const pc = computer();
  const text = '{"mcpServers":{"stashpad":{"command":"my-notes"}}}';
  const file = put(join(pc.home, ".gemini", "settings.json"), text);
  assert.equal(doIt(pc, "gemini").status, "manual");
  assert.equal(doIt(pc, "gemini", { undo: true }).status, "manual");
  assert.equal(readFileSync(file, "utf8"), text);
});

test("an entry whose Node or Stashpad is gone is repaired and keeps its own options", () => {
  const pc = computer();
  const gone = join(pc.base, "old-node");
  const file = put(join(pc.home, ".gemini", "settings.json"), JSON.stringify({ mcpServers: { stashpad: { command: gone, args: [bin, "mcp", "--global"], env: { A: "1" }, trust: true } } }));
  const done = doIt(pc, "gemini");
  assert.equal(done.status, "repair");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).mcpServers.stashpad, { command: process.execPath, args: [bin, "mcp", "--global"], env: { A: "1" }, trust: true });
});

test("editors get the entry in the project and name its store; without a project they get the global store", () => {
  const pc = computer();
  const inside = doIt(pc, "cursor");
  assert.equal(inside.file, join(pc.cwd, ".cursor", "mcp.json"));
  assert.deepEqual(JSON.parse(readFileSync(inside.file, "utf8")).mcpServers.stashpad.env, { STASHPAD_DIR: join(pc.cwd, ".stashpad", "memories") });
  const loose = computer({ project: false });
  const outside = doIt(loose, "cursor");
  assert.equal(outside.file, join(loose.home, ".cursor", "mcp.json"));
  assert.equal(JSON.parse(readFileSync(outside.file, "utf8")).mcpServers.stashpad.args.at(-1), "--global");
  assert.equal(JSON.parse(readFileSync(doIt(loose, "claude-desktop").file, "utf8")).mcpServers.stashpad.args.at(-1), "--global");
});

test("--dir pins one store everywhere", () => {
  const pc = computer();
  const done = doIt(pc, "claude-desktop", { dir: "notes" });
  assert.deepEqual(JSON.parse(readFileSync(done.file, "utf8")).mcpServers.stashpad.env, { STASHPAD_DIR: join(pc.cwd, "notes") });
});

test("a linked settings file in a project is refused; a linked one in the home folder stays a link", { skip: process.platform === "win32" }, () => {
  const pc = computer();
  const victim = put(join(pc.base, "victim.json"), "{}");
  mkdirSync(join(pc.cwd, ".cursor"));
  symlinkSync(victim, join(pc.cwd, ".cursor", "mcp.json"));
  assert.equal(doIt(pc, "cursor").status, "manual");
  assert.equal(readFileSync(victim, "utf8"), "{}");
  const dotfile = put(join(pc.base, "dotfiles", "gemini.json"), "{}");
  mkdirSync(join(pc.home, ".gemini"));
  symlinkSync(dotfile, join(pc.home, ".gemini", "settings.json"));
  assert.equal(doIt(pc, "gemini").done, true);
  assert.ok(lstatSync(join(pc.home, ".gemini", "settings.json")).isSymbolicLink());
  assert.match(readFileSync(dotfile, "utf8"), /stashpad/);
});

test("Codex: the table is added at the end and taken out again, with the rest untouched", () => {
  const pc = computer();
  const before = 'model = "x" # mine\n\n[mcp_servers.other]\ncommand = "y"\nargs = [\n  "a",\n]\n';
  const file = put(join(pc.home, ".codex", "config.toml"), before);
  doIt(pc, "codex", { dir: "notes" });
  const after = readFileSync(file, "utf8");
  assert.ok(after.startsWith(before));
  assert.ok(after.endsWith(tomlBlock({ command: process.execPath, args: [bin, "mcp"] }, { STASHPAD_DIR: join(pc.cwd, "notes") })));
  writeFileSync(file, `${after}\n[profiles.fast]\nmodel = "z"\n`);
  const undone = doIt(pc, "codex", { undo: true });
  assert.equal(undone.done, true, undone.error);
  const back = readFileSync(file, "utf8");
  assert.ok(back.startsWith(before) && back.includes("[profiles.fast]") && !back.includes("stashpad"), back);
  for (const text of ['mcp_servers = { a = { command = "b" } }\n', '[mcp_servers]\nstashpad = { command = "b" }\n', 'note = """\n[mcp_servers.stashpad]\n"""\n']) {
    writeFileSync(file, text);
    assert.equal(doIt(pc, "codex").status, "manual", text);
    assert.equal(readFileSync(file, "utf8"), text);
  }
});

test("OpenCode: the layout the file already uses decides where the entry goes", () => {
  const pc = computer();
  const file = put(join(pc.home, ".config", "opencode", "opencode.json"), '{"mcp":{"servers":{"a":{"type":"local","command":["b"]}}}}');
  doIt(pc, "opencode");
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(file, "utf8")).mcp.servers), ["a", "stashpad"]);
  const old = computer();
  assert.deepEqual(JSON.parse(readFileSync(doIt(old, "opencode").file, "utf8")).mcp.stashpad.command, [process.execPath, bin, "mcp"]);
});

test("Claude Code: its own command makes the change, and the plugin counts as connected", () => {
  const pc = computer();
  assert.equal(doIt(pc, "claude-code").done, true);
  assert.deepEqual(pc.calls.at(-1), ["claude", "mcp", "add", "-s", "user", "stashpad", "--", process.execPath, bin, "mcp"]);
  assert.equal(step(pc, "claude-code", { platform: "win32" }).status, "manual");
  assert.match(step(pc, "claude-code", { runCommand: () => ({ ok: false }) }).paste, /^claude mcp add -s user stashpad -- /);
  put(join(pc.home, ".claude", "settings.json"), '{"enabledPlugins":{"stashpad@stashpad":true}}');
  assert.equal(step(pc, "claude-code").status, "connected");
});

test("YAML apps get a line to paste, and their file is not touched", () => {
  const pc = computer();
  const file = put(join(pc.home, ".config", "goose", "config.yaml"), "extensions:\n  a: {}\n");
  const got = doIt(pc, "goose");
  assert.equal(got.status, "manual");
  assert.match(got.paste, /^extensions:\n {2}stashpad: \{"name":"stashpad"/);
  assert.equal(readFileSync(file, "utf8"), "extensions:\n  a: {}\n");
});

test("a file that changes between the plan and the write is not overwritten", () => {
  const pc = computer();
  const file = put(join(pc.home, ".gemini", "settings.json"), "{}");
  const { plan } = planConnect({ ...pc.options, names: ["gemini"] });
  writeFileSync(file, '{"new":1}');
  const [done] = applyConnect(plan, pc.options);
  assert.equal(done.done, false);
  assert.equal(readFileSync(file, "utf8"), '{"new":1}');
  assert.deepEqual(readdirSync(dirname(file)), ["settings.json"]);
});

test("app ids are unique and each settings path is under the folder it belongs to", () => {
  assert.equal(new Set(APPS.map((a) => a.id)).size, APPS.length);
  for (const platform of ["linux", "darwin", "win32"]) {
    const where = places({ home: join(tmpdir(), "nobody-here"), env: {}, platform });
    for (const app of APPS.filter((a) => a.format !== "command")) assert.ok(userFile(app, where).startsWith(where.home), `${app.id} on ${platform}`);
  }
});
