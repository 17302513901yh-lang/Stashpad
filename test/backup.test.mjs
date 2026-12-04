import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readAnchors, setAnchors } from "../src/anchors.mjs";
import { applyRestore, exportFull, planRestore } from "../src/backup.mjs";
import { run } from "../src/cli.mjs";
import { addLink, readLinks } from "../src/links.mjs";
import { TOOLS } from "../src/mcp.mjs";
import { pinMemory, readPins } from "../src/pins.mjs";
import { historyOf, listMemories, listPending, readAudit, saveMemory } from "../src/store.mjs";
import { vendorExport } from "../src/vendor.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const temp = () => mkdtempSync(join(tmpdir(), "stashpad-backup-test-"));
const fresh = () => join(temp(), "store");

function harness() {
  const out = [];
  const err = [];
  return { io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: process.cwd(), readStdin: async () => "" }, out, err };
}

// A store with everything a backup must carry: old dates, a replacement chain, a pin, anchors, links.
function seeded() {
  const dir = fresh();
  const put = (id, text, extra = {}, day = "2025-03-01") => saveMemory(dir, { id, kind: "fact", text, sourceType: "user", sourceRef: "planning call", ...extra }, day);
  put("db-v1", "The project database is SQLite in one file.");
  put("db-v2", "The project database is Postgres sixteen, see [[deploy-day]].", { supersedes: "db-v1", validFrom: "2025-06-01" }, "2025-06-01");
  put("deploy-day", "The main branch is deployed every Tuesday.", { kind: "decision" });
  put("answers-dutch", "Answers are written in simple Dutch.", { kind: "preference" });
  put("temp-rule", "The freeze lasts until the release.", { validTo: "2099-01-01" });
  pinMemory(dir, "answers-dutch");
  setAnchors(dir, "db-v2", { "src/db.ts": "2f1c0000000000000000000000000000000000aa", "docs/": "dir:9ab0" });
  addLink(dir, "deploy-day", "db-v2", "depends-on");
  writeFileSync(join(dir, "synonyms.json"), `${JSON.stringify({ groups: [["db", "database"]] }, null, 2)}\n`);
  return dir;
}

const memoryFiles = (dir) => Object.fromEntries(readdirSync(dir).filter((n) => n.endsWith(".md")).sort().map((n) => [n, readFileSync(join(dir, n), "utf8")]));

test("a full backup restored into an empty store gives the same store: files, dates, chains, pins, anchors, links", () => {
  const dir = seeded();
  const { text, count } = exportFull(dir);
  assert.equal(count, 5, "ended memories are in the backup too");
  const target = fresh();
  const done = applyRestore(target, text);
  assert.equal(done.memories.add.length, 5);
  assert.deepEqual(memoryFiles(target), memoryFiles(dir), "every memory file is byte for byte the same");
  assert.match(memoryFiles(target)["db-v1.md"], /created_at: 2025-03-01\n[\s\S]*valid_to: 2025-06-01\n[\s\S]*superseded_by: db-v2/);
  assert.deepEqual(historyOf(target, "db-v2").chain.map((c) => c.id), ["db-v1", "db-v2"]);
  assert.deepEqual(readPins(target), ["answers-dutch"]);
  assert.deepEqual(readAnchors(target), readAnchors(dir));
  assert.deepEqual(readLinks(target), readLinks(dir));
  assert.deepEqual(JSON.parse(readFileSync(join(target, "synonyms.json"), "utf8")), { groups: [["db", "database"]] });
  assert.equal(listPending(target).rows.length, 0, "nothing goes through the review queue");
  assert.equal(readAudit(target, 100).filter((e) => e.action === "saved").length, 5);
  assert.equal(readAudit(target, 100).at(-1).action, "import-restore");
});

test("restore is not capped at the review queue's 200", () => {
  const day = "2025-01-01";
  const memories = Array.from({ length: 260 }, (_, i) => ({
    id: `fact-${i}`, kind: "fact", created_at: day, valid_from: day, valid_to: null, supersedes: null, superseded_by: null,
    source_type: "agent", source_ref: "generated for the test", trust: "agent-inferred", last_confirmed_at: day, text: `Generated fact number ${i} about widget ${i}.`,
  }));
  const target = fresh();
  const done = applyRestore(target, JSON.stringify({ stashpad_backup: 1, memories }));
  assert.equal(done.memories.add.length, 260);
  assert.equal(listMemories(target).rows.length, 260);
  assert.equal(listMemories(target).rows[0].trust, "agent-inferred", "trust and source stay what they were");
});

test("restoring the same backup again changes nothing; a newer backup adds only what is new", () => {
  const dir = seeded();
  const first = exportFull(dir).text;
  const target = fresh();
  applyRestore(target, first);
  const again = planRestore(target, first);
  assert.equal(again.ok, true);
  assert.deepEqual([again.memories.add.length, again.memories.same.length, again.pins.add.length, again.links.add], [0, 5, 0, 0]);
  saveMemory(dir, { id: "new-one", kind: "fact", text: "A fact added after the first backup.", sourceType: "user", sourceRef: "test" });
  const done = applyRestore(target, exportFull(dir).text);
  assert.deepEqual(done.memories.add, ["new-one"]);
  assert.ok(done.snapshot, "a snapshot is taken first when the store already holds memories");
});

test("one id with two different memories stops the restore before anything is written", () => {
  const dir = seeded();
  const backup = exportFull(dir).text;
  const target = fresh();
  saveMemory(target, { id: "deploy-day", kind: "decision", text: "The main branch is deployed every Friday.", sourceType: "user", sourceRef: "another team" });
  mkdirSync(join(target, "pending"), { recursive: true });
  const before = readdirSync(target).sort();
  const plan = planRestore(target, backup);
  assert.equal(plan.ok, false);
  assert.deepEqual(plan.memories.conflicts.map((c) => c.id), ["deploy-day"]);
  assert.throws(() => applyRestore(target, backup), /not restored, nothing was written: 1 conflict/);
  assert.deepEqual(readdirSync(target).sort(), before);
  assert.equal(existsSync(join(target, "db-v2.md")), false);
});

test("a backup is checked like new memories: secrets, broken chains, bad fields and non-backups are refused", () => {
  const dir = seeded();
  const good = JSON.parse(exportFull(dir).text);
  const target = fresh();
  const withSecret = structuredClone(good);
  withSecret.memories[0].text = "The key is sk-abcdefghijklmnopqrstuvwxyz123456 for the service.";
  assert.match(planRestore(target, JSON.stringify(withSecret)).problems[0], /looks like a secret/);
  const cut = structuredClone(good);
  cut.memories = cut.memories.filter((m) => m.id !== "db-v1");
  assert.match(planRestore(target, JSON.stringify(cut)).problems.join("\n"), /db-v2: supersedes points to unknown id "db-v1"/);
  const forged = structuredClone(good);
  forged.memories[0].trust = "user-stated";
  forged.memories[0].source_type = "agent";
  assert.match(planRestore(target, JSON.stringify(forged)).problems[0], /trust must be "agent-inferred"/);
  const multiline = structuredClone(good);
  multiline.memories[0].source_ref = "one\nkind: decision";
  assert.match(planRestore(target, JSON.stringify(multiline)).problems[0], /not one line of text/);
  const twice = structuredClone(good);
  twice.memories.push(twice.memories[0]);
  assert.match(planRestore(target, JSON.stringify(twice)).problems[0], /listed twice/);
  const escape = structuredClone(good);
  escape.memories[0].id = "../../etc/passwd";
  assert.match(planRestore(target, JSON.stringify(escape)).problems[0], /id is missing or not lowercase/);
  assert.throws(() => planRestore(target, "not json"), /not a Stashpad backup/);
  assert.throws(() => planRestore(target, '{"id":"a","text":"b"}'), /no "stashpad_backup" field/);
  assert.throws(() => planRestore(target, '{"stashpad_backup":99,"memories":[]}'), /Update Stashpad first/);
  assert.equal(existsSync(target), false, "planning never creates the store");
});

test("anchors and links from a backup are cleaned: no path escapes, no malformed links", () => {
  const target = fresh();
  const day = "2025-01-01";
  const memory = (id) => ({ id, kind: "fact", created_at: day, valid_from: day, valid_to: null, supersedes: null, superseded_by: null, source_type: "user", source_ref: "t", trust: "user-stated", last_confirmed_at: day, text: `The text of ${id} is long enough.` });
  applyRestore(target, JSON.stringify({
    stashpad_backup: 1,
    memories: [memory("a"), memory("b")],
    pins: ["a", "ghost", "../x"],
    anchors: { anchors: { a: { "../../etc/passwd": "h1", "src/ok.ts": "h2", "C:/win.ini": "h3" }, ghost: { "src/x.ts": "h" } } },
    links: [{ from: "a", to: "b", type: "relates-to" }, { from: "a", to: "../b", type: "x" }, { from: "a", to: "b", type: "Bad Type" }, "junk"],
  }));
  assert.deepEqual(readAnchors(target), { a: { "src/ok.ts": "h2" } });
  assert.deepEqual(readLinks(target).map((l) => [l.from, l.to, l.type]), [["a", "b", "relates-to"]]);
  assert.deepEqual(readPins(target), ["a"]);
});

test("CLI: export --format full, then import --restore previews first and needs --yes", async () => {
  const dir = seeded();
  const file = join(temp(), "backup.json");
  let h = harness();
  assert.equal(await run(["export", "--format", "full", "--out", file, "--dir", dir], h.io), 0);
  assert.match(h.out.join("\n"), /Backed up 5 memories/);
  h = harness();
  assert.equal(await run(["export", "--format", "full", "--out", file, "--dir", dir], h.io), 1, "never overwrites");

  const target = fresh();
  h = harness();
  assert.equal(await run(["import", file, "--restore", "--dir", target], h.io), 0);
  assert.match(h.out.join("\n"), /memories {3}would add 5/);
  assert.match(h.out.join("\n"), /Nothing changed\. Run again with --yes/);
  assert.equal(existsSync(join(target, "db-v2.md")), false);

  h = harness();
  assert.equal(await run(["import", file, "--restore", "--dir", target, "--json"], h.io), 0);
  const preview = JSON.parse(h.out[0]);
  assert.equal(preview.status, "dry-run");
  assert.equal("_apply" in preview, false);

  h = harness();
  assert.equal(await run(["import", file, "--restore", "--yes", "--dir", target, "--json"], h.io), 0);
  const done = JSON.parse(h.out[0]);
  assert.equal(done.status, "restored");
  assert.equal(done.memories.add.length, 5);
  assert.deepEqual(memoryFiles(target), memoryFiles(dir));

  // a conflict: exit 1 on the preview and on the real run
  const other = fresh();
  saveMemory(other, { id: "db-v1", kind: "fact", text: "Something else entirely lives under this id.", sourceType: "user", sourceRef: "t" });
  h = harness();
  assert.equal(await run(["import", file, "--restore", "--dir", other], h.io), 1);
  assert.match(h.out.join("\n"), /conflict {3}db-v1: the store holds a different memory under this id/);
  h = harness();
  assert.equal(await run(["import", file, "--restore", "--yes", "--dir", other], h.io), 1);
  assert.match(h.err.join("\n"), /nothing was written/);

  h = harness();
  assert.equal(await run(["import", join(temp(), "missing.json"), "--restore", "--dir", target], h.io), 1);
  assert.match(h.err.join("\n"), /backup file not found/);
});

test("the plain JSON Lines import still goes through review (restore is a separate, explicit path)", async () => {
  const dir = seeded();
  const file = join(temp(), "plain.jsonl");
  let h = harness();
  assert.equal(await run(["export", "--out", file, "--dir", dir], h.io), 0);
  const target = fresh();
  h = harness();
  assert.equal(await run(["import", file, "--dir", target], h.io), 0);
  assert.equal(listMemories(target).rows.length, 0);
  assert.ok(listPending(target).rows.length > 0);
});

test("no agent tool can restore a backup or export files", () => {
  const text = JSON.stringify(TOOLS);
  // A bare "cursor" is the paging argument of the list-like tools; the export is cursor-mdc.
  assert.doesNotMatch(text, /restore|backup|obsidian|cursor-mdc|cursor rules|\.mdc/i);
});

test("the README no longer calls the review-queue export a backup, and names the real one", () => {
  const readme = readFileSync(join(root, "README.md"), "utf8");
  assert.doesNotMatch(readme, /export --out memories\.jsonl\s+# back up/);
  assert.match(readme, /stashpad export --format full --out/);
  assert.match(readme, /stashpad import \S+ --restore/);
});

test("obsidian export: one note per memory with properties, wiki links and an index", () => {
  const dir = seeded();
  const { files, count } = vendorExport(dir, "obsidian", { includeEnded: true });
  assert.equal(count, 5);
  const byName = Object.fromEntries(files.map((f) => [f.name, f.text]));
  assert.match(byName["db-v2.md"], /^---\nid: "db-v2"\nkind: fact\ntags: \[stashpad, stashpad\/fact\]\ncreated: 2025-06-01\n/);
  assert.match(byName["db-v2.md"], /see \[\[deploy-day\]\]/);
  assert.match(byName["db-v2.md"], /## Links\n\n- replaces \[\[db-v1\]\]\n- depends-on \(from\) \[\[deploy-day\]\]/);
  assert.match(byName["db-v1.md"], /stashpad\/ended/);
  assert.match(byName["answers-dutch.md"], /pinned: true/);
  assert.match(byName["_stashpad-index.md"], /- \[\[db-v1\]\] \(ended 2025-06-01\)/);
  const current = vendorExport(dir, "obsidian");
  assert.equal(current.count, 4);
  assert.match(current.files.find((f) => f.name === "db-v2.md").text, /- replaces `db-v1`/, "a memory that is not exported is named, not linked");
});

test("claude-memory export: MEMORY.md index with pinned first, and one typed file per current memory", () => {
  const dir = seeded();
  const { files } = vendorExport(dir, "claude-memory");
  assert.equal(files[0].name, "MEMORY.md");
  assert.match(files[0].text, /^- \[answers-dutch\]\(answers-dutch\.md\) — Answers are written in simple Dutch\.\n/);
  assert.equal(files[0].text.trim().split("\n").length, 4);
  const pref = files.find((f) => f.name === "answers-dutch.md").text;
  assert.match(pref, /^---\nname: answers-dutch\ndescription: "Answers are written in simple Dutch\."\ntype: feedback\n---\n/);
  assert.match(files.find((f) => f.name === "deploy-day.md").text, /type: project/);
  assert.equal(files.some((f) => f.name === "db-v1.md"), false, "ended memories are not rules for an agent");
});

test("cursor-mdc export: pinned always apply, anchored memories get globs, the rest go by kind", () => {
  const dir = seeded();
  const { files } = vendorExport(dir, "cursor-mdc");
  const byName = Object.fromEntries(files.map((f) => [f.name, f.text]));
  assert.match(byName["stashpad-pinned.mdc"], /^---\ndescription: .+\nalwaysApply: true\n---\n/);
  assert.match(byName["stashpad-pinned.mdc"], /- Answers are written in simple Dutch\. \(answers-dutch\)/);
  assert.match(byName["stashpad-db-v2.mdc"], /\nglobs: src\/db\.ts,docs\/\*\*\nalwaysApply: false\n/);
  assert.match(byName["stashpad-decisions.mdc"], /deploy-day/);
  assert.match(byName["stashpad-facts.mdc"], /temp-rule/);
  assert.doesNotMatch(byName["stashpad-facts.mdc"], /db-v2|db-v1/);
});

test("CLI: a vendor export needs a new folder and never writes into a filled one", async () => {
  const dir = seeded();
  let h = harness();
  assert.equal(await run(["export", "--format", "obsidian", "--dir", dir], h.io), 2);
  assert.match(h.err.join("\n"), /give a new folder with --out/);
  const out = join(temp(), "vault");
  h = harness();
  assert.equal(await run(["export", "--format", "obsidian", "--out", out, "--dir", dir, "--json"], h.io), 0);
  assert.deepEqual(JSON.parse(h.out[0]).files, 5);
  assert.equal(readdirSync(out).length, 5);
  h = harness();
  assert.equal(await run(["export", "--format", "cursor-mdc", "--out", out, "--dir", dir], h.io), 1);
  assert.match(h.err.join("\n"), /it is not empty/);
  h = harness();
  assert.equal(await run(["export", "--format", "bogus", "--dir", dir], h.io), 2);
});
