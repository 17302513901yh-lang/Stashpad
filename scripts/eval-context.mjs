// How much of what a task needs is in the context, for how many characters? Asks the fixed question set
// (search-set.mjs) as tasks, at several budgets, against giving an agent every memory.
// Usage: node scripts/eval-context.mjs [dev|held|all]
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { taskContext } from "../src/context.mjs";
import { renderMemory } from "../src/store.mjs";
import { memoryMeta, searchSet } from "./search-set.mjs";

const half = process.argv.slice(2).find((a) => ["dev", "held", "all"].includes(a)) ?? "held";
const { memories, questions } = searchSet();
const dir = mkdtempSync(join(tmpdir(), "stashpad-context-"));
try {
  for (const { id, text } of memories) writeFileSync(join(dir, `${id}.md`), renderMemory(memoryMeta(id), text));
  const asked = questions.filter((q) => (half === "all" || q.half === half) && ["question", "typo", "compound", "other language", "no answer"].includes(q.type));
  const every = memories.reduce((sum, m) => sum + m.text.length, 0);
  console.log(`${memories.length} memories, ${every} characters in all; ${asked.length} tasks (${half})`);
  console.log("budget | kind of task | tasks | the memory needed is in it | characters given (mean)");
  for (const maxChars of [500, 1000, 3000]) {
    const sums = new Map();
    for (const q of asked) {
      const result = taskContext(dir, q.query, { files: [], maxChars, cwd: dir });
      const given = Object.values(result.sections).flat().map((row) => row.id);
      if (!sums.has(q.type)) sums.set(q.type, { n: 0, hit: 0, chars: 0 });
      const sum = sums.get(q.type);
      sum.n += 1;
      sum.chars += result.chars;
      if (q.gold === null ? given.length === 0 : given.includes(q.gold)) sum.hit += 1;
      if (result.chars > maxChars) throw new Error(`over budget: ${result.chars} of ${maxChars}`);
    }
    for (const [type, s] of sums) console.log(`${maxChars} | ${type}${type === "no answer" ? " (nothing given)" : ""} | ${s.n} | ${(s.hit / s.n).toFixed(3)} | ${Math.round(s.chars / s.n)}`);
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
