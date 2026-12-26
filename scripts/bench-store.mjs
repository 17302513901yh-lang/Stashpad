// Benchmark of a whole search over a store on disk, as the agent tools run it: read the files, rank,
// hold the best matches against the project, build the results. bench-search.mjs times the ranking alone.
//   first  the first search in a process (every file is read)
//   p50, p95  the searches after it in the same process (the MCP server, the review page)
//   cli    a new process per search (the command line, the hooks)
// Synthetic, seeded data in a temporary folder. Usage: node scripts/bench-store.mjs [sizes, default 100 1000 10000]
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { rankedSearch } from "../src/rank.mjs";
import { SETTLE_MS } from "../src/readcache.mjs";
import { renderMemory } from "../src/store.mjs";

const CLI = fileURLToPath(new URL("../bin/stashpad.mjs", import.meta.url));
const SEARCHES = 40;
const CLI_RUNS = 5;
const sizes = process.argv.slice(2).map(Number).filter((n) => Number.isInteger(n) && n > 0);

let state = 42;
const random = () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 2 ** 32;
};
const syllables = ["ba", "ce", "di", "fo", "gu", "ka", "le", "mi", "no", "pu", "ra", "se", "ti", "vo", "zu", "bra"];
const word = (i) => syllables[i % 16] + syllables[(i >> 4) % 16] + syllables[(i >> 8) % 16] + (i >> 12 ? "n" : "");
// Low numbers come up more often, like common words in real text.
const pick = () => word(Math.floor(6000 * random() ** 2));
const at = (sorted, share) => Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] * 10) / 10;
const time = (run) => {
  const start = performance.now();
  run();
  return performance.now() - start;
};

console.log(`Node ${process.version} on ${process.platform}/${process.arch}`);
console.log("memories | first ms | p50 ms | p95 ms | new process p50 ms | memory MB");
const rows = [];
for (const size of sizes.length ? sizes : [100, 1000, 10000]) {
  const root = mkdtempSync(join(tmpdir(), "stashpad-bench-"));
  try {
    const dir = join(root, "store");
    mkdirSync(dir);
    for (let i = 0; i < size; i += 1) {
      const id = `m-${i}`;
      const day = "2026-10-01";
      const meta = { id, kind: "fact", created_at: day, valid_from: day, valid_to: null, supersedes: null, superseded_by: null, source_type: "user", source_ref: "bench", trust: "user-stated", last_confirmed_at: day };
      writeFileSync(join(dir, `${id}.md`), renderMemory(meta, Array.from({ length: 35 }, pick).join(" ")));
    }
    await new Promise((done) => setTimeout(done, SETTLE_MS + 300)); // files written just now are not kept yet
    const query = () => `${pick()} ${pick()} ${pick()}`;
    const first = time(() => rankedSearch(dir, query()));
    const warm = Array.from({ length: SEARCHES }, () => time(() => rankedSearch(dir, query()))).sort((a, b) => a - b);
    const cold = Array.from({ length: CLI_RUNS }, () => time(() => spawnSync(process.execPath, [CLI, "search", query(), "--json", "--dir", dir]))).sort((a, b) => a - b);
    const row = { memories: size, firstMs: at([first], 0), p50Ms: at(warm, 0.5), p95Ms: at(warm, 0.95), newProcessP50Ms: at(cold, 0.5), rssMb: Math.round(process.memoryUsage().rss / 1e6) };
    rows.push(row);
    console.log(Object.values(row).join(" | "));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
console.log(`BENCH-STORE ${JSON.stringify({ node: process.version, platform: process.platform, rows })}`);
