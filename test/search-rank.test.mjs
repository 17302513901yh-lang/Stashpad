import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { giveFeedback } from "../src/feedback.mjs";
import { closeTerms, fuzzyRank, trigramSimilarity } from "../src/fuzzy.mjs";
import { handleMessage } from "../src/mcp.mjs";
import { decodeCursor, encodeCursor } from "../src/paging.mjs";
import { pinMemory } from "../src/pins.mjs";
import { usePrior } from "../src/prior.mjs";
import { rankedSearch } from "../src/rank.mjs";
import { recall } from "../src/recall.mjs";
import { logShown } from "../src/shown.mjs";
import { bestLine, fitBudget } from "../src/snippet.mjs";
import { acceptPending, saveMemory, searchMemories } from "../src/store.mjs";

const fresh = () => join(mkdtempSync(join(tmpdir(), "stashpad-rank-")), "s");
const put = (dir, id, text, extra = {}) => saveMemory(dir, { id, kind: "fact", text, sourceType: "user", sourceRef: "t", ...extra });
const mcp = (dir, name, args) => handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { dir }).result;
const body = (result) => JSON.parse(result.content[0].text);

async function cli(dir, ...args) {
  const out = [];
  const err = [];
  const io = { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: dir, readStdin: async () => "" };
  const code = await run([...args, "--dir", dir], io);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

test("a result carries the line that matches, with the matched words, not the first line", async () => {
  const dir = fresh();
  put(dir, "db", "We use Postgres for the main database.\nMigrations live in db/migrate.\nBackups run nightly with pg_dump to the storage bucket.");
  const [row] = rankedSearch(dir, "nightly bucket").results;
  assert.equal(row.summary, "We use Postgres for the main database.");
  assert.equal(row.snippet, "Backups run nightly with pg_dump to the storage bucket.");
  assert.deepEqual(row.snippet_terms, ["bucket", "nightly"]);
  const viaMcp = body(mcp(dir, "stashpad_search", { query: "nightly bucket" })).results[0];
  assert.equal(viaMcp.snippet, row.snippet);
  const text = await cli(dir, "search", "nightly", "bucket");
  assert.match(text.out, /^ {6}line: Backups run nightly/m);
  const json = JSON.parse((await cli(dir, "search", "nightly", "bucket", "--json")).out);
  assert.equal(json[0].snippet, row.snippet);
  // A match in the first line, or only in the id, keeps the first line.
  const first = rankedSearch(dir, "postgres").results[0];
  assert.equal(first.snippet, undefined, "the summary is the matching line: it is not sent twice");
  assert.deepEqual(first.snippet_terms, ["postgre"]);
});

test("a long line is cut around the matched word", () => {
  const long = `${"padding ".repeat(60)}the kubernetes cluster ${"filler ".repeat(60)}`;
  const line = bestLine(`First line.\n${long}`, new Map([["kubernete", 1]]));
  assert.ok(line.snippet.length <= 242, `snippet was ${line.snippet.length} characters`);
  assert.match(line.snippet, /^….*kubernetes.*…$/);
  assert.equal(line.line, 2);
  assert.deepEqual(bestLine("One.\nTwo.", new Map([["zebra", 1]])), { snippet: "One.", terms: [], line: 1 });
});

test("max_chars drops whole results from the end and says how many, on the command line and over MCP", async () => {
  const dir = fresh();
  for (let i = 0; i < 8; i += 1) put(dir, `cache-${i}`, `The cache layer number${i} keeps cache entries for ${"a long while ".repeat(8)}`);
  const all = body(mcp(dir, "stashpad_search", { query: "cache" }));
  assert.equal(all.results.length, 8);
  assert.equal(all.omitted, undefined);
  const cut = body(mcp(dir, "stashpad_search", { query: "cache", max_chars: 900 }));
  assert.ok(cut.results.length >= 1 && cut.results.length < 8);
  assert.equal(cut.omitted, 8 - cut.results.length);
  assert.ok(JSON.stringify(cut.results).length <= 900);
  assert.ok(cut.next_cursor, "what was left out can be paged to");
  assert.deepEqual(cut.results.map((r) => r.id), all.results.slice(0, cut.results.length).map((r) => r.id), "the best results stay");
  const bad = mcp(dir, "stashpad_search", { query: "cache", max_chars: 5 });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /max_chars must be a whole number from 200 to 20000/);

  const viaCli = await cli(dir, "search", "cache", "--max-chars", "900", "--json");
  assert.ok(viaCli.out.length <= 900);
  assert.match((await cli(dir, "search", "cache", "--max-chars", "900")).out, /\d more left out to stay within 900 characters\./);
  const refused = await cli(dir, "search", "cache", "--max-chars", "12");
  assert.equal(refused.code, 2);
  assert.match(refused.err, /--max-chars must be a whole number from 200 to 100000/);
  // One result that is too long alone is shortened, never dropped.
  const one = fitBudget([{ id: "a", summary: "x".repeat(900), snippet: "y".repeat(240) }], 300);
  assert.equal(one.results.length, 1);
  assert.ok(JSON.stringify(one.results).length <= 300);
});

test("search pages with a cursor, and a cursor made for another request is refused", () => {
  const dir = fresh();
  for (let i = 0; i < 7; i += 1) put(dir, `note-${i}`, `Deploy step number${i} for the deploy pipeline.`);
  const first = body(mcp(dir, "stashpad_search", { query: "deploy", limit: 3 }));
  assert.equal(first.results.length, 3);
  assert.equal(first.matched, 7);
  const second = body(mcp(dir, "stashpad_search", { query: "deploy", limit: 3, cursor: first.next_cursor }));
  const third = body(mcp(dir, "stashpad_search", { query: "deploy", limit: 3, cursor: second.next_cursor }));
  assert.equal(third.results.length, 1);
  assert.equal(third.next_cursor, undefined);
  const seen = [...first.results, ...second.results, ...third.results].map((r) => r.id);
  assert.equal(new Set(seen).size, 7, "every result once");
  const other = mcp(dir, "stashpad_search", { query: "pipeline", limit: 3, cursor: first.next_cursor });
  assert.equal(other.isError, true);
  assert.match(other.content[0].text, /cursor belongs to a different request/);
  assert.match(mcp(dir, "stashpad_search", { query: "deploy", cursor: "not-a-cursor" }).content[0].text, /cursor is not valid/);
  assert.equal(decodeCursor(encodeCursor(40, { a: 1 }), { a: 1 }), 40);
  assert.equal(decodeCursor(undefined, {}), 0);
  assert.throws(() => decodeCursor(encodeCursor(-1, {}), {}), /cursor is not valid/);
});

test("use moves the ranking a little: helpful up, stale down, and --explain says why", async () => {
  const dir = fresh();
  put(dir, "cache-a", "The cache is flushed on deploy.");
  put(dir, "cache-b", "The cache is flushed on deploy.");
  assert.deepEqual(rankedSearch(dir, "cache flushed").results.map((r) => r.id), ["cache-a", "cache-b"], "equal words: by id");
  giveFeedback(dir, "cache-b", { signal: "helpful", by: "agent" });
  const lifted = rankedSearch(dir, "cache flushed", { explain: true }).results;
  assert.deepEqual(lifted.map((r) => r.id), ["cache-b", "cache-a"]);
  assert.equal(lifted[0].prior.factor, 1.1);
  assert.match(lifted[0].prior.reasons[0], /marked helpful 1x/);
  assert.ok(lifted[0].score > lifted[0].word_score);
  assert.equal(lifted[1].prior.factor, 1);

  giveFeedback(dir, "cache-b", { signal: "stale", by: "agent" });
  const lowered = rankedSearch(dir, "cache flushed", { explain: true }).results;
  assert.deepEqual(lowered.map((r) => r.id), ["cache-a", "cache-b"], "a later stale takes the praise back");
  assert.equal(lowered[1].prior.factor, 0.8);

  // Opened by id counts a little; shown in a list does not.
  logShown(dir, { event: "mcp get", ids: ["cache-a"] });
  logShown(dir, { event: "mcp search", ids: ["cache-b"] });
  assert.equal(usePrior(dir)({ id: "cache-a", meta: { source_type: "user", last_confirmed_at: "2026-01-01" } }).factor, 1.02);

  const text = await cli(dir, "search", "cache", "flushed", "--explain");
  assert.match(text.out, /weights: cache [\d.]+ \(rarity [\d.]+\), flushed|weights: .*flush/);
  assert.match(text.out, /x use 0\.8 \(marked stale: x0\.8\)/);
  const viaMcp = body(mcp(dir, "stashpad_search", { query: "cache flushed", explain: true })).results;
  assert.equal(viaMcp[1].prior.factor, 0.8);
  assert.ok(viaMcp[0].terms.every((t) => typeof t.rarity === "number" && typeof t.score === "number"));
  assert.equal(body(mcp(dir, "stashpad_search", { query: "cache flushed" })).results[0].prior, undefined, "only when asked");
});

test("an agent memory nobody confirmed fades; a person's own memory does not", () => {
  const dir = fresh();
  put(dir, "mine", "The staging server restarts every night.");
  saveMemory(dir, { id: "agents", kind: "fact", text: "A cron job restarts the staging server at midnight.", sourceType: "agent", sourceRef: "t" });
  acceptPending(dir, "agents");
  const now = rankedSearch(dir, "staging server", { explain: true }).results;
  assert.deepEqual(now.map((r) => r.prior.factor), [1, 1]);
  const later = rankedSearch(dir, "staging server", { explain: true, today: "2029-01-01" }).results;
  assert.deepEqual(later.map((r) => r.id), ["mine", "agents"]);
  assert.equal(later[1].prior.factor, 0.85);
  assert.match(later[1].prior.reasons[0], /not confirmed for \d+ days/);
});

test("a pinned memory is never lowered and never pushed off the page", () => {
  const dir = fresh();
  put(dir, "rule", "Deploy only after the checks pass.");
  put(dir, "other", "Deploy only after the checks pass.");
  put(dir, "third", "Deploy only after the checks pass.");
  pinMemory(dir, "rule");
  giveFeedback(dir, "rule", { signal: "stale", by: "agent" });
  const rule = rankedSearch(dir, "deploy checks", { explain: true }).results.find((r) => r.id === "rule");
  assert.equal(rule.prior.factor, 1);
  assert.ok(rule.prior.reasons.includes("pinned: never lowered"));
  // Words alone put "rule" in the top two (other, rule); praise for "third" must not push it out.
  giveFeedback(dir, "third", { signal: "helpful", by: "agent" });
  giveFeedback(dir, "other", { signal: "helpful", by: "agent" });
  const top = rankedSearch(dir, "deploy checks", { limit: 2 }).results.map((r) => r.id);
  assert.ok(top.includes("rule"), `the pinned memory was hidden: ${top.join(", ")}`);
});

test("when the words find nothing, close words are used and the answer is marked fuzzy", async () => {
  const dir = fresh();
  put(dir, "db", "We use Postgres for the main database.");
  put(dir, "auth", "Authentication uses OIDC tokens from the identity provider.");
  put(dir, "ci", "The pipeline runs the linter before the tests.");
  assert.deepEqual(searchMemories(dir, "postgress").results, [], "plain word search has nothing");
  const typo = rankedSearch(dir, "postgress");
  assert.deepEqual(typo.results.map((r) => r.id), ["db"]);
  assert.equal(typo.results[0].fuzzy, true);
  assert.equal(typo.fuzzy.corrections[0].asked, "postgress");
  assert.equal(typo.fuzzy.corrections[0].via, "close spelling");
  assert.deepEqual(rankedSearch(dir, "authentification").results.map((r) => r.id), ["auth"], "trigrams reach past two edits");
  assert.deepEqual(rankedSearch(dir, "zebra crossing").results, [], "nothing close: still nothing");
  assert.deepEqual(rankedSearch(dir, "postgress", { fuzzy: false }).results, []);
  assert.equal(rankedSearch(dir, "postgres").fuzzy, null, "an exact match is never fuzzy");
  assert.equal(rankedSearch(dir, "postgres").results[0].fuzzy, undefined);
  assert.deepEqual(recall(dir, "postgress").hits, [], "recall never guesses");

  const viaMcp = body(mcp(dir, "stashpad_search", { query: "postgress", explain: true }));
  assert.equal(viaMcp.results[0].fuzzy, true);
  assert.match(viaMcp.fuzzy.note, /close words/);
  assert.equal(viaMcp.results[0].terms[0].kind, "fuzzy");
  const text = await cli(dir, "search", "postgress");
  assert.match(text.out, /^No memory holds these words\. Close matches \(fuzzy\), using: postgres for postgress/);
  assert.match(text.out, /db {2}fact/);
  assert.equal(JSON.parse((await cli(dir, "search", "postgress", "--json")).out)[0].fuzzy, true);
  // The miss is still logged: the words asked for are not in the store.
  assert.ok(existsSync(join(dir, "misses.jsonl")));
  assert.match(readFileSync(join(dir, "misses.jsonl"), "utf8"), /postgress/);
});

test("learned expansions: words the store uses together with the close word, at a low weight", () => {
  const docs = [
    { id: "a", text: "kubernetes cluster runs the ingress controller" },
    { id: "b", text: "kubernetes cluster upgrade happens in march" },
    { id: "c", text: "the cluster autoscaler adds nodes" },
    { id: "d", text: "invoices are sent at night" },
    { id: "e", text: "the linter runs first" },
    { id: "f", text: "tabs for indentation" },
  ];
  const found = fuzzyRank(docs, "kubernets");
  assert.deepEqual(found.corrections[0], { asked: "kubernets", used: "kubernetes", via: "close spelling" });
  const learned = found.corrections.find((c) => c.used === "cluster");
  assert.equal(learned.via, "used with kubernetes");
  assert.deepEqual(found.ranked.map((r) => r.id), ["a", "b", "c"], "direct matches first, the learned one after");
  assert.ok(found.ranked[2].score < found.ranked[1].score / 2);
  assert.deepEqual(fuzzyRank(docs, "the and with"), { ranked: [], corrections: [] }, "function words are not corrected");
  assert.ok(trigramSimilarity("authentification", "authentication") >= 0.55);
  assert.ok(trigramSimilarity("file", "filter") < 0.55);
  assert.deepEqual(closeTerms("databse", new Set(["database", "dataset", "zebra"])), ["database"], "two changes in a short word make another word");
  assert.deepEqual(closeTerms("databsae", new Set(["database"])), ["database"], "two swapped letters are one mistake");
  assert.deepEqual(closeTerms("boots", new Set(["about", "books"])), ["books"]);
  assert.deepEqual(closeTerms("port4000", new Set(["port4001"])), [], "a word with a number is a name, not a typo");
});
