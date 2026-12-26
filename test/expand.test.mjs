import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { typos } from "../src/expand.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { rankedSearch } from "../src/rank.mjs";
import { recall } from "../src/recall.mjs";
import { bm25Rank } from "../src/search.mjs";
import { renderMemory, saveMemory } from "../src/store.mjs";
import { memoryMeta, scoreSet, searchSet } from "../scripts/search-set.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-expand-")), "s");
const put = (dir, id, text) => saveMemory(dir, { id, kind: "fact", text, sourceType: "user", sourceRef: "t" });
const ids = (dir, words, options = {}) => rankedSearch(dir, words, options).results.map((r) => r.id);

test("function words count for little, and sharing only those is not a match", () => {
  const docs = [
    { id: "talk", text: "what is it that we do and how is it that they do what they do with the old one" },
    { id: "timeout", text: "The review page stops waiting after 30 seconds: its timeout." },
  ];
  assert.deepEqual(bm25Rank(docs, "what is the timeout").map((r) => r.id), ["timeout"]);
  assert.deepEqual(bm25Rank(docs, "what is the weather").map((r) => r.id), []);
  assert.deepEqual(bm25Rank(docs, "what is it").map((r) => r.id), ["talk", "timeout"].filter((id) => id === "talk"), "only function words: ranked on them");
  assert.deepEqual(bm25Rank(docs, "wat is de timeout van het scherm").map((r) => r.id), ["timeout"]);
});

test("words side by side in the question and in the memory come first", () => {
  const docs = [
    { id: "apart", text: "The page has a list. Later a person does the review of it." },
    { id: "side", text: "The list is on the review page. Later a person looks at it." },
  ];
  assert.deepEqual(bm25Rank(docs, "review page").map((r) => r.id), ["side", "apart"]);
});

test("one mistyped word next to good ones finds the memory, and a guess is marked as one", () => {
  const dir = fresh();
  put(dir, "db-backup", "The Postgres backup runs every night.");
  put(dir, "web-backup", "The website backup runs every week.");
  put(dir, "port", "The gateway listens on port4001.");
  assert.equal(ids(dir, "postgers backup")[0], "db-backup");
  assert.equal(ids(dir, "wbesite backup")[0], "web-backup");
  const rows = rankedSearch(dir, "gateway postgers", { explain: true }).results;
  const guess = rows.find((r) => r.id === "db-backup");
  assert.equal(guess.fuzzy, true, "nothing asked for is in it, only a close word");
  assert.equal(guess.terms[0].kind, "close");
  assert.equal(rows.find((r) => r.id === "port").fuzzy, undefined);
  // Numbers and names with numbers are never corrected.
  assert.deepEqual(ids(dir, "gateway port4002"), ["port"]);
  assert.ok(rankedSearch(dir, "gateway port4002", { explain: true }).results[0].terms.every((t) => t.term === "gateway"));
  // Recall still never acts on a guess.
  assert.deepEqual(recall(dir, "postgers").hits, []);
});

test("typing mistakes: swapped neighbours are one, and far words are cut off", () => {
  assert.equal(typos("databsae", "database"), 1);
  assert.equal(typos("databse", "database"), 1);
  assert.equal(typos("boots", "about"), 3);
  assert.equal(typos("same", "same"), 0);
  assert.equal(typos("", "abc"), 3);
});

test("a word written as one is found by its parts, and the parts by the whole", () => {
  const dir = fresh();
  put(dir, "export", "De factuurexport draait op poort 4811.");
  put(dir, "rules", "Het wachtwoordbeleid vraagt twaalf tekens.");
  put(dir, "beleid", "Het beleid staat in de map docs.");
  put(dir, "book", "Every paragraph is numbered.");
  put(dir, "graph", "The graph of links is drawn on the page.");
  assert.equal(ids(dir, "factuur export")[0], "export");
  assert.equal(ids(dir, "invoice export")[0], "export", "through the translation");
  assert.equal(ids(dir, "beleid wachtwoord")[0], "beleid");
  assert.ok(ids(dir, "beleid twaalf").includes("rules"));
  assert.deepEqual(ids(dir, "graph links"), ["graph"], "\"para\" is not a word here, so paragraph is not a compound of graph");
});

test("common software words are found across Dutch and English, an exact word first", () => {
  const dir = fresh();
  put(dir, "nl", "Al het verkeer gebruikt versleuteling.");
  put(dir, "en", "All traffic between the workers uses encryption.");
  assert.deepEqual(ids(dir, "encryption"), ["en", "nl"]);
  assert.deepEqual(ids(dir, "versleuteling"), ["nl", "en"]);
});

test("explain names every kind of match over MCP", () => {
  const dir = fresh();
  put(dir, "nightly", "De factuurexport draait elke nacht.");
  const reply = handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "stashpad_search", arguments: { query: "factuur export", explain: true } } }, { dir }).result;
  assert.equal(JSON.parse(reply.content[0].text).results[0].terms[0].kind, "compound");
});

// The fixed question set (npm run eval:search). The floors sit a little under what was measured, so a
// change that makes one kind of question worse is seen here.
test("the fixed question set keeps its scores", () => {
  const { memories, questions } = searchSet();
  assert.equal(memories.length, 300);
  assert.ok(questions.length >= 1000);
  const dir = fresh();
  mkdirSync(dir, { recursive: true });
  for (const { id, text } of memories) writeFileSync(join(dir, `${id}.md`), renderMemory(memoryMeta(id), text));
  const some = questions.filter((q) => q.half === "held");
  const scores = scoreSet(some, (query) => ids(dir, query, { verify: false }));
  const floor = (type, value) => assert.ok(scores[type].hit_at_5 >= value, `${type}: Hit@5 ${scores[type].hit_at_5}, at least ${value} expected`);
  floor("words", 0.98);
  floor("question", 0.98);
  floor("typo", 0.95);
  floor("compound", 0.7);
  floor("other language", 0.35);
  assert.ok(scores["no answer"].no_result >= 0.9, `answers questions it cannot answer: ${scores["no answer"].no_result}`);
});
