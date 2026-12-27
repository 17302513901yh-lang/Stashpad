import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { importMemories, parseImport } from "../src/importer.mjs";
import { listPending, searchMemories } from "../src/store.mjs";

const fresh = () => mkdtempSync(join(tmpdir(), "stashpad-import-"));

test("JSON Lines: good lines are parsed, a broken line is reported with its number", () => {
  const content = [
    '{"id":"a-fact","kind":"fact","text":"First imported fact."}',
    "not json at all",
    '{"id":"b-fact","kind":"decision","text":"Second imported fact."}',
  ].join("\n");
  const { items, errors } = parseImport(content, "jsonl");
  assert.equal(items.length, 2);
  assert.deepEqual(errors, [{ line: 2, reason: "not valid JSON" }]);
});

test("plain text: each paragraph becomes one fact with a stable id", () => {
  const content = "The first paragraph is a fact.\n\nThe second paragraph is another fact.\n";
  const a = parseImport(content, "text").items;
  const b = parseImport(content, "text").items;
  assert.equal(a.length, 2);
  assert.deepEqual(a.map((i) => i.id), b.map((i) => i.id));
  assert.match(a[0].id, /^import-[0-9a-f]{10}$/);
});

test("imported memories wait for review and are not searchable", () => {
  const dir = fresh();
  const content = '{"id":"imp-one","kind":"fact","text":"Imported claim about widgets."}';
  const result = importMemories(dir, content, { format: "jsonl", sourceRef: "export file" });
  assert.deepEqual(result.queued, ["imp-one"]);
  assert.equal(listPending(dir).rows[0].source_type, "tool");
  assert.equal(existsSync(join(dir, "imp-one.md")), false);
  assert.equal(searchMemories(dir, "widgets").results.length, 0);
});

test("an import with a secret in it skips that item and queues the rest", () => {
  const dir = fresh();
  const content = [
    '{"id":"clean-one","kind":"fact","text":"A harmless fact about lists."}',
    '{"id":"leaky-one","kind":"fact","text":"Key sk-abcdefghijklmnopqrstuvwxyz123456 is here."}',
  ].join("\n");
  const result = importMemories(dir, content, { format: "jsonl", sourceRef: "export file" });
  assert.deepEqual(result.queued, ["clean-one"]);
  assert.equal(result.skipped.length, 1);
  assert.match(result.skipped[0].reason, /looks like a secret/);
});

test("CLI: import reads a file and reports how many are queued", async () => {
  const dir = fresh();
  const file = join(dir, "export.txt");
  writeFileSync(file, "Paragraph one, a fact.\n\nParagraph two, another fact.\n");
  const out = [];
  const io = { stdout: (s) => out.push(s), stderr: () => {}, env: {}, cwd: dir, readStdin: async () => "" };
  assert.equal(await run(["import", file, "--dir", join(dir, "store")], io), 0);
  assert.match(out[0], /Queued 2 memories for review/);
  assert.equal(listPending(join(dir, "store")).rows.length, 2);
});

test("CLI: import --format jsonl reads JSON Lines from a .txt file", async () => {
  const dir = fresh();
  const file = join(dir, "export.txt");
  writeFileSync(file, '{"id":"j-one","kind":"fact","text":"A JSON Lines fact."}');
  const out = [];
  const io = { stdout: (s) => out.push(s), stderr: () => {}, env: {}, cwd: dir, readStdin: async () => "" };
  assert.equal(await run(["import", file, "--format", "jsonl", "--dir", join(dir, "store")], io), 0);
  assert.match(out[0], /Queued 1 memories for review/);
  assert.equal(listPending(join(dir, "store")).rows[0].id, "j-one");
});

test("CLI: import --format rejects an unknown format", async () => {
  const dir = fresh();
  const file = join(dir, "export.txt");
  writeFileSync(file, "A fact.");
  const err = [];
  const io = { stdout: () => {}, stderr: (s) => err.push(s), env: {}, cwd: dir, readStdin: async () => "" };
  assert.equal(await run(["import", file, "--format", "yaml", "--dir", join(dir, "store")], io), 2);
  assert.match(err[0], /import --format must be jsonl, text or mcp-memory, not "yaml"\./);
});

test("JSON Lines: a byte order mark and CRLF endings keep the first line", () => {
  const content = "\uFEFF" + [
    '{"id":"bom-a","kind":"fact","text":"First imported fact."}',
    '{"id":"bom-b","kind":"fact","text":"Second imported fact."}',
  ].join("\r\n");
  const { items, errors } = parseImport(content, "jsonl");
  assert.deepEqual(errors, []);
  assert.deepEqual(items.map((item) => item.id), ["bom-a", "bom-b"]);
});

test("a byte order mark inside the text is left alone", () => {
  const content = '{"id":"bom-middle","kind":"fact","text":"Name: \uFEFFinside"}';
  const { items } = parseImport(content, "jsonl");
  assert.equal(items[0].text, "Name: \uFEFFinside");
});

const entity = (name, ...observations) => JSON.stringify({ type: "entity", name, entityType: "project", observations });
const relation = (from) => JSON.stringify({ type: "relation", from, relationType: "depends_on", to: "Tool_B" });
const graph = [relation("Project_A"), entity("Project_A", "Uses a local test runner", "Built offline.")].join("\n");

test("MCP memory groups outgoing relations even before their source and reports bad lines", () => {
  const content = [graph, "not JSON", relation("Unknown"), "null"].join("\n");
  const { items, errors } = parseImport(content, "mcp-memory");
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "project-a");
  assert.equal(items[0].text, "`Project_A` (project): Uses a local test runner. Built offline.\n`Project_A` depends on `Tool_B`.");
  assert.ok(errors.some((e) => e.line === 3 && e.reason === "not valid JSON"));
  assert.ok(errors.some((e) => e.line === 4 && /source/.test(e.reason)));
  assert.ok(errors.some((e) => e.line === 5));
});

test("MCP memory ids are stable for non-Latin, reserved and colliding names", () => {
  const content = ["Tool_A", "Tool A", "工具", "forget-note", "CON"].map((name) => entity(name, "A test project")).join("\n");
  const ids = () => parseImport(content, "mcp-memory").items.map((item) => item.id);
  const first = ids();
  assert.equal(first[0], "tool-a");
  for (const id of first.slice(1)) assert.match(id, /^entity-[0-9a-f]{10}$/);
  assert.equal(new Set(first).size, 5);
  assert.deepEqual(ids(), first);
});

test("MCP memory keeps the normal review and refusal rules", () => {
  const dir = fresh();
  const content = [graph, entity("Hidden", "Has \u200Bhidden text"), entity("Large", "word ".repeat(900)),
    entity("Sensitive", "Test token: " + "x".repeat(32))].join("\n");
  const options = { format: "mcp-memory", sourceRef: "synthetic graph" };
  const { queued, skipped } = importMemories(dir, content, options);
  assert.deepEqual(queued, ["project-a"]);
  assert.equal(listPending(dir).rows[0].source_type, "tool");
  assert.equal(searchMemories(dir, "runner").results.length, 0);
  assert.match(skipped.find((item) => item.id === "large").reason, /4000/);
  assert.match(skipped.find((item) => item.id === "sensitive").reason, /secret/);
  assert.match(skipped.find((item) => item.id === "hidden").reason, /invisible/);
  assert.deepEqual(importMemories(dir, content, options).queued, []);
});

test("CLI: auto-detect MCP memory, accept and find the entity, keep ordinary JSON Lines", async () => {
  const dir = fresh();
  const out = [];
  const err = [];
  const io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), cwd: dir, env: {} };
  for (const ext of ["json", "jsonl"]) {
    const file = join(dir, "memory." + ext);
    const store = join(dir, "store-" + ext);
    writeFileSync(file, "\uFEFF" + graph);
    err.length = 0;
    assert.equal(await run(["import", file, "--dir", store], io), 0);
    assert.match(err.join("\n"), /mcp-memory/);
    assert.equal(await run(["accept", "project-a", "--dir", store], io), 0);
    assert.equal(await run(["about", "Project_A", "--dir", store, "--json"], io), 0);
    assert.equal(JSON.parse(out.at(-1)).memories[0].id, "project-a");
    assert.equal(await run(["import", file, "--format", "mcp-memory", "--dir", store], io), 1);
    assert.match(err.join("\n"), /already exists/);
  }
  const file = join(dir, "export.jsonl");
  writeFileSync(file, JSON.stringify({ id: "old", kind: "fact", text: "Original export is preserved." }));
  const store = join(dir, "native");
  assert.equal(await run(["import", file, "--dir", store], io), 0);
  assert.equal(listPending(store).rows[0].id, "old");
});
