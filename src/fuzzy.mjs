// The fallback when word search finds nothing: the memories do not hold the words asked for, but
// they may hold words that look like them ("postgress", "authentification", "deploy" for
// "deployment"). No embeddings and no model:
//   1. typo: for each word asked for, the store's own words that are close: by edit distance or a
//      shared prefix (the close-words rule `stashpad misses` uses) or by shared letter trigrams;
//   2. learned expansions: words the store nearly always uses together with such a close word
//      (co-occurrence over the memories), at a low weight, so a memory on the same subject that
//      happens not to use the word still shows up, below the direct matches.
// Results are ranked with BM25 over those words and marked fuzzy, with what was asked and what was
// used, so nobody takes a guess for an exact match.
import { closeWords } from "./misses.mjs";
import { bm25Rank, isStopTerm, isWeakTerm, stem, tokenize } from "./search.mjs";

export const TYPO_WEIGHT = 0.6;
export const LEARNED_WEIGHT = 0.25;
export const MIN_TRIGRAM = 0.55;
const MAX_ASKED = 8;
const MAX_CLOSE = 2;
const MAX_LEARNED = 2;

function trigrams(word) {
  const padded = `  ${word} `;
  const out = new Set();
  for (let i = 0; i + 3 <= padded.length; i += 1) out.add(padded.slice(i, i + 3));
  return out;
}

// Dice overlap of letter trigrams, 0 to 1.
export function trigramSimilarity(a, b) {
  const x = trigrams(a);
  const y = trigrams(b);
  let shared = 0;
  for (const gram of x) if (y.has(gram)) shared += 1;
  return (2 * shared) / (x.size + y.size);
}

// The store's words close to one asked-for word, best first.
export function closeTerms(term, vocab, max = MAX_CLOSE) {
  const byEdit = closeWords(term, vocab, max);
  const byGrams = [...vocab]
    .filter((w) => w !== term && w.length >= 4)
    .map((w) => ({ w, s: trigramSimilarity(term, w) }))
    .filter(({ s }) => s >= MIN_TRIGRAM)
    .sort((a, b) => b.s - a.s || a.w.localeCompare(b.w))
    .slice(0, max)
    .map(({ w }) => w);
  return [...new Set([...byEdit, ...byGrams])].slice(0, max);
}

// docs: [{ id, text }] as the search read them. Returns { ranked, corrections } where ranked is a
// BM25 ranking over the close words and corrections lists { asked, used, via } per word used.
export function fuzzyRank(docs, query) {
  // The words asked for, by stem, with the word as it was typed (for the answer).
  const asked = new Map();
  for (const word of tokenize(String(query))) {
    const term = stem(word);
    if (term.length >= 4 && !isStopTerm(term) && !asked.has(term) && asked.size < MAX_ASKED) asked.set(term, word);
  }
  if (asked.size === 0 || docs.length === 0) return { ranked: [], corrections: [] };
  // Which memories hold which word, and the word as a memory writes it.
  const holders = new Map();
  const written = new Map();
  docs.forEach((doc, index) => {
    for (const word of tokenize(doc.text)) {
      const term = stem(word);
      if (term.length < 3) continue;
      if (!holders.has(term)) {
        holders.set(term, new Set());
        written.set(term, word);
      }
      holders.get(term).add(index);
    }
  });
  const vocab = new Set(holders.keys());
  const weights = new Map();
  const corrections = [];
  const direct = [];
  const use = (term, weight, from, via) => {
    if (weights.has(term)) return false;
    weights.set(term, weight);
    corrections.push({ asked: from, used: written.get(term), via });
    return true;
  };
  for (const [term, word] of asked) {
    if (vocab.has(term)) continue;
    for (const close of closeTerms(term, vocab)) if (use(close, TYPO_WEIGHT, word, "close spelling")) direct.push({ term: close, word });
  }
  // Learned expansions: words found in at least two memories with a close word, and in most of the
  // memories that hold it, without being everywhere.
  for (const { term, word } of direct) {
    const mine = holders.get(term);
    const learned = [];
    for (const [other, theirs] of holders) {
      if (other === term || weights.has(other) || other.length < 4 || isStopTerm(other) || isWeakTerm(other)) continue;
      if (theirs.size > Math.max(2, docs.length / 2)) continue;
      let together = 0;
      for (const index of mine) if (theirs.has(index)) together += 1;
      if (together >= 2 && together / mine.size >= 0.6) learned.push({ other, lift: together / theirs.size, together });
    }
    learned.sort((a, b) => b.lift - a.lift || b.together - a.together || a.other.localeCompare(b.other));
    for (const { other } of learned.slice(0, MAX_LEARNED)) use(other, LEARNED_WEIGHT, word, `used with ${written.get(term)}`);
  }
  if (weights.size === 0) return { ranked: [], corrections: [] };
  return { ranked: bm25Rank(docs, "", { termWeights: weights }), corrections };
}
