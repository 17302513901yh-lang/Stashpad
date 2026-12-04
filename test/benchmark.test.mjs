import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { run } from "../src/cli.mjs";
import { detectFormat, loadCases, runBenchmark } from "../src/benchmark.mjs";

const fresh = () => mkdtempSync(join(tmpdir(), "stashpad-bench-test-"));

function harness() {
  const out = [];
  const err = [];
  return { io: { stdout: (s) => out.push(s), stderr: (s) => err.push(s), env: {}, cwd: process.cwd(), readStdin: async () => "" }, out, err };
}

// A tiny synthetic set in each format. Not real benchmark data: the wording is made up here.
const JSONL = [
  { id: "a", text: "The team deploys every Tuesday to production." },
  { id: "b", text: "The database is Postgres version sixteen." },
  { id: "c", text: "Lunch is at noon on Fridays." },
  { question: "which database version", gold: ["b"], type: "fact" },
  { question: "when do we deploy to production", gold: ["a"], type: "fact" },
  { question: "zebra crossing", gold: ["c"], type: "miss" },
  { question: "no evidence given", gold: [] },
].map((x) => JSON.stringify(x)).join("\n");

const LONGMEMEVAL = JSON.stringify([
  {
    question_id: "q1", question_type: "single-session-user", question: "Which city did I move to?",
    haystack_session_ids: ["s1", "s2", "s3"],
    haystack_sessions: [
      [{ role: "user", content: "I love hiking in the mountains." }, { role: "assistant", content: "Great hobby." }],
      [{ role: "user", content: "Last month I moved to the city of Utrecht." }, { role: "assistant", content: "Noted." }],
      [{ role: "user", content: "My cat is called Pixel." }],
    ],
    answer_session_ids: ["s2"],
  },
  {
    question_id: "q2_abs", question_type: "single-session-user", question: "What is my dog called?",
    haystack_session_ids: ["s1"], haystack_sessions: [[{ role: "user", content: "My cat is called Pixel." }]],
    answer_session_ids: [],
  },
]);

const LOCOMO = JSON.stringify([
  {
    sample_id: "conv-1",
    conversation: {
      speaker_a: "Ann", speaker_b: "Bo",
      session_1_date_time: "1:00 pm on 8 May, 2023",
      session_1: [
        { speaker: "Ann", dia_id: "D1:1", text: "I adopted a parrot last week." },
        { speaker: "Bo", dia_id: "D1:2", text: "I started pottery classes." },
      ],
      session_2_date_time: "2:00 pm on 9 May, 2023",
      session_2: [{ speaker: "Ann", dia_id: "D2:1", text: "The marathon is in October." }],
    },
    qa: [
      { question: "What did Ann adopt?", answer: "a parrot", evidence: ["D1:1"], category: 1 },
      { question: "When is the marathon and what classes did Bo start?", answer: "October; pottery", evidence: ["D2:1; D1:2"], category: 2 },
      { question: "Unanswerable", category: 5 },
    ],
  },
]);

function write(name, content) {
  const file = join(fresh(), name);
  writeFileSync(file, content);
  return file;
}

test("the jsonl benchmark gives recall@k and MRR, and says what it skipped", () => {
  const report = runBenchmark(write("tiny.jsonl", JSONL));
  assert.equal(report.benchmark, "jsonl");
  assert.equal(report.models, "none");
  assert.deepEqual(report.questions, { in_file: 4, scored: 3, skipped: { no_evidence: 1, empty_question: 0, evidence_not_in_haystack: 0, over_limit: 0 } });
  assert.equal(report.metrics.hit_at_1, 0.6667);
  assert.equal(report.metrics.mrr, 0.6667);
  assert.equal(report.by_type.fact.hit_at_1, 1);
  assert.equal(report.by_type.miss.hit_at_10, 0);
  assert.match(report.dataset.sha256, /^[0-9a-f]{64}$/);
});

test("the same file gives the same report twice (no clock, no randomness in it)", () => {
  const file = write("tiny.jsonl", JSONL);
  assert.deepEqual(runBenchmark(file), runBenchmark(file));
});

test("a LongMemEval file scores sessions and skips questions without evidence", () => {
  const file = write("lme.json", LONGMEMEVAL);
  assert.equal(detectFormat(file, LONGMEMEVAL), "longmemeval");
  const report = runBenchmark(file);
  assert.equal(report.benchmark, "longmemeval");
  assert.equal(report.questions.scored, 1);
  assert.equal(report.questions.skipped.no_evidence, 1);
  assert.equal(report.metrics.hit_at_1, 1);
  assert.equal(report.passage, "one chat session");
});

test("a LoCoMo file scores dialogue turns, also with several ids in one evidence string", () => {
  const file = write("locomo.json", LOCOMO);
  const cases = loadCases(LOCOMO, "locomo");
  assert.deepEqual(cases[1].gold, ["D2:1", "D1:2"]);
  const report = runBenchmark(file);
  assert.equal(report.benchmark, "locomo");
  assert.equal(report.questions.scored, 2);
  assert.equal(report.store.haystacks, 1, "one conversation is written once for all its questions");
  assert.equal(report.by_type["category-1"].hit_at_1, 1);
  assert.equal(report.by_type["category-2"].recall_at_10, 1, "both evidence turns are found");
});

test("a long passage is cut into parts, and a part with a secret is left out and counted", () => {
  const long = `${"filler words about nothing in particular. ".repeat(150)}The launch code word is marmalade.`;
  const content = [
    { id: "long", text: long },
    { id: "key", text: "The key is sk-abcdefghijklmnopqrstuvwxyz123456 for the service." },
    { question: "launch code word marmalade", gold: ["long"] },
  ].map((x) => JSON.stringify(x)).join("\n");
  const report = runBenchmark(write("long.jsonl", content));
  assert.ok(report.store.memories >= 2, "the long passage became several memories");
  assert.equal(report.store.passages_refused_parts, 1);
  assert.equal(report.metrics.hit_at_1, 1, "a hit on a part counts for its passage");
});

test("the temporary store is removed afterwards", () => {
  const root = fresh();
  runBenchmark(write("tiny.jsonl", JSONL), { tempRoot: root });
  assert.deepEqual(readdirSync(root), []);
});

test("CLI: eval --dataset prints JSON, checks --format and --limit, and a missing file is an error", async () => {
  const file = write("tiny.jsonl", JSONL);
  let h = harness();
  assert.equal(await run(["eval", "--dataset", file, "--json"], h.io), 0);
  const report = JSON.parse(h.out.join("\n"));
  assert.equal(report.questions.scored, 3);
  assert.ok(report.definitions.mrr);

  h = harness();
  assert.equal(await run(["eval", "--dataset", file, "--limit", "1"], h.io), 0);
  assert.match(h.out.join("\n"), /1 scored of 4/);
  assert.match(h.out.join("\n"), /no language model, no LLM judge/);

  h = harness();
  assert.equal(await run(["eval", "--dataset", file, "--format", "bogus"], h.io), 2);
  assert.match(h.err.join("\n"), /longmemeval, locomo, jsonl/);

  h = harness();
  assert.equal(await run(["eval", "--dataset", join(fresh(), "nope.json")], h.io), 1);
  assert.match(h.err.join("\n"), /dataset file not found/);

  h = harness();
  assert.equal(await run(["eval", "--dataset", write("odd.json", "[1,2]")], h.io), 1);
  assert.match(h.err.join("\n"), /cannot tell the dataset format/);
});
