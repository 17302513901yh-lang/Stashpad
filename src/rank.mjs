// Search as the command line and the agent tools give it: the BM25 ranking of store.mjs, then
//   - the use prior (prior.mjs): helpful memories up, stale and unconfirmed ones down, pins never lowered;
//   - the fuzzy fallback (fuzzy.mjs) when the words found nothing;
//   - per result the best-matching line when that is not the first line (snippet.mjs), the matched
//     words in it, and with explain every matched term and its weight;
//   - an offset for paging and a character budget.
// Everything is deterministic: the same store and query give the same answer.
import { searchEntries, summarizeEntry, todayIso } from "./store.mjs";
import { usePrior } from "./prior.mjs";
import { fuzzyRank } from "./fuzzy.mjs";
import { bestLine, fitBudget } from "./snippet.mjs";

const round = (n) => Math.round(n * 100) / 100;

// options: limit, offset, explain, maxChars, fuzzy (default true), plus the filters of store.mjs
// (kinds, sourceTypes, asOf, since, until, includeEnded).
// Returns { total, results, skipped, matched, more, omitted, fuzzy }:
//   matched  how many memories matched in all        more     true when results remain after this page
//   omitted  results left out by maxChars            fuzzy    null, or { corrections } when the fallback answered
export function rankedSearch(dir, query, options = {}) {
  const { limit = 10, offset = 0, explain = false, maxChars = null, fuzzy = true, today = todayIso() } = options;
  const found = searchEntries(dir, query, options);
  const byId = new Map(found.searched.map((entry) => [entry.id, entry]));
  let ranked = found.ranked;
  let fallback = null;
  if (ranked.length === 0 && fuzzy) {
    const guess = fuzzyRank(found.docs, query);
    if (guess.ranked.length > 0) {
      ranked = guess.ranked;
      fallback = { corrections: guess.corrections };
    }
  }
  const prior = usePrior(dir, { today });
  const scored = ranked.map((hit) => {
    const use = prior(byId.get(hit.id));
    return { hit, use, score: hit.score * use.factor };
  });
  scored.sort((a, b) => b.score - a.score || a.hit.id.localeCompare(b.hit.id));
  // A pinned memory the words put on this page stays on it, whatever the prior did to the others.
  const end = offset + limit;
  let page = scored.slice(offset, end);
  const byWords = new Set(ranked.slice(offset, end).map((hit) => hit.id));
  for (const lost of scored.slice(end).filter((row) => row.use.pinned && byWords.has(row.hit.id))) {
    const swap = page.findLastIndex((row) => !row.use.pinned);
    if (swap !== -1) page[swap] = lost;
  }
  page = page.sort((a, b) => b.score - a.score || a.hit.id.localeCompare(b.hit.id));

  const rows = page.map(({ hit, use, score }) => {
    const entry = byId.get(hit.id);
    const line = bestLine(entry.body, new Map(hit.terms.map((t) => [t.term, t.weight * Math.max(t.rarity, 0.05)])));
    return {
      ...summarizeEntry(entry),
      score: round(score),
      // The summary is the first line; the snippet is only sent when another line matches better
      // (or the first line is long and was cut around the match).
      ...(line.snippet !== summarizeEntry(entry).summary ? { snippet: line.snippet } : {}),
      snippet_terms: line.terms,
      ...(fallback ? { fuzzy: true } : {}),
      ...(explain
        ? {
          matched: fallback ? hit.terms.map((t) => `${t.term} (fuzzy)`) : hit.matched,
          source_type: entry.meta.source_type,
          terms: hit.terms.map((t) => ({ term: t.term, kind: fallback ? "fuzzy" : t.exact ? "exact" : "synonym", weight: t.weight, rarity: round(t.rarity), score: round(t.score) })),
          word_score: round(hit.score),
          prior: { factor: use.factor, reasons: use.reasons },
        }
        : {}),
    };
  });
  const fitted = fitBudget(rows, maxChars);
  return {
    total: found.searched.length,
    results: fitted.results,
    skipped: found.skipped,
    matched: scored.length,
    more: offset + fitted.results.length < scored.length,
    omitted: fitted.omitted,
    fuzzy: fallback,
  };
}
