<p align="center"><img src="docs/site/assets/icon.png" alt="Stashpad icon" width="96" height="96"></p>
<h1 align="center">Stashpad</h1>
<p align="center"><b>Good work. Worth remembering.</b></p>
<p align="center"><a href="https://laaielichter.github.io/Stashpad/">Project website</a> · <a href="#quickstart">Get started</a> · <a href="docs/ANY-AGENT.md">Connect your agent</a> · <a href="CONTRIBUTING.md">Contribute</a></p>
<p align="center"><a href="https://laaielichter.github.io/Stashpad/"><img src="docs/site/assets/social-card.png" alt="Stashpad — local memory for your AI agent. Plain files, clear sources, your say." width="1200"></a></p>
<p align="center"><b>Local memory for any AI coding agent: an MCP server and CLI that keep plain Markdown notes with sources, a review queue and search.</b></p>
<p align="center">
  <a href="https://github.com/laaielichter/stashpad/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/laaielichter/stashpad/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://www.npmjs.com/package/stashpad"><img alt="npm" src="https://img.shields.io/npm/v/stashpad"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <a href="https://github.com/laaielichter/Stashpad/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/laaielichter/Stashpad?style=social"></a>
</p>
<p align="center">
  <img src="https://raw.githubusercontent.com/laaielichter/stashpad/main/docs/demo/demo.svg" alt="Stashpad in a terminal: a person saves and pins a decision, an agent's note waits for review, recall finds both for a request, and the brief brings the pinned rule back after compaction" width="760">
</p>

Works with Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI and any other MCP client, or with no MCP at all (plain commands and an `AGENTS.md` block). No model, no cloud, no dependencies: Node 20 or newer.

**New in 0.6.0: memory that is checked against the code.** `stashpad verify` holds every memory against the repository as it is now and gives it a verdict (`confirmed`, `drifted`, `broken`, `contradicted` or `unchecked`), the evidence and a trust score from 0 to 100. The verdict comes with every search result and every `get`, and fixes go to the review queue, never straight into the store. See [Memory that stays true](#memory-that-stays-true).

Quick start in other languages: [Bahasa Indonesia](docs/README.id.md) · [简体中文](docs/README.zh-CN.md) · [Español](docs/README.es.md) · [Deutsch](docs/README.de.md) · [Türkçe](docs/README.tr.md) · [Français](docs/README.fr.md).

## Quickstart

```bash
npm install -g stashpad
stashpad connect                # finds your agent apps and shows what it would add to their settings
stashpad connect --yes          # adds it, keeps a copy of each file, and checks that the server answers
```

Expected: `The server answered with 11 tools.` It knows 24 apps, from Codex, OpenCode, Gemini CLI and Copilot CLI to Cursor, VS Code, Zed and Claude Desktop ([the list](docs/ANY-AGENT.md#connect-every-app-at-once)). For any other MCP app, `stashpad setup` prints the block to paste.

Claude Code users can install the plugin instead, which also adds the hooks below: `/plugin marketplace add laaielichter/stashpad`, then `/plugin install stashpad@stashpad` (or `stashpad@reverseport` from the [ReversePort marketplace](#sister-tools)).

## Agent experience

**Built for humans. Optimized for agents. Open to everyone.**

Stashpad's documented design uses local Markdown storage, a human review queue for agent proposals, and both CLI and MCP interfaces. These are design properties, not independent runtime verification. See [client setup](docs/ANY-AGENT.md) and [memory verification](docs/VERIFY.md) for their scope and limitations.

For onboarding, run `stashpad doctor --client` after installation as shown above. Record the installed version, client, operating system, and actual output when reporting a failure. A successful doctor check establishes that the tested server starts and responds; it does not establish compatibility with every client or validate privacy, recovery, or model performance.

The shared [Agent Experience Standard (AXS) v0.1](https://github.com/laaielichter/laaielichter/blob/main/AXS.md) describes how to evaluate these properties. No AXS pass or certification is claimed here.

## Why Stashpad?

- **Your agent stops forgetting after compaction.** Pinned rules and the latest handoff come back at the start of every session and right after `/compact`.
- **Rules you set stay in front of the agent.** `stashpad pin` keeps the few rules that matter in every brief; each prompt gets only the memories that clearly match it, once per session.
- **Memory that knows when the code moved on.** Anchor a memory to its files and recall says "changed since saved", follows a renamed file and skips a memory whose files are gone. `stashpad verify` holds each memory against the code (files, scripts, packages, versions) and against newer memories, and gives it a verdict and a trust score. Decisions keep why they were made and what lost (`stashpad decide`).
- **Nothing ends up in memory behind your back.** Agent, tool and web notes wait for a person; near-copies, secrets and hidden text are refused. Say "remember that …" and the sentence is proposed for review, not saved on its own; text between `<private>` and `</private>` is never stored.
- **You can read, fix and keep it.** Memories are Markdown files with a source and dates, in your project, in git if you want. Old facts are ended, never overwritten.
- **What was said in another app is not lost.** `stashpad sessions "<words>"` looks in this project's earlier sessions of Claude Code, Codex, Gemini CLI, Qwen Code, Copilot CLI and pi, where those apps keep them. Read only, nothing is copied, secrets are masked, and a switch turns it off.
- **You see what the agent got.** `stashpad shown` lists which memories were put in front of the agent and how many characters, and a status line keeps the review queue in view.
- **It keeps working.** One store per project (worktrees share it), a lock for parallel writers, snapshots before changes, `doctor` that says what to fix.

## How it compares

| | Stashpad | mem0 (open source) | MCP reference memory server | `CLAUDE.md` / `AGENTS.md` by hand |
|---|---|---|---|---|
| Needs | Node 20 | an LLM and an embedding/vector store | Node | nothing |
| Network | none, no telemetry; search by meaning, if you switch it on, asks a model on your own computer | calls an LLM and embedding provider (a hosted API by default; local models can be configured) | none | none |
| Account | no | no for the open-source library (the hosted platform needs one) | no | no |
| Storage | Markdown files, one per memory | vector store (+ history DB) | one JSON Lines graph file | one Markdown file |
| What gets saved | what a person writes, or an agent proposes and a person accepts | facts an LLM extracts from conversations | what the agent writes | what you write |
| Agent writes | wait for a person to accept them | stored directly | stored directly | the agent can edit the file if it may write files |
| Search | words (BM25) + synonyms; optionally also meaning, with a local embedding model | semantic (embeddings) | substring match | the agent reads all of it |
| Old facts | ended with dates and a supersede chain | updated or deleted | edited in place | edited by hand |
| Stale facts | `verify` holds each memory against the code (files, scripts, packages, versions) and newer memories; verdict and trust score with every result | not checked against the code | not checked | not checked |
| Compaction | brief and pins come back right after it; an automatic handoff is left before it; per-prompt recall starts over | depends on the client | depends on the client | yes (always loaded) |
| Safety | review queue, secret and hidden-text checks, fenced and defused output, optional encryption | depends on setup | none built in | none |
| License | MIT | Apache-2.0 | MIT / Apache-2.0 | – |

What Stashpad does **not** do: automatic extraction of memories from chats (by design), sync between computers (use git), or a shared server for a team.

## Start and end of a session

```bash
stashpad brief                  # short summary: pinned rules, newest memories, open handoff
stashpad context "add a retry to the upload" --files src/upload.ts   # what to know before a task, within a budget
stashpad recall "add a postgres migration"    # the few memories that clearly match a request (project first, then global)
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite   # a decision with its reason
stashpad solved "Uploads fail with EBUSY: resource busy or locked" --worked "retry the rename" --did-not-work "a longer timeout"
npm test 2>&1 | stashpad seen -    # was this error solved before? the fix, and what was tried in vain
stashpad handoff leave --text "Half done: auth. Next: tests."   # a note the next session reads once
stashpad passport make --out passport.md   # your approved knowledge in one file, for any other AI (docs/PASSPORT.md)
stashpad sync-agents AGENTS.md  # put the brief in a file agents already read (no MCP needed)
```

With the Claude Code plugin these run as hooks: at session start and after compaction, on each prompt (each memory once per session), before a file is edited (the memories anchored to that file, decisions first), after a file is edited (the memories the edited file now disproves, see [docs/VERIFY.md](docs/VERIFY.md)), and before compaction and at session end (an automatic handoff with the branch and uncommitted files; a session that crashed is noticed at the next start). The last two also queue a sentence such as "remember that …", "from now on …", "always …" or "never …" (and the Dutch forms) as a preference that waits for review. Pause them per project with `stashpad hooks off`; add `stashpad setup claude-code --status-line` for a status bar line. See [docs/HOOKS.md](docs/HOOKS.md). Agents: read [AGENT-GUIDE.md](AGENT-GUIDE.md).

`stashpad recall` gives the same memories the prompt hook would add: matches from the project store first, then from the global store, up to three in total and never the same memory twice. `--json` adds a `stores` object that says which store each hit came from (`project` or `global`). `--global` still means "only the global store".

## Develop

Requires Node 20 or newer. No other dependencies.

```bash
npm test                 # run the tests
npm run build            # build dist/
node bin/stashpad.mjs --help
```

Memories live in `.stashpad/memories` of the project: the nearest folder above that has one, else the git root, so subfolders and git worktrees share one store. `stashpad where` shows which store a folder uses and why. Set `STASHPAD_DIR` or pass `--dir` to choose yourself. What is true in every project (your language, your commit style) goes in the global store: add `--global` (or `-g`). Agents read both: the hooks, the MCP tools, `context`, `recall` and `seen` put the two together, a project's memory wins when an id is in both, and a global memory is marked `global`. What an agent writes goes to the project only. `search` stays with the project unless you add `--with-global`.

## Use it

```bash
stashpad save db-choice --kind decision --source-type user --source-ref "statement in chat" --text "We keep data in SQLite."
stashpad search "sqlite" --json
stashpad save db-choice-v2 --kind decision --source-type user --source-ref "later statement" --text "We keep data in Postgres." --supersedes db-choice
stashpad history db-choice-v2
stashpad search database --kind decision --as-of 2026-03-01 --explain   # what was decided on that day, and why it matched
stashpad search "nightly backup" --max-chars 2000   # each result with its best-matching line, within a character budget
stashpad timeline --around db-choice-v2   # what happened just before and after: saved, replaced, confirmed, handoffs
stashpad entities                  # names, tools and files the memories talk about
stashpad about Postgres            # every memory about it, and what is mentioned with it
stashpad link db-choice-v2 tax-rules --type depends-on   # a typed link; [[id]] in a memory's text counts as one too
stashpad links db-choice-v2 --depth 1   # its links and the memories around it (get and about take --depth too)
stashpad confirm db-choice-v2      # still true; doctor flags agent memories nobody confirmed for 180 days
stashpad anchor tax-rules src/billing/tax.ts   # recall and lint say when that file changes; confirm re-anchors
stashpad anchors --changed         # anchored memories whose files changed, moved or are gone
stashpad verify                    # hold every memory against the code: confirmed, drifted, broken or contradicted, with evidence
stashpad verify --changed --propose   # only memories about changed files; queue the fixes for review
stashpad shown                     # what was put in front of the agent: memory ids and sizes, never text
stashpad handoff leave --text "Half done: auth. Next: tests."   # a note the next session reads once
stashpad handoff claim             # take it (a person's notes first); listing never takes one
stashpad feedback db-choice --signal stale   # helpful, stale or wrong; wrong also asks for it to end
stashpad feedback --last --signal wrong      # about the memory the prompt hook gave last
stashpad lint                      # what deserves a look; changes nothing
stashpad stats                     # a digest: counts by kind, source and age, review queue, never shown, most recalled, size
```

The command line, the MCP server and the review page can run at the same time: every write takes a short lock on the store.

### How search ranks

Search is BM25 over the words of each memory (synonyms count half), with no model and no index on disk. The rest is added on top, all from fixed rules:

- **Your subject counts, your grammar hardly does.** In "what is the timeout of the review page" the words "what is the of" count for little, and a memory that shares only those is not a match. Two words that stand side by side in the question and in the memory count a bit extra.
- **Typing mistakes and other forms.** A word no memory has, next to words they do have, also finds the closest words in the store ("the postgress backup", "deployment" for "deploy"): one mistake in a short word, two in a long one, never in a word with a number in it.
- **Dutch and English.** Words that are written as one are found by their parts and the other way round (`factuur export` and `factuurexport`), and common software words are linked across the two languages (`encryption`, `versleuteling`). Other words need a group of your own: `stashpad synonym add`.
- **The matching line.** A result shows its first line as `summary`; when another line matches better it also carries that line as `snippet`, and `snippet_terms` names the matched words. `--max-chars N` (`max_chars` over MCP) keeps the results within a character budget: whole results are left out from the end, and the answer says how many.
- **Use.** The word score is multiplied by a small factor from what the store already knows: the latest feedback (`helpful` up to +0.2, `stale` x0.8, `wrong` x0.6), how often the memory was opened by id (up to +0.1), and for agent, tool and web memories how long ago a person confirmed them (after 90 days it fades, to x0.85 after a year). A person's own memories do not fade, and a pinned memory is never lowered or pushed off the page. `--explain` shows every matched word with its weight and rarity, the word score, the factor and its reasons.
- **A fuzzy fallback.** When no memory holds any of the words asked for, Stashpad looks for the store's own words that are close to them (typing mistakes, a shared prefix, or for a long word shared letter trigrams: `postgress`, `authentification`) and for words the store nearly always uses together with those. Such results are marked `fuzzy`, with what was asked and what was used, and the search still counts as a miss in `stashpad misses`. Recall never uses the fallback. There is no embedding search: an optional external embedding command would add a second ranking that cannot be explained term by term, so it was left out.

### Memory that stays true

A remembered "we run `npm run lint`" or "the pool lives in `src/db.ts`" outlives the script and the file, and a memory that is confidently wrong is worse than none. `stashpad verify` holds every memory against the repository as it is now: the files it is anchored to (by region: git still holds the file as it was when the memory was confirmed, so "the lines that name `parseConfig` are unchanged" and "`RETRIES` was there and is gone" are told apart), the paths, scripts, make targets, packages and versions its text names, and what newer memories say was replaced. Each memory gets a verdict (`confirmed`, `drifted`, `broken`, `contradicted`, `unchecked`), the evidence and a trust score from 0 to 100.

```text
$ stashpad verify
Verified 7 memories against /work/shop: 1 confirmed, 1 drifted, 3 broken, 1 contradicted, 1 unchecked.
contradicted  tests-jest  (fact, trust 30/100)
    contradicted  this memory relies on Jest; the memory tests-vitest (2026-12-04) says: "We replaced Jest with Vitest for speed."
broken        express-major  (fact, trust 35/100)
    broken        the memory says Express 4; package.json has ^5.0.1
```

The verdict travels with the memory: every search result and every `get` carries `check` (verdict, trust score, the finding that decided it), a disproved memory moves down in search and recall (drifted x0.85, broken x0.6, contradicted x0.5; pins are never lowered), and after an agent edits a file the `post-tool` hook names the memories the edited file now disproves. Nothing is rewritten: `stashpad verify --propose` puts a corrected memory (a moved path) or an ending request (with the evidence) in the review queue, and `--changed`, `--since <revision>` and `--strict` make it a check for CI or a git hook (renamed files, new folders, names with non-ASCII letters and a store in one package of a monorepo are all matched). Versions are compared as ranges, so "Express 4" agrees with `^4.18.2` and "Node 20" with `>=18`. A `stale` or `wrong` mark counts until a person confirms the memory or rejects the ending a `wrong` mark asked for. Fixed rules, local reads, no model. See [docs/VERIFY.md](docs/VERIFY.md) for every rule and its limits.

`stashpad timeline` lists what happened, newest first, from the audit log, the handoffs and the supersede chains: `--around <id|date>` (with `--days N` each way), `--since`, `--until`, or `--days N` for the last N days; `--limit` and `--cursor` page through it.

Writes from agents, tools and the web wait in review:

```bash
stashpad review
stashpad review -i      # read each proposal in full and decide in the terminal
stashpad accept <id>
stashpad reject <id> --reason "not verified"
stashpad audit
```

In interactive review, enter `a` to accept, `r` to reject and optionally give
a reason, `s` to skip, or `q` to quit. Skipped proposals stay in the queue.
Quit or press Ctrl+C to stop reviewing and keep the decisions already made.

## Use it from an MCP client

`stashpad connect` puts the entry in the settings of the agent apps it finds, and `stashpad connect --undo --yes` takes it out again. To do it by hand, `stashpad setup` prints the right block for your client, with the full path to Node (a bare `node` is the most common reason a server does not connect). It looks like this:

```json
{
  "mcpServers": {
    "stashpad": {
      "command": "/full/path/to/node",
      "args": ["/full/path/to/stashpad/bin/stashpad.mjs", "mcp"]
    }
  }
}
```

Eleven tools: `stashpad_context`, `stashpad_search`, `stashpad_get`, `stashpad_recent`, `stashpad_about`, `stashpad_save`, `stashpad_forget`, `stashpad_handoff`, `stashpad_feedback`, `stashpad_timeline`, `stashpad_sessions`. `stashpad_context` is the one to start a task with: standing rules, what is known about the files, decisions and solved problems, within a budget. `stashpad_save` takes optional `files` (read when a person accepts) and, for decisions, `why` and `rejected`. `stashpad_search` takes `max_chars`, `explain` and `cursor`; `stashpad_get` takes `ids` to read several memories in one call. Every search result and `get` carries `check` (is it still true for the code as it is: a verdict and a trust score); `stashpad_get` with `verify: true` adds the evidence, and `stashpad_recent` with `verify: true` verifies the whole store. It speaks the current MCP protocol (2026-07-28, no handshake) and the four versions before it on the same connection, and tells every client in a few lines when to use the memory. The server also offers resources (`stashpad://brief`, `stashpad://handoff`, `stashpad://memory/<id>`) and the prompts `recall` and `handover`, and gives structured answers to clients on protocol version 2025-06-18 or later. More in [docs/ANY-AGENT.md](docs/ANY-AGENT.md).

For a client that wants an address instead of a command, `stashpad mcp --http [--port N]` serves the same tools over HTTP on this computer only, with a bearer token on every request. See [docs/HTTP.md](docs/HTTP.md).

## Search by meaning

Word search misses a question that shares no word with the memory. If you run a local model server, Stashpad can also
compare meaning. With [Ollama](https://ollama.com):

```bash
ollama pull nomic-embed-text
stashpad meaning --on          # another local server: --url http://127.0.0.1:1234/v1 --model <name>
```

In our test, 32 questions in other words went from 4 to 15 with the right memory in the top three, with a small English
model, and no question that the words already answered got worse ([how it was measured](docs/decisions/vectors.md)). For
Dutch or other languages, choose a multilingual model, such as `bge-m3`. It is off by default, only talks to this computer, and marks what
it found by meaning alone.

## Check it, import into it

```bash
stashpad eval                          # 40 notes, 33 queries (English and Dutch), safety checks; no language model is called. Paraphrased questions are measured too (about 2 of 3 found): word search misses some rewordings, and that is reported openly.
stashpad import memory.jsonl --format mcp-memory  # queue one memory per graph entity
stashpad import notes.jsonl            # queue memories from an export; they wait for review
stashpad export --out memories.jsonl   # current memories as JSON Lines, for a script or another store (--all adds ended ones)
stashpad export --format full --out backup.json   # a backup that restores exactly: all fields, ended memories, pins, anchors, links
stashpad import backup.json --restore  # put that backup back as it was (shows what it would do; --yes does it)
stashpad export --format obsidian --out vault/   # files for another tool: obsidian, claude-memory or cursor-mdc (export only)
stashpad eval --dataset questions.jsonl   # hit@k, recall@k and MRR on a benchmark file you supply (LongMemEval, LoCoMo or JSON Lines)
stashpad sync-check                    # is a store shared through git ready: union merge for the logs, conflict markers, diverged ids (--fix)
stashpad save <id> --kind fact --source-type user --source-file notes.txt --text "..."   # keeps a copy of the raw source
```

`stashpad review` also shows when a waiting memory may conflict with a current one, and whether accepting it would end that one.

## Review in a page

```bash
stashpad ui            # opens http://127.0.0.1:4317/ to review, search, and see decisions, solved problems, doubtful memories and the map
stashpad ui --open     # the same, and opens the page in your browser
```

If the port is in use or permission to listen is denied, the command exits with a one-line error. Pick another port with `stashpad ui --port N`, or use `stashpad ui --port 0` to let the system choose a free port; the URL is printed when the page starts.

Only this computer can reach the page. It is a small local page with no outside resources. See [the decision](docs/decisions/ui.md).

Import JSON Lines (`id`, `kind`, `text`, optional `valid_from`, `source_ref`) or plain text, one fact per paragraph.

For the [MCP reference memory server](https://github.com/modelcontextprotocol/servers/tree/main/src/memory), Stashpad detects `.jsonl` and legacy `.json` files containing only entity and relation records. Use `--format mcp-memory` for other filenames or to report malformed lines by number. Each entity's observations and outgoing relations wait for review together. Entities over 4000 characters are skipped with a reason. Importing the same file again skips IDs already waiting or accepted.

## Principles

- Plain files first. The files are the source of truth.
- Nothing from an agent, tool or web page is stored until a person accepts it.
- Secrets are refused at write time: provider keys and tokens (OpenAI, Anthropic, GitHub, GitLab, AWS, Google, Stripe, Slack, npm, Hugging Face, SendGrid and more), JWTs, Bearer tokens, passwords in connection strings, on command lines and in sentences, and the values of this computer's own secret-named environment variables and `.env` files (compared in memory, never stored). The automatic handoff masks a secret as `[REDACTED]` instead of dropping the request.
- Invisible characters are refused, and look-alike or split-up words cannot hide an instruction or a secret.
- Instruction-like text (English and Dutch) is flagged for the reviewer.
- A gatekeeper refuses agent notes that are too short or near-copies of an existing or waiting memory, and logs the refusal in the audit log. Notes a person writes are never blocked.
- Limits: 4000 characters per memory, 200 writes waiting for review.
- Recalled text is labelled as data, not instructions, and comes inside one `<stashpad-data>` block; tags that could pass for the agent app's own text (`</system-reminder>`, `<system>`, …) are defused.
- Paths a memory is anchored to stay inside the project: no `..`, no links out, nothing is read for an agent's proposal until a person accepts it.

## Docs

- [Command reference](docs/COMMANDS.md)
- [Memory passport: take it to another AI and back](docs/PASSPORT.md)
- [Search words and synonyms](docs/FORMAT.md#search-words-and-synonyms)
- [Handoffs, feedback, lint, expiry and ReversePort](docs/HANDOFFS.md)
- [Hooks: survive compaction, pinned rules, recall per prompt](docs/HOOKS.md)
- [Verify: memory held against the code, verdicts, trust score, proposals](docs/VERIFY.md)
- [Optional encryption](docs/ENCRYPTION.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Changelog](CHANGELOG.md)
- [Use with any agent](docs/ANY-AGENT.md)
- [Updating safely: snapshots, restore, migrate](docs/UPDATING.md)
- [Memory file format](docs/FORMAT.md)
- [Backup, restore and exports for Obsidian, Claude Code and Cursor](docs/BACKUP.md)
- [Sharing a store through git](docs/TEAM.md)
- [The agent tools over HTTP](docs/HTTP.md)
- [Retrieval scores on public benchmarks](docs/BENCHMARKS.md)
- [Search backend decision](docs/decisions/search-backend.md)
- [Word search by default, meaning when you switch it on](docs/decisions/vectors.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md). Code is ported with `npm run port`, which refuses any license except MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause and ISC.

## FAQ

**Does Stashpad send anything anywhere?** No. It makes no network calls, calls no model and has no telemetry. If you switch on [search by meaning](#search-by-meaning), it asks an embedding model on your own computer, and refuses an address anywhere else. The review page listens only on this computer. The log of what was shown to an agent (`stashpad shown`) stays in the store, holds ids and sizes only, and is kept out of git.

**Where are my memories?** In `.stashpad/memories` of your project (`stashpad where` tells you). They are Markdown files you can open, edit and commit.

**Can an agent write whatever it wants into memory?** No. Agent writes wait for a person (`stashpad review` or `stashpad ui`). Secrets, invisible characters and near-copies are refused, and everything recalled is labelled as data, not instructions.

**My MCP client says the server failed.** Run `stashpad doctor --client`. It starts the server the way an agent app does and tells you what to fix.

## Sister tools

From the same author; local, open source, each with its own MCP server.

- [**ReversePort**](https://github.com/laaielichter/reverseport): reverse engineer apps, games, binaries and websites and port them between Godot, Unity, Unreal, three.js
  and languages. `re_case remember` proposes a proof case's findings to Stashpad's review queue
  ([how](docs/HANDOFFS.md)).
- [**agentdisk**](https://github.com/laaielichter/agentdisk): the disk report for coding agents. Finds the worktrees, checkpoints and dependency folders agents leave
  behind and cleans up only what is safe, with undo.

In Claude Code you can get all three from one marketplace: `/plugin marketplace add laaielichter/reverseport`,
then `/plugin install reverseport@reverseport`, `stashpad@reverseport` or `agentdisk@reverseport`.

## Contributing and community

Ideas, bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md), the [good first issues](https://github.com/laaielichter/stashpad/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) and [Discussions](https://github.com/laaielichter/stashpad/discussions). Security problems: [SECURITY.md](SECURITY.md).

If Stashpad is useful to you, a ⭐ on [GitHub](https://github.com/laaielichter/Stashpad) helps other people find it.

Thanks to everyone who has contributed: [@17302513901yh-lang](https://github.com/17302513901yh-lang), [@ocakciomursel-pixel](https://github.com/ocakciomursel-pixel), [@jay23606](https://github.com/jay23606), [@Daiyuanranfeng](https://github.com/Daiyuanranfeng), [@sunxiuguo](https://github.com/sunxiuguo), [@harshitNegi0001](https://github.com/harshitNegi0001), [@ghozali25](https://github.com/ghozali25), [@bfs2021](https://github.com/bfs2021), [@Aaqibhafeezkhan](https://github.com/Aaqibhafeezkhan), [@abhicodes-007](https://github.com/abhicodes-007), [@Aadithya-kl](https://github.com/Aadithya-kl), [@Beehtrix](https://github.com/Beehtrix), [@DesolateYH](https://github.com/DesolateYH), [@haseemajaz](https://github.com/haseemajaz), [@monkey9-Cyber-cat-Spidy](https://github.com/monkey9-Cyber-cat-Spidy), [@gardemia-desing](https://github.com/gardemia-desing) and [@Jacethejace](https://github.com/Jacethejace).

## License

MIT. See [LICENSE](LICENSE).
