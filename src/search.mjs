// Pure JavaScript BM25 ranking. Dependency-free, computed on each search (no index on disk).
import { SHORT_STOP_WORDS, STOP_WORDS, WEAK_WORDS } from "./stopwords.mjs";
const K1 = 1.2;
// How much a long memory is held back for its length. Lower than the usual 0.75: memories are short,
// and one that says more is not less about its subject.
const B = 0.4;
// What a function word ("what", "is", "the", "welke") of the query counts for next to a subject word.
export const FUNCTION_WEIGHT = 0.3;
// Two words that stand next to each other in the query and in a memory add this share of the less
// rare one's IDF. Looked at for the best NEAR_TOP matches only.
const NEAR_BONUS = 0.5;
const NEAR_TOP = 100;
const NEAR_GAP = 2;

// Lowercase words of two or more letters or digits. Unicode aware, so Dutch works too.
// Chinese, Japanese and Korean are written without spaces, so a whole sentence would be one "word".
// Runs of those scripts are split into overlapping pairs of characters (bigrams), the usual way
// search engines handle them without a dictionary.
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

// A language name written with a symbol: letters directly followed by + or #.
const NAMED = /^\p{L}+[+#]+$/u;
const SYMBOLS = /[+#]+/gu;
// A single capital letter standing alone names a language or tool (R, C, K).
const STANDALONE = /^(?![AI]$)\p{Lu}$/u;

// Only basic Latin characters: nothing to fold.
const PLAIN = /^[\x00-\x7f]*$/;
const SIMPLE = /^[a-z0-9]+$/;

export function tokenize(text) {
  const tokens = [];
  const folded = PLAIN.test(text) ? text : text.normalize("NFD").replace(/(\p{Script=Latin})\p{M}+/gu, "$1").normalize("NFC");
  for (const chunk of folded.split(/[^\p{L}\p{N}+#]+/u)) {
    if (chunk === "") continue;
    // Most words: small letters and digits only, so none of the rules below apply.
    if (SIMPLE.test(chunk)) {
      if (chunk.length >= 2) tokens.push(chunk);
      continue;
    }
    let raws;
    if (chunk.includes("+") || chunk.includes("#")) {
      // Keep C++, C# and F# whole: the split above drops the symbol and would leave a
      // one-letter word. A symbol that is not glued to a word ("a + b") still separates.
      if (NAMED.test(chunk)) {
        tokens.push(chunk.toLowerCase());
        continue;
      }
      raws = chunk.replace(SYMBOLS, " ").split(" ");
    } else {
      raws = [chunk];
    }
    for (const raw of raws) {
      if (raw === "") continue;
      // Split an identifier at camel boundaries BEFORE lowercasing and keep the
      // whole identifier too, so "user profile" and getUserProfile both find it.
      // Only pieces with a lower-to-upper boundary are split: applying the
      // acronym rule to title-case words would turn "SQLite" into sq + lite.
      const parts = /(?<=\p{Ll})(?=\p{Lu})/u.test(raw)
        ? raw.replace(/(?<=\p{Ll})(?=\p{Lu})/gu, " ")
             .replace(/(?<=\p{Lu})(?=\p{Lu}\p{Ll})/gu, " ").split(" ").filter(Boolean)
        : [raw];
      const whole = raw.toLowerCase();
      if (parts.length > 1 && whole.length >= 2) tokens.push(whole);
      for (const part of parts) {
        const piece = part.toLowerCase();
        if (piece === "") continue;
        if (!CJK.test(piece)) {
          if (piece.length >= 2) tokens.push(piece);
          // A single capital letter standing alone is a name such as R; lowercase
          // "a" and "i" are ordinary words, so STANDALONE leaves them out.
          else if (raw.length === 1 && STANDALONE.test(raw)) tokens.push(piece);
          continue;
        }
        CJK.lastIndex = 0;
        const rest = piece.replace(CJK, " ").split(" ").filter((w) => w.length >= 2);
        tokens.push(...rest);
        for (const run of piece.match(CJK)) {
          const chars = [...run];
          if (chars.length === 1) tokens.push(run);
          for (let i = 0; i + 1 < chars.length; i += 1) tokens.push(chars[i] + chars[i + 1]);
        }
        CJK.lastIndex = 0;
      }
    }
  }
  return tokens;
}

// Light folding, so "tools" finds "tool", "testing" finds "test" and "deployed" finds "deploy".
// It is deliberately small: it is not a full stemmer, and it is applied to both query and text.
// A verb ending folds only when the base left behind still looks like a word: it must carry
// a vowel (so "thing", "string" and "sing" keep themselves), a doubled consonant is undone
// only for the letters doubling takes in real verbs (so "falling" stays "fall", not "fal"),
// and a trailing "e" the ending swallowed comes back for a short base ("making" ->
// "make", "used" -> "use"), for one ending in "re" ("agreed" -> "agree"), or for a
// four-letter base with a single vowel ending in one consonant ("staging" -> "stage",
// "writing" -> "write", "closing" -> "close"). Without that last case the fold leaves
// behind a different real word ("stag"), which then false-hits on that word. Forms the
// rules cannot reach ("dancing"/"dance", "tried"/"try") stay misses rather than false hits.
const VOWEL = /[aeiou]/;
const DOUBLE_UNDO = new Set(["b", "d", "g", "m", "n", "p", "r", "t"]);

function foldVerbEnding(token, ending) {
  const base = token.slice(0, -ending.length);
  if (!VOWEL.test(base)) return token;
  const last = base.at(-1);
  const doubled = base.length >= 2 && base.at(-2) === last;
  if (doubled && DOUBLE_UNDO.has(last) && base.length >= 4) return base.slice(0, -1);
  if (ending === "ed" && base.endsWith("ce")) return token;
  if (ending === "ed" && base.endsWith("re") && base.length >= 4) return `${base}e`;
  // Four letters, one vowel, one final consonant: the ending swallowed the "e"
  // ("stag" -> "stage"). A base with two vowels ("head") or a consonant cluster
  // at the end ("warn", "sing", "rang") keeps itself.
  if (
    base.length === 4 &&
    /[aeiou][^aeiou]$/.test(base) &&
    (base.match(/[aeiou]/g) ?? []).length === 1
  ) {
    return `${base}e`;
  }
  if (base.length >= 4) return base;
  if (doubled) return token;
  if (base.length === 3 && (last === "x" || last === "z")) return base;
  if (base.length === 3 && !VOWEL.test(last) && last !== "s") return `${base}e`;
  if (base.length === 2 && !VOWEL.test(last)) return `${base}e`;
  return token;
}

export function stem(token) {
  if (token.length > 4 && token.endsWith("ies")) return `${token.slice(0, -3)}y`;
  // Drop the plural first, then fold a verb ending on what is left, so the
  // singular and the plural of an -ing/-ed word meet ("warnings" -> "warning" ->
  // "warn"). Folding first would leave "warnings" at "warning" while "warning"
  // folds to "warn". The plural rules run here and the verb fold below, never
  // the other way round.
  let base = token;
  if (token.length >= 4 && token.endsWith("sses")) base = token.slice(0, -2);
  else if (token.length >= 4 && token.endsWith("shes")) base = token.slice(0, -2);
  // "-ches": "watches" -> "watch", but "caches" -> "cache". Strip "es" when the
  // "ch" follows a consonant, or two vowels ("reaches", "coaches", "touches");
  // after a single vowel the "e" belongs to the word ("caches", "niches").
  else if (token.length >= 4 && token.endsWith("ches")) {
    const vowelBeforeCh = VOWEL.test(token.at(-5) ?? "");
    const twoVowels = vowelBeforeCh && VOWEL.test(token.at(-6) ?? "");
    base = vowelBeforeCh && !twoVowels ? token.slice(0, -1) : token.slice(0, -2);
  }
  // "-xes": "boxes" -> "box", but "axes" -> "axe". Strip "es" only when a word of
  // three or more letters is left behind.
  else if (token.length >= 4 && token.endsWith("xes")) {
    base = token.length - 2 >= 3 ? token.slice(0, -2) : token.slice(0, -1);
  }
  // A single "s" is the plain plural ("horses" -> "horse"); "ss" words keep
  // themselves ("class", "pass").
  else if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    base = token.slice(0, -1);
  }
  if (base.length > 4 && base.endsWith("ing")) return foldVerbEnding(base, "ing");
  if (base.length > 3 && base.endsWith("ed")) return foldVerbEnding(base, "ed");
  return base;
}

// The stem of a word never changes, and a store uses the same words over and over.
const stems = new Map();
const MAX_STEMS = 50000;
function stemOf(token) {
  let known = stems.get(token);
  if (known === undefined) {
    if (stems.size >= MAX_STEMS) stems.clear();
    known = stem(token);
    stems.set(token, known);
  }
  return known;
}

function termsOf(text) {
  return tokenize(text).map(stemOf);
}

// The words of one document: { length, counts: Map<term, times> }. A document can name a source (the
// memory it was made from, always with the same text); its words are then kept as long as that object is.
const kept = new WeakMap();
export function docTerms(doc) {
  const known = doc.source ? kept.get(doc.source) : undefined;
  if (known) return known;
  const terms = termsOf(doc.text);
  const counts = new Map();
  for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
  const out = { length: terms.length, counts };
  if (doc.source) kept.set(doc.source, out);
  return out;
}

// The stop and weak lists, in the stemmed form the terms have ("things" and "thing" are one entry).
const stemmedSet = (words) => new Set(words.flatMap((word) => [word, stem(word)]));
const STOP = stemmedSet(STOP_WORDS);
const WEAK = stemmedSet(WEAK_WORDS);
const FUNCTION = new Set([...STOP, ...stemmedSet(SHORT_STOP_WORDS)]);
export const isStopTerm = (term) => STOP.has(term);
// Function words of any length: they count for little in a ranking and never carry a match alone.
export const isFunctionTerm = (term) => FUNCTION.has(term);
export const isWeakTerm = (term) => WEAK.has(term);

// Meaningful words for comparing two memories, or a request and a memory: stemmed, at least four
// letters long, and not a function word ("what", "should", "with", "deze"): sharing grammar is not
// sharing a subject.
export function keyTerms(text) {
  return termsOf(text).filter((term) => term.length >= 4 && !STOP.has(term));
}

// Every word of four or more letters, function words included. The near-copy checks (the gate,
// duplicates, conflicts) compare whole notes with it, so their thresholds keep their meaning.
export function contentTerms(text) {
  return termsOf(text).filter((term) => term.length >= 4);
}

// docs: [{ id, text }]. Returns [{ id, score }] for documents that match at least one term,
// best match first. Ties are ordered by id so results are stable.
// Function words of the query count for FUNCTION_WEIGHT, and a document that shares nothing else with
// the query is not a match. A query of function words only is ranked on them as it is.
// Options: synonyms (Map term -> Set of terms) and synonymWeight. A synonym counts at that weight;
// translations is the same for the words of another language.
// expand(terms, inDocs) may return more words to look for: Map term -> { weight, note } (expand.mjs);
// inDocs(term) says in how many documents a term is.
// termWeights (Map stemmed term -> weight) replaces the query's own terms: the fuzzy fallback ranks
// with the store's words it found close to the ones asked for.
// Each result also carries terms: per matched term its weight, its rarity (IDF as a share of the IDF
// of a word only one memory has, 0 to 1) and its part of the score.
export function bm25Rank(docs, query, { synonyms = null, synonymWeight = 0.5, translations = null, translationWeight = 0.9, termWeights = null, expand = null } = {}) {
  const queryTerms = termWeights ? [] : [...new Set(termsOf(query))];
  if (queryTerms.length === 0 && !(termWeights?.size > 0)) return [];
  const subjects = queryTerms.filter((term) => !isFunctionTerm(term));
  const own = (term) => (subjects.length > 0 && isFunctionTerm(term) ? FUNCTION_WEIGHT : 1);
  // term -> { weight, exact, note }
  const wanted = new Map();
  if (termWeights) for (const [term, weight] of termWeights) wanted.set(term, { weight, exact: weight === 1, note: "synonym" });
  for (const term of queryTerms) wanted.set(term, { weight: own(term), exact: true });
  for (const [groups, weight] of [[translations, translationWeight], [synonyms, synonymWeight]]) {
    if (groups === null || termWeights) continue;
    for (const term of queryTerms) {
      for (const other of groups.get(term) ?? []) {
        if (!wanted.has(other)) wanted.set(other, { weight, exact: false, note: "synonym" });
      }
    }
  }

  const tokenized = docs.map(docTerms);
  const count = docs.length;
  const totalLength = tokenized.reduce((sum, doc) => sum + doc.length, 0);
  const avgLength = count > 0 && totalLength > 0 ? totalLength / count : 1;

  const documentFrequency = new Map();
  const inDocs = (term) => {
    if (!documentFrequency.has(term)) {
      let df = 0;
      for (const doc of tokenized) if (doc.counts.has(term)) df += 1;
      documentFrequency.set(term, df);
    }
    return documentFrequency.get(term);
  };
  if (expand !== null && !termWeights) {
    for (const [term, more] of expand(subjects, inDocs)) if (!wanted.has(term)) wanted.set(term, { ...more, exact: false });
  }

  const idfOf = (term) => Math.log(1 + (count - inDocs(term) + 0.5) / (inDocs(term) + 0.5));
  const looked = [...wanted].filter(([term]) => inDocs(term) > 0).map(([term, how]) => ({ term, ...how, idf: idfOf(term), subject: subjects.length === 0 || !how.exact || !isFunctionTerm(term) }));
  const rareIdf = Math.log(1 + (count - 1 + 0.5) / 1.5);
  const results = [];
  docs.forEach((doc, index) => {
    const { length, counts } = tokenized[index];
    let score = 0;
    let subject = false;
    const terms = [];
    for (const { term, weight, exact, note, idf, subject: carries } of looked) {
      const frequency = counts.get(term) ?? 0;
      if (frequency === 0) continue;
      if (carries) subject = true;
      const lengthNorm = 1 - B + (B * length) / avgLength;
      const part = (weight * idf * frequency * (K1 + 1)) / (frequency + K1 * lengthNorm);
      score += part;
      // rarity: this term's IDF as a share of the IDF of a word only one memory has (0 to 1).
      terms.push({ term, exact, ...(exact ? {} : { note }), weight, rarity: rareIdf > 0 ? Math.min(1, idf / rareIdf) : 1, score: part });
    }

    if (score > 0 && (subject || termWeights)) results.push({ id: doc.id, score, matched: terms.map((t) => (t.exact ? t.term : `${t.term} (${t.note})`)), terms, doc });
  });

  const order = (a, b) => b.score - a.score || a.id.localeCompare(b.id);
  results.sort(order);
  if (queryTerms.length > 1) {
    // Words side by side in the query ("review page") that are side by side in the memory too.
    const asked = termsOf(query);
    const pairs = asked.slice(1).map((term, i) => [asked[i], term]).filter(([a, b]) => a !== b && inDocs(a) > 0 && inDocs(b) > 0 && !(own(a) < 1 && own(b) < 1));
    if (pairs.length > 0) {
      for (const hit of results.slice(0, NEAR_TOP)) {
        const has = new Set(hit.terms.map((t) => t.term));
        const near = pairs.filter(([a, b]) => has.has(a) && has.has(b));
        if (near.length === 0) continue;
        const words = termsOf(hit.doc.text);
        for (const [a, b] of near) {
          if (words.some((word, i) => word === a && words.slice(i + 1, i + 1 + NEAR_GAP).includes(b))) hit.score += NEAR_BONUS * Math.min(own(a) * idfOf(a), own(b) * idfOf(b));
        }
      }
      results.sort(order);
    }
  }
  for (const hit of results) delete hit.doc;
  return results;
}
