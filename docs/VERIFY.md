# Verify: memory that stays true while the code moves

A memory that says "tests run with `npm run lint`" or "the pool lives in `src/db.ts`" stays in the store long after the script was removed and the file moved. The agent then repeats it with full confidence, and after two or three such misses nobody trusts the memory any more.

`stashpad verify` holds every current memory against the repository as it is now, and against the other memories. Each memory gets a verdict, the evidence for it and a trust score. Fixed rules, local reads, no model, no network: the same store and the same files always give the same answer. Nothing is ever rewritten by it.

```text
$ stashpad verify
Verified 7 memories against /work/shop: 1 confirmed, 1 drifted, 3 broken, 1 contradicted, 1 unchecked.
contradicted  tests-jest  (fact, trust 30/100)
    contradicted  this memory relies on Jest; the memory tests-vitest (2026-12-04) says: "We replaced Jest with Vitest for speed."
    fix: end it (stashpad forget tests-jest --reason "..."), or save what is true now with --supersedes tests-jest
broken        config-reader  (fact, trust 35/100)
    broken        `RETRIES` was in src/config.ts when this was confirmed and is no longer there
    fix: end it (stashpad forget config-reader --reason "..."), or save what is true now with --supersedes config-reader
broken        express-major  (fact, trust 35/100)
    broken        the memory says Express 4; package.json has ^5.0.1
    ok            express is listed in package.json (^5.0.1)
    ...
drifted       db-layer  (fact, trust 60/100)
    drift         src/db.ts moved to src/data/db.ts (same content)
    fix: replace it with the same text, src/db.ts is now src/data/db.ts
Put the fixes in the review queue with: stashpad verify --propose (a person accepts or rejects each one)
```

## The verdicts

| Verdict | Meaning | In search |
|---|---|---|
| `confirmed` | at least one thing it says was checked, and everything checked still holds | keeps its place |
| `drifted` | the ground moved (an anchored file changed or moved, someone marked it stale), but nothing it says was disproved | score x0.85 |
| `broken` | something it says is no longer so | score x0.6 |
| `contradicted` | a newer memory says the thing it relies on was replaced, or someone marked it wrong | score x0.5 |
| `unchecked` | it says nothing that can be checked (most preferences, many decisions) | keeps its place |

A pinned memory is never lowered in search; it still carries its verdict.

## What is checked

**The files a memory is anchored to** (`stashpad anchor`, `--files`, `files` over MCP). An unchanged file confirms. A changed file is looked at by region when git can help: an anchor's hash is the git blob id of the file as it was when a person last confirmed the memory, so when that version was ever added or committed, Stashpad reads it with one `git cat-file --batch` and compares it with the file now, by the names the memory quotes in backticks (`parseConfig`, `Store.save()`, `MAX_RETRIES`, `--dry-run`):

- the lines that carry those names are as they were: **confirmed** ("changed elsewhere");
- those lines changed: **drifted**, naming the names;
- a name that was in the file then is gone now: **broken**;
- the memory quotes no name from the file, or git holds no earlier copy: **drifted** (a person has to look).

A moved file (same content elsewhere) is drifted; a file that is gone is broken. A folder anchor is drifted when anything under it changed.

**What the text itself says about the project:**

| The memory names | It is held against | Broken when |
|---|---|---|
| a path (`src/db.ts`, `docs/`, a quoted `src/billing`) | the project folder | it does not exist |
| `npm run <script>`, `npm test`, a quoted `yarn <script>` / `pnpm <script>` / `bun <script>` | `scripts` in `package.json` (in a workspace also the nested ones) | no such script |
| a quoted `make <target>` | the `Makefile` | no such target, or no Makefile |
| a package: "depends on `x`", "the `x` library", a quoted `npm install x` / `pip install x` / `cargo add x` / `go get x` | `package.json`, `requirements*.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod` | no manifest lists it |
| a version: `express@4`, "React 18.2", "Node 20+", "Python 3.11" | the range in the manifest, `engines.node`, `.nvmrc`, `.node-version`, `requires-python`, `.python-version`, the `go` line | the number is outside it ("express 4" agrees with `^4.18.2`, "Vitest 2.2" with `^2.1.0`, "Node 20" with `>=18`, "Node 20.11" with an `.nvmrc` of `20`, "Node 18" with `^16 \|\| ^18`; "Vitest 3" does not agree with `^2.1.0`) |
| "the project has no (runtime) dependencies" | `dependencies` in the root `package.json` | it lists some |

A sentence that speaks of removal ("we dropped `moment`", "src/legacy/main.ts was removed") or of a plan ("will add docs/TUTORIAL.md", any `task` memory) names things that are meant to be absent, so they are not checked for existence: that one is gone proves nothing, and that one is still there does not confirm the sentence either. Paths into `node_modules`, `dist`, `build` and the like, URLs, absolute paths and anything with `..` are never claims.

**The other memories and what people said:**

- the latest feedback: `stale` makes it drifted, `wrong` contradicted (`stashpad feedback`, `stashpad_feedback`). A mark is settled once a person acts on the memory after it: `stashpad confirm <id>` (still true), or rejecting the ending request a `wrong` mark queued. A later mark counts again;
- a memory of the same day or newer says the thing was given up ("replaced Jest with Vitest", "switched from Yarn to pnpm", "no longer uses `left-pad`.", "instead of Redux, …"), and this one still relies on it in a sentence of its own: contradicted, quoting that sentence. The name must be the thing given up, written with a capital, a digit or in backticks: "replaced the README intro", "dropped Windows support" and "no longer use Node 18 in CI" contradict nothing. Common words (`the`, `This`, `get`, `data`, …) never count, quoted or not, and a quoted plain lowercase word ("no longer uses `moment`") only contradicts a memory that quotes it as code too, so one sentence cannot contradict every memory that uses an ordinary word. At most 20 such names per memory and 500 in the store are held against the others;
- `name@1` here and `name@2` in a newer memory, when no manifest can decide: contradicted. Two memories of the same day that disagree are both drifted (neither is known to be the later word), so neither is proposed for ending.

## The trust score

A number from 0 to 100, shown with the verdict wherever a memory is recalled. It starts from where the memory came from (`user-stated` 80, `agent-inferred` 60, `external` 50), then: confirmed +15, drifted -20, broken -45, contradicted -50; marked helpful +5 each (at most +10); an agent, tool or web memory nobody confirmed for more than 90 days loses up to 15; confirmed by a person in the last 30 days +5. `trust_reasons` (and `search --explain`) list every step.

`trust` (the word: `user-stated`, `agent-inferred`, `external`) still says only where a memory came from. `trust_score` says how far to rely on it today.

## Where the verdict shows up

- **Search** (`stashpad search`, `stashpad_search`): every result carries `check: { verdict, trust_score, why }`, and the verdict lowers a disproved memory (the table above). `--explain` adds the factor, the reasons and the evidence. A search in the past (`--as-of`, `--all`) carries no verdict.
- **Get** (`stashpad get`, `stashpad_get`): the same short `check`; `stashpad_get { id, verify: true }` returns the whole of it: `evidence`, `trust_reasons`, `checks` and the proposed `fix`.
- **Recent** (`stashpad_recent { verify: true }`): the whole store verified in one call: `verification.counts`, and `verification.attention` with the drifted, broken and contradicted memories and why (at most 20).
- **Recall** (the prompt hook, `stashpad recall`): the ranking uses the verdict, and a broken or contradicted memory says so in its line.
- **After an edit** (`stashpad hook post-tool`, below).

## Putting memory right: proposals, never rewrites

```bash
stashpad verify --propose     # queue the fixes; then: stashpad review, accept or reject
```

- a file moved and the text names the old path: a new memory with the same text and the new path, superseding the old one, anchored to the new path when accepted. Only the whole path is replaced: `src/conf.js` moving leaves `src/conf.jsx` and `test/src/conf.js` as they are;
- broken or contradicted with no mechanical fix: an ending request with the evidence as its reason. When a person rejected an ending for the same reason before, it is not asked for again;
- drifted: nothing is proposed. Read it against the code, then `stashpad confirm <id>` (still true: it is anchored to the files as they are now) or save the new fact with `--supersedes <id>`.

Proposals are tool writes (`source_type: tool`, `source_ref: stashpad verify: …`): they wait in the review queue like any agent write, and a memory that already has one waiting is skipped, so running it twice queues nothing twice. An agent that knows what is true now should propose that itself (`stashpad_save` with `supersedes`), which is better than an ending.

## As the code moves

```bash
stashpad verify --changed             # only memories about files git says are not committed yet
stashpad verify --since main          # ... or changed since a branch, tag or commit (plus what is not committed)
stashpad verify --since HEAD~1 --strict   # exit code 1 when a memory is broken or contradicted: for CI or a git hook
```

A memory is "about" a changed file when it is anchored to it (or to a folder above it) or its text names it; when a manifest changed, every memory that names a script, a package or a version is checked again. Both sides of a rename count (`git mv src/db.ts src/database.ts` checks the memories about `src/db.ts`), every file in a new folder counts, and names with spaces or non-ASCII letters come through as they are. git runs in the project folder, so a store in one package of a monorepo (`packages/app/.stashpad/memories`) is matched against that package's own paths, and changes in other packages are left out.

**The `post-tool` hook** runs the same check right after an agent edits a file (`PostToolUse` for `Edit`, `Write`, `MultiEdit`, `NotebookEdit`; the Claude Code plugin wires it). When the edited file now disproves a memory (a name it quotes from that file is gone; for a manifest, a script, target, package or version it names is not there), or the lines a memory quotes from that file changed since it was confirmed, the agent is told once per session, as labelled data, with a line of advice: mark it (`stashpad_feedback`) or propose the new fact (`stashpad_save` with `supersedes`). A change elsewhere in the file says nothing, and what fails for another reason (a manifest that was not edited, feedback, another memory) is not blamed on the edit. The hook writes nothing to the store. See [HOOKS.md](HOOKS.md).

## Command reference

```text
stashpad verify [<id>...] [--changed] [--since <revision>] [--only broken,contradicted,drifted,confirmed,unchecked]
                [--propose] [--strict] [--limit N] [--cursor <c>] [--json]
```

Without ids every current memory is verified; the text output lists the ones that are drifted, broken or contradicted and counts the rest. `--json` prints one object:

```json
{
  "root": "/work/shop",
  "checked": 7,
  "counts": { "confirmed": 1, "drifted": 1, "broken": 3, "contradicted": 1, "unchecked": 1 },
  "results": [
    {
      "id": "lint-cmd", "kind": "fact", "verdict": "broken", "trust_score": 35,
      "trust_reasons": ["user-stated: 80", "broken: -45"],
      "checks": { "passed": 1, "failed": 1, "skipped": 0 },
      "evidence": [
        { "check": "script", "state": "broken", "subject": "lint", "detail": "`npm run lint`: package.json has no script \"lint\" (it has: build, test)" },
        { "check": "script", "state": "ok", "subject": "build", "detail": "\"build\" is a script in package.json" }
      ],
      "fix": { "action": "end", "reason": "…" }
    }
  ],
  "total": 7
}
```

Results come most doubtful first (contradicted, broken, drifted, confirmed, unchecked; then by trust score). `--limit` (default 50, at most 500) and `next_cursor` / `--cursor` page through them; `--propose` adds `proposals`, `--changed` adds `changed_files`. At most 12 pieces of evidence are listed per memory (`evidence_omitted` counts the rest), failures first. Exit code 0, or 1 with `--strict` when a memory checked is broken or contradicted; `--only` narrows the list, not what `--strict` fails on. The same id given twice is verified once.

## Limits (honest)

- It checks what can be checked mechanically. "We chose Postgres because of concurrent writers" has nothing to hold against the code and stays `unchecked`; `confirmed` means "what could be checked holds", not "every word is true". A function that kept its name and its line but changed what it does further down is still confirmed.
- A path, script or package the text names is held against this project. A memory about another repository, or an example path, will read as broken; keep such notes in the global store, which is never held against a project.
- The by-region check needs the earlier version in git (ever added or committed) and a file of at most 1 MB; without it a changed file is `drifted`. Names are matched as whole words, case-sensitive; only names written in backticks count.
- Contradictions between memories are found by fixed phrases in English and Dutch ("replaced X with", "switched from X to", "no longer uses X", "instead of X", "in plaats van X", …). Two memories that disagree in other words are not found; `stashpad duplicates` and the review page's conflict list cover near-copies.
- Versions are compared as ranges: npm (`^`, `~`, `>=`, `<`, `1.x`, `1.2 - 2.3`, `||`), pip (`==`, `~=`, `>=3.8,<4`), poetry, Cargo (a bare `1.38` is `^1.38`) and Ruby's `~>`; a bare partial version (`20`) is every version that starts with it. Pre-release tags are left out, and unusual ranges (`*`, `latest`, a git URL, `workspace:*`) are skipped. Nested `package.json` files count only in a workspace. Lock files are not read.
- What a text names is held against the project the store lives in (`.stashpad/memories` in it, or any store folder inside it). A store kept elsewhere (`STASHPAD_DIR` or `--dir` outside the project) may serve several projects, so there only anchors, feedback and other memories are checked. The global store is never held against a project.
- One search verifies at most the 100 best matches. `--since` compares two commits and adds `git status`; like the handoff hook, it runs git only in the folder you are working in.
