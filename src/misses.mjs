// Searches that found nothing. Word search misses rewordings ("postgresql" vs "postgres"); the log
// shows which words people and agents use that the memories do not, and suggests synonyms for them.
// Only the meaningful words of a query are kept, never the whole query, and the log is sealed in an
// encrypted store. Logging never fails a search.
import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "./fsx.mjs";
import { withStoreLock } from "./lock.mjs";
import { keyTerms, tokenize, stem } from "./search.mjs";
import { isCurrent, readEntries, todayIso } from "./store.mjs";
import { loadStoreSynonyms, MAX_GROUPS, MAX_GROUP_SIZE } from "./synonyms.mjs";
import { keyFor, openLine, sealLine } from "./vault.mjs";
import { StoreError } from "./errors.mjs";

export const MISSES_FILE = "misses.jsonl";
const MAX_BYTES = 200 * 1024;
const KEEP_LINES = 500;

export function logMiss(dir, query) {
  try {
    if (!existsSync(dir)) return;
    const terms = [...new Set(keyTerms(String(query)))].slice(0, 8);
    if (terms.length === 0) return;
    const path = join(dir, MISSES_FILE);
    appendFileSync(path, `${sealLine(dir, JSON.stringify({ at: new Date().toISOString().slice(0, 10), terms }))}\n`);
    if (statSync(path).size > MAX_BYTES) {
      const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
      writeAtomic(path, `${lines.slice(-KEEP_LINES).join("\n")}\n`);
    }
  } catch {
    // a miss that cannot be logged is not worth an error
  }
}

export function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

// The most missed words, with words from the memories that look close (typos, longer or shorter forms).
export function missReport(dir, { top = 15 } = {}) {
  const path = join(dir, MISSES_FILE);
  if (!existsSync(path)) return [];
  const counts = new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      for (const term of JSON.parse(openLine(dir, line)).terms ?? []) counts.set(term, (counts.get(term) ?? 0) + 1);
    } catch (error) {
      if (error instanceof StoreError) throw error;
    }
  }
  const vocab = new Set();
  for (const entry of readEntries(dir).entries) {
    if (!isCurrent(entry.meta, todayIso())) continue;
    for (const word of tokenize(`${entry.id.replace(/-/g, " ")} ${entry.body}`)) if (word.length >= 3) vocab.add(stem(word));
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, top)
    .map(([term, count]) => ({ term, count, close: closeWords(term, vocab) }));
}

// Words from a vocabulary that look close to a term (typos, longer or shorter forms).
// Best candidate first: a shorter edit distance wins, a shared prefix wins a tie, then alphabetical,
// so the suggestion the hint prints is the same on every run. The fuzzy search fallback uses it too.
export function closeWords(term, vocab, max = 3) {
  return [...vocab]
    .filter((w) => w !== term && w.length >= 4)
    .map((w) => {
      const d = distance(term, w);
      return { w, d, prefix: Math.min(term.length, w.length) >= 5 && (term.startsWith(w) || w.startsWith(term)) };
    })
    .filter(({ d, prefix }) => d <= 2 || prefix)
    .sort((a, b) => a.d - b.d || Number(b.prefix) - Number(a.prefix) || a.w.localeCompare(b.w))
    .slice(0, max)
    .map(({ w }) => w);
}

// One group, as a comparable key: the same words in any order or case are the
// same group. Duplicated words are folded the way they are when adding.
const groupKey = (words) => [...new Set(words.map((w) => String(w).trim().toLowerCase()).filter(Boolean))].sort().join("\u0000");

// Adds one synonym group to <store>/synonyms.json (a person only, from the command line).
export function addSynonyms(dir, words) {
  const group = [...new Set(words.map((w) => String(w).trim().toLowerCase()).filter(Boolean))];
  if (group.length < 2 || group.length > MAX_GROUP_SIZE) throw new StoreError(`a synonym group needs 2 to ${MAX_GROUP_SIZE} words.`);
  return withStoreLock(dir, () => {
    keyFor(dir);
    const path = join(dir, "synonyms.json");
    const { groups, problem } = loadStoreSynonyms(dir);
    // The loader deliberately ignores a file it cannot read. Writing back its
    // empty `groups` would replace a hand-edited file with just the new group,
    // so refuse before any write and leave the file byte-for-byte untouched.
    // This also covers groups dropped for their shape or beyond the limit.
    if (problem) throw new StoreError(`synonyms.json was not changed: ${problem}. Fix the file by hand before adding a group.`);
    const key = groupKey(group);
    if (groups.some((g) => groupKey(g) === key)) return { groups: groups.length, added: false, duplicate: true };
    if (groups.length >= MAX_GROUPS) throw new StoreError(`synonyms.json already holds the limit of ${MAX_GROUPS} groups; remove one before adding another.`);
    const next = [...groups, group];
    writeAtomic(path, `${JSON.stringify({ groups: next }, null, 2)}\n`);
    return { groups: next.length, added: true, duplicate: false };
  });
}
