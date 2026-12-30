<p align="center"><a href="https://laaielichter.github.io/Stashpad/"><img src="docs/site/assets/social-card.png" alt="Stashpad: one memory for every AI agent. Plain files, clear sources, your say." width="1200"></a></p>
<h1 align="center">Stashpad</h1>
<p align="center"><b>One local memory for every AI agent you use.</b><br>Plain Markdown notes with sources, a review queue for what agents write, and checks against your code.</p>
<p align="center">
  <a href="https://www.npmjs.com/package/stashpad"><img alt="npm" src="https://img.shields.io/npm/v/stashpad?color=6e5486"></a>
  <a href="https://github.com/laaielichter/Stashpad/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/laaielichter/Stashpad/actions/workflows/ci.yml/badge.svg"></a>
  <a href="docs/ANY-AGENT.md#which-mcp-versions"><img alt="MCP 2026-07-28 and older" src="https://img.shields.io/badge/MCP-2026--07--28_and_older-6e5486"></a>
  <a href="package.json"><img alt="No runtime dependencies" src="https://img.shields.io/badge/dependencies-0-6e5486"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6e5486"></a>
  <a href="https://github.com/laaielichter/Stashpad/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/laaielichter/Stashpad?style=social"></a>
</p>
<p align="center"><a href="#quickstart">Quickstart</a> · <a href="#what-your-agent-gets">For agents</a> · <a href="#what-you-get">For you</a> · <a href="#how-it-compares">Compare</a> · <a href="#docs">Docs</a> · <a href="https://laaielichter.github.io/Stashpad/">Website</a></p>

An agent forgets. It forgets after compaction, in the next session, and when you open another app. Stashpad keeps what matters in Markdown files in your project, and gives it back to any agent that asks: Claude Code, Codex, OpenCode, Cursor, VS Code, Gemini CLI, Copilot CLI and every other MCP client, or an agent with only a shell. No cloud, no account, no model needed. [See which clients people have tested](docs/TESTED-WITH.md).

**New in 0.9.0: one memory for every agent on your computer.** `stashpad connect` puts it in the agent apps you have, `stashpad sessions` finds what was said in another app, your global rules reach every client, and search can also compare meaning with a model on your own computer. See the [changelog](CHANGELOG.md).

Quick start in other languages: [Bahasa Indonesia](docs/README.id.md) · [简体中文](docs/README.zh-CN.md) · [Español](docs/README.es.md) · [Deutsch](docs/README.de.md) · [Türkçe](docs/README.tr.md) · [Français](docs/README.fr.md) · [Čeština](docs/README.cs.md) · [Português](docs/README.pt-BR.md).

## Quickstart

```bash
npm install -g stashpad
stashpad connect                # finds your agent apps and shows what it would add to their settings
stashpad connect --yes          # adds it, keeps a copy of each file, and checks that the server answers
```

You should see `The server answered with 11 tools.` Restart your agent app and ask: *"What do you remember about this project?"*

It knows 24 apps ([the list](docs/ANY-AGENT.md#connect-every-app-at-once)), and `stashpad connect --undo --yes` takes it out again. If something does not work, `stashpad doctor --client` starts the server the way an app does and says what to fix.

Try the [ten-minute Tasklet tutorial](docs/TUTORIAL.md) for a walkthrough with a fictional project.

<details>
<summary><b>Claude Code plugin</b> (adds the hooks: memory at session start, after compaction, per prompt and per file)</summary>

```text
/plugin marketplace add laaielichter/stashpad
/plugin install stashpad@stashpad
```

It is also in the [ReversePort marketplace](#sister-tools), as `stashpad@reverseport`. Pause the hooks per project with `stashpad hooks off`. What each hook does: [docs/HOOKS.md](docs/HOOKS.md).
</details>

<details>
<summary><b>Any other MCP app</b> (settings to paste)</summary>

`stashpad setup` prints the block for your client, with the full path to Node (a bare `node` is the most common reason a server does not connect):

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

For a client that wants an address, `stashpad mcp --http` serves the same tools on this computer only, with a bearer token: [docs/HTTP.md](docs/HTTP.md).
</details>

<details>
<summary><b>No MCP at all</b> (a shell, or a file the agent reads)</summary>

Any agent that can run a command can use `stashpad context`, `search`, `save` and `brief`. Or run `stashpad sync-agents AGENTS.md` to put the brief in a file the agent already reads. A chat in a browser can read a [memory passport](docs/PASSPORT.md).
</details>

<p align="center">
  <img src="https://raw.githubusercontent.com/laaielichter/stashpad/main/docs/demo/demo.svg" alt="Stashpad in a terminal: a person saves and pins a decision, an agent's note waits for review, recall finds both for a request, and the brief brings the pinned rule back after compaction" width="760">
</p>

## What your agent gets

| Tool | What it is for |
|---|---|
| `stashpad_context` | **Start here.** What to know before a task: standing rules, what is known about the files, decisions and solved problems, within a budget |
| `stashpad_search` · `stashpad_get` · `stashpad_recent` · `stashpad_about` | Find a memory by words, read it with its source, see the newest, or everything about one name |
| `stashpad_sessions` | What was said in earlier sessions in this project, also in another app |
| `stashpad_save` · `stashpad_forget` | Propose a memory or its ending. A person accepts it |
| `stashpad_handoff` | Leave a note for the next session, or take the one that is waiting |
| `stashpad_feedback` · `stashpad_timeline` | Say that a memory was helpful, stale or wrong; see what happened around a date |

- **It knows whether a memory is still true.** Every result carries a verdict and a trust score, checked against the code as it is now.
- **Answers stay small.** Budgets in characters, the matching line instead of the whole note, several memories in one call.
- **It knows when to look.** Every client gets a few lines on when to search, propose or hand over, also without the skill or the hooks.
- **Old and new clients both work.** MCP 2026-07-28 and the four versions before it, on one connection.

Agents: read [AGENT-GUIDE.md](AGENT-GUIDE.md), or [llms.txt](llms.txt) for a short index.

## What you get

- **Nothing ends up in memory behind your back.** Agent, tool and web notes wait for your yes. Near-copies, secrets and hidden text are refused, and text between `<private>` and `</private>` is never stored.
- **Your rules stay in front of the agent.** `stashpad pin` keeps the few that matter in every brief. With the Claude Code plugin they also come back right after `/compact`.
- **You can read, fix and keep it.** One Markdown file per memory, with a source and dates, in your project and in git if you want. Old facts are ended, never overwritten.
- **Decisions keep their reason,** and what was rejected (`stashpad decide`). Solved problems keep what did not work (`stashpad solved`).
- **You see what the agent got.** `stashpad shown` lists which memories were put in front of it, and `stashpad ui` is a local page to review, search and tidy up.
- **It keeps working.** One store per project (git worktrees share it), a lock for parallel writers, snapshots before changes, and optional [encryption](docs/ENCRYPTION.md).

## Memory that stays true

A memory that is confidently wrong is worse than none. `stashpad verify` holds each one against the repository as it is now: files, scripts, packages, versions, and newer memories.

```text
$ stashpad verify
Verified 7 memories against /work/shop: 1 confirmed, 1 drifted, 3 broken, 1 contradicted, 1 unchecked.
contradicted  tests-jest  (fact, trust 30/100)
    contradicted  this memory relies on Jest; the memory tests-vitest (2026-12-04) says: "We replaced Jest with Vitest for speed."
broken        express-major  (fact, trust 35/100)
    broken        the memory says Express 4; package.json has ^5.0.1
```

A disproved memory moves down in search, and `stashpad verify --propose` puts the fix in your review queue. `--changed` and `--strict` make it a check for CI. Fixed rules, no model. Every rule and its limits: [docs/VERIFY.md](docs/VERIFY.md).

## Search by meaning

Word search misses a question that shares no word with the memory. If you run a local model server, Stashpad can also compare meaning. With [Ollama](https://ollama.com):

```bash
ollama pull nomic-embed-text
stashpad meaning --on          # another local server: --url http://127.0.0.1:1234/v1 --model <name>
```

In our test, 32 questions in other words went from 4 to 15 with the right memory in the top three, with a small English model, and no question that the words already answered got worse ([how it was measured](docs/decisions/vectors.md)). For Dutch or other languages, choose a multilingual model, such as `bge-m3`. It is off by default, only talks to this computer, and marks what it found by meaning alone. How the word search ranks: [docs/SEARCH.md](docs/SEARCH.md).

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

## Commands you will use

```bash
stashpad context "add a retry to the upload" --files src/upload.ts   # what to know before a task
stashpad search "sqlite"                                             # find a memory
stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite
stashpad solved "Uploads fail with EBUSY" --worked "retry the rename" --did-not-work "a longer timeout"
npm test 2>&1 | stashpad seen -                                      # was this error solved before?
stashpad handoff leave --text "Half done: auth. Next: tests."        # a note the next session reads once
stashpad review -i                                                   # decide on what agents proposed
stashpad save my-language --kind preference --source-type user --source-ref "my own rule" --text "Answer in Dutch." --global
```

Memories live in `.stashpad/memories` of the project: the nearest folder above that has one, else the git root. `stashpad where` shows which store a folder uses and why; `STASHPAD_DIR` or `--dir` chooses another. What is true in every project goes in the global store (`--global`). Agents read both, a project's memory wins when an id is in both, and what an agent writes goes to the project only.

<details>
<summary><b>More commands</b></summary>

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

In `stashpad review -i`, enter `a` to accept, `r` to reject, `s` to skip or `q` to quit. Skipped proposals stay in the queue. `stashpad review` also shows when a waiting memory may conflict with a current one.
</details>

<details>
<summary><b>Import, export and check</b></summary>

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

Import JSON Lines (`id`, `kind`, `text`, optional `valid_from`, `source_ref`) or plain text, one fact per paragraph.

For the [MCP reference memory server](https://github.com/modelcontextprotocol/servers/tree/main/src/memory), Stashpad detects `.jsonl` and legacy `.json` files containing only entity and relation records. Use `--format mcp-memory` for other filenames or to report malformed lines by number. Each entity's observations and outgoing relations wait for review together. Entities over 4000 characters are skipped with a reason. Importing the same file again skips IDs already waiting or accepted.
</details>

<details>
<summary><b>Review in a page</b></summary>

```bash
stashpad ui            # opens http://127.0.0.1:4317/ to review, search, and see decisions, solved problems, doubtful memories and the map
stashpad ui --open     # the same, and opens the page in your browser
```

If the port is in use or permission to listen is denied, the command exits with a one-line error. Pick another port with `stashpad ui --port N`, or use `stashpad ui --port 0` to let the system choose a free port; the URL is printed when the page starts.

Only this computer can reach the page. It is a small local page with no outside resources. See [the decision](docs/decisions/ui.md).
</details>

Every command with examples: [docs/COMMANDS.md](docs/COMMANDS.md).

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
- [How search ranks](docs/SEARCH.md)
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

## Develop

Node 20 or newer, nothing to install.

```bash
npm test                 # run the tests
npm run build            # build dist/
node bin/stashpad.mjs --help
```

## Contributing and community

Ideas, bug reports and pull requests are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [good first issues](https://github.com/laaielichter/stashpad/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22). Security problems: [SECURITY.md](SECURITY.md).

If Stashpad is useful to you, a ⭐ on [GitHub](https://github.com/laaielichter/Stashpad) helps other people find it.

Thanks to everyone who has contributed: [@17302513901yh-lang](https://github.com/17302513901yh-lang), [@ocakciomursel-pixel](https://github.com/ocakciomursel-pixel), [@jay23606](https://github.com/jay23606), [@Daiyuanranfeng](https://github.com/Daiyuanranfeng), [@sunxiuguo](https://github.com/sunxiuguo), [@harshitNegi0001](https://github.com/harshitNegi0001), [@ghozali25](https://github.com/ghozali25), [@bfs2021](https://github.com/bfs2021), [@Aaqibhafeezkhan](https://github.com/Aaqibhafeezkhan), [@abhicodes-007](https://github.com/abhicodes-007), [@Aadithya-kl](https://github.com/Aadithya-kl), [@Beehtrix](https://github.com/Beehtrix), [@DesolateYH](https://github.com/DesolateYH), [@haseemajaz](https://github.com/haseemajaz), [@monkey9-Cyber-cat-Spidy](https://github.com/monkey9-Cyber-cat-Spidy), [@gardemia-desing](https://github.com/gardemia-desing), [@Jacethejace](https://github.com/Jacethejace), [@Bluesachinkr](https://github.com/Bluesachinkr), [@goooseby](https://github.com/goooseby), [@AryanPatel03](https://github.com/AryanPatel03), [@Sinan2114](https://github.com/Sinan2114), [@tondad80-dev](https://github.com/tondad80-dev) and [@jsksjosk199-lang](https://github.com/jsksjosk199-lang).

## License

MIT. See [LICENSE](LICENSE).
