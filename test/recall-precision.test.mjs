import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { gateReason } from "../src/gate.mjs";
import { MIN_RARITY, recall } from "../src/recall.mjs";
import { contentTerms, isStopTerm, isWeakTerm, keyTerms } from "../src/search.mjs";
import { STOP_WORDS, WEAK_WORDS } from "../src/stopwords.mjs";
import { saveMemory } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-precision-")), "s");
const put = (dir, id, text, kind = "fact") => saveMemory(dir, { id, kind, text, sourceType: "user", sourceRef: "t" });

async function cli(dir, ...args) {
  const out = [];
  const io = { stdout: (s) => out.push(s), stderr: () => {}, env: { STASHPAD_GLOBAL_DIR: join(dir, "no-global") }, cwd: dir, readStdin: async () => "" };
  const code = await run([...args, "--dir", dir], io);
  return { code, out: out.join("\n") };
}

// The audit's example: the request and the memory share only filler ("what", "should", "with",
// "this", "from", "that"), which used to count as "two words of four letters or more".
const FILLER_REQUEST = "what should I do with this file from that folder";

test("a memory that shares only filler words with the request is not recalled", async () => {
  const dir = fresh();
  put(dir, "old-days", "This note should explain what happens with that thing from the old days when nothing worked.");
  put(dir, "db", "We use Postgres for the main database.", "decision");
  assert.deepEqual(recall(dir, FILLER_REQUEST).hits, []);
  assert.equal(recall(dir, FILLER_REQUEST).text, "");
  const r = await cli(dir, "recall", FILLER_REQUEST);
  assert.equal(r.out, "No clear match.");
});

test("generic request words (file, folder) never carry a match alone, in English or Dutch", () => {
  const dir = fresh();
  put(dir, "uploads", "Every uploaded file goes to the uploads folder on the shared disk.");
  put(dir, "bestanden", "Elk bestand moet deze week nog worden gecontroleerd door iemand anders.");
  assert.deepEqual(recall(dir, FILLER_REQUEST).hits, [], "file and folder are generic: two of them are not a subject");
  assert.deepEqual(recall(dir, "wat moet ik doen met dit bestand uit die map").hits, []);
  assert.deepEqual(recall(dir, "where does an uploaded file go").hits, ["uploads"], "a subject word next to a generic one is a match");
});

test("true positives are still recalled: recall does not go silent", () => {
  const dir = fresh();
  put(dir, "db", "We use Postgres for the main database.", "decision");
  put(dir, "queue", "De facturen worden elke nacht verstuurd via de wachtrij.");
  put(dir, "style", "Indent with tabs in every source file of this repository.", "preference");
  assert.deepEqual(recall(dir, "please add a migration for the postgres database").hits, ["db"]);
  assert.deepEqual(recall(dir, "waarom worden deze facturen niet verstuurd via de wachtrij").hits, ["queue"]);
  assert.deepEqual(recall(dir, "postgres?").hits, ["db"], "a short request recalls on its subject word");
  assert.deepEqual(recall(dir, "should this file use tabs for the indent").hits, ["style"]);
});

test("a store that is all about one subject still recalls on its common words", () => {
  const dir = fresh();
  for (let i = 0; i < 6; i += 1) put(dir, `inv-${i}`, `Invoice billing rule number${i}: billing runs for invoice batch${i}.`);
  assert.equal(recall(dir, "invoice billing").hits.length, 3);
  assert.equal(recall(dir, "how does invoice billing work here").hits.length, 3);
});

test("recall --explain names the words that counted, their weight and why a memory was or was not recalled", async () => {
  const dir = fresh();
  put(dir, "db", "We use Postgres for the main database.", "decision");
  put(dir, "old-days", "This note should explain what happens with that thing from the old days.");
  const explained = recall(dir, "should we add a migration for the postgres database", { explain: true });
  assert.deepEqual(explained.hits, ["db"]);
  const db = explained.explain.find((row) => row.id === "db");
  assert.equal(db.recalled, true);
  assert.ok(db.rarity >= MIN_RARITY);
  assert.deepEqual(db.terms.filter((t) => t.kind === "exact").map((t) => t.term).sort(), ["database", "postgre"]);
  for (const term of db.terms.filter((t) => t.kind === "exact")) assert.ok(term.weight > 0 && term.weight <= 1);
  assert.equal(db.prior.factor, 1);
  // Sharing only filler ("should", "with", "the") is not a match at all, so it is not even a candidate.
  assert.equal(explained.explain.find((row) => row.id === "old-days"), undefined);
  // A generic word gets a row, with the reason it was not enough.
  put(dir, "uploads", "Every upload of a photo is kept in a separate project.");
  const weak = recall(dir, "which project uses postgres and typescript", { explain: true }).explain.find((row) => row.id === "uploads");
  assert.equal(weak.recalled, false);
  assert.match(weak.reason, /no subject word/);
  assert.equal(recall(dir, "postgres database").explain, undefined, "no explain unless asked");

  const text = await cli(dir, "recall", "should this project get a migration for the postgres database", "--explain");
  assert.match(text.out, /^recalled {2}db {2}\(project, decision\)/m);
  assert.match(text.out, /words: postgre 1, database 1/);
  assert.match(text.out, /^not recalled {2}uploads/m);
  const json = JSON.parse((await cli(dir, "recall", "postgres database", "--explain", "--json")).out);
  assert.equal(json.explain[0].id, "db");
  assert.equal(json.explain[0].store, "project");
  const none = await cli(dir, "recall", "zebra crossing", "--explain");
  assert.match(none.out, /No clear match\.\nNo memory shares a word of four or more letters with this request/);
});

test("key terms drop function words; the near-copy checks still compare whole notes", () => {
  assert.deepEqual(keyTerms("what should I do with this file from that folder"), ["file", "folder"]);
  assert.deepEqual(keyTerms("waarom worden deze facturen niet verstuurd"), ["facturen", "verstuurd"]);
  assert.ok(contentTerms("what should I do with this").includes("should"));
  assert.ok(isStopTerm("should") && isStopTerm("deze") && !isStopTerm("postgres"));
  assert.ok(isWeakTerm("file") && isWeakTerm("bestand") && !isWeakTerm("database"));
  // A note made of function words is still a note for the gate, as before.
  assert.equal(gateReason("This should work with that.", []), null);
  for (const word of [...STOP_WORDS, ...WEAK_WORDS]) assert.match(word, /^[a-z]{4,}$/, `${word} must be a lowercase word of four or more letters`);
  assert.equal(new Set(STOP_WORDS).size, STOP_WORDS.length, "no word twice in the stop list");
  assert.equal(STOP_WORDS.filter((w) => WEAK_WORDS.includes(w)).length, 0, "a word is a stop word or a weak word, not both");
});
