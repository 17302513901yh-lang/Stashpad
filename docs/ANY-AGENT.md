# Use Stashpad with any AI agent

Stashpad does not depend on one model or one company. There are three ways in; use whichever your agent supports. They all read and write the same plain files.

1. **Plain commands.** Any agent that can run a shell command can use `stashpad search`, `stashpad save`, `stashpad brief`, `stashpad handover` and `stashpad verify` (is each memory still true for the code as it is now). See `AGENT-GUIDE.md`.
2. **MCP (open standard).** Any MCP client can start `stashpad mcp` over stdio and gets eleven tools. `stashpad connect` adds it to the agent apps on this computer; `stashpad setup` only prints the settings, for an app it does not know or when you would rather paste them.
3. **A file the agent already reads.** `stashpad sync-agents AGENTS.md` puts a short brief between markers in `AGENTS.md`, which many agents read at the start. Run it again to refresh. Text outside the markers is not touched. That file then holds copies of your memories, so do not commit it if they are private.

An AI that has none of the three, such as a chat in a browser, can read a **memory passport**: one Markdown file with the
approved knowledge, which it can also add to. See [PASSPORT.md](PASSPORT.md).

## Connect every app at once

```sh
stashpad connect                 # what it would do; changes nothing
stashpad connect --yes           # do it
stashpad connect codex cursor    # only these, also when they were not found
stashpad connect --undo --yes    # take it out again
```

| Started in your project: uses that project's store | Editors: an entry in the project, with the project's store | No project: uses the global store |
|---|---|---|
| Claude Code, Codex, Gemini CLI, Copilot CLI, OpenCode, Kilo Code, Qwen Code, Kimi Code, Grok Build, Factory Droid, Amp, Crush, Cline, Goose | Cursor, VS Code, Kiro | Claude Desktop, Windsurf, Antigravity, Zed, LM Studio, OpenClaw, Hermes Agent |

`--dir <store>` gives every app that one store, `--global` gives every app the global store.

These files belong to other programs, so it is careful with them. Only the entry `stashpad` is added, repaired (when the
Node or Stashpad it starts is gone) or removed. A copy of the file as it was goes to `~/.stashpad/connect-backups`. A
file with comments, a YAML file or an entry with that name that starts something else is left alone, and you get the
block to paste. For Claude Code its own `claude mcp add` does the work. Tried with the real Codex, OpenCode, Gemini CLI,
Copilot CLI and Qwen Code; the other formats come from each app's documentation or from other tools that write them.

## What was said in another app

`stashpad_sessions` (or `stashpad sessions "<words>"`) looks in the session files that the agent apps themselves keep on
this computer: Claude Code, Codex, Gemini CLI, Qwen Code, Copilot CLI and pi. So an agent in one app can find what was
tried in another, also when nobody saved it. It gives the messages that hold the words, with what the person had asked;
`ref` (or `--read <ref>`) reads around one.

- Only sessions that ran in this project. The global store has none.
- Only what the person and the agent said: no tool output, no thinking. Text marked `<private>` is left out and secrets
  that Stashpad recognises are masked.
- Files are read when you ask. Nothing is copied, saved or sent. `stashpad sessions --off` switches it off for this computer.
- It is a lookup, not a memory: nobody checked what was said. What is worth keeping goes through `stashpad_save` and your review.

None of these apps promises its file format, so an update of an app can make its sessions unreadable here until Stashpad
follows. The readers are tested on files made after each app's documentation or source, not on every version.

## Which MCP versions

All of them. The server speaks 2026-07-28, where every request stands on its own and a client never says `initialize`,
and the four versions before it (2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05), on the same connection. A client that
speaks both finds out with `server/discover`. Tested with the official TypeScript SDK, versions 1.32 and 2.6.

Every client also gets a few lines of `instructions`: when an agent should look something up, propose a memory or leave a
handoff. An agent without the skill or the hooks then still knows what the memory is for.

## Your own rules, in every client

`stashpad save --global` keeps what is true in every project ("answer in Dutch", "commit messages in English"). Every MCP
client gets those next to the project's memories, from the same server: in `stashpad_context`, `stashpad_search`,
`stashpad_get`, `stashpad_recent`, `stashpad_about`, the brief and the `recall` prompt, marked `global`. Agents only read
them. A server started with `stashpad mcp --global` serves the global store alone.

## More than tools over MCP

For clients that have no hooks, the same server also offers the brief and recall the MCP way:

- **Resources.** `resources/list` names `stashpad://brief` (the session brief), `stashpad://handoff` (previews of the open handoffs; reading it never takes one) and one `stashpad://memory/<id>` per current memory, 50 per page with `nextCursor`. `resources/read` returns them as labelled, defused data, like every tool answer. There are no subscriptions.
- **Prompts.** `recall` (optional argument `request`) gives the brief plus the memories that clearly match the request; `handover` (optional `note`) asks the agent to leave a handoff with `stashpad_handoff`. Clients show them as slash commands.
- **Structured answers.** For a client that asks for protocol version 2025-06-18 or later, the tools that answer with JSON (`stashpad_search`, `stashpad_context`, `stashpad_get`, `stashpad_recent`, `stashpad_about`, `stashpad_feedback`, `stashpad_timeline`) declare an `outputSchema` and return the same object as `structuredContent` next to the text. Older clients get the text only.
- **Is it still true?** Every `stashpad_search` result and `stashpad_get` answer carries `check`: a verdict (`confirmed`, `drifted`, `broken`, `contradicted`, `unchecked`), a trust score from 0 to 100 and the finding that decided it, worked out from the code as it is now. `stashpad_get` with `verify: true` adds the evidence; `stashpad_recent` with `verify: true` verifies the whole store. See [VERIFY.md](VERIFY.md).
- **Paging.** `stashpad_search`, `stashpad_recent` and `stashpad_timeline` return `next_cursor` when more remains; send it back as `cursor` with the same arguments. A cursor used with other arguments is refused.

## Claude Code (optional extra)

The repository is also a Claude Code plugin: hooks that print the brief at the start and after compaction, add matching memories to each prompt (once per session), add the memories anchored to a file before it is edited, name the memories an edit disproved after it, and leave a handoff before compaction and at session end (see `docs/HOOKS.md`), the MCP server, a skill and three commands (`/memory`, `/handover`, `/verify`). It is a thin layer over the commands above; nothing in the core needs it.

## Why the contract is frozen

Agents depend on tool names and arguments. `docs/tool-contract.json` records them, and a test fails if they change by accident. See `docs/UPDATING.md`.
