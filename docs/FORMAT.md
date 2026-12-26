# Stashpad memory file format (v0)

One memory is one Markdown file. The file name is the id: `<id>.md`.

## Frontmatter

The file starts with `---`, then one `key: value` line per field, then `---`.
All fields are required. Use `null` where a field has no value.

| Field | Meaning |
|---|---|
| `id` | Lowercase letters, digits and hyphens. Must match the file name. Windows device names (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`) are refused so the store stays portable; `con-notes` and `com10` are fine. |
| `kind` | `fact`, `preference`, `decision` or `task` |
| `created_at` | Date the memory was written, `YYYY-MM-DD` |
| `valid_from` | Date from which the memory is true |
| `valid_to` | Date it stopped being true, or `null` while it is current |
| `supersedes` | Id of the memory this one replaces, or `null` |
| `superseded_by` | Id of the memory that replaced this one, or `null` |
| `source_type` | `user`, `agent`, `tool` or `web` |
| `source_ref` | Short plain-text description of where it came from: one line, at most 500 characters |
| `trust` | Derived from `source_type` (see below). Never chosen by the writer. |
| `last_confirmed_at` | Last date a person confirmed the memory, `YYYY-MM-DD` |

## Trust

`trust` follows from `source_type`:

- `user` gives `user-stated`
- `agent` gives `agent-inferred`
- `tool` and `web` give `external`

Nothing an agent or a web page writes can claim to be user-stated.

## Rules

- Facts are never edited into a new value. A changed fact gets a new file.
  The old file gets `valid_to` and `superseded_by`. The new file gets `supersedes`.
- The body is plain Markdown text, written so a person can read it.
- Frontmatter is deliberately tiny: one scalar per line, no lists, no
  multi-line values. Quotes are optional. This keeps diffs small and readable.
- One pair of double quotes around a value is not part of the value: `source_ref: "a chat"` and
  `source_ref: a chat` mean the same. A value that itself starts and ends with a double quote, or is the
  word `null`, is written with one more pair (`source_ref: ""Design review""`), so it reads back exactly.
- A byte order mark at the start of the file (some editors add one) is ignored.
- Dates are real calendar dates in `YYYY-MM-DD`.

## Decisions: the choice, why, and what lost

A decision is a memory of kind `decision`. When it is written with `stashpad decide` (or `stashpad_save` with `why`),
its body follows a fixed layout that a person can read and Stashpad can parse:

```markdown
We use Postgres for the main database.
Why: several workers write at the same time
Rejected: SQLite, MongoDB
Decided by: the team in the planning call
```

The first line is the choice; `Why:`, `Rejected:` and `Decided by:` are optional and come in this order. Recall and
the brief show it as `We use Postgres for the main database. (rejected: SQLite, MongoDB; why: several workers write at
the same time)`, so an agent that is about to propose SQLite sees that it lost, and why: a request that names a
rejected option is enough to bring the decision up. A prompt that asks why (or about a decision, choice, convention
or policy) puts matching decisions first.

```bash
stashpad decide "We use Postgres for the main database" --why "several workers write at the same time" --rejected "SQLite, MongoDB"
stashpad decide "Tabs for indentation" --why "the linter wants them" --id indent-style --by "the team"
```

Without `--id` the id comes from the choice (`decision-we-use-postgres-for-the-main`). A choice with no Latin words
or digits gets the day instead: `decision-2026-11-13`, then `decision-2026-11-13-2`, and the command prints a tip
about `--id`. The other `save` options (`--source-ref`, `--source-type`, `--supersedes`, `--files`, `--expires`)
work too; a person's decision is stored right away, an agent's waits for review.

## Solved problems: what fixed it, and what did not

A solved problem is a memory of kind `fact` with a fixed layout, written with `stashpad solved` (or `stashpad_save`
with `worked` or `did_not_work`):

```markdown
Uploads fail on Windows with EBUSY: resource busy or locked, rename
Cause: the virus scanner holds the new file open for a moment
Fix: retry the rename for two seconds
Did not work: a longer timeout; turning the file watcher off
Holds when: the store is on a local disk
```

The first line is the problem as it showed itself: copy the telling part of the error, without paths and line numbers.
The labelled lines are optional and come in this order; one of `Fix:` and `Did not work:` is needed. A problem with only
`Did not work:` is not solved yet, and still saves the next agent the same attempts.

`stashpad seen` (or `stashpad_search` with `solved: true`) takes an error as it comes out of a terminal. Colours, times,
addresses, folders, line numbers and stack lines are left out, and the solved problems whose words are in it come back
with `match`: the share of the earlier problem's words found in the error, where a code such as `EBUSY` or `TS2345` counts
for three. Under 0.4 nothing is returned. It is a likeness, not proof of the same cause. The error itself is not logged or
kept. `stashpad verify` holds only `Fix:` and `Holds when:` against the code; the other lines tell of the past.

```bash
stashpad solved "Uploads fail on Windows with EBUSY: resource busy or locked, rename" \
  --worked "retry the rename for two seconds" --did-not-work "a longer timeout; turning the file watcher off"
npm test 2>&1 | stashpad seen -
```

## Files a memory is about (anchors.json)

A memory can be anchored to the files or folders it talks about, so recall, the brief and lint can say when they
changed. The memory file does not change: anchors live next to the memories in `anchors.json`, like `pins.json`:

```json
{
  "anchors": { "tax-rules": { "src/billing/tax.ts": "2f1c…", "src/billing/": "dir:9ab0…" } },
  "requested": { "agent-note": ["src/db/schema.ts"] },
  "sizes": { "tax-rules": { "src/billing/tax.ts": 1234 } }
}
```

- **Paths** are relative to the project: the folder that holds `.stashpad/memories` (else the top of the current
  checkout). In a git worktree they are relative to the worktree itself, also when the store sits in the main checkout.
  A folder ends in `/`. At most 20 per memory. Memories in the global store cannot be anchored.
- **Hashes** are git blob ids over LF line endings (so a Windows and a Linux checkout agree, with or without git). A
  folder's hash covers the sorted list of its files and their hashes, so an added file counts too (at most 2000 files;
  links, `.git`, `node_modules` and build or cache folders such as `dist`, `build`, `target`, `.venv` and `.godot` are
  skipped). `sizes` keeps each anchored file's size (over LF line endings), so a moved file is looked for among files
  of a fitting size only.
- **Who reads files:** Stashpad computes every hash itself. A person anchors with `stashpad save … --files a,b`,
  `stashpad anchor <id> <path...>` or `stashpad confirm <id>` (which re-anchors to the files as they are now). An
  agent can only ask (`stashpad_save` with `files`, kept under `requested`); the files are read when a person accepts
  the memory and dropped when it is rejected.
- **States:** same, changed, moved (the same content elsewhere in the project), moved and changed (the only file with
  that name elsewhere), gone. The hooks do not look for moved files (they say "missing here"; `stashpad anchors` and
  lint look), and one round of checks reads at most 50 MB; hashes are cached in `.sessions/anchor-hashes.json` by path,
  size and modification time. Recall and the brief add a short note, skip a memory whose files are all gone, and
  `stashpad lint` reports `anchor-changed` and `anchor-gone`. `stashpad anchors --changed` lists them.
- **Safety:** paths in the file are treated as untrusted. Absolute paths, drive letters, UNC paths, `..`, device names
  and `.git` are refused; the real path (links resolved) must stay inside the project; only regular files up to 5 MB
  and folders are read. No git command is run. The file is sealed when the store is encrypted and is part of
  snapshots.

## Links between memories (links.json)

Two memories can be linked, and a read can bring the linked ones along. The memory file does not change. There are
two kinds of link:

- **A mention.** `[[id]]` (or `[[id|label]]`) in a memory's text links it to that memory, with the type `mentions`.
  It is read from the text each time, so nothing is stored for it. This is how an agent links: it writes `[[id]]`
  in the memory it proposes, and the link exists once a person accepts that memory.
- **A stored link**, with a type, written by a person from the command line into `links.json`:

```json
{
  "links": [
    {"from":"api-rate-limit","to":"db-choice","type":"depends-on","created_at":"2026-12-04"}
  ]
}
```

One link per line, sorted, so two people adding links on two branches merge without a conflict. A type is one
lowercase word with digits or hyphens (`relates-to` by default; `depends-on`, `contradicts`, `example-of`, whatever
fits). At most 5000 links per store and 50 per memory. When the store is encrypted the file is sealed.

```bash
stashpad link api-rate-limit db-choice --type depends-on
stashpad unlink api-rate-limit db-choice          # either direction; --type removes only that type
stashpad links                                    # every link, stored and mentioned
stashpad links db-choice --depth 2                # its links, and the memories around it
stashpad get db-choice --depth 1                  # the memory, and what is linked to it
stashpad about Postgres --depth 1                 # the memories about it, and what they link to
```

Links are followed in both directions. `--depth N` (1 to 3; `depth` on `stashpad_get` and `stashpad_about`) returns
the linked memories nearest first, at most 30, each with the link that led to it (`via`), its kind, its first line
and whether it is still current. An ended memory is included and marked, so a link to a fact that no longer holds is
visible. Without `--depth` nothing changes: no neighbours are read or returned.

A link whose memory is not in the store is dangling. `stashpad doctor` counts them and `stashpad links` marks them
`[missing: …]`; `stashpad unlink` removes a stored one even when its memory is gone.

## Text that must not be stored: `<private>`

Put `<private>` and `</private>` around text that must never end up in the store:

```
Fix the login bug <private>my test account is sam / hunter2</private> and add a test.
```

- A **handoff** (`stashpad handoff leave`, `stashpad_handoff`, and the automatic note the hooks write from the
  session) drops the span before anything is stored. `--json` says how many were cut (`private_removed`).
- **`save`** (and `decide`, `handover`, `stashpad_save`, `import`) refuses the whole text with a clear message. A
  memory is kept exactly as written; cutting a piece out silently would change what it says, so you remove it.
- The "remember that …" capture (docs/HOOKS.md) never sees private text.

The tags match in any letter case. A `<private>` that is never closed hides everything after it. This is a marker
for people, not a secret scanner: secrets are refused whether or not they are marked.

## Check a folder

```bash
node scripts/validate-memory.mjs            # checks examples/memories
node scripts/validate-memory.mjs <folder>   # checks any folder
```

The check exits with code 1 and names each problem and its file.

## Search words and synonyms

Search matches words. A note can help itself by ending with a line such as `Also: db, datastore`. Those words are part of the text and are searched like any other.

Combining accents on Latin letters are ignored, so a search for `cafe` also matches `café`; accents in other writing systems remain significant.

A store can also hold `synonyms.json` next to the memories (it is not a memory file and is ignored by the format checks):

```json
{ "groups": [["deployment", "rollout", "uitrol"], ["pr", "pull request"]] }
```

A match through a synonym counts half as much as an exact word, so exact matches rank first. Small English and Dutch groups are built in. At most 500 groups of 2 to 20 words; the file may be up to 64 KB. A broken file is ignored and `stashpad doctor` reports it.

## Finding the words that are missing

Searches that find nothing are logged by their meaningful words only (never the whole query) in `misses.jsonl`, sealed in an encrypted store and capped in size. `stashpad misses` lists the most missed words with close words from your memories, and the command to join them:

```bash
stashpad misses
#   3x  postgresql  close: postgres  ->  stashpad synonym add postgresql postgres
stashpad synonym add postgresql postgres
```

