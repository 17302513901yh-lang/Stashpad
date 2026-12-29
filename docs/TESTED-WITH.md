# Tested with

Each row records one run on the system shown. A successful connection doesn't tell you whether a model will choose to use a tool. The notes say how the tools were called.

| Agent and version | System | How connected | `doctor --client` | Search / save | Hooks | Notes | Date | Reported by |
|---|---|---|---|---|---|---|---|---|
| Codex CLI 0.155.1 | Ubuntu 26.04 x86_64 (WSL2) | `stashpad connect codex --yes` | OK, 11 tools | Found a note saved with the CLI. A new save appeared in review and stayed out of search until accepted. | Not tested | Stashpad 0.9.0, Node 22.24.0. Scripted MCP calls through Codex app-server, no model turn. Undo removed the entry. | 2026-12-29 | @jsksjosk199-lang |

## Add a report

1. Check [the testing thread](https://github.com/laaielichter/Stashpad/issues/50) for your agent and system. Install Stashpad with `npm install -g stashpad`, [connect your client](ANY-AGENT.md) and run `stashpad doctor --client`.
2. Save a made-up fact by hand. Ask your agent to find it, then to save a different fact. Check that the new one appears in `stashpad review` and stays out of search. Accept it and search again.
3. Add one row with the exact client version, system, connection method, date and results. Say what failed or went untested. If you scripted the calls, say so. A failed connection is useful too. [Report a problem](https://github.com/laaielichter/Stashpad/issues/new?template=bug.yml) and link it in Notes.
4. Leave out private paths, real memories and keys. When you retest a newer version, keep the older row if the result changed.

[Back to the README](../README.md)
