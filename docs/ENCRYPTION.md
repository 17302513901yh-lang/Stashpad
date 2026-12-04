# Optional encryption

Off by default. A plain store is plain Markdown you can read in any editor. Turn encryption on only if the memories must not be readable by someone who gets the files (a stolen laptop, a synced folder, a backup).

## Turn it on

```bash
export STASHPAD_PASSPHRASE="a long passphrase you will not forget"   # or: export STASHPAD_KEY_FILE=~/.stashpad-key
stashpad encrypt
```

Every command, the MCP server, the review page and the session brief keep working as before, as long as the same passphrase is set. Without it, or with a wrong one, every command stops with one clear message before it changes anything.

**If you lose the passphrase, the memories are gone.** There is no reset and no back door.

## What is sealed

- every memory file, waiting write, rejected write and raw source copy
- every line of the audit log
- every snapshot (they are converted too, so no plain copy stays behind)

Sealing uses AES-256-GCM from Node itself (16-byte tags, a fresh random IV per file and per audit line); the key comes from the passphrase with scrypt (N=2^17, r=8, p=1) and a random salt kept in `.stashpad-store.json`, with a second copy in `.stashpad-store.backup.json`. Opening an encrypted store takes about half a second once per run.

## What tampering is detected, and what is not

This is about someone who can change files in the store folder but does not have the passphrase (a synced folder, a shared disk, another program).

Detected and refused:

- **A changed or cut-short sealed file or audit line.** It does not open.
- **A sealed memory, waiting write or rejected write that was moved, copied or renamed.** Each of these is sealed together with its place: its role (memory, waiting, rejected) and its path inside the store. A waiting proposal copied from `pending/` into the store folder does not open there, so it cannot become a memory without review; neither does `a.md` renamed to `b.md`, or a file copied out of a snapshot to another name. A snapshot is a copy of the store, so a file in a snapshot has the same place as in the store and a restore keeps working.
- **A plain text memory file.** In an encrypted store Stashpad reads only sealed files as memories, waiting writes and ending requests. A plain `.md` file that was put there by hand is not read, not searched and cannot be accepted.
- **Taking the "bound to its place" setting out of the marker.** The check value in the marker is sealed together with that setting, so every command then stops with "wrong passphrase".

A refused file never stops the rest of the store. It is left out, `list`, `search`, `review` and `export` name it on stderr as `skipped <file>: <reason>`, and `stashpad doctor` reports it as a problem with its name. If the plain file is yours (for example `encrypt` was stopped halfway, or you wrote a memory in an editor), run `stashpad encrypt` again: it seals every plain file. Only do that when you know where the plain files came from.

Not detected:

- **An older version of the same file put back in the same place** (a rollback), for example `plan.md` from last week copied over today's `plan.md`, or a whole older snapshot copied over the store. Each file is checked on its own; nothing records which version is the newest.
- **A deleted file or a deleted audit line**, and audit lines put in another order or copied again. Each audit line is sealed on its own and is not bound to its position.
- **Swaps between the other sealed files.** Handoffs, `pins.json`, `anchors.json`, the hook state in `.sessions/` and the source copies in `sources/` are sealed but not bound to their place. A swapped file has the wrong shape and is normally refused or ignored for that reason, but this is not a guarantee.
- **An older marker put back.** In a store that was sealed by Stashpad 0.4 or older and then re-sealed (see below), the marker from before the re-seal makes old unbound files readable again. Snapshots taken before the re-seal still hold such a marker.
- Anything done by someone who has the passphrase.

`stashpad doctor` compares each memory with the fingerprint in the audit log ("edited by hand"), which can point at a rollback, but an attacker who can change files can also remove audit lines. Keep a copy of the store somewhere they cannot write (`stashpad snapshot`, then copy the folder) if this matters to you.

## Stores sealed by Stashpad 0.4 or older

Older versions sealed every file without binding it to its place. Such a store keeps working after an update, nothing is locked: old files open as before, and every memory file written from now on is bound to its place. Until the old files are sealed again, an old sealed file can still be moved or copied as described above. `stashpad doctor` says so:

```
WARN  encryption: on; every data file is sealed, but 6 memory file(s) use the older seal that is not bound to the place of the file
```

Run `stashpad migrate --dry-run` to see what would happen, then `stashpad migrate`. It takes a snapshot, seals every memory, waiting write and rejected write again where it is (snapshots included), and records in the marker that this store only accepts bound files. From then on an unbound sealed memory file is refused. Run it when you trust the current content of the folder: `migrate` binds each file to the place where it is now.

After that, Stashpad 0.4 and older can no longer use the store: they do not know the new seal, list no memories and refuse to write ("wrong passphrase"). Update every copy of Stashpad that uses the store (the command line, the MCP server in each client) before you run `migrate`. A store that is encrypted for the first time with this version is bound from the start.

## What is not sealed

- file names, which are the memory ids (choose ids that say nothing private), and file dates
- `.stashpad-store.json` (format, salt and a check value; no key) and `synonyms.json`
- names of source copies made before encryption was turned on (new copies get a random-looking name)
- anything Stashpad prints or writes out on purpose: `export`, `brief`, `sync-agents` (AGENTS.md is plain text)

## If the marker is damaged

The marker holds the salt; without it the key cannot be made again. Never delete it by hand in an encrypted store. Run `stashpad migrate`: it puts the marker back from its backup, or from the newest snapshot. This also covers a marker that is still JSON but whose encryption settings are damaged (a salt that is not text, a cost setting that is not a number): every command then stops with `.stashpad-store.json cannot be read. Run "stashpad migrate" ...` instead of a stack trace. `stashpad encrypt` refuses to make a new key while sealed files exist, so the old files cannot be locked out by accident. `stashpad doctor` says which of these applies.

## Turn it off

```bash
stashpad decrypt --yes
```

## Safe to stop halfway

Each file is rewritten on its own. If `encrypt` or `decrypt` is stopped, run it again to finish; no file is lost. Until `encrypt` has finished, the memory files that are still plain are not read (see above), and `stashpad doctor` says how many files are still plain.

## Passphrase in a key file or the environment

A key file (`STASHPAD_KEY_FILE`) that only you can read is safer than an environment variable, which other programs of the same user can sometimes see. For an MCP client, put the variable in the client's server settings (`stashpad setup` shows where).

For programmatic CLI calls, `run(["list", ...], io)` reads an encrypted store using `io.env`, just like `encrypt` and `decrypt`. An explicitly empty `io.env` does not fall back to ambient credentials. Direct `listMemories(dir, { env })` calls can also supply an environment; omitting it preserves the process-environment default. This does not change environment injection for other read commands.
