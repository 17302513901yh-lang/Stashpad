# Architecture

Stashpad is a Node 20 package with no dependencies. One entry point (`bin/stashpad.mjs`) runs the command line; the MCP server and the review page are commands of the same program. There are no cycles between modules (checked with ReversePort's dependency graph).

```mermaid
graph LR
  bin["bin/stashpad.mjs"] --> cli["cli.mjs"]
  cli --> mcp["mcp.mjs (11 tools, stdio)"]
  cli --> ui["ui.mjs (local review page)"]
  cli --> brief["brief.mjs"]
  cli --> doctor["doctor.mjs"]
  cli --> setup["setup.mjs"]
  cli --> connect["connect.mjs"]
  connect --> clients["clients.mjs (the agent apps)"]
  cli --> hooks["hooks.mjs"]
  cli --> recall["recall.mjs"]
  cli --> pins["pins.mjs"]
  cli --> locate["locate.mjs"]
  cli --> misses["misses.mjs"]
  hooks --> recall
  hooks --> pins
  mcp --> misses
  mcp --> protocol["mcp-protocol.mjs (MCP versions)"]
  mcp --> extras["mcp-extras.mjs (resources, prompts)"]
  mcp --> rank["rank.mjs (prior, snippets, fuzzy)"]
  mcp --> timeline["timeline.mjs"]
  cli --> rank
  cli --> timeline
  recall --> rank
  rank --> store
  hooks --> pathrecall["pathrecall.mjs"]
  hooks --> verify["verify.mjs"]
  rank --> verify
  verify --> claims["claims.mjs"]
  verify --> repofacts["repofacts.mjs"]
  mcp --> store["store.mjs"]
  ui --> store
  brief --> store
  doctor --> store
  store --> format["memory-format.mjs"]
  store --> search["search.mjs (BM25)"]
  store --> synonyms["synonyms.mjs"]
  store --> expand["expand.mjs (typos, compounds)"]
  store --> security["security.mjs"]
  store --> gate["gate.mjs"]
  store --> safety["safety.mjs (snapshots, format)"]
  store --> lock["lock.mjs"]
  store --> temporal["third_party/graphiti/temporal.mjs"]
```

## Modules

| Module | Job |
|---|---|
| `store.mjs` | All reads and writes of memories, the review queue and the audit log. Every write holds the store lock. |
| `memory-format.mjs` | The fixed frontmatter: parse, render, validate. Unknown keys make a file invalid on purpose. |
| `search.mjs`, `synonyms.mjs` | BM25 ranking in plain JavaScript; function words count for little, words side by side a bit extra; synonyms count half, translations (English and Dutch) nearly full. Computed per search, no index on disk. |
| `readcache.mjs` | Memories this process already read, in memory only: a long-running process (the MCP server, the review page) reads a file again only when it changed. Never used for an encrypted store. |
| `expand.mjs` | More words to look for, from the words the store uses: typing mistakes, other forms, and words written as one (Dutch, German). |
| `fixes.mjs`, `solved.mjs` | Solved problems: the fixed layout of such a memory (problem, cause, fix, what did not work, when it holds), and finding one back from an error message. |
| `context.mjs` | What to know before a task, within a character budget: pinned rules, the files' memories, decisions, solved problems, linked memories; what did not fit and what is no longer true is named. |
| `passport.mjs` | The memory passport: approved knowledge in one readable file for any other AI, and back ([PASSPORT.md](PASSPORT.md)). |
| `security.mjs` | Secret patterns, invisible characters, instruction-like text (English and Dutch), limits. |
| `gate.mjs` | Refuses short and near-copy agent notes; names related notes a save may replace. |
| `safety.mjs` | Store format marker, snapshots, restore, migrate, downgrade protection. |
| `restore-preview.mjs` | Read-only comparison of a snapshot with the store, for `restore` without `--yes`. |
| `vault.mjs`, `encrypt.mjs` | Optional encryption at rest: seal and open store files; convert a whole store. |
| `lock.mjs` | One writer at a time per store, across processes. A lock is broken only when its process is gone; its age decides only for a lock written on another computer. |
| `brief.mjs` | The short session brief and the `AGENTS.md` block. |
| `doctor.mjs` | Setup and store checks with a fix per problem, plus a built-in round trip. |
| `mcp.mjs`, `contract.mjs` | The agent tools and the frozen tool contract (`docs/tool-contract.json`). |
| `mcp-protocol.mjs` | The two generations of MCP side by side: `initialize` (up to 2025-11-25) and the requests that carry their own version (2026-07-28); what an agent is told about the server before it sees a tool. |
| `ui.mjs`, `ui-data.mjs`, `ui/` | The local page: review queue, search, decisions, solved problems, what needs attention, map, timeline (only this computer, per-run token, text only); `ui-data.mjs` gathers what it shows. |
| `importer.mjs`, `import-graph.mjs`, `export.mjs`, `sources.mjs` | JSON Lines in and out, MCP memory graph imports and raw source copies. |
| `eval.mjs` | Fixed, deterministic checks and baselines (`stashpad eval`). |
| `cli.mjs` | The command line: parses arguments, dispatches commands, returns an exit code. |
| `index.mjs` | The package entry point; it only exposes the name. |
| `hooks.mjs`, `hookswitch.mjs` | Agent-app hooks (SessionStart, UserPromptSubmit, …); pausing them per project without uninstalling. |
| `recall.mjs` | Per-prompt recall: the few memories that clearly match what was just asked. |
| `pins.mjs` | Pinned memories, read at the start of every session and after compaction. |
| `locate.mjs` | Which store a command uses: the project store, found from where it runs. |
| `misses.mjs` | Searches that found nothing, and the synonyms they suggest. |
| `handoff.mjs`, `feedback.mjs` | Handoffs between sessions, read exactly once; feedback and lint on saved memories. |
| `entities.mjs` | Things the memories talk about: names, tools, files — fixed rules, no model. |
| `clientcheck.mjs` | `stashpad doctor --client`: starts the MCP server the way an agent app does and checks it answers. |
| `fsx.mjs` | File writes that never leave a half-written file (temp file, then rename; a new file is linked into place so it never replaces one), and log appends that start on a new line after a cut-short one. |
| `errors.mjs`, `version.mjs` | Errors that carry a message meant for a person; the one place for version numbers. |
| `decisions.mjs`, `anchors.mjs` | Decisions as memories with a fixed layout; file anchors: what a memory's files looked like when saved. |
| `git.mjs` | The little Stashpad asks git: the branch, which files are not committed, which files differ since a revision, and the earlier version of a file by its blob id (for `verify`). |
| `sessions.mjs`, `shown.mjs` | Per-session hook state; what Stashpad already put in front of an agent. |
| `meaning.mjs` | Optional search by meaning: the setting of this computer, the local embedding model, the kept vectors, and how they join the word ranking. |
| `pastsessions.mjs` | `stashpad sessions` and `stashpad_sessions`: finds this project's session files of six agent apps, reads what was said, and searches it with the same word search. Reads only. |
| `clients.mjs`, `connect.mjs` | `stashpad connect`: the table of agent apps (settings file, shape of an entry, which store fits), and the plan, write, repair and undo of that one entry. |
| `setup.mjs`, `statusline.mjs` | The settings that connect an agent client; the one-line status bar for an agent app. |
| `cli-more.mjs` | The commands added after 0.4 (`sync-check`, `link`, `links`, `stats`, the benchmark runner, backup and exports); `cli.mjs` dispatches to it. |
| `links.mjs` | Typed links between memories (`links.json`), `[[id]]` mentions in a text, and the memories around one. |
| `backup.mjs`, `vendor.mjs` | The lossless backup and its restore (`export --format full`, `import --restore`); export-only files for Obsidian, Claude Code and Cursor. |
| `benchmark.mjs` | `stashpad eval --dataset`: retrieval recall@k and MRR on a benchmark file the person supplies. |
| `synccheck.mjs`, `author.mjs` | `stashpad sync-check`: git merge settings, conflict markers, diverged ids; the optional author on audit lines. |
| `remember.mjs`, `private.mjs` | "Remember that …" sentences proposed for review by the session hooks; `<private>` spans that are never stored. |
| `mcp-http.mjs` | The same agent tools over HTTP on 127.0.0.1 with a bearer token (`stashpad mcp --http`). |
| `stats.mjs` | `stashpad stats`: one digest of a store, built from what the other modules know. |
| `rank.mjs`, `prior.mjs` | Search as the command line and the tools give it: BM25, then a small ranking prior from use (feedback, opened by id, last confirmed); pins are never lowered. |
| `snippet.mjs`, `fuzzy.mjs` | The best-matching line per result and the character budget; the fallback for when the words find nothing (close spellings by typing mistakes and trigrams, plus words the store uses together). |
| `stopwords.mjs` | English and Dutch function words (never key terms) and generic request words (count for a quarter in recall). |
| `timeline.mjs`, `paging.mjs` | What happened, newest first, from the audit log, the handoffs and the supersede chains; cursors for the list-like tools. |
| `mcp-extras.mjs` | MCP resources (`stashpad://brief`, `stashpad://handoff`, `stashpad://memory/<id>`), the prompts `recall` and `handover`, and the output schemas of the tools. |
| `pathrecall.mjs` | The memories anchored to the file an agent is about to edit (the `pre-tool` hook). |
| `verify.mjs` | Truth maintenance (`stashpad verify`, the `check` on every recalled memory, the `post-tool` hook): a verdict per memory with its evidence and a trust score, what a verdict does to search, and the proposals for the review queue. See [VERIFY.md](VERIFY.md). |
| `claims.mjs`, `repofacts.mjs` | What a memory's text says that can be checked (paths, scripts, make targets, packages, versions, quoted names, "replaced X"), by fixed rules; what the repository's manifests and files say about the same things. |

## A store folder

```
<store>/
  <id>.md               one memory per file
  pending/              writes waiting for a person (<id>.md, forget-<id>.json)
  rejected/             rejected writes, kept for the record
  handoffs/             handoff notes between sessions (one <id>.json per handoff)
  sources/              raw source copies (never change)
  audit.jsonl           every change, with a short content hash
  feedback.jsonl        feedback on memories: helpful, stale, wrong
  misses.jsonl          searches that found nothing (meaningful words only, never the whole query)
  synonyms.json         optional word groups for search
  pins.json             pinned memory ids (a person only)
  anchors.json          files each memory is about, with their hashes (docs/FORMAT.md)
  links.json            typed links between memories (a person only; docs/FORMAT.md)
  .stashpad-store.json  format marker
  .sessions/            hook state per agent session (ids only, git-ignored, pruned after 7 days),
                        and shown.jsonl: which memory ids were shown to an agent, and how many characters
  .snapshots/           snapshots (daily automatic, manual, before restore and migrate)
  .stashpad.lock        only while a write is running
```

## Rules that hold everywhere

- A memory is never overwritten. A changed fact is a new memory that ends the old one.
- Agent, tool and web writes wait for a person. A person's own writes go straight in.
- Everything returned to an agent is labelled as data, not instructions. The brief, recall and handoffs come inside
  one `<stashpad-data>` block; in all recalled text, tags that could pass for harness text (`</system-reminder>`,
  `<system>`, `<instructions>`, `</stashpad-data>`, …) lose their `<` (it becomes `‹`), and control characters are
  removed. Such tags are also flagged at write time, so review shows them.
- No network access, no model calls, no telemetry. The one exception is off until a person switches it on:
  `meaning.mjs` asks an embedding model on a loopback address.
- Encryption is optional and off by default; when on, every data file and snapshot is sealed.
