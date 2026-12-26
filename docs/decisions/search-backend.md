# Decision: search backend (pure JavaScript now, SQLite later if needed)

Status: provisional. Linux measured. Windows and macOS measurements pending (see below).

## Measured (Linux, Node 22.22, synthetic data, median of 60 queries)

| Notes | Pure JS BM25, query (ms) | SQLite FTS5, build (ms) | SQLite FTS5, query (ms) |
|---|---|---|---|
| 100 | 2.12 | 3.11 | 0.07 |
| 1,000 | 11.53 | 7.10 | 0.10 |
| 5,000 | 66.97 | 40.78 | 0.34 |

Reproduce with `npm run bench`. The numbers are from one machine and one synthetic corpus.
Treat them as order of magnitude, not as a promise.

## Decision

Keep pure JavaScript BM25 as the default backend for version 1. Reasons:

1. It runs on Node 20, which is the minimum Stashpad supports. `node:sqlite` needs Node 22.13 or newer, and prints an experimental warning.
2. It needs no native module and no install step, so Windows installs are less likely to fail.
3. At personal scale (up to about 1,000 notes) a query takes about 12 ms. That is well below anything an agent notices.
4. Memories stay plain files. Search does not add a second source of truth.

## Larger stores: keep what was read, in memory (measured)

The table above times the ranking alone. A whole search also reads and checks every file. One process that answers
many searches (the MCP server, the review page) now keeps the memories it read and their split words, and reads a
file again only when its size, times or inode changed. The results are the same as before; only the work is less.

Whole search, Linux, Node 22.24, 2 cores, synthetic data, 40 searches per size (`npm run bench:store`):

| Memories | First search in a process (ms) | After that, p50 (ms) | p95 (ms) | A new process per search, p50 (ms) |
|---|---|---|---|---|
| 100 | 51 | 1.1 | 14.1 | 100 |
| 1,000 | 38 | 5.2 | 9.3 | 165 |
| 10,000 | 348 | 48 | 64 | 462 |

Before this, with 10,000 memories every search took about 340 ms, the first and the later ones alike. With 100,000
memories a later search went from about 3.7 s to about 0.5 s in one run on the same machine.

What it does not do: a new process still reads everything, so one command or one prompt hook on a store of 10,000
memories takes about half a second. An index on disk would fix that, at the price of a second copy of every memory
to protect, encrypt and keep in step. That is not worth it at the sizes seen so far. An encrypted store is opened
for each search as before: its text is not kept.

## When to revisit

Add an optional SQLite FTS5 backend when either of these is true:

- A typical store grows past about 5,000 notes, and query time above about 50 ms matters.
- Users need prefix or stemming search that BM25 does not give.

The backend stays optional. The Markdown files remain the source of truth, and the index can always be rebuilt from them.

## Open items

- Windows and macOS measurements. The CI runs `npm run bench` on all three systems and uploads the output. Those results still need to be read and copied into this file.
- Stemming. Plural folding is in: "tools" finds "tool" and "policies" finds "policy". Verb endings fold too: "testing"/"tested" find "test", "deployed"/"deploying" find "deploy", doubled consonants undo ("committing" finds "commit", "running" finds "run"), and a swallowed "e" comes back for a short base ("making" finds "make", "used" finds "use") or a four-letter base with a single vowel ("staging" finds "stage", "writing" finds "write"). The plural comes off before the verb ending, so the singular and plural of an "-ing"/"-ed" word meet ("warnings" finds "warning", "settings" finds "setting", "caches" finds "cache"). It is still not a full stemmer: "dancing" does not find "dance", "tried" does not find "try", and lookalikes keep themselves ("thing", "string", "bed", "need"). Known rough edges: "evening" folds to "even" and "morning" to "morn". Synonyms ("database" for "SQLite") are still not found, and a full stemmer would need a decision of its own.
- Word matching adds false hits. The eval caught this when plural folding let "return" match "returns". The absent questions in `stashpad eval` therefore share no word with the fixed set.
