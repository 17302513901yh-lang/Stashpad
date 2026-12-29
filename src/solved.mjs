// Was this problem solved before? Takes an error as it comes out of a terminal and returns the solved
// problems (fixes.mjs) that look like it. Word search with fixed rules, no model. The error text is
// used for the search only: it is not logged and not kept.
import { parseFix } from "./fixes.mjs";
import { parseMemory } from "./memory-format.mjs";
import { rankedSearch } from "./rank.mjs";
import { isFunctionTerm, isWeakTerm, stem, tokenize } from "./search.mjs";
import { readMemory } from "./store.mjs";

// The end of an error output is what is looked at; the telling lines are usually there.
export const MAX_ERROR_CHARS = 20000;
const ERROR_LINE = /error|exception|fail|fatal|cannot|can't|unable|denied|refused|not found|undefined|panic|traceback|fout|mislukt|kapot|\bE[A-Z]{3,}\b/i;

// An error as a terminal shows it, without what differs every time: colours, times, addresses, line
// numbers, folders, and the lines of a stack trace.
export function cleanProblem(text) {
  const plain = String(text)
    .replace(/\u001b\[[0-9;]*[A-Za-z]/g, "")
    .replace(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?\b/g, " ")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, " ")
    .replace(/\b0x[0-9a-f]+\b/gi, " ")
    .replace(/(?:[A-Za-z]:)?(?:[\\/][^\s\\/:'"()<>]+)+[\\/]([^\s\\/:'"()<>]+)/g, "$1")
    .replace(/:\d+(?::\d+)?\b/g, " ");
  const lines = plain.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && !/^(?:at |File ")/.test(l));
  if (lines.length <= 3) return lines.join("\n");
  const telling = lines.filter((l) => ERROR_LINE.test(l));
  return (telling.length ? telling : lines).slice(0, 20).join("\n");
}

// How much of an earlier problem shows in this one: the share of its words, where a code (EBUSY,
// TS2345, ERR_MODULE_NOT_FOUND) counts for three.
const CODE_WEIGHT = 3;
const isCode = (word) => /^[A-Z][A-Z0-9_]{3,}$/.test(word) || /^(?=.*\d)(?=.*\p{L})[\p{L}\d]{4,}$/u.test(word);
function overlap(problem, matched) {
  const codes = new Set(problem.split(/[^\p{L}\p{N}_]+/u).filter(isCode).flatMap((word) => tokenize(word).map(stem)));
  let all = 0;
  let shared = 0;
  let words = 0;
  for (const term of new Set(tokenize(problem).map(stem))) {
    if (isFunctionTerm(term)) continue;
    const weight = codes.has(term) ? CODE_WEIGHT : isWeakTerm(term) ? 0.5 : 1;
    all += weight;
    if (!matched.has(term)) continue;
    shared += weight;
    words += weight >= 1 ? 1 : 0;
  }
  return { share: all === 0 ? 0 : shared / all, words, all };
}

export const MIN_OVERLAP = 0.4;

// Solved problems that look like this one, best first: [{ ...search result, match, solution }].
// match is the share of the earlier problem's words found in this one (0 to 1): a hint, not a proof
// that the cause is the same. The verdict of verify (check) goes with it, so an old fix for code that
// is gone says so. text may be a whole error output.
export function findSolved(dir, text, { limit = 3, ...options } = {}) {
  const asked = cleanProblem(text);
  if (asked === "") return { total: 0, results: [] };
  const found = rankedSearch(dir, asked, { ...options, limit: 50, explain: true, fuzzy: false, where: (entry) => parseFix(entry.body) !== null });
  const results = [];
  for (const row of found.results) {
    const solution = parseFix(parseMemory(readMemory(row.store === "global" ? options.globalDir : dir, row.id).text).body);
    if (solution === null) continue;
    const { share, words, all } = overlap(solution.problem, new Set(row.terms.map((t) => t.term)));
    if (share < MIN_OVERLAP || (words < 2 && all > 2)) continue;
    const { matched: _m, terms: _t, prior: _p, word_score: _w, source_type: _s, verified: _v, ...rest } = row;
    results.push({ ...rest, match: Math.round(share * 100) / 100, solution });
  }
  return { total: found.total, results: results.slice(0, limit) };
}
