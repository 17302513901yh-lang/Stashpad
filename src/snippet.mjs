// The line of a memory that best matches a search, and a character budget for a result list.
// A result used to show only the first line of the body; when the words asked for sit further down,
// that line said nothing about why the memory matched.
import { stem, tokenize } from "./search.mjs";

export const SNIPPET_CHARS = 240;
const WORD = /[\p{L}\p{N}+#]+/gu;

const stemsOf = (text) => tokenize(text).map(stem);

function clipAround(line, at, max) {
  if (line.length <= max) return line;
  const start = Math.max(0, Math.min(at - Math.floor(max / 3), line.length - max));
  const cut = line.slice(start, start + max).trim();
  return `${start > 0 ? "…" : ""}${cut}${start + max < line.length ? "…" : ""}`;
}

// weights: Map of stemmed term -> weight (what the ranking matched). Returns { snippet, terms, line }:
// the best line (cut to max characters around its first matched word), the matched terms in it and
// its 1-based line number in the body. Without any matching line: the first line, no terms.
export function bestLine(body, weights, max = SNIPPET_CHARS) {
  const lines = String(body).split("\n");
  let best = { score: 0, index: lines.findIndex((l) => l.trim() !== ""), terms: [] };
  if (best.index === -1) best.index = 0;
  lines.forEach((line, index) => {
    if (line.trim() === "") return;
    const seen = new Set(stemsOf(line).filter((term) => weights.has(term)));
    if (seen.size === 0) return;
    let score = 0;
    for (const term of seen) score += weights.get(term);
    if (score > best.score) best = { score, index, terms: [...seen] };
  });
  const line = (lines[best.index] ?? "").trim();
  let at = 0;
  if (best.terms.length > 0) {
    const wanted = new Set(best.terms);
    for (const match of line.matchAll(WORD)) {
      if (stemsOf(match[0]).some((term) => wanted.has(term))) {
        at = match.index;
        break;
      }
    }
  }
  return { snippet: clipAround(line, at, max), terms: best.terms.sort(), line: best.index + 1 };
}

const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`);

// Cuts a result list to at most maxChars characters of JSON. Whole results are dropped from the end
// first; the first result always stays, with its summary and snippet shortened when it alone is too
// long. Returns { results, omitted }.
export function fitBudget(results, maxChars) {
  if (!Number.isInteger(maxChars) || results.length === 0) return { results, omitted: 0 };
  const size = (rows) => JSON.stringify(rows).length;
  const kept = [...results];
  while (kept.length > 1 && size(kept) > maxChars) kept.pop();
  if (size(kept) > maxChars) {
    const only = { ...kept[0] };
    for (const field of ["summary", "snippet"]) {
      if (typeof only[field] !== "string") continue;
      const over = size([only]) - maxChars;
      if (over <= 0) break;
      only[field] = clip(only[field], Math.max(20, only[field].length - over));
    }
    // The line that explains a verdict (verify.mjs) is shortened last.
    const over = size([only]) - maxChars;
    if (over > 0 && typeof only.check?.why === "string") only.check = { ...only.check, why: clip(only.check.why, Math.max(20, only.check.why.length - over)) };
    kept[0] = only;
  }
  return { results: kept, omitted: results.length - kept.length };
}
