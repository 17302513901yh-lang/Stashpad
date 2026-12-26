// More words to look for, taken from the words the memories themselves use. Fixed rules, no model:
//   close      a subject word no memory has, next to words they do have, is probably a typo or another
//              form ("the postgress backup", "deployment" for "deploy"): the closest words count for less
//   compound   Dutch and German write words together: "wachtwoord" also finds "wachtwoordbeleid", and
//              "databaseverbinding" also finds "database" and "verbinding". Only when the other part is a
//              word the memories use too, so "graph" does not find "paragraph"
//   joined     two words next to each other in the query that a memory writes as one ("factuur export",
//              or "invoice export" through the translations, for "factuurexport")
// When no subject word is found at all nothing is added here: the fuzzy fallback (fuzzy.mjs) answers
// then, and says that it guessed.
import { TRANSLATION_WEIGHT } from "./synonyms.mjs";

export const CLOSE_WEIGHT = 0.6;
export const FORM_WEIGHT = 0.5;
export const PART_WEIGHT = 0.5;
export const COMPOUND_WEIGHT = 0.4;
export const JOINED_WEIGHT = 2; // it stands for both words
const MAX_CLOSE = 2;
const MAX_COMPOUNDS = 5;
const MIN_CLOSE = 5;
const MIN_PART = 4;
const LINK = /^(?:s|en|e)$/;

// A bit per letter, so most words that cannot be close are passed over without comparing them.
function lettersOf(word) {
  let bits = 0;
  for (let i = 0; i < word.length; i += 1) bits |= 1 << (word.charCodeAt(i) % 31);
  return bits;
}
function bitCount(n) {
  let count = 0;
  for (let rest = n; rest !== 0; rest &= rest - 1) count += 1;
  return count;
}

// The words of a list of documents (their split words: docTerms of search.mjs): Map word -> letters.
export function vocabularyOf(read) {
  const words = new Map();
  for (const { counts } of read) {
    for (const term of counts.keys()) if (term.length >= MIN_PART && !words.has(term)) words.set(term, lettersOf(term));
  }
  return words;
}

// Edit distance where two swapped neighbours are one mistake ("databsae"); more than max gives max + 1.
export function typos(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
      least = Math.min(least, row[j]);
    }
    if (least > max) return max + 1;
    before = last;
    last = row;
  }
  return Math.min(last[b.length], max + 1);
}

// One mistake in a short word, two in a long one. A word with a digit is a name or a number: port 4000
// is not close to port 4001.
export function closest(term, words, inDocs = () => 1) {
  if (term.length < MIN_CLOSE || /\d/.test(term)) return [];
  const max = term.length >= 8 ? 2 : 1;
  const letters = lettersOf(term);
  const found = [];
  for (const [word, theirs] of words) {
    if (word.length < MIN_PART || /\d/.test(word)) continue;
    const longer = word.length > term.length ? word : term;
    const shorter = longer === word ? term : word;
    if (shorter.length >= 5 && longer.length - shorter.length <= 5 && longer.startsWith(shorter)) {
      if (inDocs(word) > 0) found.push({ word, far: 1, weight: FORM_WEIGHT });
      continue;
    }
    if (Math.abs(word.length - term.length) > max || bitCount(letters ^ theirs) > 2 * max) continue;
    const far = typos(term, word, max);
    if (far <= max && inDocs(word) > 0) found.push({ word, far, weight: CLOSE_WEIGHT });
  }
  return found.sort((a, b) => a.far - b.far || b.weight - a.weight || a.word.localeCompare(b.word)).slice(0, MAX_CLOSE);
}

const isWord = (part, words) => part.length >= MIN_PART && words.has(part);

// "wachtwoordbeleid" for "wachtwoord", "kaartgegevens" for "gegevens": the rest is a word as well.
function compoundsWith(term, words, inDocs) {
  if (term.length < MIN_CLOSE || /[^\p{Script=Latin}]/u.test(term)) return [];
  const found = [];
  for (const word of words.keys()) {
    if (word.length < term.length + MIN_PART) continue;
    let rest = null;
    if (word.startsWith(term)) rest = word.slice(term.length);
    else if (word.endsWith(term)) rest = word.slice(0, -term.length);
    if (rest === null) continue;
    const whole = isWord(rest, words) || [1, 2].some((n) => (word.startsWith(term)
      ? LINK.test(rest.slice(0, n)) && isWord(rest.slice(n), words)
      : LINK.test(rest.slice(-n)) && isWord(rest.slice(0, -n), words)));
    if (whole && inDocs(word) > 0) found.push(word);
  }
  return found.sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, MAX_COMPOUNDS);
}

// The two words a compound that no memory has is made of, or [].
function partsOf(term, words, inDocs) {
  if (term.length < 2 * MIN_PART || /[^\p{Script=Latin}]/u.test(term)) return [];
  let best = [];
  let balance = 0; // the split whose shorter part is longest: "data|baseverbinding" loses to "database|verbinding"
  for (let i = MIN_PART; i <= term.length - MIN_PART; i += 1) {
    const tail = term.slice(i);
    if (!isWord(tail, words)) continue;
    const head = [term.slice(0, i), term.slice(0, i).replace(/(?:en|s|e)$/, "")].find((h) => isWord(h, words));
    if (!head || inDocs(head) + inDocs(tail) === 0) continue;
    if (Math.min(head.length, tail.length) > balance) {
      balance = Math.min(head.length, tail.length);
      best = [head, tail];
    }
  }
  return best;
}

// Words written as one that the query has as two neighbours, each as asked or in the other language:
// Map word -> weight.
function joinedWords(subjects, inDocs, translations) {
  const found = new Map();
  const forms = (term) => [[term, 1], ...[...(translations?.get(term) ?? [])].map((other) => [other, TRANSLATION_WEIGHT])].filter(([form]) => form.length >= 3);
  for (let i = 0; i + 1 < subjects.length; i += 1) {
    for (const [a, first] of forms(subjects[i])) for (const [b, second] of forms(subjects[i + 1])) {
      for (const link of ["", "s", "en", "e"]) {
        const word = a + link + b;
        if (inDocs(word) > 0) found.set(word, Math.max(found.get(word) ?? 0, JOINED_WEIGHT * Math.min(first, second)));
      }
    }
  }
  return found;
}

// For bm25Rank: (subject words in the order asked, inDocs) -> Map word -> { weight, note }.
// vocabulary() is asked for the words of the store only when it is needed; translations is the map
// of synonyms.mjs.
export function expander(vocabulary, translations = null) {
  return (subjects, inDocs) => {
    const more = new Map();
    for (const [word, weight] of joinedWords(subjects.slice(0, 12), inDocs, translations)) more.set(word, { weight, note: "compound" });
    const known = subjects.filter((term) => inDocs(term) > 0);
    if (known.length === 0) return more;
    const words = vocabulary();
    const add = (word, weight, note) => {
      if (!more.has(word)) more.set(word, { weight, note });
    };
    for (const term of subjects.slice(0, 12)) {
      if (inDocs(term) === 0) {
        const parts = partsOf(term, words, inDocs);
        for (const part of parts) add(part, PART_WEIGHT, "part of the word");
        if (parts.length === 0) for (const { word, weight } of closest(term, words, inDocs)) add(word, weight, "close spelling");
      }
      for (const word of compoundsWith(term, words, inDocs)) add(word, COMPOUND_WEIGHT, "compound");
    }
    return more;
  };
}
