// Scores the search on the fixed question set (search-set.mjs), per kind of question.
// Usage: node scripts/eval-search.mjs [dev|held|all] [--json] [--misses]
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { rankedSearch } from "../src/rank.mjs";
import { renderMemory } from "../src/store.mjs";
import { memoryMeta, scoreSet, searchSet } from "./search-set.mjs";

const half = process.argv.slice(2).find((a) => ["dev", "held", "all"].includes(a)) ?? "held";
const { memories, questions } = searchSet();
const asked = questions.filter((q) => half === "all" || q.half === half);
const dir = mkdtempSync(join(tmpdir(), "stashpad-set-"));
try {
  for (const { id, text } of memories) writeFileSync(join(dir, `${id}.md`), renderMemory(memoryMeta(id), text));
  const search = (query) => rankedSearch(dir, query, { limit: 10, verify: false }).results.map((r) => r.id);
  const scores = scoreSet(asked, search);
  if (process.argv.includes("--json")) console.log(JSON.stringify({ half, memories: memories.length, questions: asked.length, scores }, null, 2));
  else {
    console.log(`${memories.length} memories, ${asked.length} questions (${half})`);
    console.log("kind of question | questions | Hit@1 | Hit@5 | MRR");
    for (const [type, s] of Object.entries(scores)) console.log(type === "no answer" ? `${type} | ${s.questions} | no result for ${s.no_result}` : `${type} | ${s.questions} | ${s.hit_at_1} | ${s.hit_at_5} | ${s.mrr}`);
  }
  if (process.argv.includes("--misses")) for (const q of asked) {
    const ids = search(q.query);
    if (q.gold === null ? ids.length > 0 : !ids.slice(0, 5).includes(q.gold)) console.log(`${q.type} | ${q.query} | wanted ${q.gold ?? "nothing"} | got ${ids.slice(0, 3).join(", ") || "nothing"}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
