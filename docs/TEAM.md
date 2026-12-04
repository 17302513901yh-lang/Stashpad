# Sharing a store through git

A store is a folder of plain files, so a team can commit it with the project (`.stashpad/memories`). Stashpad does
not sync anything itself and never talks to a server; git does the moving. `stashpad sync-check` checks that the
folder is set up for that, and that a merge left no damage.

```bash
stashpad sync-check            # only reads; exit code 1 when a merge left damage
stashpad sync-check --fix      # adds the missing lines to <store>/.gitattributes and <store>/.gitignore
stashpad sync-check --json     # the same as one object: checks, markers, diverged, fixed, guidance
```

## What it checks

| Check | Why | Fixed by `--fix` |
|---|---|---|
| merge driver | `audit.jsonl`, `feedback.jsonl` and `misses.jsonl` only ever get new lines, so two branches always touch the end of the same file. `*.jsonl merge=union` in `.gitattributes` makes git keep both sides' lines instead of reporting a conflict. It is a merge that git has built in; nothing is installed. | yes |
| ignored files | `.stashpad.lock` and `*.tmp` exist only while a write runs and belong to one computer. (`.sessions/` already ignores itself.) | yes |
| conflict markers | A file that still holds `<<<<<<<` or `>>>>>>>` lines after a merge. A memory file like that no longer parses and silently drops out of search. | no: a person picks the side |
| same id | One id that stands for two things: two memories that both replace the same old one, an id that is in the store and also waits in review, or an audit log that records two different texts saved under one id. | no: `stashpad merge`, `reject`, or a new id |
| audit author | Whether audit lines say who made the change (see below). | no |

`stashpad doctor` runs the conflict-marker and same-id checks too, so a damaged merge shows up there as well.

## How a team works with it

- Commit the store folder with the project: the memories, `pending/`, `rejected/`, `handoffs/`, `audit.jsonl`,
  `pins.json`, `anchors.json`, `links.json` and `.stashpad-store.json`.
- Snapshots (`.snapshots/`) are local safety copies. Commit them or ignore them, but decide once for everyone.
- A memory is never edited into a new value: a changed fact is a new file. So two branches rarely touch the same
  memory file. When both add the same id, git reports an add/add conflict; keep both texts under two ids.
- Review waiting memories (`pending/`) in the pull request, like code. Accept or reject before merging, so the
  queue does not grow on the main branch.
- Run `stashpad sync-check` after a merge, or in CI: it exits 1 on conflict markers.
- An encrypted store can be shared too, but git cannot merge sealed files: two people changing the same file means
  choosing one side.

## Who made a change

Off by default. Turn it on for a store with:

```bash
stashpad sync-check --author on     # off again with --author off
```

The setting is kept in the store marker (`audit_author` in `.stashpad-store.json`), so it travels with the store.
From then on, audit lines for memory changes carry `"by": "<name>"`, and `stashpad audit` shows it. The name is
`git config user.name` as git gives it in the store folder; `STASHPAD_AUTHOR` overrides it (and adds the name even
when the setting is off). Only a name is written, never an e-mail address. With no name known, the line is written
without one.

The name is what the person's git says, not proof of who typed the command: it is for reading the history, not
for access control.
