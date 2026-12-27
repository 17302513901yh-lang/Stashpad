# Backup, restore and exports for other tools

Stashpad has four kinds of export. Pick by what you want back.

| You want | Command | Comes back with |
|---|---|---|
| A backup you can restore exactly | `stashpad export --format full --out backup.json` | `stashpad import backup.json --restore` |
| To go on in another AI, with or without Stashpad | `stashpad passport make --out passport.md` | `stashpad passport open passport.md` ([PASSPORT.md](PASSPORT.md)) |
| Memories as data for a script or another store | `stashpad export --out memories.jsonl` (or `--format markdown`) | `stashpad import memories.jsonl`: every line waits for review |
| Files another tool reads | `stashpad export --format obsidian\|claude-memory\|cursor-mdc --out <folder>` | nothing: export only |

## A full backup

```bash
stashpad export --format full --out backup.json
```

One JSON file with every memory, current and ended, and all eleven frontmatter fields of each (`created_at`,
`valid_from`, `valid_to`, `supersedes`, `superseded_by`, the source, the trust, `last_confirmed_at`), so replacement
chains are whole. It also holds the pins, the file anchors, the stored links and the synonym groups. `--all` is not
needed: a backup without ended memories would cut the chains.

Not in the file: waiting and rejected writes, handoffs, the audit log, feedback, the log of missed searches and raw
source copies. For those, copy the store folder or use `stashpad snapshot` (see [UPDATING.md](UPDATING.md)).

An encrypted store exports plain text; the command says so. Keep the file somewhere safe.

## Restore

```bash
stashpad import backup.json --restore          # shows what would happen, changes nothing
stashpad import backup.json --restore --yes    # does it
```

A restore puts the memories back as they are in the file: no review queue, their own dates, sources and trust, the
chains, pins, anchors and links. There is no limit of 200, because nothing waits for review.

That is why it is for a person at the command line only. No agent tool can restore a backup, and a plain
`stashpad import` (without `--restore`) still sends every line through review.

What it checks before it writes anything:

- **The store must be empty, or agree with the file.** An id that is in the store and in the file must hold the
  very same memory. One id with two different memories (or an id that waits in review) stops the whole restore; the
  preview lists each one. Restore into a new folder (`--dir <folder>`) to look at the backup without touching your
  store.
- **Every memory is checked like a new one:** the fixed format, trust that follows from the source, real dates, no
  secrets, no invisible characters, no `<private>` span, at most 4000 characters. A backup is a file a person could
  have edited, so it is not trusted more than a save.
- **Chains must resolve:** `supersedes` and `superseded_by` must point at memories that are in the store afterwards.
- **Anchors and links are cleaned:** paths that leave the project and malformed links are dropped.

When the store already holds memories, a snapshot is taken first and the command prints how to undo. Memories that
are already there and the same are left alone, so restoring a newer backup over an older state adds only what is
new. Pins beyond the limit of 12, or of memories that are no longer current, are skipped and counted. A store that
has its own `synonyms.json` keeps it.

With `--json` both steps print one object: `{status:"dry-run"|"restored", backup, memories:{add, same, conflicts},
problems, pins, anchors, links, synonyms, ok, snapshot?}`. The exit code is 1 when the restore cannot run.

## Files for other tools

These are exports only. Stashpad does not read these formats back.

```bash
stashpad export --format obsidian --out ~/vault/stashpad          # add --all for ended memories
stashpad export --format claude-memory --out ./claude-memory
stashpad export --format cursor-mdc --out .cursor/rules/stashpad
```

`--out` must be a new or empty folder; nothing is ever overwritten.

- **`obsidian`**: one note per memory with properties (`kind`, `tags`, `created`, `valid_from`, `valid_to`,
  `source`, `trust`, `pinned`), the text as it is (a `[[id]]` in a memory is already an Obsidian link), a `## Links`
  section for the replacement chain and the stored links, and `_stashpad-index.md` that lists every note by kind.
- **`claude-memory`**: a `MEMORY.md` index (pinned memories first) and one file per current memory with `name`,
  `description` and `type`, the layout of a Claude Code memory folder. Preferences become `feedback`, the other kinds
  `project`. Copy the folder to where your Claude Code keeps its memory. This follows the layout as it is today;
  it is not a format Stashpad controls.
- **`cursor-mdc`**: Cursor project rules. Pinned memories go into `stashpad-pinned.mdc` with `alwaysApply: true`.
  A memory anchored to files becomes its own rule with those files as `globs` (a folder becomes `folder/**`). The
  rest are grouped by kind (`stashpad-facts.mdc`, …) with a description, for the agent to open when it fits.

`claude-memory` and `cursor-mdc` export current memories only: an ended fact is not guidance. In those tools the
files are read as instructions, not as labelled data, so export only what you would want an agent to follow. They
are copies; change a memory in Stashpad and export again.
