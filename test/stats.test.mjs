import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { addLink } from "../src/links.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { pinMemory } from "../src/pins.mjs";
import { logShown } from "../src/shown.mjs";
import { describeStats, storeStats } from "../src/stats.mjs";
import { queueForget, saveMemory } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-stats-test-")), "store");

function harness() {
  const out = [];
  const err = [];
  return { io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: { STASHPAD_GLOBAL_DIR: join(fresh(), "none") }, cwd: process.cwd(), readStdin: async () => "" }, out, err };
}

const TODAY = "2026-12-01";

function seeded() {
  const dir = fresh();
  const put = (id, kind, text, sourceType, day, extra = {}) => saveMemory(dir, { id, kind, text, sourceType, sourceRef: "test", ...extra }, day);
  put("db-v1", "decision", "The project database is SQLite in one file.", "user", "2025-01-10");
  put("db-v2", "decision", "The project database is Postgres sixteen, see [[deploy-day]].", "user", "2026-11-28", { supersedes: "db-v1", validFrom: "2026-11-28" });
  put("deploy-day", "fact", "The main branch is deployed every Tuesday.", "user", "2026-11-10");
  put("answers-dutch", "preference", "Answers are written in simple Dutch.", "user", "2026-06-01");
  put("old-agent-note", "fact", "The build cache lives in the temp folder of the runner.", "agent", "2025-02-01");
  put("waiting-note", "fact", "The staging cluster has three nodes right now.", "agent", "2026-11-30");
  // the agent notes wait in review; accept one by hand so it is old and unconfirmed
  return dir;
}

test("stats counts memories by kind, source and age, and the review queue", async () => {
  const dir = seeded();
  const { acceptPending } = await import("../src/store.mjs");
  acceptPending(dir, "old-agent-note");
  queueForget(dir, "deploy-day", "moved to Thursdays", "person", "user");
  pinMemory(dir, "answers-dutch");
  addLink(dir, "deploy-day", "answers-dutch");
  logShown(dir, { event: "test", ids: ["db-v2", "deploy-day"], chars: 10 });
  logShown(dir, { event: "test", ids: ["db-v2"], chars: 10 });

  const s = storeStats(dir, { today: TODAY });
  assert.deepEqual(s.memories, { total: 5, current: 4, ended: 1, unreadable: 0, oldest: "2025-02-01", newest: "2026-11-28" });
  assert.deepEqual(s.by_kind, { fact: 2, preference: 1, decision: 1, task: 0 });
  assert.deepEqual(s.by_source, { user: 3, agent: 1, tool: 0, web: 0 });
  assert.deepEqual(s.by_age, { "within 7 days": 1, "within 30 days": 1, "within 90 days": 0, "within 1 year": 1, older: 1 });
  assert.deepEqual(s.review_queue, { waiting: 2, memories: 1, endings: 1, limit: 200, rejected: 0 });
  assert.equal(s.pins, 1);
  assert.deepEqual(s.links, { stored: 1, mentions: 1 });
  assert.deepEqual(s.shown.top.map((t) => [t.id, t.times]), [["db-v2", 2], ["deploy-day", 1]]);
  assert.deepEqual(s.shown.never_shown_ids.sort(), ["answers-dutch", "old-agent-note"]);
  assert.ok(s.disk.memory_files_bytes > 0 && s.disk.store_bytes >= s.disk.memory_files_bytes);
  assert.equal(s.disk.complete, true);
});

test("an agent memory nobody confirmed for 180 days is counted as unconfirmed", async () => {
  const dir = seeded();
  const { acceptPending } = await import("../src/store.mjs");
  acceptPending(dir, "old-agent-note");
  const far = storeStats(dir, { today: "2027-12-01" });
  assert.equal(far.unconfirmed.count, 1);
  assert.equal(far.unconfirmed.oldest[0].id, "old-agent-note");
  assert.equal(storeStats(dir).unconfirmed.count, 0, "accepted today, so confirmed today");
});

test("a store that does not exist yet, and one with nothing logged, read cleanly", () => {
  const none = storeStats(join(fresh(), "nope"));
  assert.equal(none.exists, false);
  assert.equal(none.memories.total, 0);
  assert.match(describeStats(none)[0], /No store at/);
  const dir = seeded();
  const s = storeStats(dir, { today: TODAY });
  assert.equal(s.shown.log_since, null);
  assert.equal(s.shown.never_shown, 0, "without a log nothing is called never shown");
  assert.match(describeStats(s).join("\n"), /Shown to agents: nothing logged yet\./);
});

test("CLI: stats prints a digest, and --json gives the same numbers", async () => {
  const dir = seeded();
  let h = harness();
  assert.equal(await run(["stats", "--dir", dir], h.io), 0);
  const text = h.out.join("\n");
  assert.match(text, /Memories: 3 current, 1 ended/);
  assert.match(text, /By kind: fact 1, preference 1, decision 1/);
  assert.match(text, /Review queue: 2 of 200 waiting/);
  assert.match(text, /On disk: memory files /);
  h = harness();
  assert.equal(await run(["stats", "--dir", dir, "--json"], h.io), 0);
  const json = JSON.parse(h.out.join("\n"));
  assert.equal(json.memories.current, 3);
  assert.equal(json.review_queue.memories, 2);
});

test("MCP: stashpad_recent gives the digest only when stats is asked for, without paths or sizes", () => {
  const dir = seeded();
  const call = (args) => JSON.parse(handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "stashpad_recent", arguments: args } }, { dir }).result.content[0].text);
  assert.equal("stats" in call({}), false);
  const withStats = call({ stats: true, limit: 1 });
  assert.equal(withStats.memories.length, 1);
  assert.equal(withStats.stats.memories.current, 3);
  assert.equal(withStats.stats.review_queue.waiting, 2);
  assert.equal("disk" in withStats.stats, false);
  assert.equal("store" in withStats.stats, false);
  assert.equal("stats" in call({ stats: "yes" }), false, "only the boolean true turns it on");
});
