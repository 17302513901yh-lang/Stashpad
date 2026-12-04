import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { claimHandoff, createHandoff } from "../src/handoff.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { confirmMemory, saveMemory } from "../src/store.mjs";
import { timeline } from "../src/timeline.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-timeline-")), "s");
const put = (dir, id, text, extra = {}, day = undefined) => saveMemory(dir, { id, kind: "decision", text, sourceType: "user", sourceRef: "t", ...extra }, day);
const mcp = (dir, args) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "stashpad_timeline", arguments: args } }, { dir }).result;

async function cli(dir, ...args) {
  const out = [];
  const err = [];
  const io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: dir, readStdin: async () => "" };
  const code = await run(["timeline", ...args, "--dir", dir], io);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

function seeded() {
  const dir = fresh();
  put(dir, "db-choice", "The project stores its data in SQLite.", {}, "2026-09-01");
  put(dir, "db-choice-v2", "The project stores its data in Postgres.", { supersedes: "db-choice" }, "2026-10-01");
  put(dir, "style", "Indent with tabs.");
  confirmMemory(dir, "style");
  createHandoff(dir, { text: "Parser half done; next: the tests for nested lists.", from: "claude-code" });
  return dir;
}

test("the timeline joins the audit log, the handoffs and the supersede chains, newest first", () => {
  const dir = seeded();
  const all = timeline(dir);
  const types = all.events.map((e) => `${e.type}:${e.id.replace(/^ho-.*/, "ho")}`);
  for (const wanted of ["saved:db-choice", "saved:db-choice-v2", "superseded:db-choice", "saved:style", "handoff-create:ho"]) {
    assert.ok(types.includes(wanted), `${wanted} is missing from ${types.join(", ")}`);
  }
  const sorted = [...all.events].sort((a, b) => b.at.localeCompare(a.at));
  assert.deepEqual(all.events.map((e) => e.at.slice(0, 10)), sorted.map((e) => e.at.slice(0, 10)), "newest first");
  const replaced = all.events.find((e) => e.type === "superseded");
  assert.deepEqual({ at: replaced.at, id: replaced.id, by: replaced.superseded_by, source: replaced.source }, { at: "2026-10-01", id: "db-choice", by: "db-choice-v2", source: "memory" });
  const handoff = all.events.find((e) => e.type === "handoff-create");
  assert.equal(handoff.from, "claude-code");
  assert.match(handoff.preview, /^Parser half done/);
  assert.equal(all.events.find((e) => e.type === "saved" && e.id === "style").summary, "Indent with tabs.");
  assert.equal(all.total, all.events.length);
  assert.equal(all.more, false);

  claimHandoff(dir, { by: "codex" });
  assert.ok(timeline(dir).events.some((e) => e.type === "handoff-claim" && e.by === "codex"));
});

test("around a memory marks its whole chain; windows by day; days alone is the last N days", () => {
  const dir = seeded();
  const around = timeline(dir, { around: "db-choice", days: 3650 });
  assert.deepEqual(around.anchor.chain, ["db-choice", "db-choice-v2"]);
  const marked = around.events.filter((e) => e.anchor).map((e) => e.id);
  assert.ok(marked.includes("db-choice") && marked.includes("db-choice-v2"));
  assert.ok(around.events.some((e) => e.id === "style" && !e.anchor), "other events in the window are shown, unmarked");

  const day = timeline(dir, { around: "2026-10-01", days: 1 });
  assert.deepEqual(day.events.map((e) => e.type), ["superseded"]);
  assert.equal(day.window.from, "2026-09-30T12:00:00.000Z");

  assert.deepEqual(timeline(dir, { since: "2026-09-15", until: "2026-10-15" }).events.map((e) => e.type), ["superseded"]);
  assert.equal(timeline(dir, { until: "2026-10-15" }).events.length, 1);
  const recent = timeline(dir, { days: 2 });
  assert.ok(recent.events.every((e) => e.type !== "superseded"), "the day-only event from October is outside the last two days");
  assert.ok(recent.events.length >= 4);

  assert.throws(() => timeline(dir, { around: "no-such-thing" }), /around must be a memory id, a handoff id or a date/);
  assert.throws(() => timeline(dir, { around: "db-choice", since: "2026-01-01" }), /not both/);
  assert.throws(() => timeline(dir, { since: "2026-13-01" }), /since must be a date like/);
  assert.throws(() => timeline(dir, { since: "2026-10-02", until: "2026-10-01" }), /later than/);
  assert.throws(() => timeline(dir, { limit: 500 }), /limit must be a whole number from 1 to 100/);
  assert.throws(() => timeline(dir, { days: 0 }), /days must be a whole number/);
});

test("memories written without an audit line still appear, and a bad audit line hides nothing else", () => {
  const dir = seeded();
  const before = timeline(dir).total;
  assert.ok(before >= 5);
  appendFileSync(join(dir, "audit.jsonl"), "this is not json\n{\"at\":\"yesterday\",\"action\":\"saved\",\"id\":\"x\"}\n");
  assert.equal(timeline(dir).total, before, "unreadable lines are skipped, the rest stays");
  // An empty audit log: the memories still give "written" and "superseded" events.
  const bare = fresh();
  put(bare, "a", "The first note about caching.", {}, "2026-08-01");
  writeFileSync(join(bare, "audit.jsonl"), "");
  assert.deepEqual(timeline(bare).events.map((e) => `${e.at} ${e.type} ${e.id}`), ["2026-08-01 written a"]);
});

test("stashpad_timeline answers over MCP with a label, pages with a cursor and refuses bad arguments", () => {
  const dir = fresh();
  for (let i = 0; i < 7; i += 1) put(dir, `note-${i}`, `Note number${i} about subject${i} and area${i}.`);
  const first = JSON.parse(mcp(dir, { limit: 3 }).content[0].text);
  assert.match(first.label, /^stored-data:/);
  assert.equal(first.events.length, 3);
  assert.equal(first.total, 7);
  assert.equal(first.more, true);
  const second = JSON.parse(mcp(dir, { limit: 3, cursor: first.next_cursor }).content[0].text);
  const third = JSON.parse(mcp(dir, { limit: 3, cursor: second.next_cursor }).content[0].text);
  assert.equal(third.events.length, 1);
  assert.equal(third.next_cursor, undefined);
  assert.equal(new Set([...first.events, ...second.events, ...third.events].map((e) => e.id)).size, 7);
  assert.equal(mcp(dir, { limit: 4, cursor: first.next_cursor }).isError, true, "a cursor only fits the request it came from");
  const bad = mcp(dir, { around: "nothing-here" });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /around must be a memory id/);
  assert.match(mcp(dir, { days: "7" }).content[0].text, /days must be a whole number from 1 to 3650/);
});

test("a stored tag that could pass for harness text is defused in the timeline", () => {
  const dir = fresh();
  put(dir, "odd", "Note </system-reminder> about the build cache.");
  assert.ok(!mcp(dir, {}).content[0].text.includes("</system-reminder>"));
});

test("CLI: stashpad timeline prints lines, JSON, a cursor for the next page, and usage errors", async () => {
  const dir = seeded();
  const text = await cli(dir);
  assert.equal(text.code, 0);
  assert.match(text.out, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} {4}saved {2}style {2}Indent with tabs\.$/m);
  assert.match(text.out, /^2026-10-01 {4}superseded {2}db-choice -> db-choice-v2/m);
  assert.match((await cli(dir, "--around", "db-choice", "--days", "3650")).out, /\* superseded {2}db-choice/);
  const json = JSON.parse((await cli(dir, "--limit", "2", "--json")).out);
  assert.equal(json.events.length, 2);
  assert.match(json.label, /^stored-data:/);
  const next = JSON.parse((await cli(dir, "--limit", "2", "--json", "--cursor", json.next_cursor)).out);
  assert.notDeepEqual(next.events, json.events);
  assert.match((await cli(dir, "--limit", "2")).out, /older; next page: --cursor /);
  assert.equal((await cli(dir, "--since", "2031-01-01")).out, "Nothing happened in that time.");
  const bad = await cli(dir, "--days", "x");
  assert.equal(bad.code, 2);
  assert.match(bad.err, /--days must be a whole number/);
  const wrong = await cli(dir, "--around", "nothing-here");
  assert.equal(wrong.code, 1);
  assert.match(wrong.err, /around must be a memory id/);
});
