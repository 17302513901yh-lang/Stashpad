import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { runDoctor } from "../src/doctor.mjs";
import { addLink, mentionsIn, neighboursOf, readLinks, renderLinks } from "../src/links.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { createSnapshot } from "../src/safety.mjs";
import { encryptStore, plainFilesInEncryptedStore } from "../src/encrypt.mjs";
import { saveMemory } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-links-test-")), "store");
const put = (dir, id, text, extra = {}) => saveMemory(dir, { id, kind: "fact", text, sourceType: "user", sourceRef: "test", ...extra });

function harness() {
  const out = [];
  const err = [];
  return { io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: process.cwd(), readStdin: async () => "" }, out, err };
}

const call = (dir, name, args) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { dir }).result;

function seeded() {
  const dir = fresh();
  put(dir, "db-choice", "We use Postgres for the main database.");
  put(dir, "pool-size", "The connection pool has twenty connections, see [[db-choice]].");
  put(dir, "api-limit", "The API rate limit is one hundred requests per minute.");
  put(dir, "billing-job", "The billing job runs at night and needs Redis.");
  return dir;
}

test("mentions: [[id]] and [[id|label]] are read, other brackets are not", () => {
  assert.deepEqual(mentionsIn("see [[db-choice]] and [[pool-size|the pool]], not [[Bad Id]] or [single], again [[db-choice]]"), ["db-choice", "pool-size"]);
  assert.deepEqual(mentionsIn("[[unclosed and [[ok-one]]"), ["ok-one"]);
  assert.deepEqual(mentionsIn(""), []);
});

test("a stored link is kept in links.json, one per line, and the same link twice changes nothing", () => {
  const dir = seeded();
  assert.equal(addLink(dir, "api-limit", "pool-size", "depends-on").changed, true);
  assert.equal(addLink(dir, "api-limit", "pool-size", "depends-on").changed, false);
  assert.deepEqual(readLinks(dir).map((l) => [l.from, l.to, l.type]), [["api-limit", "pool-size", "depends-on"]]);
  const text = readFileSync(join(dir, "links.json"), "utf8");
  assert.equal(text, renderLinks(readLinks(dir)));
  assert.equal(text.split("\n").filter((line) => line.includes('"from"')).length, 1);
  // the memory files did not change: the frontmatter is fixed
  assert.doesNotMatch(readFileSync(join(dir, "api-limit.md"), "utf8"), /pool-size/);
});

test("a link needs two memories that exist, a real type, and not the same memory twice", () => {
  const dir = seeded();
  assert.throws(() => addLink(dir, "api-limit", "nope"), /no memory named "nope"/);
  assert.throws(() => addLink(dir, "api-limit", "api-limit"), /cannot be linked to itself/);
  assert.throws(() => addLink(dir, "api-limit", "pool-size", "Bad Type"), /link type is one lowercase word/);
  assert.throws(() => addLink(dir, "api-limit", "pool-size", "mentions"), /pick another type/);
  assert.equal(existsSync(join(dir, "links.json")), false);
});

test("neighbours follow stored links and mentions in both directions, nearest first, to the depth asked", () => {
  const dir = seeded();
  addLink(dir, "api-limit", "pool-size", "depends-on");
  const one = neighboursOf(dir, "db-choice", 1).neighbours;
  assert.deepEqual(one.map((n) => [n.id, n.depth, n.via.type]), [["pool-size", 1, "mentions"]]);
  const two = neighboursOf(dir, "db-choice", 2).neighbours;
  assert.deepEqual(two.map((n) => [n.id, n.depth]), [["pool-size", 1], ["api-limit", 2]]);
  assert.deepEqual(neighboursOf(dir, "db-choice", 0).neighbours, []);
  assert.equal(neighboursOf(dir, "db-choice", 99).neighbours.length, 2, "depth is capped, not an error");
  assert.deepEqual(neighboursOf(dir, "billing-job", 3).neighbours, []);
});

test("an ended neighbour is included and marked", () => {
  const dir = seeded();
  put(dir, "db-choice-v2", "We use Postgres 16 in a cluster, replacing [[db-choice]].", { supersedes: "db-choice" });
  const rows = neighboursOf(dir, "db-choice-v2", 1).neighbours;
  assert.deepEqual(rows.map((n) => [n.id, n.current]), [["db-choice", false]]);
});

test("CLI: link, links, unlink, with --json and usage errors", async () => {
  const dir = seeded();
  let h = harness();
  assert.equal(await run(["link", "api-limit", "pool-size", "--type", "depends-on", "--dir", dir, "--json"], h.io), 0);
  assert.deepEqual(JSON.parse(h.out[0]), { status: "linked", from: "api-limit", to: "pool-size", type: "depends-on", count: 1 });

  h = harness();
  assert.equal(await run(["links", "--dir", dir], h.io), 0);
  assert.match(h.out.join("\n"), /api-limit {2}--depends-on--> {2}pool-size/);
  assert.match(h.out.join("\n"), /pool-size {2}--mentions--> {2}db-choice {2}\(in the text\)/);

  h = harness();
  assert.equal(await run(["links", "pool-size", "--depth", "1", "--json", "--dir", dir], h.io), 0);
  const listed = JSON.parse(h.out[0]);
  assert.equal(listed.stored, 1);
  assert.equal(listed.mentions, 1);
  assert.deepEqual(listed.neighbours.map((n) => n.id).sort(), ["api-limit", "db-choice"]);

  h = harness();
  assert.equal(await run(["link", "api-limit", "--dir", dir], h.io), 2);
  h = harness();
  assert.equal(await run(["link", "api-limit", "pool-size", "--type", "NOPE", "--dir", dir], h.io), 2);
  h = harness();
  assert.equal(await run(["links", "api-limit", "--depth", "9", "--dir", dir], h.io), 2);
  assert.match(h.err.join("\n"), /--depth must be a whole number from 0 to 3/);
  h = harness();
  assert.equal(await run(["link", "api-limit", "ghost", "--dir", dir], h.io), 1);

  h = harness();
  assert.equal(await run(["unlink", "pool-size", "api-limit", "--dir", dir, "--json"], h.io), 0);
  assert.equal(JSON.parse(h.out[0]).status, "unlinked", "either direction removes it");
  h = harness();
  assert.equal(await run(["unlink", "pool-size", "api-limit", "--dir", dir], h.io), 0);
  assert.match(h.out.join("\n"), /Nothing changed/);
});

test("CLI: get and about show linked memories only when --depth asks for them", async () => {
  const dir = seeded();
  let h = harness();
  assert.equal(await run(["get", "db-choice", "--dir", dir, "--json"], h.io), 0);
  assert.equal("neighbours" in JSON.parse(h.out[0]), false);
  h = harness();
  assert.equal(await run(["get", "db-choice", "--depth", "1", "--dir", dir, "--json"], h.io), 0);
  assert.deepEqual(JSON.parse(h.out[0]).neighbours.map((n) => n.id), ["pool-size"]);
  h = harness();
  assert.equal(await run(["get", "db-choice", "--depth", "1", "--dir", dir], h.io), 0);
  assert.match(h.out.join("\n"), /# linked memories \(nearest first\):\n {2}pool-size/);
  h = harness();
  assert.equal(await run(["about", "Postgres", "--depth", "1", "--dir", dir, "--json"], h.io), 0);
  assert.deepEqual(JSON.parse(h.out[0]).neighbours.map((n) => n.id), ["pool-size"]);
  h = harness();
  assert.equal(await run(["get", "db-choice", "--depth", "x", "--dir", dir], h.io), 2);
});

test("MCP: stashpad_get and stashpad_about take depth; without it the answer is as before", () => {
  const dir = seeded();
  const plain = JSON.parse(call(dir, "stashpad_get", { id: "db-choice" }).content[0].text);
  assert.equal("neighbours" in plain, false);
  const withLinks = JSON.parse(call(dir, "stashpad_get", { id: "db-choice", depth: 1 }).content[0].text);
  assert.deepEqual(withLinks.neighbours.map((n) => [n.id, n.via.type]), [["pool-size", "mentions"]]);
  assert.match(withLinks.label, /^stored-data:/);
  const about = JSON.parse(call(dir, "stashpad_about", { name: "Postgres", depth: 2 }).content[0].text);
  assert.deepEqual(about.neighbours.map((n) => n.id), ["pool-size"]);
  assert.equal("neighbours" in JSON.parse(call(dir, "stashpad_about", { name: "Postgres" }).content[0].text), false);
});

test("a memory an agent proposed links through [[id]] once a person accepts it", async () => {
  const dir = seeded();
  call(dir, "stashpad_save", { id: "cache-note", kind: "fact", text: "The cache sits in front of the database, see [[db-choice]] for which one.", source_ref: "test" });
  assert.deepEqual(neighboursOf(dir, "db-choice", 1).neighbours.map((n) => n.id), ["pool-size"], "a waiting write links nothing");
  const h = harness();
  assert.equal(await run(["accept", "cache-note", "--dir", dir], h.io), 0);
  assert.deepEqual(neighboursOf(dir, "db-choice", 1).neighbours.map((n) => n.id).sort(), ["cache-note", "pool-size"]);
});

test("doctor reports dangling links, and unlink cleans a stored one whose memory is gone", async () => {
  const dir = seeded();
  put(dir, "notes", "This points at [[never-written]] which was never saved.");
  addLink(dir, "api-limit", "billing-job");
  rmSync(join(dir, "billing-job.md"));
  const check = runDoctor(dir).checks.find((c) => c.name === "dangling links");
  assert.equal(check.status, "warn");
  assert.match(check.detail, /2 link\(s\)/);
  const h = harness();
  assert.equal(await run(["unlink", "api-limit", "billing-job", "--dir", dir], h.io), 0);
  assert.match(runDoctor(dir).checks.find((c) => c.name === "dangling links").detail, /1 link\(s\)/);
  rmSync(join(dir, "notes.md"));
  assert.equal(runDoctor(dir).checks.find((c) => c.name === "dangling links"), undefined);
});

test("a broken links.json does not break get; links says what is wrong", async () => {
  const dir = seeded();
  writeFileSync(join(dir, "links.json"), "{ not json");
  assert.deepEqual(neighboursOf(dir, "db-choice", 1).neighbours.map((n) => n.id), ["pool-size"]);
  const h = harness();
  assert.equal(await run(["link", "api-limit", "pool-size", "--dir", dir], h.io), 1);
  assert.match(h.err.join("\n"), /links\.json cannot be read/);
  assert.equal(readFileSync(join(dir, "links.json"), "utf8"), "{ not json", "the file is left as it was");
});

test("a snapshot keeps links.json", () => {
  const dir = seeded();
  addLink(dir, "api-limit", "pool-size");
  const snap = createSnapshot(dir, "links");
  assert.ok(readdirSync(join(dir, ".snapshots", snap.name)).includes("links.json"));
});

test("an encrypted store seals links.json, and links still read and write", () => {
  const dir = seeded();
  addLink(dir, "api-limit", "pool-size", "depends-on");
  const saved = process.env.STASHPAD_PASSPHRASE;
  process.env.STASHPAD_PASSPHRASE = "a long test passphrase 123";
  try {
    encryptStore(dir, process.env);
    assert.match(readFileSync(join(dir, "links.json"), "utf8"), /^STASHPAD-SEALED-1:/);
    assert.equal(plainFilesInEncryptedStore(dir), 0);
    assert.deepEqual(readLinks(dir).map((l) => l.type), ["depends-on"]);
    addLink(dir, "api-limit", "billing-job");
    assert.match(readFileSync(join(dir, "links.json"), "utf8"), /^STASHPAD-SEALED-1:/);
    assert.equal(readLinks(dir).length, 2);
    assert.deepEqual(neighboursOf(dir, "billing-job", 1).neighbours.map((n) => n.id), ["api-limit"]);
  } finally {
    if (saved === undefined) delete process.env.STASHPAD_PASSPHRASE;
    else process.env.STASHPAD_PASSPHRASE = saved;
  }
});
