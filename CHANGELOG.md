# Changelog

## Unreleased

- **`stashpad restore <snapshot>` shows what it would change:** without `--yes` it now lists the memories a restore would bring back, remove, end or give other text, plus changes to waiting writes, handoffs, pins and the anchors, synonyms and feedback files, instead of only "Would put snapshot X back". When nothing differs it says so, and `--json` gives the same as one object. Memories are compared by their opened content, so in an encrypted store an unchanged memory is not listed. The preview writes nothing. Thanks to @Beehtrix! (#24, #154)

- **The README quick start in Spanish** (`docs/README.es.md`): the description, Quickstart, Why Stashpad? and the start and end of a session, following README version 0.4, with a link from the English README. Thanks to @gardemia-desing! (#78, #153)

- **Help for one command:** `stashpad help <command>` and `<command> --help` now print only that command's lines instead of the whole 83-line help, `stashpad help` on its own prints the full help instead of "Unknown command", and `help <typo>` is a usage error (exit 2) with a "Did you mean" hint. A test keeps the per-command help in step with the full help. Thanks to @ghozali25! (#77, #151)

- **`stashpad shown --clear` refuses a filter:** `shown --clear --since <day>` (and `--today` or `--session <id>`) used to ignore the filter and empty the whole log, even for a day that matched nothing or was not a real date. A filter with `--clear` now prints one line and the help pointer with exit code 2 and removes nothing; `shown --clear` on its own works as before. Thanks to @DesolateYH! (#144, #147)

- **`stashpad audit <typo>` says there is no such memory:** an id with nothing in the audit log and no memory file used to get `No changes recorded yet.` at exit 0, as if the whole store had no history. It now gets the same `no memory named` (or invalid id) message as `get` and `history` with exit code 1, also with `--json`; a memory that exists but has nothing recorded prints `No changes recorded for "<id>".`, and an id with recorded changes prints them as before, also when its file is gone. Thanks to @abhicodes-007! (#145, #148)

- **`stashpad feedback --last --signal bogus` is always a usage error:** the signal was only checked after the last prompt-hook memory was looked up, so the typo exited 1 unless the hook had given exactly one memory. It is now checked first, with the same message as `feedback <id>` and exit code 2; `feedback --last` with no signal or a valid one works as before. Thanks to @ghozali25! (#139, #149)

- **The README quick start in Simplified Chinese** (`docs/README.zh-CN.md`): the description, Quickstart, Why Stashpad? and the start and end of a session, following README version 0.4, with a link from the English README. A new test checks every translated page's version line, that the English README links to it and that its links resolve. Thanks to @17302513901yh-lang! (#78, #138)

- **`stashpad shown --today --since <day>` is a usage error:** `shown` used to keep `--today` and quietly drop the `--since` day, in either order, so the command gave fewer rows without saying why. Giving both now prints one line and the help pointer with exit code 2, before the log is read; `--today`, `--since` and `--session` on their own, and a day filter with `--session`, work as before. Thanks to @abhicodes-007! (#140, #143)

- **An unknown `import --format` is a usage error:** `import notes.txt --format bogus` used to read the file first and then fail like a store problem (`Error:`, exit code 1), and with a missing file it complained about the file instead of the format. The format is now checked before the file is read, with one line, the help pointer and exit code 2, like `export --format`; `jsonl`, `text` and the default from the file name work as before. Thanks to @ghozali25! (#132, #142)

- **`stashpad restore <name>` checks the name before it previews:** without `--yes`, `restore` used to promise a restore for any name, even `nosuch` or `../../etc`, that the real run with `--yes` then refused. The preview now checks the name the same way first and answers a wrong one with the same message and exit code 1; a real snapshot keeps its two-line preview and `--json` dry-run, and a refused preview changes nothing. Thanks to @17302513901yh-lang! (#127, #137)

- **A wrong `save` option is a usage error:** `save` and `decide` with an unknown `--kind` or `--source-type`, or a `--valid-from` / `--expires` that is not a real date, used to answer like a store problem (`Error:`, exit code 1, and `valid_to` instead of `--expires`). They are now checked before anything is read or saved, with the same message as `list` and `search`, the help pointer and exit code 2. Thanks to @haseemajaz! (#133, #135)

- **A wrong filter date or a one-word synonym group is a usage error:** `list --since 2026-13-45`, `search --as-of 2026-02-30`, `list --until nope` and `synonym add only` used to answer like a store problem (`Error:`, exit code 1). They now print one line and the help pointer with exit code 2, like the other typing mistakes. Thanks to @ghozali25! (#121, #131)

- **`stashpad unpin <typo>` says there is no such memory:** an id that is neither pinned nor a memory in the store now gets one line naming the current pins and exit code 1, instead of `Nothing changed` at exit 0. Unpinning an existing memory that is not pinned still says `Nothing changed`, and a pinned id whose file is gone can still be unpinned. Thanks to @17302513901yh-lang! (#128, #129)

- **A negative number option gets its range message:** `search --limit -1`, `ui --port -5`, `brief --max-chars -300` and the other number options used to print Node's "argument is ambiguous" text; the value is now checked like any other and answers with the option's own range and exit code 2. Other ambiguous values keep Node's message. Thanks to @Aadithya-kl! (#122, #123)

- **The README quick start in Bahasa Indonesia** (`docs/README.id.md`): the description, Quickstart, Why Stashpad? and the start and end of a session, following README version 0.4, with a link from the English README. Thanks to @ghozali25! (#78, #125)

- **`stashpad setup gemini` and `stashpad setup cline` print MCP settings:** an `mcpServers` block for `~/.gemini/settings.json` (or a project `.gemini/settings.json`) and for Cline's `cline_mcp_settings.json` (`~/.cline/data/settings/`, or `CLINE_MCP_SETTINGS_PATH`), with the full Node path (or `npx -y stashpad mcp` from an npx cache) and `STASHPAD_DIR` under `env` when `--dir` is given. Like the other clients it only prints and never edits your config. Thanks to @17302513901yh-lang! (#3, #119)

- **Search folds more `-ches` plurals:** with two vowels before `ch`, the `-es` is the plural ending, so `reaches`, `teaches`, `beaches`, `coaches` and `touches` (and `speeches`, `approaches`) find their singulars. `caches`/`cache`, `niches`/`niche` and `watches`/`watch` still meet. Thanks to @monkey9-Cyber-cat-Spidy! (#115, #117)

- **Search folds `-ing` and `-ed` word forms:** `testing` and `tested` now find a memory that says `tests`, `deployed` finds `deploys` and `committing` finds `commit`. Doubled consonants undo (`running` finds `run`), a swallowed `e` comes back (`making` finds `make`, `staging` finds `stage`), and the plural comes off first, so `warnings`, `settings` and `caches` still meet their singulars. Lookalikes such as `thing`, `string`, `bed` and `need` keep themselves, and `stashpad eval` gives the same results. Thanks to @ghozali25! (#47, #113)

- **docs/ARCHITECTURE.md matches 0.4.0 again:** every module in `src/` is named with its job (anchors, decisions, git, hookswitch, sessions, shown, statusline and the rest), the diagram shows the MCP server's eight tools and the modules added in 0.3, and the store listing has `handoffs/`, `feedback.jsonl` and `misses.jsonl`. A test reads `src/` itself, so a new module that the page does not name fails the suite. Thanks to @ghozali25! (#11, #112)

- **`stashpad setup opencode` prints an OpenCode config:** an `opencode.json` block with `mcp.stashpad` as a `local` server, the full Node path (or `npx -y stashpad mcp` when run through npx) and its arguments as one `command` array, and the store path under `environment` with `--dir` or `STASHPAD_DIR`. Like the other clients it only prints and never edits your config. Thanks to @Aaqibhafeezkhan! (#13, #108)

- **The review page (`stashpad ui`) is in English:** every label, button, placeholder and status message, the accept, reject and end-memory replies from the server, and the end-request text from `readPending` are now English, and the page declares `lang="en"`. Nothing else about the page changed. Thanks to @Aaqibhafeezkhan! (#17, #109)

- **Every command that changes the store answers `--json`:** `accept`, `reject`, `confirm`, `pin`, `unpin`, `merge`, `forget`, `snapshot`, `restore`, `import`, `handover` and `synonym add` used to print their sentence even with `--json`. Each now prints exactly one JSON object on stdout (`restore` without `--yes` answers `{status:"dry-run"}` and changes nothing), warnings stay on stderr, and without `--json` every sentence is unchanged. The keys are listed in AGENT-GUIDE.md. Thanks to @17302513901yh-lang! (#75, #104, #106)

- **`stashpad recall` gives the same memories as the prompt hook:** it now reads the project store and the global store, project matches first, up to three in total and never the same memory twice, so a global memory the agent would get is no longer answered with "No clear match.". `--json` adds a `stores` field that says where each hit came from, and `--global` still reads only the global store. Thanks to @17302513901yh-lang! (#48, #93)

- **Language names keep their symbols in search:** `C++`, `C#` and `F#` are indexed as one token instead of being cut to a single letter, and each stays distinct from the others. A standalone capital letter such as `R` is searchable too, while `A` and `I` stay ordinary words. camelCase, accents, CJK pairs and plural folding work as before. Thanks to @bfs2021! (#76, #81)

- **Feedback notes and handoff cancel reasons are checked for secrets:** both are free text that is written to the store, but they skipped the `findSecrets()` guard used everywhere else. A note or reason holding a key or token is now refused before anything is written (so `feedback.jsonl` stays untouched even with `--signal wrong`, and a refused cancel leaves the handoff open). Notes and reasons without secrets work as before. Thanks to @17302513901yh-lang! (#34, #67)

- **`synonym add` no longer overwrites a `synonyms.json` it cannot read:** a hand-edited file with invalid JSON, a symlink, an oversized file or malformed groups now stops the command with a clear message and is left byte-for-byte untouched. Adding a group that is already there (same words, any order or case) is a no-op that says so, and a 501st group is refused instead of being written but never used. Thanks to @17302513901yh-lang! (#30, #68)

- **Commands that take one id no longer swallow the rest:** `accept n1 n2` used to accept only `n1` and print success. `accept`, `reject`, `get`, `history`, `pin`, `unpin`, `confirm`, `forget` and `restore` now refuse extra words with a usage error (exit code 2) naming every id, before anything is read or written. Commands that take several words (`merge`, `anchor`, `search`, …) are unchanged. Thanks to @17302513901yh-lang! (#69, #79)

- **`stashpad shown --since` refuses a day that does not exist:** `2026-13-45` and `2026-02-30` now fail with a clear message and exit code 2, the same check `search` and `list` already use. Thanks to @17302513901yh-lang! (#60, #61)

- **camelCase names are searchable by their plain words:** `getUserProfile` is now tokenised as get / user / profile (and kept whole), so "user profile" finds it. Acronyms such as `parseHTTPResponse` split too, while ordinary title-case words stay whole. Thanks to @17302513901yh-lang! (#44, #62)

- **A wrong option value exits 2, as the help says:** a bad `--signal`, `--expires-days`, `--kind` or `--source-type` is refused before the store is read, while real store problems keep exit code 1. Thanks to @bfs2021! (#74, #83)

- **Number options accept plain digits only:** `--port`, `--limit`, `--max-chars` and `--expires-days` were read with `Number(...)`, so `""` became 0 (and `ui` started on a system-chosen port), `1e1` became 10, `0x5` became 5 and `" 3 "` was silently trimmed. Each option now tests the text with `/^[0-9]+$/` first, the way `audit --limit` already did, and refuses anything else with its usual usage error. `shown --limit` is checked before the log is read, so a bad value is refused even when nothing was shown yet. Valid values, and `--port 0`, work as before. Thanks to @ghozali25! (#70, #85)

- **A `decide` choice with no Latin words gets a dated id:** a choice in Chinese, Japanese, Russian or Arabic used to become `decision-note`, then `decision-note-2`, and so on. It now gets `decision-<day>` (then `-2`, `-3`) and the command prints a tip about `--id`. Choices with a Latin word or number keep their ids, and `--id` still wins. Thanks to @bfs2021! (#72, #86)

- **`stashpad misses` suggests the closest word first:** the close words were listed in the order they were first seen in the memories, so `stagin` got the hint `synonym add stagin stage` although `staging` is one edit closer. They are now sorted by edit distance, then shared prefix, then alphabetically, so the hint names the best match and is the same on every run. Thanks to @bfs2021! (#31, #90)
- **`stashpad` usage errors are one line with a suggestion:** a mistyped command such as `serch` gets `Did you mean "search"?` and a pointer to `stashpad --help`, instead of the whole 83-line help. Thanks to @17302513901yh-lang! (#71, #87)

- **German and French words find English notes through the built-in synonyms:** `Passwort`, `Datenbank`, `Fehler`, `erreur`, `löschen`, `supprimer`, `Sprache`, `langue` and a few more join the existing groups, with accents folded as usual. Multi-word phrases such as `mot de passe` are left out on purpose, so `de` never becomes a synonym of `password`. Thanks to @17302513901yh-lang! (#4, #96)
- Listing encrypted memories honors the environment passed to the program (`io.env`), as encrypt and decrypt already did, so a key supplied that way is found. Thanks to @sunxiuguo! (#73, #100)

- **Recall no longer fires on filler words:** `stashpad recall "what should I do with this file from that folder"` used to inject any memory that shared two words of four letters, such as `what`, `should`, `with` or `this`. Key terms now drop English and Dutch function words (`src/stopwords.mjs`), and a match is judged by what the shared words add up to: each counts by its rarity in the store (IDF), generic request words (`file`, `folder`, `change`, `bestand`) count for a quarter and never carry a match alone, and a subject word never counts for less than 0.4, so a store about one subject still recalls. `stashpad recall --explain` (and `explain` in `--json`) shows per candidate the words that counted, their weight, the sum and why it was or was not recalled. The near-copy checks of the gate and `duplicates` compare whole notes as before.

- **Search results carry the matching line, within a budget:** a result whose best match is not in its first line now has that line as `snippet`, with the matched words in `snippet_terms`; the command line prints it under the result. `stashpad search --max-chars N` and `max_chars` on `stashpad_search` keep the answer within a character budget: whole results are left out from the end and the answer says how many.

- **Ranking learns from use:** the word score is multiplied by a small factor from data the store already keeps: the latest feedback (`helpful` up, `stale` and `wrong` down), how often a memory was opened by id, and for agent, tool and web memories how long ago a person confirmed them. A person's own memories do not fade, and a pinned memory is never lowered or pushed off the page. With no feedback and fresh memories the order is unchanged. `search --explain` (and `explain: true` on `stashpad_search`) shows every matched word with its weight and rarity, the word score, the factor and its reasons.

- **A fuzzy fallback when the words find nothing:** `stashpad search postgress` now answers with the memories that hold close words (edit distance or a shared prefix, as `stashpad misses` suggests them, or shared letter trigrams) and, at a low weight, words the store nearly always uses together with those. Such results are marked `fuzzy` and say what was asked and what was used; the search is still logged as a miss, and recall never uses the fallback. There is no embedding search and no optional embedding command.

- **`stashpad timeline` and the `stashpad_timeline` tool (nine agent tools now):** what happened, newest first, in one list from the audit log, the handoffs and the supersede chains: `--around <id|date>` with `--days N` each way, `--since`, `--until`, or `--days N` for the last N days, with `--limit` and a cursor for the next page. A line of the audit log that cannot be read is skipped instead of failing the command.

- **`stashpad_get` reads several memories in one call:** `ids` (up to 20) returns them in the order asked, with the ids that could not be read under `not_found`. One `id` answers as before; `id` is no longer marked required in the schema.

- **MCP resources and prompts:** the server now offers `stashpad://brief`, `stashpad://handoff` (previews; reading never takes a handoff) and `stashpad://memory/<id>` through `resources/list`, `resources/read` and `resources/templates/list`, and the prompts `recall` (the brief plus what matches a request) and `handover`, so a client without hooks gets the brief too. `initialize` advertises `tools`, `resources` and `prompts`, without subscriptions or change notices, which the server does not send.

- **Structured tool answers and paging:** for a client on protocol version 2025-06-18 or later, the tools that answer with JSON declare an `outputSchema` and return `structuredContent` next to the text; older clients get what they got before. `stashpad_search`, `stashpad_recent`, `stashpad_timeline` and `resources/list` page with a cursor, and a cursor used with other arguments is refused. `stashpad_search` now also returns `matched`, the number of memories that matched in all.

- **A hook before a file is edited:** `stashpad hook pre-tool` (wired to `PreToolUse` for `Edit`, `Write`, `MultiEdit` and `NotebookEdit` in the Claude Code plugin) adds the memories anchored to the file about to be changed, or to a folder above it: decisions first, at most 3 and 500 characters, each once per session, shared with the prompt hook's list. It only adds context, never a permission decision, prints nothing when no memory is anchored to the file, and never fails the tool call. `stashpad doctor` counts it as hook wiring. See docs/HOOKS.md.

## 0.4.0

Local memory upgrades (file anchors, decisions with their reasons, once-per-session recall, fenced output, stronger secret checks) and a round of fixes from contributors. The tool contract changed: `stashpad_save` takes the optional arguments `files`, `why` and `rejected`; existing calls work as before.

- **Id length limit:** ids are limited to 64 characters, so the `forget-` request file still fits. `save`, `forget` and the MCP save/forget tools refuse a longer id with a clear message before writing anything, while memories already stored with a longer id still list, search, get and load. Thanks to @Daiyuanranfeng! (#42, #54)
- **Impossible dates are refused in the `search` and `list` filters:** `--as-of`, `--since` and `--until` (and the MCP `as_of`) reject a day that does not exist, like `2026-13-45` or `2026-02-30`, and a `--since` later than `--until` is named in the error instead of returning an empty result. Thanks to @bfs2021! (#46, #52)
- **Missed searches are counted for `stashpad search --json` too**, so `stashpad misses` sees the searches agents make on the command line (#20).
- **`stashpad import --format` works as documented** (`jsonl` or `text`) (#21).
- **Search ignores accents on Latin letters:** `cafe` finds `café` and the other way round. Accents in other writing systems still count (#26).
- **`stashpad audit <id> --limit N`:** the audit log of one memory, including the request that ended it and merges into it, and up to 10,000 entries instead of the last 50 (#27).
- **The handoff reads Codex CLI sessions:** patches sent through a shell or function call, and user messages stored only as events, now show up in the summary before compaction (#28).
- **`stashpad export --format markdown`:** one readable Markdown file, current memories first and ended ones in their own section with `--all` (#29).
- **Recall once per session:** the prompt hook no longer pastes the same memories into every prompt of a long session. After compaction or `/clear` they can be given again. Session files hold ids only, stay out of git and are removed after 7 days.
- **File anchors:** a memory can name the files or folders it is about (`stashpad save … --files`, `stashpad anchor <id> <path>`, `files` in `stashpad_save`). Recall, the brief and `stashpad_get` say when those files changed since the memory was saved, follow a file that moved, and skip a memory whose files are all gone. `stashpad anchors --changed` lists them, lint reports `anchor-changed` and `anchor-gone`, and `stashpad confirm <id>` re-anchors. Anchors live in `anchors.json` next to the memories; memory files do not change. An agent's files are read only when a person accepts its memory. Paths stay inside the project (no `..`, no links out). The tool contract changed: `stashpad_save` has an optional `files` argument.
- **Fenced output:** the brief, recall and handoffs come inside one `<stashpad-data>` block, and stored text that holds tags like `</system-reminder>`, `<system>` or `<instructions>` (also in full-width letters) is defused (`<` becomes `‹`) everywhere an agent reads it, MCP results included. Such text is also flagged at write time, so review shows it.
- **`stashpad shown`:** a local log of what Stashpad put in front of agents (hooks, MCP reads, `brief`/`recall`/`search`/`get`): time, event, session, memory ids and characters, never text. Capped, sealed when encrypted, kept out of git, `--clear` empties it. Lint gets `never-shown` for agent memories nothing showed for 90 days.
- **Wider secret checks:** more provider key shapes (Anthropic, Stripe restricted keys and webhook secrets, GitLab, npm, Hugging Face, Google OAuth, SendGrid, Slack and Discord webhooks, Azure storage keys), passwords on command lines (`--password=`, `mysql -p…`, `curl -u user:pass`) and in sentences ("my password is …"). Text holding the value of a secret-named environment variable or a project `.env` entry is refused too; the values are compared in memory and never written anywhere. The automatic handoff now masks a secret as `[REDACTED]` instead of dropping the whole request.
- **Richer automatic handoff:** the note before compaction and at session end names the git branch and the uncommitted files. When the last session never reached its end (crash, kill, closed window), the next session start leaves a note that says so, built from its transcript. `stashpad handoff leave --branch`, and the brief says when the open handoff was left on another branch. `git status` runs with `core.fsmonitor` off, no index lock, from an absolute path and with a 2 second limit.
- **`stashpad decide "<choice>" --why "…" [--rejected "A, B"]`:** a decision memory with a fixed body layout (the choice, `Why:`, `Rejected:`, `Decided by:`). Recall and the brief show why it was chosen and what lost; a request that names a rejected option ("move it to SQLite") gets the decision, and a prompt that asks why (or about a decision, convention or policy) puts decisions first. `stashpad_save` takes optional `why` and `rejected` for decisions; the tool contract changed.
- **`stashpad hooks off|on`:** pause the hooks for one project; the setting lives in `~/.stashpad` (or `$STASHPAD_CONFIG_DIR`), never in the repository. **`stashpad status-line`** prints `Stashpad · 42 memories · 3 to review · handoff open` for Claude Code's status bar (`stashpad setup claude-code --status-line` prints the setting). **`stashpad doctor`** says whether the hooks are wired (the Claude Code plugin, or hook entries in `.claude`, `.codex` or `.cursor` settings) and whether they are paused.
- **`stashpad feedback --last`:** feedback on the memory the prompt hook gave last, without looking up its id; when it gave several, they are listed and you pick one.
- **`stashpad import` keeps the first line of a file saved with a byte order mark** (UTF-8 BOM, also with CRLF endings) (#36, fixes #32).
- **Claiming a handoff by id reports the right number of handoffs still open** (#38, fixes #33).
- **Fixes from review:** secret checks no longer refuse ordinary settings (only names ending in KEY, TOKEN, SECRET, PASSWORD and the like count, values must look secret, matches are whole tokens) and a branch name never costs the automatic handoff; `search`, `list`, `about` and the anchor listings are defused; anchor checks from hooks read at most 50 MB, skip build and dependency folders, cache hashes and leave the move search to lint and `stashpad anchors`; a second open window is not an unclean end, and that note no longer expires the session-end handoff; anchors use a worktree's own files and are refused in the global store; paths in session files are trusted only under `~/.claude`/`~/.codex` and inside the project; `git status` runs without `GIT_*` variables (the docs now say filter drivers can still run); more harness tags are defused (`command-name`, `local-command-stdout`, `task-notification`, `thinking`, `function_calls` …); one unreadable or refused file no longer breaks a memory's anchors; the shown log is cut by bytes and forgets deleted ids.
- **Windows device names are no longer valid ids:** `con`, `prn`, `aux`, `nul`, `com1`–`com9` and `lpt1`–`lpt9` are refused by `save`, `decide`, `import` and the MCP tools with the reason, so a store stays portable. An existing memory with such an id still loads and lists, and `stashpad lint` reports it with the new `id-not-portable` code. Thanks to @17302513901yh-lang! (#45, #55)
- **UI listen errors are actionable:** an occupied or disallowed port prints a one-line message with `--port N` and `--port 0` alternatives, instead of a stack trace or file-permission hint. Thanks to @Daiyuanranfeng! (#43, #57)

### Thanks

- @jay23606 for logging JSON search misses (#20), accent-insensitive search (#26), audit filters (#27), the Codex handoff (#28) and the Markdown export (#29).
- @bfs2021 for the import `--format` fix (#21), the import BOM fix (#36) and the real-date filters (#52).
- @sunxiuguo for the handoff count fix and its careful tests (#38), a first contribution. Welcome!
- @Daiyuanranfeng for the id length limit (#42, #54).

## 0.3.0

Built from a count of the problems people report most with agent memory tools (installs that fail, context lost after compaction, rules the agent stops following, a separate empty store per folder).

- **Installs that connect.** `stashpad setup` prints the full path to Node instead of a bare `node`. `stashpad doctor --client` starts the server the way an agent app does and says what to fix.
- **Survives compaction.** New hooks for Claude Code (and any agent with hooks): the brief comes back right after compaction, and an automatic handoff records the last requests and files written before compaction and at session end.
- **Pinned rules.** `stashpad pin <id>`: the few rules every session must see come first in every brief. Only a person pins.
- **Recall per prompt.** `stashpad recall` and the prompt hook add the up to 3 memories that clearly match a request, or nothing.
- **One store per project.** The store is found from the project: the nearest `.stashpad` above, else the git root; git worktrees share the main one. `stashpad where` says which and why. **Note:** run from a subfolder, 0.2 used a store in that subfolder; 0.3 uses the project's. Move notes with `stashpad export` / `import` if needed.
- **Global store.** `--global` for what is true in every project; its pinned rules and matches are added by the hooks.
- **Smaller fixes.** Search in Chinese, Japanese and Korean (character bigrams). Missed searches are logged by word with synonym suggestions (`stashpad misses`, `stashpad synonym add`). `stashpad duplicates` and `stashpad merge` for near-copies. The brief and doctor warn before the review queue is full.
- **Repository.** Contributing guide, code of conduct, security policy, issue forms, a release workflow and a real terminal demo in the README.
- **`stashpad lint` reports pins that no longer work:** `pin-ended` for a pinned memory that is no longer current, and `pin-missing` for a pin without a memory file, each with the fix (#18).
- **The tool count can't go stale:** the `AGENTS.md` block from `sync-agents` takes it from the server's tool list, the skill lists `stashpad_about`, and a test checks that every tool is in the skill (#19).

### Thanks
- @jay23606 for the pin lint rules (#18).
- @harshitNegi0001 for the tool count and the skill check (#19).

## 0.2.2

- **Handoffs.** `stashpad handoff leave / list / claim / cancel`: a note for the next session that is read exactly once, with expiry. Agents use `stashpad_handoff`.
- **Feedback and lint.** `stashpad feedback <id> --signal helpful|stale|wrong` and `stashpad lint` (rules only, changes nothing). Agents use `stashpad_feedback`.
- **Expiry.** `stashpad save ... --expires YYYY-MM-DD`.
- **ReversePort.** ReversePort finds earlier findings and open handoffs in Stashpad when both are installed.
- **Windows.** File writes retry when Windows briefly holds a file; the store lock never breaks a lock that was just created, and two processes can no longer both remove a stale lock.
- MCP Registry listing as `io.github.laaielichter/stashpad`.

## 0.2.1

- Published under the plain name `stashpad`. 0.2.0 went out by mistake as `@laaielichter/stashpad` and was withdrawn.

## 0.2.0

First public release.

- **Any agent.** Plain commands, an MCP server with six tools, and an `AGENTS.md` block (`stashpad sync-agents`). `stashpad setup` prints the settings for Claude Code, VS Code, Codex and other MCP clients. Also a Claude Code plugin (session hook, skill, `/memory`, `/handover`).
- **Session start and end.** `stashpad brief` (short, newest handover first) and `stashpad handover`.
- **Search.** Filters (`--kind`, `--source-type`, `--as-of`, `--since`, `--until`), `--explain`, built-in English and Dutch synonyms plus a per-store `synonyms.json`.
- **Entities.** `stashpad entities` and `stashpad about <name>`: names, tools and files the memories mention, found by rule.
- **Safer writes.** A gatekeeper refuses short and near-copy agent notes; a save names memories it may replace; invisible characters, Dutch orders, JWTs, Bearer tokens and passwords in connection strings are caught; size and queue limits.
- **Safe updates.** Store format marker with backup, snapshots (daily automatic, manual), `restore`, `migrate --dry-run`, protection against older versions writing newer stores, a frozen tool contract.
- **Concurrency.** A store lock lets the command line, the MCP server and the review page write at the same time.
- **Upkeep.** `stashpad confirm`, and `stashpad doctor` with a built-in self-test, stale and hand-edited memory checks.
- **Optional encryption.** `stashpad encrypt` / `decrypt`: AES-256-GCM with a scrypt key, snapshots and audit log included. Off by default.
- **Eval.** 40 memories, 33 queries in English and Dutch, safety checks, an honest paraphrase metric.

## 0.1.0

Plain Markdown memories with sources, dates and trust; review queue; BM25 search; supersede chains; secret scanning; MCP server; review page; import and export.
