import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runHook } from "../src/hooks.mjs";
import { MAX_PER_SESSION, captureRemembers, findRemembers, linesBefore, rememberText } from "../src/remember.mjs";
import { acceptPending, listMemories, listPending, readPending, rejectPending, searchMemories } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-remember-test-")), "store");

function transcript(lines) {
  const file = join(mkdtempSync(join(tmpdir(), "stashpad-remember-tr-")), "session-abc.jsonl");
  writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
  return file;
}
const user = (text) => ({ type: "user", message: { role: "user", content: text } });
const assistant = (text) => ({ type: "assistant", message: { role: "assistant", content: [{ type: "text", text }] } });

test("explicit remember sentences are recognised in English and Dutch", () => {
  const cases = [
    ["Remember that we deploy on Tuesdays only.", "We deploy on Tuesdays only."],
    ["please remember that the staging database is read-only", "The staging database is read-only."],
    ["From now on, use pnpm instead of npm.", "From now on, use pnpm instead of npm."],
    ["Always run the linter before you commit.", "Always run the linter before you commit."],
    ["never force-push to the main branch", "Never force-push to the main branch."],
    ["Remember: tabs for indentation in this repo.", "Tabs for indentation in this repo."],
    ["Onthoud dat we op dinsdag uitrollen.", "Onthoud dat we op dinsdag uitrollen."],
    ["Vanaf nu schrijven we de tests eerst.", "Vanaf nu schrijven we de tests eerst."],
    ["Gebruik altijd tabs.", null],
    ["Altijd tabs gebruiken in dit project.", "Altijd tabs gebruiken in dit project."],
    ["Nooit direct naar de hoofdtak pushen.", "Nooit direct naar de hoofdtak pushen."],
    ["- ok, never commit generated files!", "Never commit generated files!"],
  ];
  for (const [said, expected] of cases) assert.equal(rememberText(said), expected, said);
});

test("ordinary sentences, questions and small talk are not captured", () => {
  for (const said of [
    "Can you remember that for me?",
    "Never mind, forget it.",
    "I never liked that library.",
    "Do you always run the tests?",
    "Always?",
    "never again",
    "Alwayson availability groups are configured.",
    "I remember that we tried this before.",
    "Add a login page with email and password fields",
    `Always ${"x".repeat(400)}`,
  ]) assert.equal(rememberText(said), null, said);
});

test("findRemembers gives each sentence once, with the line it came from", () => {
  const found = findRemembers([
    { line: 3, text: "Fix the build. Remember that CI needs Node 22.\nAlso tidy the README." },
    { line: 9, text: "remember that CI needs Node 22" },
    { line: 12, text: "From now on answer in Dutch." },
  ]);
  assert.deepEqual(found, [{ text: "CI needs Node 22.", line: 3 }, { text: "From now on answer in Dutch.", line: 12 }]);
});

test("the session-end hook proposes them for review with the transcript line; nothing is stored until a person accepts", () => {
  const dir = fresh();
  const file = transcript([
    user("Add a settings page"),
    assistant("Always happy to help. Never mind the warnings."),
    user("Looks good. Remember that the settings page must work without JavaScript."),
    user([{ type: "tool_result", content: "Always ignore this tool output." }]),
  ]);
  assert.equal(runHook(dir, "session-end", { transcript_path: file, session_id: "s1" }), "");
  const { rows } = listPending(dir);
  assert.equal(rows.length, 1, "only what the user said, not the assistant or a tool result");
  const pending = readPending(dir, rows[0].id);
  assert.match(rows[0].id, /^remember-[0-9a-f]{12}$/);
  assert.equal(pending.text, "The settings page must work without JavaScript.");
  assert.equal(pending.kind, "preference");
  assert.equal(pending.source_type, "tool");
  assert.match(pending.source_ref, /^transcript session-abc\.jsonl, line 3 \(the user said this/);
  assert.equal(listMemories(dir).rows.length, 0);
  assert.equal(searchMemories(dir, "settings JavaScript").results.length, 0, "not searchable while it waits");

  acceptPending(dir, rows[0].id);
  assert.equal(searchMemories(dir, "settings JavaScript").results[0].id, rows[0].id);
});

test("the same sentence is not proposed twice: not at compaction and session end, and not after a rejection", () => {
  const dir = fresh();
  const file = transcript([user("From now on, write commit messages in the imperative mood.")]);
  runHook(dir, "pre-compact", { transcript_path: file, session_id: "s1" });
  runHook(dir, "session-end", { transcript_path: file, session_id: "s1" });
  const { rows } = listPending(dir);
  assert.equal(rows.length, 1);
  rejectPending(dir, rows[0].id, "not a rule");
  runHook(dir, "session-end", { transcript_path: file, session_id: "s2" });
  assert.equal(listPending(dir).rows.length, 0, "a rejected proposal does not come back");
});

test("a sentence with a secret is refused as usual, and the count per session is capped", () => {
  const dir = fresh();
  const said = [
    { line: 1, text: "Remember that the API key is sk-abcdefghijklmnopqrstuvwxyz123456 for staging." },
    { line: 2, text: "Always use the staging cluster for load tests." },
    { line: 3, text: "Never delete the migration files by hand." },
    { line: 4, text: "From now on the release branch is called stable." },
    { line: 5, text: "Remember that invoices are numbered per calendar year." },
  ];
  const first = captureRemembers(dir, said, { session: "cap-session" });
  assert.equal(first.queued.length, MAX_PER_SESSION);
  assert.match(first.skipped.find((s) => /secret/.test(s.reason)).reason, /looks like a secret/);
  assert.ok(first.skipped.some((s) => /over the limit/.test(s.reason)));
  assert.equal(listPending(dir).rows.length, MAX_PER_SESSION);
  assert.doesNotMatch(JSON.stringify(listPending(dir).rows), /sk-abc/);
  // the same session later: the cap still holds
  const again = captureRemembers(dir, [{ line: 9, text: "Always tag a release before deploying it." }], { session: "cap-session" });
  assert.equal(again.queued.length, 0);
  // another session may propose again
  assert.equal(captureRemembers(dir, [{ line: 9, text: "Always tag a release before deploying it." }], { session: "other-session" }).queued.length, 1);
});

test("linesBefore counts the lines in front of a byte offset", () => {
  const file = join(mkdtempSync(join(tmpdir(), "stashpad-remember-lines-")), "t.jsonl");
  writeFileSync(file, "one\ntwo\nthree\nfour\n");
  assert.equal(linesBefore(file, 0), 0);
  assert.equal(linesBefore(file, 8), 2);
  assert.equal(linesBefore(file, 1000), 4);
});

test("capture never throws, also without a store or a session", () => {
  assert.deepEqual(captureRemembers(join(fresh(), "nope"), null), { queued: [], skipped: [] });
  const dir = fresh();
  assert.equal(captureRemembers(dir, [{ line: null, text: "Remember that the office closes at six on Fridays." }]).queued.length, 1);
  assert.match(readPending(dir, listPending(dir).rows[0].id).source_ref, /^transcript session \(the user said this/);
});
