# Changelog

## 0.9.2

- **Ten more kinds of secrets are refused, and masked in a handoff:** tokens of DigitalOcean, Netlify, Supabase and Databricks, thanks to @Emmacapella (#210, #303); of HashiCorp Vault, Terraform and Doppler, thanks to @techkayacodes (#218, #305); and temporary AWS keys, Google client secrets and age keys, thanks to @17302513901yh-lang (#221, #302).
- **[Learn Stashpad in ten minutes](docs/TUTORIAL.md):** a walkthrough with a made-up project, in a throwaway folder. Thanks to @FLYING-SNUFALUF! (#51, #306)
- **Every command is in the [command reference](docs/COMMANDS.md),** with its real output, and a test keeps it that way. Thanks to @NirbhaySirsikar! (#49, #304)
- **The quick start in Brazilian Portuguese,** thanks to @MarcoBraanco (#249, #307), and the Turkish one follows 0.9, thanks to @brawlokan12-maker (#277, #301).
- **More tests for a folder without git, a detached head and a missing author.** Thanks to @sar-kaar! (#280, #308)
- **The secret scan is quicker** on long text with many beginnings of a JWT.

## 0.9.1

- **`stashpad list --limit N`** shows at most N memories and says how many there are in all. The option was accepted before, but did nothing. Thanks to @AryanPatel03! (#257, #284)
- **A wrong `export --format` now names all six formats,** not two of them, before anything else is said. Thanks to @AryanPatel03! (#259, #287)
- **`stashpad doctor --client` and `stashpad connect` no longer crash when the server stops at once.** They tell you that it stopped, with its exit code and error output. (#298)
- **More failures of `doctor` are covered by tests:** a server that stays silent, one that prints something else, a protocol error, and a file where the store should be. Thanks to @Sinan2114! (#282, #285)
- **The README quick start in Czech** (`docs/README.cs.md`). Thanks to @tondad80-dev! (#78, #286)
- **The Simplified Chinese quick start follows 0.9,** with `connect` and a table of what each agent tool is for. Thanks to @jsksjosk199-lang! (#279, #299)
- **`docs/TESTED-WITH.md`: which agents people have really run Stashpad with.** The first row is Codex CLI. Thanks to @jsksjosk199-lang! (#50, #300)
- **The tests also run on Node 26.** Two of them read their own output wrongly there; the server itself was fine. Thanks to @Sinan2114 for finding it! (#298)

## 0.9.0

- **The current MCP protocol (2026-07-28), next to the four before it.** An agent that only speaks the new version could not connect. Both now work on one connection, over stdio and HTTP. Every client also gets a few lines on when to look something up, propose a memory or leave a handoff, and answers are shorter: about a third in a search with six results. (#196)
- **`stashpad connect`: every agent app at once.** It finds the agent apps on your computer, shows what it would add to their settings, and does it with `--yes`; `--undo` takes it out. It knows 24 apps, touches only its own entry and keeps a copy of each file. (#196)
- **Your global store in every client.** The read tools rank it with the project's memories as one list, marked `global`. Thanks to @Bluesachinkr for the report and the discussion! (#23, #196)
- **`stashpad sessions` and the tool `stashpad_sessions`: what was said in earlier sessions,** in Claude Code, Codex, Gemini CLI, Qwen Code, Copilot CLI and pi, for this project only. Read only, nothing is copied, known secrets are masked, and `--off` switches it off. This is the eleventh agent tool. (#196)
- **Optional search by meaning** (`stashpad meaning --on`) with an embedding model on your own computer: Ollama, LM Studio or llama.cpp. Off by default, and it refuses an address anywhere else. What was measured is in `docs/decisions/vectors.md`. (#196)
- **Import from the MCP reference memory server:** its graph file becomes one fact per entity, waiting for your review. Thanks to @goooseby! (#22, #195)
- **A shorter README and a new website,** with a part for agents, readable type and an `llms.txt`. How search ranks moved to `docs/SEARCH.md`. (#196)

## 0.8.0

- **The memory passport: your approved knowledge in one file, for any other AI.** `stashpad passport make --out passport.md` writes a readable Markdown file with your pinned rules, decisions with what was rejected, solved problems with what did not work, facts, and where the work stands. Any assistant can go on from it, pasted or uploaded, with or without Stashpad. Without `--out` it only shows what goes in. `--kind`, `--exclude`, `--history`, `--no-handoff` and `--max-chars` choose what does. (#193)
- **And back:** `stashpad passport open <file>` brings a passport, or the notes an assistant handed back, into a store. Everything waits for your review; one that differs from yours is proposed as a replacement. Your own unchanged passport goes in as it was with `--mine`: dates, trust, pins, file anchors, links and the handoff. (#193)
- **Checked before it leaves:** what looks like a secret or reads like an instruction stays out of a passport. When a memory seems to hold an e-mail address, a folder with a user name, a phone number or a private network address, nothing is written until you leave it out or add `--yes`. It knows common shapes, not every name, so read the file before you send it. See [docs/PASSPORT.md](docs/PASSPORT.md). (#193)
- **The timeline counts days in your own time zone:** just after midnight it could still say that a memory "ends" when it had ended. Five tests that failed at that hour are fixed too. (#192)

## 0.7.0

- **Search finds more, and guesses less.** The words that carry a question's grammar ("what is the … of the …") hardly count any more, and a memory that shares only those is no match. Words side by side count a bit extra. A mistyped word next to good ones finds the closest words in the store. Dutch compounds are found by their parts and the other way round (`factuur export`, `factuurexport`), and common software words are linked between Dutch and English. The fuzzy fallback no longer takes "boots" for "about". On the LoCoMo conversations that were not used for tuning, Hit@5 went from 0.547 to 0.642, and with a typing mistake in every question from 0.465 to 0.617. What got worse is in `docs/BENCHMARKS.md`: a question in the other language about a word Stashpad does not know. (#187)
- **Solved problems.** `stashpad solved "<problem>" --worked "<what fixed it>" --did-not-work "<A; B>"` keeps what fixed an error and what was tried in vain; `stashpad seen "<error text>"` (or `npm test 2>&1 | stashpad seen -`) finds it back from an error as a terminal shows it. Agents get the same through `stashpad_save` (`worked`, `did_not_work`, `cause`, `holds_when`) and `stashpad_search` (`solved: true`). The error text is not logged or kept. (#188)
- **`stashpad context "<task>"`, and `stashpad_context` over MCP: what to know before a task, in one call.** Pinned rules, what is stored about the files, decisions with what was rejected, solved problems and what they link to, within a character budget. What did not fit is named, and a memory the code disproves is named with the reason instead of given as knowledge. This is the tenth agent tool. (#189)
- **`stashpad ui` is now a dashboard.** Next to the review queue it shows an overview, decisions, solved problems, what needs attention, a map of linked memories and files, the timeline, handoffs, and what the store keeps. A proposal that replaces a memory is shown next to it, word by word. You can confirm a memory or ask for it to end. Still on this computer only, with a token per run. (#190)
- **Faster in a long-running process.** The MCP server and the page read a memory file again only when it changed. With 10,000 memories a search goes from about 340 ms to about 50 ms; the first search, and a command that starts a new process, still read everything. Nothing is written to disk for this, and an encrypted store is never kept in memory. `npm run bench:store` measures it. (#186)
- **`npm run eval:search` and `npm run eval:context`** score search and context on a fixed set of 1,370 questions, per kind of question.
- **The command reference is complete:** saving and changing, handoffs, store safety, and setup and health, with examples. Thanks to @17302513901yh-lang! (#49, #179, #183, #184, #185)
- **The README quick start in Turkish** (`docs/README.tr.md`). Thanks to @ocakciomursel-pixel! (#78, #177)
- **The README quick start in French** (`docs/README.fr.md`). Thanks to @Daiyuanranfeng! (#78, #178)
- **`llms.txt`**, a short index for agents that look for one. (#182)

## 0.6.4

- **`stashpad review -i` reviews proposals in the terminal:** it shows each waiting proposal in full, with its source and possible conflicts, and you accept, reject (with a reason), skip or quit. Ctrl+C or the end of the input stops cleanly and keeps the decisions already made. It needs a terminal, and cannot be combined with `--json`. Thanks to @Daiyuanranfeng! (#25, #173)
- **The command reference covers review:** `review`, `accept`, `reject`, `forget` and `audit`, with examples from a temporary store. Thanks to @Daiyuanranfeng! (#49, #172)
- **`doctor --client` no longer fails when a reply arrives in two pieces:** a chunk that ended in the middle of a message was read as "the server printed something that is not MCP", which failed the check at random (seen on macOS).

## 0.6.3

- **Import and export format errors name the refused value:** `import --format` and `export --format` now say `must be jsonl or text, not "yaml".` instead of leaving out what was typed, like the other option errors. Thanks to @Jacethejace! (#158, #165)
- **The command reference covers snapshots and migration** (`docs/COMMANDS.md`): `snapshot`, `snapshots`, `restore` (with the preview) and `migrate`, with examples from a temporary store. Thanks to @Daiyuanranfeng! (#49, #170)

## 0.6.2

- **Number errors name the refused value:** the six range errors for `--limit`, `--max-chars` and `--port` now quote what was passed, like `--expires-days` does. Thanks to @17302513901yh-lang! (#157, #167)
- **A command reference** (`docs/COMMANDS.md`) starts with `get`, `history`, `list`, `search`, `entities`, `about`, `misses`, `duplicates` and `recall`. Thanks to @Daiyuanranfeng! (#49, #168)
- **The README quick start in German** (`docs/README.de.md`): the description, Quickstart, Why Stashpad? and the start and end of a session, following README version 0.6, with a link from the English README and from the other translations. Thanks to @ghozali25! (#78, #160)

## 0.6.1

- **MCP clients on protocol 2025-03-26 connect again:** the server now also speaks 2025-03-26, so clients built on older MCP SDKs (before 1.13) that worked with 0.4.0 no longer drop the connection with "protocol version is not supported". They get plain text answers, without structured output.
- **`import --restore` into an encrypted store:** restored memories were sealed without a link to their place, so the store refused to read every one of them (`list` skipped them, `get` failed, `doctor` said unreadable). They are now sealed like every other memory and can be read, listed and searched.
- **`stashpad_feedback` with signal `wrong` matches its output schema:** `forget_request` used to be the absolute path of the ending request, while the schema says it is an object, so MCP SDK clients threw an error after the write had already happened. It is now `{ "id": "forget-<id>" }` (or `{ "error": ... }`), without a path of your machine.
- **Search pages no longer repeat or lose a result around a pin:** when a pinned memory was pulled onto a page, the next page could show it again and the memory it replaced was never returned. Pages are now consecutive slices of one order, so paging with `next_cursor` gives every match exactly once.
- **The restore and feedback logs start on a line of their own after a cut-short line,** like the audit log of every other write, so the first entry after a crash is no longer lost.
- **`stashpad timeline` treats wrong option values as a usage error:** `--limit 0`, `--days 0`, `--since 2026-13-45`, `--until nope` and a `--since` later than `--until` now print one line with the help pointer and exit code 2, like `list`, instead of `Error:` with exit code 1.
- **`stashpad restore <snapshot>` previews a store with a damaged sealed file:** the preview used to stop with a misleading "the passphrase is wrong" while `--yes` worked. The damaged file is now listed as one the restore would replace.
- **`export --format full` and the folder formats refuse a bad `--out` in one line:** a link that points nowhere (for `full`) and an existing file (for `obsidian`, `claude-memory` and `cursor-mdc`) used to end in a Node stack trace. They now get a one-line refusal, also as a JSON error with `--json`.
- **`search --json` says what was left out:** the results stay an array on stdout; when `--max-chars` left results out, or a fuzzy answer used other words, stderr also gets one JSON object with `"note": "search"`, the `omitted` count and the fuzzy corrections. See AGENT-GUIDE.md.
- **Recall explains that words under four letters do not count:** `recall --explain` and docs/HOOKS.md now say so (search does find words like `vat` or `css`), instead of claiming that no memory shares a word.
- **`--signal` and `--expires-days` errors name the option and the refused value:** `feedback <id> --signal great`, `feedback --last --signal great` and `handoff leave --expires-days 0` used to print `signal must be one of helpful, stale, wrong.` or `expires-days must be a whole number from 1 to 90.`, without the dashes or the value typed. They now read `--signal must be one of helpful, stale, wrong, not "great".` and `--expires-days must be a whole number from 1 to 90, not "0".`, like `--since`; exit code 2 and the help pointer stay, and the MCP tools keep their wording. This fix already shipped in 0.5.0; its credit line was missing until now. Thanks to @gardemia-desing! (#155, #156)

## 0.6.0

- **`stashpad verify`: memory held against the code.** A memory that says "run `npm run lint`" or "the pool lives in `src/db.ts`" outlives the script and the file; `verify` now holds every current memory against the repository and the other memories and gives each a verdict with its evidence: `confirmed`, `drifted`, `broken`, `contradicted` or `unchecked`, plus a trust score from 0 to 100. It checks the files a memory is anchored to (by region: the anchor's hash is the git blob id of the file as it was at the last confirmation, so "the lines that name `parseConfig` are as they were" is confirmed and "`RETRIES` was there and is gone" is broken), the paths, package scripts, make targets, packages and versions the text names (`package.json`, `Makefile`, `requirements*.txt`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `.nvmrc`), "no dependencies", the latest feedback, and what a newer memory says was replaced. Fixed rules, local reads, no model. `verify <id>...`, `--only`, `--limit`/`--cursor`, `--json`; `--changed` and `--since <revision>` take only the memories about files git says changed; `--strict` exits 1 on a broken or contradicted memory, for CI. See `docs/VERIFY.md`.
- **The verdict travels with the memory:** every result of `stashpad search` / `stashpad_search` and every `stashpad get` / `stashpad_get` carries `check` (verdict, trust score and the finding that decided it), and a disproved memory moves down in search and recall (drifted x0.85, broken x0.6, contradicted x0.5; a pinned memory is never lowered; `--explain` shows it). Over MCP, `stashpad_get` takes `verify: true` for all the evidence and the proposed fix, and `stashpad_recent` takes `verify: true` to verify the whole store and name what needs attention. The tool contract changed on purpose (two optional arguments; still nine tools).
- **`stashpad verify --propose`: corrections go to the review queue, never into the store.** A moved file gives a superseding memory with the same text and the new path; a broken or contradicted memory gives an ending request with the evidence as its reason. A memory that already has a proposal waiting is skipped. A memory that supersedes another is no longer refused as a near-copy of the one it replaces.
- **A `post-tool` hook:** after an agent edits a file (`PostToolUse` for `Edit`, `Write`, `MultiEdit`, `NotebookEdit`; the plugin wires it), the memories about that file are verified, and the ones the edit just disproved are named once per session, as labelled data, with a line on how to put them right. It writes nothing. The plugin also gets a `/verify` command.

## 0.5.0

- **`--signal` and `--expires-days` errors name the option and the refused value:** `feedback <id> --signal great`, `feedback --last --signal great` and `handoff leave --expires-days 0` used to print `signal must be one of helpful, stale, wrong.` or `expires-days must be a whole number from 1 to 90.`, without the dashes or the value typed. They now read `--signal must be one of helpful, stale, wrong, not "great".` and `--expires-days must be a whole number from 1 to 90, not "0".`, like `--since`; exit code 2 and the help pointer stay, and the MCP tools keep their wording. Thanks to @gardemia-desing! (#155, #156)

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

- **A writer that takes longer than 30 seconds keeps its lock:** the store lock used to be treated as stale after 30 seconds even while the process that held it was still writing, so a second write could get in. A lock is now broken only when its process is gone. Its age still decides for a lock written on another computer (a shared folder), where the process cannot be checked.

- **Encrypted stores: a sealed file is bound to its place, and plain memory files are refused:** memories, waiting writes and rejected writes are now sealed together with their role and path, so a waiting proposal copied from `pending/` into the store folder no longer opens as a memory, and a plain `.md` file put into an encrypted store by hand is no longer read as one. Stores sealed by an older version keep opening; `stashpad doctor` says when files still use the older seal and `stashpad migrate` seals them again (update every copy of Stashpad that uses the store first: older versions cannot read the new seal). `docs/ENCRYPTION.md` lists exactly what is detected and what is not (a rollback to an older version of the same file is not).

- **One damaged file no longer stops the store:** a sealed file that cannot be opened used to make `list`, `search`, `recall`, `review` and every write fail. It is now left out and named (`skipped <file>: <reason>`), and `stashpad doctor` reports it with its name. A missing or wrong passphrase still stops everything with one message.

- **A cut-short line in the audit log no longer breaks `audit`:** after a crash in the middle of an append, `stashpad audit` and the review page failed on every run. Lines that cannot be read are skipped, the next entry starts on a line of its own, and `stashpad doctor` counts the bad lines.

- **Length limits for `source_ref` and reasons, and a faster secret scan:** `source_ref` (500 characters) and the reason of `forget` and `reject` (1000) had no limit, and a long repetitive text kept the secret scan, and with it the MCP server, busy for half a minute. Limits are now checked before anything is scanned, an MCP tool refuses any text argument over 4000 characters, and the scan takes linear time. An empty reason for `forget` is refused.

- **MCP server follows the protocol more closely:** `initialize` answers with a protocol version the server speaks (`2025-06-18` or `2024-11-05`) instead of repeating whatever the client sent; a message without an id is never answered and a `tools/call` sent that way no longer runs; a call with an argument the tool does not have is refused with the valid names instead of dropping it silently.

- **`review` and `import` are fast on large stores:** both read the whole store again for every waiting write or imported item (33 seconds for 3,000 memories with 200 waiting; 80 seconds to import 199 items). They now read it once.

- **`import` says when the review limit cut it short:** past 200 waiting writes the rest of a file was skipped item by item without a summary. `import` now prints how many items were left out because the queue was full and what to do, shows the first 20 skipped items, and `--json` adds `total`, `skipped_count`, `queue_full` and `queue_limit`.

- **A damaged store marker gives a clear message:** encryption settings of the wrong type in `.stashpad-store.json` used to end in a Node stack trace. Every command now says the marker cannot be read and to run `stashpad migrate`, which puts it back from its backup or a snapshot.

- **`source_ref` keeps its quotes, and a byte order mark is ignored:** `--source-ref '"Design review"'` came back without the quotes, and a memory file saved by an editor that adds a byte order mark was skipped as invalid. Both now read back as written; existing files read the same as before.

- **New memory files are written in one step:** a crash while a memory, a waiting write or an ending request was being written could leave a half file that blocked the same save afterwards. They are now written to a temp file and then given their name, never replacing an existing file.

- **Review page: 400 and 413 instead of 500 and a dropped connection:** an address with malformed percent-encoding now gets 400, and a request body over 64 KB gets 413 with a message.

- **`export --out` through a dangling link, and errors with `--json`:** `export --out <link that points nowhere>` printed a stack trace and now refuses with one line. With `--json`, a failing command prints one JSON object on stderr (`{"error": "...", "exit_code": 1}`) and nothing on stdout; before, the error was a plain sentence even with `--json`.
- **`stashpad eval --dataset <file>` scores retrieval on a benchmark you supply:** adapters for LongMemEval, LoCoMo and a plain JSON Lines form load the file (nothing is bundled or downloaded), write each haystack to a temporary store and report hit@k, recall@k (k = 1, 3, 5, 10) and MRR per question type, with the file's SHA-256 and every skipped question counted. Retrieval only: no language model and no LLM judge, so the numbers are not the answer accuracy papers report, and the report says so. See docs/BENCHMARKS.md.

- **`stashpad sync-check [--fix]` for a store shared through git:** it checks for the `*.jsonl merge=union` line in the store's `.gitattributes` (so the audit log merges instead of conflicting), ignore lines for the lock and temp files, merge conflict markers left in store files, and ids that stand for two things (replaced twice, in the store and waiting, saved twice in a merged log). `--fix` adds the missing lines and nothing else; exit code 1 on conflict markers. `stashpad doctor` reports conflict markers and diverged ids too. `--author on` adds `"by": "<name>"` (from `git config user.name` or `STASHPAD_AUTHOR`, never an e-mail address) to audit lines for memory changes; it is off by default. See docs/TEAM.md.

- **"Remember that …" is proposed for review:** when the user says `remember that …`, `from now on …`, `always …` or `never …` (Dutch: `onthoud dat …`, `vanaf nu …`, `altijd …`, `nooit …`), the pre-compact and session-end hooks queue that sentence as a waiting preference with the transcript file and line as its source. A person still accepts or rejects it; a sentence with a secret is refused as usual; at most 3 per session, and a rejected sentence is not proposed again. See docs/HOOKS.md.

- **`<private>…</private>` text is never stored:** a handoff and the automatic session summary drop the span before anything is written (`private_removed` in `--json`), and `save`, `decide`, `handover`, `import` and `stashpad_save` refuse a text that holds one, with a message that says what to remove. See docs/FORMAT.md.

- **Typed links between memories:** `stashpad link <from> <to> [--type depends-on]`, `unlink` and `links` keep links in a store-level `links.json` (memory files are unchanged), and `[[id]]` in a memory's text counts as a link, so an agent links by writing it in what it proposes. `get`, `about` and `links` take `--depth N` (1 to 3), and `stashpad_get` and `stashpad_about` take an optional `depth`, to return the linked memories nearest first with the link that led to each. `doctor` reports links to a memory that is not there. Snapshots, restore previews and encryption cover `links.json`.

- **A backup that restores exactly:** `stashpad export --format full` writes every memory (ended ones too) with all frontmatter fields, plus pins, file anchors, links and synonym groups, and `stashpad import <file> --restore` puts it back as it was: no review queue, the original dates and chains, no limit of 200. It previews first and needs `--yes`, refuses when an id in the store holds a different memory, checks every memory like a new one (format, secrets, hidden characters) and snapshots a non-empty store first. A person only; no agent tool reaches it. The README called the JSON Lines export a backup, although importing it queued everything for review and lost `created_at`, chains, pins and anchors; it now names the real one. See docs/BACKUP.md.

- **Exports for other tools:** `stashpad export --format obsidian|claude-memory|cursor-mdc --out <folder>` writes an Obsidian vault folder (properties, wiki links, an index note), a Claude Code memory folder (`MEMORY.md` and typed files) or Cursor rules (`.mdc`: pinned memories always apply, anchored memories get their files as globs). Export only, into a new folder; nothing is read back from these formats.

- **`stashpad mcp --http [--port N]` serves the agent tools over HTTP on this computer:** MCP streamable HTTP with JSON answers at `POST /mcp`, for clients that want an address. Same guards as the review page: 127.0.0.1 only, Host and Origin checks, a bearer token on every request (new per start, or `STASHPAD_MCP_TOKEN`), a 256 KB body limit. See docs/HTTP.md for the security model.

- **`stashpad stats [--json]` gives a digest of the store:** counts by kind, source and age, the review queue, memories not confirmed for 180 days, memories never shown to an agent and the most recalled ones, pins, anchors, links, open handoffs, snapshots and the size on disk. `stashpad_recent` takes an optional `stats: true` for the same counts without paths or sizes.

- **Recall no longer fires on filler words:** `stashpad recall "what should I do with this file from that folder"` used to inject any memory that shared two words of four letters, such as `what`, `should`, `with` or `this`. Key terms now drop English and Dutch function words (`src/stopwords.mjs`), and a match is judged by what the shared words add up to: each counts by its rarity in the store (IDF), generic request words (`file`, `folder`, `change`, `bestand`) count for a quarter and never carry a match alone, and a subject word never counts for less than 0.4, so a store about one subject still recalls. `stashpad recall --explain` (and `explain` in `--json`) shows per candidate the words that counted, their weight, the sum and why it was or was not recalled. The near-copy checks of the gate and `duplicates` compare whole notes as before.

- **Search results carry the matching line, within a budget:** a result whose best match is not in its first line now has that line as `snippet`, with the matched words in `snippet_terms`; the command line prints it under the result. `stashpad search --max-chars N` and `max_chars` on `stashpad_search` keep the answer within a character budget: whole results are left out from the end and the answer says how many.

- **Ranking learns from use:** the word score is multiplied by a small factor from data the store already keeps: the latest feedback (`helpful` up, `stale` and `wrong` down), how often a memory was opened by id, and for agent, tool and web memories how long ago a person confirmed them. A person's own memories do not fade, and a pinned memory is never lowered or pushed off the page. With no feedback and fresh memories the order is unchanged. `search --explain` (and `explain: true` on `stashpad_search`) shows every matched word with its weight and rarity, the word score, the factor and its reasons.

- **A fuzzy fallback when the words find nothing:** `stashpad search postgress` now answers with the memories that hold close words (edit distance or a shared prefix, as `stashpad misses` suggests them, or shared letter trigrams) and, at a low weight, words the store nearly always uses together with those. Such results are marked `fuzzy` and say what was asked and what was used; the search is still logged as a miss, and recall never uses the fallback. There is no embedding search and no optional embedding command.

- **`stashpad timeline` and the `stashpad_timeline` tool (nine agent tools now):** what happened, newest first, in one list from the audit log, the handoffs and the supersede chains: `--around <id|date>` with `--days N` each way, `--since`, `--until`, or `--days N` for the last N days, with `--limit` and a cursor for the next page. A line of the audit log that cannot be read is skipped instead of failing the command.

- **`stashpad_get` reads several memories in one call:** `ids` (up to 20) returns them in the order asked, with the ids that could not be read under `not_found`. One `id` answers as before; `id` is no longer marked required in the schema.

- **MCP resources and prompts:** the server now offers `stashpad://brief`, `stashpad://handoff` (previews; reading never takes a handoff) and `stashpad://memory/<id>` through `resources/list`, `resources/read` and `resources/templates/list`, and the prompts `recall` (the brief plus what matches a request) and `handover`, so a client without hooks gets the brief too. `initialize` advertises `tools`, `resources` and `prompts`, without subscriptions or change notices, which the server does not send.

- **Structured tool answers and paging:** for a client on protocol version 2025-06-18 or later, the tools that answer with JSON declare an `outputSchema` and return `structuredContent` next to the text; older clients get what they got before. `stashpad_search`, `stashpad_recent`, `stashpad_timeline` and `resources/list` page with a cursor, and a cursor used with other arguments is refused. `stashpad_search` now also returns `matched`, the number of memories that matched in all.

- **A hook before a file is edited:** `stashpad hook pre-tool` (wired to `PreToolUse` for `Edit`, `Write`, `MultiEdit` and `NotebookEdit` in the Claude Code plugin) adds the memories anchored to the file about to be changed, or to a folder above it: decisions first, at most 3 and 500 characters, each once per session, shared with the prompt hook's list. It only adds context, never a permission decision, prints nothing when no memory is anchored to the file, and never fails the tool call. `stashpad doctor` counts it as hook wiring. See docs/HOOKS.md.

- **`stashpad mcp --http` gives structured answers too:** a request over HTTP stands alone, so the server reads the negotiated version from the `MCP-Protocol-Version` header; with `2025-06-18` the tools return `structuredContent` and list their `outputSchema`, as over stdio. `stashpad_get` takes `depth` with one `id` (not with `ids`), and `stashpad_recent` pages with `stats` on.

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
