// Search as the command line and the agent tools give it: the BM25 ranking of store.mjs, then
//   - the use prior (prior.mjs): helpful memories up, stale and unconfirmed ones down, pins never lowered;
//   - the fuzzy fallback (fuzzy.mjs) when the words found nothing;
//   - per result the best-matching line when that is not the first line (snippet.mjs), the matched
//     words in it, and with explain every matched term and its weight;
//   - the verdict of verify.mjs: a memory the code or a newer memory disproved moves down, and every
//     result carries its check (verdict, trust score, the line that decided it);
//   - an offset for paging and a character budget.
// Everything is deterministic: the same store and query give the same answer.
import { searchEntries, summarizeEntry, todayIso } from "./store.mjs";
import { usePrior } from "./prior.mjs";
import { fuzzyRank } from "./fuzzy.mjs";
import { isFunctionTerm } from "./search.mjs";
import { blendMeaning } from "./meaning.mjs";
import { bestLine, fitBudget } from "./snippet.mjs";
import { VERIFY_FACTORS, shortCheck, verifier } from "./verify.mjs";

// At most this many matches are held against the code in one search; the ones after it keep their place.
export const MAX_VERIFIED = 100;

const round = (n) => Math.round(n * 100) / 100;

// How a word that is not one of the query's own came in, as explain names it.
const KIND = { synonym: "synonym", "close spelling": "close", "part of the word": "part", compound: "compound" };

// options: limit, offset, explain, maxChars, fuzzy (default true), plus the filters of store.mjs
// (kinds, sourceTypes, asOf, since, until, includeEnded); verify: false leaves the verdicts out
// (a search in the past, with asOf or includeEnded, never has them); cwd, moves and history go to
// verify.mjs. globalDir: also search the global store, as one list; every result then says which store
// it is from. A global memory is not held against this project's code: it is not about it.
// meaning: what meaningOf (meaning.mjs) found for this query; those memories join the ranking, and one
// that shares no word with the query is marked meaning: true.
// Returns { total, results, skipped, matched, more, omitted, fuzzy }:
//   matched  how many memories matched in all        more     true when results remain after this page
//   omitted  results left out by maxChars            fuzzy    null, or { corrections } when the fallback answered
export function rankedSearch(dir, query, options = {}) {
  const { limit = 10, offset = 0, explain = false, maxChars = null, fuzzy = true, today = todayIso() } = options;
  const checking = options.verify !== false && !options.asOf && !options.includeEnded;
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
  if (options.meaning?.near) ranked = blendMeaning(ranked, options.meaning.near, byId, query);
  const isGlobal = (id) => found.globalIds.has(id);
  const prior = usePrior(dir, { today });
  const widePrior = found.globalIds.size > 0 ? usePrior(options.globalDir, { today }) : null;
  const scored = ranked.map((hit) => {
    const use = (isGlobal(hit.id) ? widePrior : prior)(byId.get(hit.id));
    return { hit, use, score: hit.score * use.factor, check: null };
  });
  scored.sort((a, b) => b.score - a.score || a.hit.id.localeCompare(b.hit.id));
  // The best matches are held against the code and the other memories. A verdict never fails a
  // search: when it cannot be worked out the memory keeps its place and carries no check.
  if (checking && scored.length > 0) {
    let round = null;
    try {
      round = verifier(dir, { cwd: options.cwd, today, entries: found.entries, moves: options.moves !== false, history: options.history !== false });
    } catch {
      round = null;
    }
    for (const row of round ? scored.slice(0, MAX_VERIFIED) : []) {
      if (isGlobal(row.hit.id)) continue;
      try {
        row.check = round.verify(byId.get(row.hit.id));
      } catch {
        row.check = null;
      }
      // A pinned memory is never lowered: a person put it in front of every session on purpose.
      if (row.check && !row.use.pinned) row.score *= VERIFY_FACTORS[row.check.verdict];
    }
    scored.sort((a, b) => b.score - a.score || a.hit.id.localeCompare(b.hit.id));
  }
  // A pinned memory never ends up further down than the words alone put it, whatever the prior did
  // to the others. This is done on the whole order before a page is cut from it, so the pages are
  // consecutive slices of one list: paging with next_cursor gives every match exactly once.
  const wordPlace = new Map(ranked.map((hit, i) => [hit.id, i]));
  const order = [...scored];
  const lifted = scored
    .filter((row) => row.use.pinned)
    .map((row) => ({ row, at: wordPlace.get(row.hit.id) }))
    .sort((a, b) => a.at - b.at);
  for (const { row, at } of lifted) {
    const now = order.indexOf(row);
    if (now > at) {
      order.splice(now, 1);
      order.splice(at, 0, row);
    }
  }
  const end = offset + limit;
  const page = order.slice(offset, end).sort((a, b) => b.score - a.score || a.hit.id.localeCompare(b.hit.id));

  const rows = page.map(({ hit, use, score, check }) => {
    const entry = byId.get(hit.id);
    const line = bestLine(entry.body, new Map(hit.terms.map((t) => [t.term, t.weight * Math.max(t.rarity, 0.05)])));
    return {
      ...summarizeEntry(entry),
      ...(options.globalDir ? { store: isGlobal(hit.id) ? "global" : "project" } : {}),
      score: round(score),
      // The summary is the first line; the snippet is only sent when another line matches better
      // (or the first line is long and was cut around the match).
      ...(line.snippet !== summarizeEntry(entry).summary ? { snippet: line.snippet } : {}),
      snippet_terms: line.terms,
      // A guess: no word asked for, and no synonym of one, is in it.
      ...(hit.meaning !== undefined && hit.terms.length === 0 ? { meaning: true } : fallback || hit.terms.every((t) => (t.exact ? isFunctionTerm(t.term) : t.note === "close spelling")) ? { fuzzy: true } : {}),
      ...(check ? { check: shortCheck(check) } : {}),
      ...(explain
        ? {
          matched: fallback ? hit.terms.map((t) => `${t.term} (fuzzy)`) : hit.matched,
          source_type: entry.meta.source_type,
          terms: hit.terms.map((t) => ({ term: t.term, kind: fallback ? "fuzzy" : t.exact ? "exact" : KIND[t.note], weight: t.weight, rarity: round(t.rarity), score: round(t.score) })),
          word_score: round(hit.score),
          ...(hit.meaning === undefined ? {} : { meaning_share: round(hit.meaning) }),
          prior: { factor: use.factor, reasons: use.reasons },
          ...(check ? { verified: { factor: use.pinned ? 1 : VERIFY_FACTORS[check.verdict], trust_reasons: check.trust_reasons, evidence: check.evidence.slice(0, 5) } } : {}),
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
