import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { claimHandoff, createHandoff } from "../src/handoff.mjs";
import { runHook, summarizeTranscript } from "../src/hooks.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { hasPrivate, stripPrivate } from "../src/private.mjs";
import { listPending, saveMemory } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-private-test-")), "store");

function harness() {
  const out = [];
  const err = [];
  return { io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: process.cwd(), readStdin: async () => "" }, out, err };
}

test("stripPrivate cuts every span, in any letter case, and an unclosed one to the end", () => {
  assert.deepEqual(stripPrivate("keep <private>drop</private> this"), { text: "keep this", removed: 1 });
  assert.deepEqual(stripPrivate("a <PRIVATE>x</Private> b <private>y\nz</private> c"), { text: "a b c", removed: 2 });
  assert.deepEqual(stripPrivate("before <private>everything after is gone"), { text: "before", removed: 1 });
  assert.deepEqual(stripPrivate("stray </private> closing tag"), { text: "stray closing tag", removed: 0 });
  assert.deepEqual(stripPrivate("nothing to cut"), { text: "nothing to cut", removed: 0 });
  assert.equal(stripPrivate("<private>all of it</private>").text, "");
  assert.equal(hasPrivate("x <Private> y"), true);
  assert.equal(hasPrivate("a private matter"), false);
});

test("save refuses a text with a <private> span, for a person and for an agent, and stores nothing", async () => {
  const dir = fresh();
  const h = harness();
  const code = await run(["save", "note", "--dir", dir, "--kind", "fact", "--source-type", "user", "--source-ref", "test", "--text", "The door code is <private>4711</private> for the office."], h.io);
  assert.equal(code, 1);
  assert.match(h.err.join("\n"), /holds a <private> span/);
  assert.equal(existsSync(join(dir, "note.md")), false);

  const reply = handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "stashpad_save", arguments: { id: "agent-note", kind: "fact", text: "Staging runs on <private>10.0.0.5</private> for now.", source_ref: "test" } } }, { dir }).result;
  assert.equal(reply.isError, true);
  assert.match(reply.content[0].text, /<private> span/);
  assert.equal(listPending(dir).rows.length, 0);
  assert.throws(() => saveMemory(dir, { id: "ref", kind: "fact", text: "A plain fact about the build.", sourceType: "user", sourceRef: "chat <private>x</private>" }), /<private> span/);
});

test("a handoff drops the span before it is stored, and says how many it cut", () => {
  const dir = fresh();
  const left = createHandoff(dir, { text: "Parser half done. <private>call me on 555-0100</private> Next: tests." });
  assert.equal(left.private_removed, 1);
  const raw = readdirSync(join(dir, "handoffs")).map((name) => readFileSync(join(dir, "handoffs", name), "utf8")).join("\n");
  assert.doesNotMatch(raw, /555-0100|private/);
  assert.equal(claimHandoff(dir, {}).text, "Parser half done. Next: tests.");
  assert.throws(() => createHandoff(dir, { text: "<private>only this</private>" }), /nothing is left after the <private> text was removed/);
  assert.equal(createHandoff(dir, { text: "No private part here at all." }).private_removed, undefined);
});

test("the automatic session summary never holds what the user marked private", () => {
  const dir = fresh();
  const file = join(mkdtempSync(join(tmpdir(), "stashpad-private-tr-")), "session.jsonl");
  writeFileSync(file, [
    { type: "user", message: { role: "user", content: "Fix the login bug <private>my password is hunter2-not-real</private> and add a test" } },
    { type: "user", message: { role: "user", content: "<private>remember that the pin is 4711</private>" } },
  ].map((l) => JSON.stringify(l)).join("\n"));
  const summary = summarizeTranscript(file);
  assert.deepEqual(summary.asks, ["Fix the login bug and add a test"]);
  assert.equal(runHook(dir, "session-end", { transcript_path: file, session_id: "s-private" }), "");
  const stored = claimHandoff(dir, {}).text;
  assert.match(stored, /Fix the login bug and add a test/);
  assert.doesNotMatch(stored, /hunter2|4711/);
  assert.equal(listPending(dir).rows.length, 0, "a private 'remember that' is not proposed either");
});
