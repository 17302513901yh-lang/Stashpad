// Command line interface for Stashpad. Returns an exit code; never calls process.exit itself.
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { KINDS, TRUST_BY_SOURCE, isValidDay, parseMemory } from "./memory-format.mjs";
import { DATA_LABEL, MAX_WAITING, defuse, defuseValues, fence, findInstructionLikeText } from "./security.mjs";
import { serveMcp } from "./mcp.mjs";
import { forgetVectors, meaningOf } from "./meaning.mjs";
import { runEval } from "./eval.mjs";
import { guessImportFormat } from "./import-graph.mjs";
import { importMemories } from "./importer.mjs";
import { lstatSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { exportMemories, exportMarkdown } from "./export.mjs";
import { archiveSource } from "./sources.mjs";
import { buildBrief, DEFAULT_BRIEF_CHARS, HANDOVER_PREFIX, isHandoverId, syncAgentsFile } from "./brief.mjs";
import { CLIENTS, setupText, statusLineText } from "./setup.mjs";
import { aboutEntity, listEntities } from "./entities.mjs";
import { decryptStore, encryptStore } from "./encrypt.mjs";
import { encryptionOf } from "./vault.mjs";
import { checkClientLaunch, checkPathNode } from "./clientcheck.mjs";
import { HOOK_EVENTS, parseEvent, runHook } from "./hooks.mjs";
import { pinMemory, readPins, unpinMemory } from "./pins.mjs";
import { recallBoth } from "./recall.mjs";
import { rankedSearch } from "./rank.mjs";
import { timeline, timelineOptionError } from "./timeline.mjs";
import { decodeCursor, encodeCursor } from "./paging.mjs";
import { globalStore, locateStore, otherStore } from "./locate.mjs";
import { addSynonyms, logMiss, missReport } from "./misses.mjs";
import { MAX_GROUP_SIZE } from "./synonyms.mjs";
import { runDoctor } from "./doctor.mjs";
import { contractOf } from "./contract.mjs";
import { VERSION, STORE_FORMAT } from "./version.mjs";
import {
  createSnapshot,
  isInsideInstall,
  listSnapshots,
  migrateStore,
  restoreSnapshot,
} from "./safety.mjs";
import { describePreview, previewRestore } from "./restore-preview.mjs";
import { openInBrowser, startUi } from "./ui.mjs";
import {
  StoreError,
  acceptPending,
  findDuplicates,
  mergeMemories,
  confirmMemory,
  historyOf,
  listMemories,
  listPending,
  queueForget,
  readAudit,
  readMemory,
  readPending,
  rejectPending,
  saveMemory,
  todayIso,
  isCurrent,
} from "./store.mjs";

import { cancelHandoff, claimHandoff, createHandoff, listHandoffs } from "./handoff.mjs";
import { SIGNALS, giveFeedback, lint } from "./feedback.mjs";
import { lastGiven } from "./sessions.mjs";
import { decisionBody, decisionId, decisionWords } from "./decisions.mjs";
import { DEFAULT_CONTEXT_CHARS, MAX_CONTEXT_CHARS, MIN_CONTEXT_CHARS, taskContext } from "./context.mjs";
import { fixBody, fixId } from "./fixes.mjs";
import { MAX_ERROR_CHARS, findSolved } from "./solved.mjs";
import { hooksPaused, setHooksPaused } from "./hookswitch.mjs";
import { statusLine } from "./statusline.mjs";
import { clearShown, logShown, logShownBoth, shownReport } from "./shown.mjs";
import { DEPTH_MESSAGE, MORE_EXPORT_FORMATS, cmdVerify, cmdBenchmark, cmdConnect, cmdExportMore, cmdImportRestore, cmdLinks, cmdMcpHttp, cmdMeaning, cmdPassport, cmdSessions, cmdStats, cmdSyncCheck, depthFrom, isMoreExportFormat, neighbourLines, neighbourRows } from "./cli-more.mjs";
import { checkOne, shortCheck } from "./verify.mjs";
import { addAnchors, checkAnchors, checkRequested, hashPaths, pathFromUser, projectRoot, readAnchorsFile, reanchor, refuseGlobalAnchors, removeAnchors, requestAnchors, requestedFor, setAnchors } from "./anchors.mjs";
export const USAGE = `Usage:
  stashpad save <id> --kind <fact|preference|decision|task> --source-type <user|agent|tool|web> --source-ref "<where it came from>" --text "<the memory>" [--valid-from YYYY-MM-DD] [--expires YYYY-MM-DD] [--supersedes <old-id>] [--files a,b]
  stashpad decide "<choice>" --why "<reason>" [--rejected "A, B"] [--by <who>] [--id <id>] [--source-ref "<where>"] [--supersedes <old-id>] [--files a,b]
                                       record a decision with its reason and the options that lost
  stashpad solved "<problem>" --worked "<what fixed it>" [--cause "<why it happened>"] [--did-not-work "A; B"] [--holds-when "<when>"] [--id <id>] [--files a,b]
                                       record a solved problem, and what was tried in vain, for the next agent
  stashpad seen "<error text>" [--limit N] [--json]   was this problem solved before? Give the error as it is, or - to read it from stdin
  stashpad get <id> [--json]
  stashpad history <id> [--json]
  stashpad list [--limit N] [--all] [filters] [--json]
  stashpad search <words...> [--limit N] [--max-chars N] [--with-global] [--all] [filters] [--explain] [--json]
      filters: --kind decision,preference  --source-type user,agent  --as-of YYYY-MM-DD (what was valid that day)
               --since YYYY-MM-DD  --until YYYY-MM-DD (on valid_from)
  stashpad context "<task>" [--files a,b] [--max-chars N] [--json]   what to know before a task: rules, the files' memories, decisions, solved problems, within a budget
  stashpad entities [--limit N] [--json]  names, tools and files the memories talk about, most mentioned first
  stashpad about <name...> [--json]       the memories about one of them, and what is mentioned with it
  stashpad shown [--today|--since YYYY-MM-DD|--session <id>] [--json] [--clear]   what Stashpad put in front of agents: ids and sizes, never text
  stashpad misses [--json]             words that searches looked for but did not find, with close words from your memories
  stashpad synonym add <word> <word...>   add a synonym group to this store (synonyms.json)
  stashpad duplicates [--json]         pairs of current memories that say almost the same
  stashpad merge <keep-id> <other-id...>   keep one, end the others (a person only; nothing is deleted)
  stashpad pin <id> | unpin <id> | pins   pin the few rules every session must see (a person only; at most 12)
  stashpad recall <words...> [--explain] [--json]   the memories that clearly match a request (what the prompt hook adds)
  stashpad hook <session-start|prompt|pre-compact|session-end|pre-tool|post-tool>   for agent hooks: reads the event JSON on stdin, never fails
  stashpad hooks [off|on] [--json]        pause or resume the hooks for this project (kept outside the repository)
  stashpad status-line                    one line for an agent app's status bar: memories, waiting reviews, open handoff
  stashpad confirm <id>                   say a memory is still true (updates last_confirmed_at, re-anchors its files)
  stashpad anchor <id> <path...>          link a memory to files or folders; recall says when they change (a person only)
  stashpad unanchor <id> [<path...>]      remove anchors (all of them without paths)
  stashpad anchors [--changed] [--json]   anchored memories and whether their files changed, moved or are gone
  stashpad forget <id> --reason "<why>"   ask for a memory to end (a person accepts it)
  stashpad review [--json | --interactive (-i)]
  stashpad accept <id>
  stashpad reject <id> [--reason "<why>"]
  stashpad audit [<id>] [--limit N] [--json]
  stashpad import <file> [--format jsonl|text|mcp-memory] [--source-ref "<source>"]   queue memories from an export
  mcp-memory: https://github.com/modelcontextprotocol/servers/tree/main/src/memory
  stashpad passport make [--out <file>] [--kind decision,fact] [--exclude <id,id>] [--history] [--no-handoff] [--max-chars N] [--yes] [--json]
                                       your approved knowledge in one readable file, for any other AI (without --out it only shows what goes in)
  stashpad passport open <file> [--mine] [--yes] [--json]   bring a passport, or the notes an assistant handed back, into this store; they wait for your review
  stashpad export [--format jsonl|markdown] [--all] [--out <file>]   export memories (current only; --all adds ended ones)
  stashpad eval [--json]       run the fixed checks and baselines in a temporary store
  stashpad mcp                 serve the eleven agent tools over stdio (for MCP clients)
  stashpad ui [--port N] [--open]   review and look through the memories in a page on this computer (Ctrl+C stops it)
  stashpad connect [<app...>] [--yes] [--undo] [--dir <store> | --global] [--json]
                                       put Stashpad in the settings of the agent apps on this computer (without --yes it only shows the plan)
  stashpad setup [generic|claude-code|vscode|codex|opencode|agents-md|gemini|cline]   print the settings that connect an agent to Stashpad
  stashpad setup claude-code --status-line   print the Claude Code status line setting
  stashpad where [--json]              which store this folder uses, and why
  stashpad doctor [--client] [--json]  check that Stashpad and the store are healthy, with a fix for each problem
  stashpad brief [--max-chars N] [--json]   short plain-text summary for the start of a session (any agent can read it)
  stashpad handover --text "<what the next session needs>" [--source-type user|agent]   leave a note for the next session
  stashpad handoff leave --text "<where I stopped, what is next>" [--from <agent>] [--branch <name>] [--auto] [--expires-days N]
  stashpad handoff list [--all] [--json]   open handoffs (listing never takes one)
  stashpad handoff claim [<id>] [--by <agent>] [--json]   take one handoff, exactly once (a person's notes first)
  stashpad handoff cancel <id> [--reason "<why>"]
  stashpad feedback <id> --signal helpful|stale|wrong [--note "<why>"]   wrong also asks for the memory to end
  stashpad feedback --last [--signal helpful|stale|wrong]   the memory the prompt hook gave last (lists them when it gave several)
  stashpad lint [--json]               memories worth a look: marked stale/wrong, unconfirmed, expiring, broken links
  stashpad sync-agents [<file>]        put the brief into AGENTS.md (or another file) between markers; other text is kept
  stashpad encrypt                     optional: seal the whole store (needs STASHPAD_PASSPHRASE or STASHPAD_KEY_FILE)
  stashpad decrypt [--yes]             turn an encrypted store back into plain files
  stashpad snapshot [--label <name>]   copy the store to <store>/.snapshots/ (an automatic one is taken daily before edits)
  stashpad snapshots [--json]          list snapshots
  stashpad restore <snapshot> [--yes]  put a snapshot back (without --yes it only shows what would happen)
  stashpad migrate [--dry-run]         bring the store to the current format (snapshot first)
  stashpad contract [--json]           show the agent tool contract and its hash
  stashpad eval --dataset <file> [--format longmemeval|locomo|jsonl] [--limit N] [--json]   retrieval recall@k and MRR on a benchmark file you supply (no model, no judge)
  stashpad export --format full [--out <file>]   lossless backup: every memory with all its fields, plus pins, anchors and links
  stashpad export --format obsidian|claude-memory|cursor-mdc --out <folder>   files for another tool (export only)
  stashpad import <backup.json> --restore [--yes] [--json]   put a full backup back as it was (a person only; without --yes it only shows what would happen)
  stashpad mcp --http [--port N]       the same agent tools over HTTP, on this computer only, with a bearer token (docs/HTTP.md)
  stashpad link <from-id> <to-id> [--type <word>]     link two memories (a person only; the default type is relates-to)
  stashpad unlink <from-id> <to-id> [--type <word>]   remove the stored links between two memories
  stashpad links [<id>] [--depth N] [--json]   every link, or one memory's links and the memories around it
  stashpad sync-check [--fix] [--author on|off] [--json]   is the store ready to share through git: merge driver, conflict markers, diverged ids
  stashpad stats [--json]              a digest of the store: counts by kind, source and age, review queue, unconfirmed, never shown, most recalled, size
  stashpad meaning [--on [--url <address>] [--model <name>]] [--off] [--json]
                                       optional: also search by meaning, with an embedding model on this computer (Ollama, LM Studio, llama.cpp)
  stashpad sessions <words...> [--agent <app>] [--since YYYY-MM-DD] [--limit N] [--max-chars N] [--json]   what was said in earlier agent sessions in this project
  stashpad sessions --read <ref> [--max-chars N] [--json]   read around one result; --off and --on switch this lookup for this computer
  stashpad timeline [--around <id|YYYY-MM-DD>] [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--days N] [--limit N] [--cursor <c>] [--json]   what happened, newest first: changes, handoffs, replaced memories
  stashpad verify [<id>...] [--changed] [--since <revision>] [--only broken,contradicted,drifted,confirmed,unchecked] [--propose] [--strict] [--limit N] [--cursor <c>] [--json]
                                       hold memories against the code and each other: per memory a verdict, the evidence and a trust score (docs/VERIFY.md)
  stashpad --version                   show the version

Notes:
  A save with --source-type user goes straight into the store.
  A save with agent, tool or web waits in review until a person runs accept or reject.

Options:
  --dir <folder>      where memories live (default: $STASHPAD_DIR, else .stashpad/memories in the project:
                      the nearest folder above that has one, else the git root; worktrees share the main one)
  --global, -g        use the global store (~/.stashpad/global or $STASHPAD_GLOBAL_DIR) for what is true in every project
  --text -            read the memory text from standard input
  --supersedes <id>   the memory this one replaces; that one gets an end date
  --files a,b         files or folders (project paths) the memory is about; a waiting memory's files are read on accept
  --source-file <path> keep a copy of the raw source in the store (up to 5 MB), linked from source_ref
  --out <file>        write the export to a file instead of the screen (refuses to overwrite)
  --reason "<why>"    why a waiting memory was rejected (kept in the audit log)
  --limit N           maximum results for list (default all), search (default 10) or audit (default 50)
  --max-chars N       brief: the size of the brief; search: a character budget for the results (whole results are left out first)
  --explain           search, recall: per memory the matched words with their weight, and what use did to the ranking
  --all               include memories that have ended
  --json              print machine-readable output
  --label <name>      name part of a snapshot
  --dry-run           show what would change, change nothing
  --yes               confirm a restore
  --version, -v       show the version
  --help              show this help
  --changed           with verify: only the memories about files git says changed (with --since <revision>: since then)
  --propose           with verify: put the proposed fixes in the review queue (a person accepts or rejects each)
  --strict            with verify: exit code 1 when a memory is broken or contradicted, also one --only leaves out (for CI and git hooks)
  --depth N           with get, about or links: also the memories linked to it, up to N steps away (1 to 3)
  --restore           with import: the file is a full backup (export --format full); see docs/BACKUP.md

Exit codes: 0 ok, 1 the memory or store has a problem, 2 wrong command or options.`;

const OPTIONS = {
  kind: { type: "string" },
  "source-type": { type: "string" },
  "source-ref": { type: "string" },
  text: { type: "string" },
  "valid-from": { type: "string" },
  limit: { type: "string" },
  supersedes: { type: "string" },
  reason: { type: "string" },
  "source-file": { type: "string" },
  format: { type: "string" },
  out: { type: "string" },
  port: { type: "string" },
  open: { type: "boolean" },
  all: { type: "boolean" },
  json: { type: "boolean" },
  interactive: { type: "boolean", short: "i" },
  dir: { type: "string" },
  label: { type: "string" },
  "dry-run": { type: "boolean" },
  client: { type: "boolean" },
  global: { type: "boolean", short: "g" },
  "max-chars": { type: "string" },
  "with-global": { type: "boolean" },
  expires: { type: "string" },
  "expires-days": { type: "string" },
  auto: { type: "boolean" },
  from: { type: "string" },
  by: { type: "string" },
  signal: { type: "string" },
  note: { type: "string" },
  "as-of": { type: "string" },
  since: { type: "string" },
  until: { type: "string" },
  explain: { type: "boolean" },
  last: { type: "boolean" },
  files: { type: "string" },
  changed: { type: "boolean" },
  session: { type: "string" },
  branch: { type: "string" },
  why: { type: "string" },
  rejected: { type: "string", multiple: true },
  worked: { type: "string" },
  cause: { type: "string" },
  "did-not-work": { type: "string", multiple: true },
  "holds-when": { type: "string" },
  id: { type: "string" },
  "status-line": { type: "boolean" },
  today: { type: "boolean" },
  clear: { type: "boolean" },
  yes: { type: "boolean" },
  undo: { type: "boolean" },
  agent: { type: "string" },
  read: { type: "string" },
  url: { type: "string" },
  model: { type: "string" },
  off: { type: "boolean" },
  on: { type: "boolean" },
  around: { type: "string" },
  days: { type: "string" },
  cursor: { type: "string" },
  version: { type: "boolean", short: "v" },
  help: { type: "boolean", short: "h" },
  dataset: { type: "string" },
  restore: { type: "boolean" },
  http: { type: "boolean" },
  fix: { type: "boolean" },
  author: { type: "string" },
  depth: { type: "string" },
  type: { type: "string" },
  only: { type: "string" },
  propose: { type: "boolean" },
  strict: { type: "boolean" },
  exclude: { type: "string", multiple: true },
  history: { type: "boolean" },
  "no-handoff": { type: "boolean" },
  mine: { type: "boolean" },
};

function openPrompt() {
  const lines = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let closed = false;
  lines.once("close", () => { closed = true; });
  lines.on("SIGINT", () => lines.close());
  return {
    ask: (question) => new Promise((resolve) => {
      if (closed) {
        resolve(null);
        return;
      }
      const finish = () => {
        process.stdout.write("\n");
        resolve(null);
      };
      lines.once("close", finish);
      lines.question(question, (answer) => {
        lines.removeListener("close", finish);
        resolve(answer);
      });
    }),
    close: () => lines.close(),
  };
}

export function defaultIo() {
  return {
    stdout: (s) => process.stdout.write(`${s}\n`),
    stderr: (s) => process.stderr.write(`${s}\n`),
    env: process.env,
    cwd: process.cwd(),
    stdinIsTTY: process.stdin.isTTY === true,
    openPrompt,
    readStdin: () =>
      new Promise((resolve, reject) => {
        let data = "";
        process.stdin.setEncoding("utf8");
        process.stdin.on("data", (chunk) => (data += chunk));
        process.stdin.on("end", () => resolve(data));
        process.stdin.on("error", reject);
      }),
  };
}

// Number options take plain digits only. Number() alone is not a check:
// Number("") is 0, Number("1e1") is 10, Number("0x5") is 5 and " 3 " is
// trimmed, so the raw text is tested before it is parsed.
function isDigitsOnly(text) {
  return /^[0-9]+$/.test(text);
}

// A usage error is one line that says what is wrong and one line that points
// at the help. Printing the whole 83-line USAGE after every mistake buried the
// message and gave an agent 85 lines for a one-word typo (#71). The full help
// is still printed by --help and by running with no command at all.
// With --json a failure is one JSON object on stderr: {"error": "<message>", "exit_code": 1 or 2}.
// stdout stays empty, so a script that reads stdout never takes an error for a result. Warnings
// (such as "skipped ...") stay plain lines on stderr, before that object.
function jsonError(io, message, code) {
  io.stderr(JSON.stringify(defuseValues({ error: message, exit_code: code })));
  return code;
}

function usageError(io, message) {
  if (io.jsonErrors) return jsonError(io, message, 2);
  io.stderr(`${message}\nRun "stashpad --help" for all commands.`);
  return 2;
}

// A failure that is not a usage mistake: exit code 1.
function failure(io, message) {
  if (io.jsonErrors) return jsonError(io, message, 1);
  io.stderr(message);
  return 1;
}

// Whether anything has this name: a file, a folder, or a link, also one that points nowhere.
function nameTaken(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    return error.code !== "ENOENT";
  }
}

// The command names, kept next to the switch below. A test checks that this
// list and the switch's case labels stay in step, so a typo can be suggested.
export const COMMANDS = [
  "search", "context", "decide", "solved", "seen", "save", "get", "entities", "about", "shown", "misses",
  "synonym", "duplicates", "merge", "pin", "unpin", "pins", "recall", "hook",
  "hooks", "status-line", "confirm", "anchor", "unanchor", "anchors", "forget",
  "eval", "import", "connect", "setup", "passport", "where", "doctor", "brief", "handover", "handoff",
  "feedback", "lint", "sync-agents", "encrypt", "decrypt", "snapshot",
  "snapshots", "restore", "migrate", "contract", "mcp", "review", "accept",
  "reject", "export", "ui", "audit", "history", "list",
  "link", "unlink", "links", "sync-check", "stats",
  "meaning", "sessions", "timeline", "verify",
];

// One entry of help per command: the exact lines for it in USAGE above.
// `stashpad help <command>` and `<command> --help` print only these lines,
// so a question about one command no longer prints all 83 lines (#77).
// A test checks that every switch case has an entry here and that every line
// below appears verbatim in USAGE, so the two cannot drift apart.
export const COMMAND_HELP = {
  search: [
    "  stashpad search <words...> [--limit N] [--max-chars N] [--with-global] [--all] [filters] [--explain] [--json]",
    "      filters: --kind decision,preference  --source-type user,agent  --as-of YYYY-MM-DD (what was valid that day)",
    "               --since YYYY-MM-DD  --until YYYY-MM-DD (on valid_from)",
  ],
  decide: [
    "  stashpad decide \"<choice>\" --why \"<reason>\" [--rejected \"A, B\"] [--by <who>] [--id <id>] [--source-ref \"<where>\"] [--supersedes <old-id>] [--files a,b]",
    "                                       record a decision with its reason and the options that lost",
  ],
  solved: [
    "  stashpad solved \"<problem>\" --worked \"<what fixed it>\" [--cause \"<why it happened>\"] [--did-not-work \"A; B\"] [--holds-when \"<when>\"] [--id <id>] [--files a,b]",
    "                                       record a solved problem, and what was tried in vain, for the next agent",
  ],
  seen: [
    "  stashpad seen \"<error text>\" [--limit N] [--json]   was this problem solved before? Give the error as it is, or - to read it from stdin",
  ],
  save: [
    "  stashpad save <id> --kind <fact|preference|decision|task> --source-type <user|agent|tool|web> --source-ref \"<where it came from>\" --text \"<the memory>\" [--valid-from YYYY-MM-DD] [--expires YYYY-MM-DD] [--supersedes <old-id>] [--files a,b]",
  ],
  get: ["  stashpad get <id> [--json]"],
  context: ["  stashpad context \"<task>\" [--files a,b] [--max-chars N] [--json]   what to know before a task: rules, the files' memories, decisions, solved problems, within a budget"],
  entities: ["  stashpad entities [--limit N] [--json]  names, tools and files the memories talk about, most mentioned first"],
  about: ["  stashpad about <name...> [--json]       the memories about one of them, and what is mentioned with it"],
  shown: ["  stashpad shown [--today|--since YYYY-MM-DD|--session <id>] [--json] [--clear]   what Stashpad put in front of agents: ids and sizes, never text"],
  misses: ["  stashpad misses [--json]             words that searches looked for but did not find, with close words from your memories"],
  synonym: ["  stashpad synonym add <word> <word...>   add a synonym group to this store (synonyms.json)"],
  duplicates: ["  stashpad duplicates [--json]         pairs of current memories that say almost the same"],
  merge: ["  stashpad merge <keep-id> <other-id...>   keep one, end the others (a person only; nothing is deleted)"],
  pin: ["  stashpad pin <id> | unpin <id> | pins   pin the few rules every session must see (a person only; at most 12)"],
  unpin: ["  stashpad pin <id> | unpin <id> | pins   pin the few rules every session must see (a person only; at most 12)"],
  pins: ["  stashpad pin <id> | unpin <id> | pins   pin the few rules every session must see (a person only; at most 12)"],
  recall: ["  stashpad recall <words...> [--explain] [--json]   the memories that clearly match a request (what the prompt hook adds)"],
  hook: ["  stashpad hook <session-start|prompt|pre-compact|session-end|pre-tool|post-tool>   for agent hooks: reads the event JSON on stdin, never fails"],
  hooks: ["  stashpad hooks [off|on] [--json]        pause or resume the hooks for this project (kept outside the repository)"],
  "status-line": ["  stashpad status-line                    one line for an agent app's status bar: memories, waiting reviews, open handoff"],
  confirm: ["  stashpad confirm <id>                   say a memory is still true (updates last_confirmed_at, re-anchors its files)"],
  anchor: ["  stashpad anchor <id> <path...>          link a memory to files or folders; recall says when they change (a person only)"],
  unanchor: ["  stashpad unanchor <id> [<path...>]      remove anchors (all of them without paths)"],
  anchors: ["  stashpad anchors [--changed] [--json]   anchored memories and whether their files changed, moved or are gone"],
  forget: ["  stashpad forget <id> --reason \"<why>\"   ask for a memory to end (a person accepts it)"],
  eval: [
    "  stashpad eval [--json]       run the fixed checks and baselines in a temporary store",
    "  stashpad eval --dataset <file> [--format longmemeval|locomo|jsonl] [--limit N] [--json]   retrieval recall@k and MRR on a benchmark file you supply (no model, no judge)",
  ],
  import: [
    "  stashpad import <file> [--format jsonl|text|mcp-memory] [--source-ref \"<source>\"]   queue memories from an export",
    "  mcp-memory: https://github.com/modelcontextprotocol/servers/tree/main/src/memory",
    "  stashpad import <backup.json> --restore [--yes] [--json]   put a full backup back as it was (a person only; without --yes it only shows what would happen)",
  ],
  passport: [
    "  stashpad passport make [--out <file>] [--kind decision,fact] [--exclude <id,id>] [--history] [--no-handoff] [--max-chars N] [--yes] [--json]",
    "                                       your approved knowledge in one readable file, for any other AI (without --out it only shows what goes in)",
    "  stashpad passport open <file> [--mine] [--yes] [--json]   bring a passport, or the notes an assistant handed back, into this store; they wait for your review",
  ],
  connect: [
    "  stashpad connect [<app...>] [--yes] [--undo] [--dir <store> | --global] [--json]",
    "                                       put Stashpad in the settings of the agent apps on this computer (without --yes it only shows the plan)",
  ],
  setup: [
    "  stashpad setup [generic|claude-code|vscode|codex|opencode|agents-md|gemini|cline]   print the settings that connect an agent to Stashpad",
    "  stashpad setup claude-code --status-line   print the Claude Code status line setting",
  ],
  where: ["  stashpad where [--json]              which store this folder uses, and why"],
  doctor: ["  stashpad doctor [--client] [--json]  check that Stashpad and the store are healthy, with a fix for each problem"],
  brief: ["  stashpad brief [--max-chars N] [--json]   short plain-text summary for the start of a session (any agent can read it)"],
  handover: ["  stashpad handover --text \"<what the next session needs>\" [--source-type user|agent]   leave a note for the next session"],
  handoff: [
    "  stashpad handoff leave --text \"<where I stopped, what is next>\" [--from <agent>] [--branch <name>] [--auto] [--expires-days N]",
    "  stashpad handoff list [--all] [--json]   open handoffs (listing never takes one)",
    "  stashpad handoff claim [<id>] [--by <agent>] [--json]   take one handoff, exactly once (a person's notes first)",
    "  stashpad handoff cancel <id> [--reason \"<why>\"]",
  ],
  feedback: [
    "  stashpad feedback <id> --signal helpful|stale|wrong [--note \"<why>\"]   wrong also asks for the memory to end",
    "  stashpad feedback --last [--signal helpful|stale|wrong]   the memory the prompt hook gave last (lists them when it gave several)",
  ],
  lint: ["  stashpad lint [--json]               memories worth a look: marked stale/wrong, unconfirmed, expiring, broken links"],
  "sync-agents": ["  stashpad sync-agents [<file>]        put the brief into AGENTS.md (or another file) between markers; other text is kept"],
  encrypt: ["  stashpad encrypt                     optional: seal the whole store (needs STASHPAD_PASSPHRASE or STASHPAD_KEY_FILE)"],
  decrypt: ["  stashpad decrypt [--yes]             turn an encrypted store back into plain files"],
  snapshot: ["  stashpad snapshot [--label <name>]   copy the store to <store>/.snapshots/ (an automatic one is taken daily before edits)"],
  snapshots: ["  stashpad snapshots [--json]          list snapshots"],
  restore: ["  stashpad restore <snapshot> [--yes]  put a snapshot back (without --yes it only shows what would happen)"],
  migrate: ["  stashpad migrate [--dry-run]         bring the store to the current format (snapshot first)"],
  contract: ["  stashpad contract [--json]           show the agent tool contract and its hash"],
  mcp: [
    "  stashpad mcp                 serve the eleven agent tools over stdio (for MCP clients)",
    "  stashpad mcp --http [--port N]       the same agent tools over HTTP, on this computer only, with a bearer token (docs/HTTP.md)",
  ],
  review: ["  stashpad review [--json | --interactive (-i)]"],
  accept: ["  stashpad accept <id>"],
  reject: ["  stashpad reject <id> [--reason \"<why>\"]"],
  export: [
    "  stashpad export [--format jsonl|markdown] [--all] [--out <file>]   export memories (current only; --all adds ended ones)",
    "  stashpad export --format full [--out <file>]   lossless backup: every memory with all its fields, plus pins, anchors and links",
    "  stashpad export --format obsidian|claude-memory|cursor-mdc --out <folder>   files for another tool (export only)",
  ],
  ui: ["  stashpad ui [--port N] [--open]   review and look through the memories in a page on this computer (Ctrl+C stops it)"],
  audit: ["  stashpad audit [<id>] [--limit N] [--json]"],
  history: ["  stashpad history <id> [--json]"],
  list: ["  stashpad list [--limit N] [--all] [filters] [--json]"],
  link: ["  stashpad link <from-id> <to-id> [--type <word>]     link two memories (a person only; the default type is relates-to)"],
  unlink: ["  stashpad unlink <from-id> <to-id> [--type <word>]   remove the stored links between two memories"],
  links: ["  stashpad links [<id>] [--depth N] [--json]   every link, or one memory's links and the memories around it"],
  "sync-check": ["  stashpad sync-check [--fix] [--author on|off] [--json]   is the store ready to share through git: merge driver, conflict markers, diverged ids"],
  stats: ["  stashpad stats [--json]              a digest of the store: counts by kind, source and age, review queue, unconfirmed, never shown, most recalled, size"],
  verify: [
    "  stashpad verify [<id>...] [--changed] [--since <revision>] [--only broken,contradicted,drifted,confirmed,unchecked] [--propose] [--strict] [--limit N] [--cursor <c>] [--json]",
    "                                       hold memories against the code and each other: per memory a verdict, the evidence and a trust score (docs/VERIFY.md)",
  ],
  meaning: [
    "  stashpad meaning [--on [--url <address>] [--model <name>]] [--off] [--json]",
    "                                       optional: also search by meaning, with an embedding model on this computer (Ollama, LM Studio, llama.cpp)",
  ],
  sessions: [
    "  stashpad sessions <words...> [--agent <app>] [--since YYYY-MM-DD] [--limit N] [--max-chars N] [--json]   what was said in earlier agent sessions in this project",
    "  stashpad sessions --read <ref> [--max-chars N] [--json]   read around one result; --off and --on switch this lookup for this computer",
  ],
  timeline: ["  stashpad timeline [--around <id|YYYY-MM-DD>] [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--days N] [--limit N] [--cursor <c>] [--json]   what happened, newest first: changes, handoffs, replaced memories"],
};

// Levenshtein distance, no dependencies. A word this short is only a typo of
// another short word; a substitution far apart is not a suggestion at all.
function editDistance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}

// Print the help for one command (exit 0). "help" itself has no line of its
// own in USAGE, so asking for its help prints the full help. An unknown name
// is a usage error, exit 2, with the same near-miss hint an unknown command
// gets (#77).
function printCommandHelp(io, name) {
  if (name === "help") {
    io.stdout(USAGE);
    return 0;
  }
  const entry = COMMAND_HELP[name];
  if (entry === undefined) {
    const close = closestCommand(name);
    const hint = close ? ` Did you mean "${close}"?` : "";
    return usageError(io, `Unknown command "${name}".${hint}`);
  }
  io.stdout(entry.join("\n"));
  return 0;
}

// Name the closest command for a near miss (one or two letters off), but say
// nothing when no command is close enough.
function closestCommand(word) {
  const key = word.toLowerCase();
  let best = null;
  let bestDistance = 3;
  for (const name of COMMANDS) {
    const d = editDistance(key, name);
    if (d < bestDistance) { bestDistance = d; best = name; }
  }
  return bestDistance <= 2 ? best : null;
}

// Commands that act on exactly one memory. One check before the switch is less
// code than one in every case, and it runs before anything is read or written (#69).
const ONE_ID_COMMANDS = new Set([
  "accept", "reject", "get", "history", "pin", "unpin", "confirm", "forget", "restore",
]);

async function cmdSave(io, dir, id, values) {
  const required = ["kind", "source-type", "text"];
  if (values["source-file"] === undefined) required.push("source-ref");
  const missing = required.filter((name) => values[name] === undefined);
  if (missing.length > 0) {
    return usageError(io, `save needs: ${missing.map((m) => `--${m}`).join(", ")}`);
  }

  // A wrong option is a typing mistake, not a store problem: say so and
  // exit 2, the way list/search already do (#133). These messages match
  // checkFilterValues() so the same mistake reads the same everywhere.
  if (!KINDS.includes(values.kind)) {
    return usageError(io, `unknown kind "${values.kind}". Use one of: ${KINDS.join(", ")}.`);
  }
  if (!(values["source-type"] in TRUST_BY_SOURCE)) {
    return usageError(io, `unknown source type "${values["source-type"]}". Use one of: ${Object.keys(TRUST_BY_SOURCE).join(", ")}.`);
  }
  if (values["valid-from"] !== undefined && !isValidDay(values["valid-from"])) {
    return usageError(io, `--valid-from must be a date like 2026-10-01, not "${values["valid-from"]}".`);
  }
  if (values.expires !== undefined && !isValidDay(values.expires)) {
    return usageError(io, `--expires must be a date like 2026-10-01, not "${values.expires}".`);
  }

  const content = values.text === "-" ? await io.readStdin() : values.text;
  // Files are checked before anything is saved; a person's own save is anchored right away.
  const root = projectRoot(dir, io.cwd);
  if (csv(values.files)?.length) refuseGlobalAnchors(dir, io.env);
  const files = csv(values.files)?.map((p) => pathFromUser(root, io.cwd, p)) ?? [];
  const hashes = files.length && values["source-type"] === "user" ? hashPaths(root, files) : null;
  if (files.length && !hashes) checkRequested(files);
  let sourceRef = values["source-ref"] ?? "";
  if (values["source-file"] !== undefined) {
    const raw = archiveSource(dir, values["source-file"]);
    sourceRef = sourceRef === "" ? `raw: ${raw}` : `${sourceRef}; raw: ${raw}`;
  }
  const result = saveMemory(dir, {
    id,
    kind: values.kind,
    text: content,
    sourceType: values["source-type"],
    sourceRef,
    validFrom: values["valid-from"],
    validTo: values.expires ?? null,
    supersedes: values.supersedes ?? null,
  });
  if (hashes) setAnchors(dir, id, hashes);
  else if (files.length) requestAnchors(dir, id, files, io.env);

  if (values.json) {
    io.stdout(JSON.stringify({ status: result.status, id, path: result.path, maybe_replaces: result.maybe_replaces }));
  } else if (result.status === "queued") {
    io.stdout(`Queued ${id} for review (not in the store yet). See it with "stashpad review".`);
  } else {
    io.stdout(`Saved ${id} to ${result.path}`);
  }
  if (!values.json && result.maybe_replaces.length > 0) {
    const ids = result.maybe_replaces.map((c) => c.id).join(", ");
    io.stdout(`Looks related to: ${ids}. If it replaces one, end the old one: stashpad forget <id> --reason "replaced by ${id}"`);
  }
  return 0;
}

// A decision memory with a fixed body layout (docs/FORMAT.md): the choice, why, what lost, who.
async function cmdDecide(io, dir, words, values) {
  const choice = words.join(" ").trim();
  if (!choice) return usageError(io, 'decide needs the choice, for example: stashpad decide "We use Postgres" --why "several workers write at once" --rejected SQLite');
  if (values.why === undefined) return usageError(io, "decide needs --why: the reason is what keeps the next agent from undoing the choice.");
  const text = decisionBody({ choice, why: values.why, rejected: values.rejected ?? [], by: values.by ?? null });
  const taken = (candidate) => existsSync(join(dir, `${candidate}.md`)) || existsSync(join(dir, "pending", `${candidate}.md`));
  const id = values.id ?? decisionId(choice, taken);
  const code = await cmdSave(io, dir, id, {
    ...values,
    kind: "decision",
    text,
    "source-type": values["source-type"] ?? "user",
    "source-ref": values["source-ref"] ?? "decision recorded with stashpad decide",
  });
  if (code === 0 && values.id === undefined && !values.json && decisionWords(choice).length === 0) {
    io.stdout("Tip: give it a name you can remember with --id <id>.");
  }
  return code;
}

// What to know before a task, within a budget.
async function cmdContext(io, dir, words, values) {
  const task = words.join(" ").trim();
  if (!task) return usageError(io, 'context needs the task, for example: stashpad context "add a retry to the upload" --files src/upload.ts');
  let maxChars = DEFAULT_CONTEXT_CHARS;
  if (values["max-chars"] !== undefined) {
    maxChars = Number(values["max-chars"]);
    if (!isDigitsOnly(values["max-chars"]) || maxChars < MIN_CONTEXT_CHARS || maxChars > MAX_CONTEXT_CHARS) return usageError(io, `--max-chars must be a whole number from ${MIN_CONTEXT_CHARS} to ${MAX_CONTEXT_CHARS}`);
  }
  const globalDir = values.global ? null : otherStore(dir, globalStore(io.env));
  const meaning = await meaningOf(dir, task, { globalDir, env: io.env });
  if (meaning?.problem) io.stderr(`search by meaning did not work (${meaning.problem}); this is what the words found`);
  const result = taskContext(dir, task, { files: csv(values.files) ?? null, maxChars, cwd: io.cwd, globalDir, meaning });
  const rows = Object.values(result.sections).flat();
  if (rows.length > 0) logShownBoth(dir, globalDir, { event: "cli context", rows, chars: result.chars });
  if (values.json) io.stdout(JSON.stringify(defuseValues(result)));
  else io.stdout(fence(result.text));
  return 0;
}

// A solved problem with a fixed body layout (docs/FORMAT.md): the problem, its cause, what fixed it, what did not.
async function cmdSolved(io, dir, words, values) {
  const problem = words.join(" ").trim();
  if (!problem) return usageError(io, 'solved needs the problem, for example: stashpad solved "Uploads fail with EBUSY" --worked "retry the rename for two seconds" --did-not-work "a longer timeout"');
  if (values.worked === undefined && values["did-not-work"] === undefined) return usageError(io, "solved needs --worked or --did-not-work: a problem alone does not help the next agent.");
  const text = fixBody({ problem, cause: values.cause, fix: values.worked, failed: values["did-not-work"] ?? [], when: values["holds-when"] });
  const taken = (candidate) => existsSync(join(dir, `${candidate}.md`)) || existsSync(join(dir, "pending", `${candidate}.md`));
  return cmdSave(io, dir, values.id ?? fixId(problem, taken), {
    ...values,
    kind: "fact",
    text,
    "source-type": values["source-type"] ?? "user",
    "source-ref": values["source-ref"] ?? "solved problem recorded with stashpad solved",
  });
}

// Was this problem solved before? The error is only used for this search: it is not logged or kept.
async function cmdSeen(io, dir, words, values) {
  const given = words.join(" ").trim();
  const text = given === "-" ? (await io.readStdin()).slice(-MAX_ERROR_CHARS) : given;
  if (text.trim() === "") return usageError(io, 'seen needs the error, for example: stashpad seen "EBUSY: resource busy or locked", or: npm test 2>&1 | stashpad seen -');
  const limit = values.limit === undefined ? 3 : Number(values.limit);
  if ((values.limit !== undefined && !isDigitsOnly(values.limit)) || !Number.isInteger(limit) || limit < 1 || limit > 20) return usageError(io, `--limit must be a whole number from 1 to 20, not "${values.limit}".`);
  const globalDir = values.global ? null : otherStore(dir, globalStore(io.env));
  const { total, results } = findSolved(dir, text, { limit, cwd: io.cwd, globalDir });
  if (results.length > 0) logShownBoth(dir, globalDir, { event: "cli seen", rows: results, chars: JSON.stringify(results).length });
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ label: DATA_LABEL, searched: total, results })));
    return 0;
  }
  if (results.length === 0) {
    io.stdout(`Not seen before: none of the ${total} solved problems looks like this. When you solve it: stashpad solved "<problem>" --worked "<what fixed it>"`);
    return 0;
  }
  io.stdout(`# ${DATA_LABEL}`);
  for (const row of results) {
    const s = row.solution;
    io.stdout(defuse(`${row.id}  ${Math.round(row.match * 100)}% of its words are in your error  (${row.trust}, since ${row.valid_from})`));
    io.stdout(defuse(`  problem:       ${s.problem}`));
    if (s.cause) io.stdout(defuse(`  cause:         ${s.cause}`));
    io.stdout(defuse(`  fix:           ${s.fix ?? "none yet"}`));
    for (const attempt of s.did_not_work) io.stdout(defuse(`  did not work:  ${attempt}`));
    if (s.holds_when) io.stdout(defuse(`  holds when:    ${s.holds_when}`));
    if (row.check?.why) io.stdout(defuse(`  check:         ${row.check.verdict}, trust ${row.check.trust_score}/100: ${row.check.why}`));
  }
  io.stdout("It looks alike; that does not prove the cause is the same. Check it before you rely on it.");
  return 0;
}

function cmdReview(io, dir, values) {
  const { rows, skipped } = listPending(dir);
  for (const item of skipped) io.stderr(`skipped ${item.file}: ${item.reason}`);
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues(rows)));
    return 0;
  }
  if (rows.length === 0) {
    io.stdout("Nothing waiting for review.");
    return 0;
  }
  for (const row of rows) {
    const replaces = row.supersedes ? `  replaces ${row.supersedes}` : "";
    const flag = row.flagged ? "  [check: reads like an instruction]" : "";
    io.stdout(`${row.id}  ${row.kind}  from ${row.source_type}: ${defuse(row.source_ref)}${replaces}  ${defuse(row.summary)}${flag}`);
    showReviewDetails(io, dir, row);
  }
  return 0;
}

function showReviewDetails(io, dir, row) {
  const asked = requestedFor(dir, row.id);
  if (asked.length) io.stdout(`    files (read and anchored on accept): ${defuse(asked.join(", "))}`);
  for (const conflict of row.conflicts ?? []) {
    const effect = conflict.would_end ? " (accepting it ends that one)" : "";
    io.stdout(`    may conflict with ${conflict.id}${effect}`);
  }
}

async function cmdInteractiveReview(io, dir, values) {
  if (values.json) return usageError(io, "review --interactive cannot be used with --json.");
  if (!io.stdinIsTTY) {
    return usageError(io, 'review --interactive requires a terminal. Use "stashpad accept", "stashpad reject" or "stashpad ui".');
  }
  const { rows, skipped } = listPending(dir);
  for (const item of skipped) io.stderr(defuse(`skipped ${item.file}: ${item.reason}`));
  if (rows.length === 0) {
    io.stdout("Nothing waiting for review.");
    return 0;
  }

  const prompt = io.openPrompt();
  let accepted = 0;
  let rejected = 0;
  let skippedCount = 0;
  let failed = 0;
  try {
    review: for (const { id } of rows) {
      try {
        const memory = readPending(dir, id);
        const replaces = memory.supersedes ? `  replaces ${memory.supersedes}` : "";
        const flag = memory.flagged ? "  [check: reads like an instruction]" : "";
        io.stdout(defuse(`${id}  ${memory.kind}  from ${memory.source_type}: ${memory.source_ref}${replaces}${flag}`));
        io.stdout(fence(memory.text.trimEnd()));
        showReviewDetails(io, dir, memory);

        let choice;
        do {
          const answer = await prompt.ask("[a]ccept  [r]eject  [s]kip  [q]uit > ");
          if (answer === null) break review;
          choice = answer.trim().toLowerCase();
        } while (!["a", "r", "s", "q"].includes(choice));

        if (choice === "q") break;
        if (choice === "a") {
          cmdAccept(io, dir, id, {});
          accepted++;
        } else if (choice === "r") {
          const reason = await prompt.ask("Reason (optional) > ");
          if (reason === null) break;
          cmdReject(io, dir, id, { reason: reason.trim() || null });
          rejected++;
        } else {
          skippedCount++;
        }
      } catch (error) {
        io.stderr(defuse(`Error reviewing ${id}: ${error.message}`));
        failed++;
      }
    }
  } finally {
    prompt.close();
  }
  io.stdout(`${accepted} accepted, ${rejected} rejected, ${skippedCount} skipped${failed ? `, ${failed} failed` : ""}.`);
  return failed ? 1 : 0;
}

// Commands that change the store: with --json they print exactly one object,
// with the same facts the sentence has. Nothing else goes to stdout (#75).
function cmdAccept(io, dir, id, values) {
  const path = acceptPending(dir, id);
  if (id.startsWith("forget-")) {
    if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "ended", id, target: id.slice("forget-".length) })));
    else io.stdout(`Ended ${id.slice("forget-".length)}. It stays in the store with its end date.`);
  } else {
    const anchored = checkAnchors(dir, id, { root: projectRoot(dir, io.cwd), env: io.env });
    if (values.json) {
      io.stdout(JSON.stringify(defuseValues({ status: "accepted", id, path,
        ...(anchored ? { anchored: anchored.files.map((f) => f.path) } : {}) })));
    } else {
      io.stdout(`Accepted ${id} into the store: ${path}`);
      if (anchored) io.stdout(`Anchored to: ${anchored.files.map((f) => f.path).join(", ")}`);
    }
  }
  return 0;
}

function cmdReject(io, dir, id, values) {
  const path = rejectPending(dir, id, values.reason ?? null);
  if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "rejected", id, path })));
  else io.stdout(`Rejected ${id}. Kept for the record in ${path}`);
  return 0;
}

function cmdImport(io, dir, file, values) {
  // A full backup goes back as it was, not through the review queue (docs/BACKUP.md).
  if (values.restore) return cmdImportRestore(io, dir, file, values);
  if (values.format !== undefined && !["jsonl", "text", "mcp-memory"].includes(values.format)) {
    return usageError(io, `import --format must be jsonl, text or mcp-memory, not "${values.format}".`);
  }
  const content = readFileSync(file, "utf8");
  const format = values.format ?? guessImportFormat(file, content.replace(/^\uFEFF/, ""));
  if (!values.format && format === "mcp-memory") io.stderr("Detected mcp-memory graph.");
  const { queued, skipped, total, queue_full: queueFull } = importMemories(dir, content, {
    format,
    sourceRef: values["source-ref"] ?? `import: ${file}`,
  });
  // The first skipped items are named; a long list is counted, so a large file stays readable.
  const SHOWN = 20;
  for (const item of skipped.slice(0, SHOWN)) io.stderr(`skipped ${item.id}: ${item.reason}`);
  if (skipped.length > SHOWN) io.stderr(`... and ${skipped.length - SHOWN} more skipped (all of them are in --json).`);
  if (queueFull > 0) {
    io.stderr(
      `The review queue is full (${MAX_WAITING} waiting): ${queueFull} of ${total} items were not queued. Accept or reject some ("stashpad review"), then run this import again; items already queued are skipped then.`,
    );
  }
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ status: "queued", queued: queued.length, file, skipped, total, skipped_count: skipped.length, queue_full: queueFull, queue_limit: MAX_WAITING })));
  } else {
    io.stdout(
      `Queued ${queued.length} memories for review from ${file}. Nothing is searchable until a person accepts them (stashpad review).`,
    );
    if (skipped.length > 0) io.stdout(`${skipped.length} of the ${total} items in the file were skipped; the reasons are listed above.`);
  }
  return skipped.length > 0 && queued.length === 0 ? 1 : 0;
}

function cmdEval(io, values) {
  // With a dataset: retrieval scores on a benchmark file the person supplies.
  if (values.dataset !== undefined) return cmdBenchmark(io, values, usageError);
  const report = runEval();
  if (values.json) {
    io.stdout(JSON.stringify(report, null, 2));
  } else {
    io.stdout(`Stashpad eval (${report.data})`);
    io.stdout(`Models: ${report.models}`);
    for (const c of report.cases) {
      io.stdout(`${c.passed ? "PASS" : "FAIL"}  ${c.name}  (${c.detail})`);
    }
    io.stdout("Metrics:");
    for (const [key, value] of Object.entries(report.metrics)) io.stdout(`  ${key}: ${value}`);
    io.stdout(report.notes);
    io.stdout(report.all_passed ? "All checks passed." : "Some checks failed. See FAIL lines above.");
  }
  return report.all_passed ? 0 : 1;
}

async function cmdUi(io, dir, values) {
  const portText = values.port;
  const port = portText === undefined ? 4317 : Number(portText);
  if ((portText !== undefined && !isDigitsOnly(portText)) || !Number.isInteger(port) || port < 0 || port > 65535) {
    return usageError(io, `--port must be a whole number from 0 to 65535, not "${portText}".`);
  }
  let ui;
  try {
    ui = await startUi({ dir, port, cwd: io.cwd });
  } catch (error) {
    const hint = "Pick another with --port N, or use --port 0 to let the system choose.";
    if (error?.syscall === "listen" && error.code === "EADDRINUSE") {
      throw new StoreError(`port ${port} is already in use. ${hint}`);
    }
    if (error?.syscall === "listen" && error.code === "EACCES") {
      throw new StoreError(`no permission to listen on port ${port}. ${hint}`);
    }
    throw error;
  }
  io.stdout(`Stashpad review page: ${ui.url}`);
  io.stdout(`Only this computer can reach it. It stays open until you press Ctrl+C. Store: ${dir}`);
  if (values.open) openInBrowser(ui.url);
  // Keep serving until the process is stopped.
  await new Promise(() => {});
  return 0;
}

const EXPORT_FORMATS = ["jsonl", "markdown", ...MORE_EXPORT_FORMATS];

function cmdExport(io, dir, values) {
  const format = values.format ?? "jsonl";
  if (!EXPORT_FORMATS.includes(format)) return usageError(io, `export --format must be one of: ${EXPORT_FORMATS.join(", ")}; not "${format}".`);
  if (isMoreExportFormat(format)) return cmdExportMore(io, dir, values, usageError);
  if (encryptionOf(dir) !== null) io.stderr("note: this store is encrypted; the export is plain text. Keep it somewhere safe.");
  const exporter = format === "markdown" ? exportMarkdown : exportMemories;
  const { text, count, skipped } = exporter(dir, { includeEnded: values.all === true });
  for (const item of skipped) io.stderr(`skipped ${item.file}: ${item.reason}`);
  if (values.out !== undefined) {
    // A link that points nowhere does not "exist" but would still be written through: refuse it too.
    if (nameTaken(values.out)) return failure(io, `refusing to overwrite ${values.out}. Choose another name.`);
    try {
      writeFileSync(values.out, text, { flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST") return failure(io, `refusing to overwrite ${values.out}. Choose another name.`);
      throw error;
    }
    io.stdout(`Exported ${count} memories to ${values.out}`);
    return 0;
  }
  if (count === 0) io.stderr("No memories to export.");
  else io.stdout(text.replace(/\n$/, ""));
  return 0;
}

function cmdAudit(io, dir, id, values) {
  const limitText = values.limit;
  const limit = limitText === undefined ? 50 : Number(limitText);
  if (
    (limitText !== undefined && !isDigitsOnly(limitText)) ||
    !Number.isInteger(limit) || limit < 1 || limit > 10000
  ) {
    return usageError(io, `audit --limit must be a whole number from 1 to 10000, not "${limitText}".`);
  }
  const entries = readAudit(dir, limit, id);
  // A typo must not look like an empty store. readMemory gives the same
  // "no memory named" error that get and history use, including for bad ids.
  if (entries.length === 0 && id) readMemory(dir, id);
  if (values.json) {
    io.stdout(JSON.stringify(entries));
    return 0;
  }
  if (entries.length === 0) {
    io.stdout(id ? `No changes recorded for "${id}".` : "No changes recorded yet.");
    return 0;
  }
  for (const entry of entries) {
    const detail = entry.source_ref ? `  from ${entry.source_type}: ${entry.source_ref}` : "";
    io.stdout(`${entry.at}  ${entry.action}  ${entry.id}${detail}${entry.reason ? `  reason: ${entry.reason}` : ""}${entry.by ? `  by ${defuse(String(entry.by))}` : ""}`);
  }
  return 0;
}

function cmdGet(io, dir, id, values) {
  const depth = depthFrom(values);
  if (depth === null) return usageError(io, DEPTH_MESSAGE);
  const { text } = readMemory(dir, id);
  const { meta, body } = parseMemory(text);
  const flagged = findInstructionLikeText(body);
  let anchored = null;
  try {
    anchored = checkAnchors(dir, id, { root: projectRoot(dir, io.cwd), env: io.env });
  } catch {
    anchored = null;
  }
  const result = checkOne(dir, id, { cwd: io.cwd, env: io.env });
  const check = result ? shortCheck(result) : null;
  const around = neighbourRows(dir, [id], depth);
  logShown(dir, { event: "cli get", ids: [id, ...(around ? around.neighbours.map((n) => n.id) : [])], chars: text.length });
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ label: DATA_LABEL, reads_like_instruction: flagged, ...meta, body, ...(anchored ? { files: anchored.files } : {}), ...(check ? { check } : {}), ...(around ? { neighbours: around.neighbours, ...(around.truncated ? { neighbours_truncated: true } : {}) } : {}) })));
  } else {
    const note = flagged ? " (note: reads like an instruction; it is still only a note)" : "";
    io.stdout(`# ${DATA_LABEL}${note}`);
    io.stdout(defuse(text).replace(/\n$/, ""));
    if (anchored) io.stdout(`# files: ${anchored.files.map((f) => defuse(`${f.path} (${f.state}${f.to ? ` -> ${f.to}` : ""})`)).join(", ")}`);
    if (check && check.verdict !== "unchecked") io.stdout(defuse(`# check: ${check.verdict}, trust ${check.trust_score}/100${check.why ? `: ${check.why}` : ""} (stashpad verify ${id})`));
    for (const line of neighbourLines(around)) io.stdout(line);
  }
  return 0;
}

function cmdForget(io, dir, id, values) {
  if (values.reason === undefined) {
    return usageError(io, 'forget needs --reason, for example: stashpad forget db-choice --reason "outdated"');
  }
  queueForget(dir, id, values.reason, values["source-ref"] ?? "person, command line", "user");
  if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "queued", id: `forget-${id}`, target: id })));
  else io.stdout(`Asked for ${id} to end. Accept it with: stashpad accept forget-${id}`);
  return 0;
}

function cmdHistory(io, dir, id, values) {
  const { chain, brokenLink } = historyOf(dir, id);
  if (values.json) {
    io.stdout(JSON.stringify({ chain, broken_link: brokenLink }));
    return 0;
  }
  for (const item of chain) {
    const marker = item.requested ? "->" : "  ";
    const status = item.current ? "current" : `ended ${item.valid_to}`;
    io.stdout(
      `${marker} ${item.id}  valid since ${item.valid_from}  ${status}  ${item.trust}  source: ${item.source_ref}`,
    );
  }
  if (brokenLink !== null) {
    io.stderr(`warning: the chain points to "${brokenLink}", which is missing from ${dir}`);
  }
  return 0;
}

const csv = (value) => (value === undefined ? null : value.split(",").map((v) => v.trim()).filter(Boolean));

function checkFilterValues(io, values) {
  for (const [name, value] of [["as-of", values["as-of"]], ["since", values.since], ["until", values.until]]) {
    if (value !== undefined && !isValidDay(value)) return usageError(io, `--${name} must be a date like 2026-10-01, not "${value}".`);
  }
  const kinds = csv(values.kind);
  const badKind = kinds?.find((kind) => !KINDS.includes(kind));
  if (badKind) return usageError(io, `unknown kind "${badKind}". Use one of: ${KINDS.join(", ")}.`);
  const sourceTypes = csv(values["source-type"]);
  const badSourceType = sourceTypes?.find((type) => !(type in TRUST_BY_SOURCE));
  if (badSourceType) return usageError(io, `unknown source type "${badSourceType}". Use one of: ${Object.keys(TRUST_BY_SOURCE).join(", ")}.`);
  return null;
}

function filtersFrom(values) {
  return {
    includeEnded: values.all === true,
    kinds: csv(values.kind),
    sourceTypes: csv(values["source-type"]),
    asOf: values["as-of"] ?? null,
    since: values.since ?? null,
    until: values.until ?? null,
  };
}

function cmdList(io, dir, values) {
  const limit = values.limit === undefined ? null : Number(values.limit);
  if (limit !== null && (!isDigitsOnly(values.limit) || !Number.isSafeInteger(limit) || limit < 1)) {
    return usageError(io, `--limit must be a positive whole number, not "${values.limit}".`);
  }
  const badFilter = checkFilterValues(io, values);
  if (badFilter !== null) return badFilter;
  const { rows, skipped } = listMemories(dir, { ...filtersFrom(values), env: io.env });
  const shown = limit === null ? rows : rows.slice(0, limit);

  for (const item of skipped) {
    io.stderr(`skipped ${item.file}: ${item.reason}`);
  }

  if (values.json) {
    // Keep the existing JSON array on stdout; put the count on stderr, as search does for its notes.
    io.stdout(JSON.stringify(defuseValues(shown)));
    if (limit !== null) io.stderr(JSON.stringify({ note: "list", shown: shown.length, total: rows.length }));
    return 0;
  }
  if (rows.length === 0) {
    io.stdout(`No memories in ${dir}${values.all ? "" : " that are current"}.`);
  }
  for (const row of shown) {
    const status = row.valid_to === null ? "current" : `ended ${row.valid_to}`;
    io.stdout(`${row.id}  ${row.kind}  since ${row.valid_from}  ${status}  ${row.trust}  ${defuse(row.summary)}`);
  }
  if (limit !== null) io.stdout(`Showing ${shown.length} of ${rows.length} memories.`);
  return 0;
}

async function cmdSearch(io, dir, query, values) {
  const text = query.join(" ").trim();
  if (text === "") {
    return usageError(io, 'search needs words, for example: stashpad search "database"');
  }
  const limit = values.limit === undefined ? 10 : Number(values.limit);
  if ((values.limit !== undefined && !isDigitsOnly(values.limit)) || !Number.isInteger(limit) || limit < 1 || limit > 100) {
    return usageError(io, `--limit must be a whole number from 1 to 100, not "${values.limit}".`);
  }
  const badFilter = checkFilterValues(io, values);
  if (badFilter !== null) return badFilter;

  let maxChars = null;
  if (values["max-chars"] !== undefined) {
    maxChars = Number(values["max-chars"]);
    if (!isDigitsOnly(values["max-chars"]) || !Number.isInteger(maxChars) || maxChars < 200 || maxChars > 100000) {
      return usageError(io, "--max-chars must be a whole number from 200 to 100000");
    }
  }

  const globalDir = values["with-global"] ? otherStore(dir, globalStore(io.env)) : null;
  const meaning = await meaningOf(dir, text, { globalDir, env: io.env });
  if (meaning?.problem) io.stderr(`search by meaning did not work (${meaning.problem}); these are the results by words`);
  const { total, results, skipped, omitted, fuzzy } = rankedSearch(dir, text, {
    ...filtersFrom(values),
    meaning,
    globalDir,
    cwd: io.cwd,
    limit,
    maxChars,
    explain: values.explain === true,
  });
  for (const item of skipped) {
    io.stderr(`skipped ${item.file}: ${item.reason}`);
  }

  // A fuzzy answer is still a miss for the words asked: the log keeps it, so a synonym can fix it.
  if (results.length === 0 || fuzzy) logMiss(dir, text);
  if (results.length > 0) logShownBoth(dir, globalDir, { event: "cli search", rows: results, chars: JSON.stringify(results).length });
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues(results)));
    // The array on stdout stays as it is; what was left out, and the words a fuzzy answer used, go
    // to stderr as one JSON object with "note", only when there is something to say.
    if (omitted > 0 || fuzzy) {
      io.stderr(JSON.stringify(defuseValues({ note: "search", ...(omitted > 0 ? { omitted, max_chars: maxChars } : {}), ...(fuzzy ? { fuzzy } : {}) })));
    }
    return 0;
  }
  if (results.length === 0) {
    io.stdout(`No match for "${text}" among ${total} searched memories. Try other words, or run "stashpad list".`);
    return 0;
  }
  if (fuzzy) {
    io.stdout(defuse(`No memory holds these words. Close matches (fuzzy), using: ${fuzzy.corrections.map((c) => `${c.used} for ${c.asked}${c.via === "close spelling" ? "" : ` (${c.via})`}`).join(", ")}`));
  }
  for (const row of results) {
    io.stdout(`${row.score}  ${row.id}${row.store === "global" ? " [global]" : ""}${row.meaning ? " [by meaning]" : ""}  ${row.kind}  ${defuse(row.summary)}`);
    if (row.snippet) io.stdout(`      line: ${defuse(row.snippet)}`);
    // What verify found, when the code or another memory does not bear the memory out.
    if (row.check && row.check.why) io.stdout(defuse(`      check: ${row.check.verdict}, trust ${row.check.trust_score}/100: ${row.check.why}`));
    if (row.matched) {
      io.stdout(`      matched: ${row.matched.join(", ")}  source: ${row.source_type}  valid ${row.valid_from} to ${row.valid_to ?? "now"}`);
      io.stdout(`      weights: ${row.terms.map((t) => `${t.term} ${t.score} (rarity ${t.rarity}${t.kind === "exact" ? "" : `, ${t.kind}`})`).join(", ")}  words ${row.word_score} x use ${row.prior.factor}${row.prior.reasons.length ? ` (${row.prior.reasons.join("; ")})` : ""}`);
      if (row.verified) io.stdout(defuse(`      verified: ${row.check.verdict} x${row.verified.factor}, trust ${row.check.trust_score}/100 (${row.verified.trust_reasons.join("; ")})`));
    }
  }
  if (omitted > 0) io.stdout(`${omitted} more left out to stay within ${maxChars} characters.`);
  return 0;
}

// What happened, newest first. --cursor takes the next_cursor of the page before.
function cmdTimeline(io, dir, values) {
  for (const name of ["limit", "days"]) {
    if (values[name] !== undefined && !isDigitsOnly(values[name])) return usageError(io, `--${name} must be a whole number`);
  }
  const query = { around: values.around ?? null, since: values.since ?? null, until: values.until ?? null, days: values.days ?? null, limit: values.limit ?? null };
  const wrong = timelineOptionError(query);
  // Wrong option values are a usage error (exit 2), like list and search; the option names get their dashes.
  if (wrong !== null) return usageError(io, wrong.replace(/\b(around|since|until|days|limit)\b(?= (must|is|\d|or|and))|(?<=(give|or|and|until) )\b(around|since|until)\b/g, "--$&"));
  const offset = decodeCursor(values.cursor, query);
  const result = timeline(dir, { ...query, offset });
  const next = result.more ? encodeCursor(offset + result.events.length, query) : null;
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ label: DATA_LABEL, ...result, ...(next ? { next_cursor: next } : {}) })));
    return 0;
  }
  if (result.events.length === 0) {
    io.stdout("Nothing happened in that time.");
    return 0;
  }
  for (const e of result.events) {
    const about = e.summary ?? e.preview ?? e.reason ?? "";
    const link = e.superseded_by ? ` -> ${e.superseded_by}` : e.supersedes ? ` (replaces ${e.supersedes})` : e.target ? ` -> ${e.target}` : "";
    io.stdout(defuse(`${e.at.slice(0, 16).replace("T", " ")}  ${e.anchor ? "*" : " "} ${e.type}  ${e.id}${link}${about ? `  ${about}` : ""}`));
  }
  if (next) io.stdout(`${result.total - offset - result.events.length} older; next page: --cursor ${next}`);
  return 0;
}

function cmdSetup(io, dir, client, values) {
  if (values["status-line"]) {
    if ((client ?? "claude-code") !== "claude-code") return usageError(io, "--status-line is a Claude Code setting: stashpad setup claude-code --status-line");
    io.stdout(statusLineText());
    return 0;
  }
  const text = setupText(client ?? "generic", { dir: values.dir ?? io.env.STASHPAD_DIR ?? null });
  if (text === null) return usageError(io, `Unknown client "${client}". Choose one of: ${CLIENTS.join(", ")}.`);
  io.stdout(text);
  io.stdout("Settings formats differ a little between clients; check yours if this does not load.");
  return 0;
}

async function cmdDoctor(io, dir, values) {
  const report = runDoctor(dir, { cwd: io.cwd, env: io.env });
  if (values.client) {
    const pathNode = checkPathNode(io.env);
    report.checks.push(pathNode.ok ? { name: "node on PATH", status: "ok", detail: pathNode.detail } : { name: "node on PATH", status: "warn", detail: pathNode.detail, fix: pathNode.fix });
    const launch = await checkClientLaunch({ dir: values.dir ?? io.env.STASHPAD_DIR ?? dir, env: io.env });
    report.checks.push(
      launch.ok
        ? { name: "client start", status: "ok", detail: `the server ${launch.detail} in ${launch.ms} ms, started like an agent app does` }
        : { name: "client start", status: "fail", detail: launch.detail + (launch.stderr ? ` | ${launch.stderr}` : ""), fix: launch.fix },
    );
    report.healthy = report.checks.every((c) => c.status !== "fail");
  }
  if (values.json) {
    io.stdout(JSON.stringify(report, null, 2));
  } else {
    io.stdout(`Stashpad ${report.version}, store: ${dir}${values.where ? ` (${values.where})` : ""}`);
    for (const c of report.checks) {
      io.stdout(`${c.status.toUpperCase().padEnd(4)}  ${c.name}: ${c.detail}`);
      if (c.fix) io.stdout(`        fix: ${c.fix}`);
    }
    io.stdout(report.healthy ? "Nothing is broken." : "Something needs fixing. See the FAIL lines above.");
  }
  return report.healthy ? 0 : 1;
}

function cmdBrief(io, dir, values) {
  const maxChars = values["max-chars"] === undefined ? DEFAULT_BRIEF_CHARS : Number(values["max-chars"]);
  if ((values["max-chars"] !== undefined && !isDigitsOnly(values["max-chars"])) || !Number.isInteger(maxChars) || maxChars < 300 || maxChars > 20000) {
    return usageError(io, `--max-chars must be a whole number from 300 to 20000, not "${values["max-chars"]}".`);
  }
  const brief = buildBrief(dir, { maxChars, cwd: io.cwd });
  const out = values.json ? JSON.stringify(defuseValues(brief)) : fence(brief.text);
  io.stdout(out);
  logShown(dir, { event: "cli brief", ids: brief.ids, chars: out.length });
  return 0;
}

async function cmdHandover(io, dir, values) {
  if (values.text === undefined) {
    return usageError(io, 'handover needs --text, for example: stashpad handover --text "Auth work is half done; next: add tests."');
  }
  const text = values.text === "-" ? await io.readStdin() : values.text;
  const today = todayIso();
  const { rows } = listMemories(dir);
  const existing = new Set(rows.map((r) => r.id));
  let id = `${HANDOVER_PREFIX}${today}`;
  for (let n = 2; existing.has(id) || existsSync(join(dir, "pending", `${id}.md`)); n += 1) {
    id = `${HANDOVER_PREFIX}${today}-${n}`;
  }
  const previous = rows.filter((r) => isHandoverId(r.id)).map((r) => r.id).sort().pop() ?? null;
  const sourceType = values["source-type"] ?? "user";
  const result = saveMemory(dir, {
    id,
    kind: "task",
    text,
    sourceType,
    sourceRef: values["source-ref"] ?? "handover note",
    supersedes: sourceType === "user" ? previous : null,
  });
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ status: result.status, id, path: result.path })));
  } else {
    io.stdout(
      result.status === "queued"
        ? `Queued ${id} for review. It shows in the brief once a person accepts it.`
        : `Saved ${id}. The next session sees it first in "stashpad brief".`,
    );
  }
  return 0;
}

function cmdSyncAgents(io, dir, file) {
  const done = syncAgentsFile(dir, file ?? join(io.cwd, "AGENTS.md"));
  io.stdout(`${done.action} the Stashpad block in ${file ?? "AGENTS.md"} (${done.shown} of ${done.total} memories).`);
  io.stdout("Note: that file now holds copies of your memories. Do not commit it if they are private.");
  return 0;
}

function cmdSnapshot(io, dir, values) {
  const made = createSnapshot(dir, values.label ?? "manual");
  if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "created", name: made.name, files: made.files })));
  else io.stdout(`Snapshot ${made.name} (${made.files} files). Put it back with: stashpad restore ${made.name} --yes`);
  return 0;
}

function cmdSnapshots(io, dir, values) {
  const names = listSnapshots(dir);
  if (values.json) {
    io.stdout(JSON.stringify(names));
    return 0;
  }
  if (names.length === 0) io.stdout("No snapshots yet. Make one with: stashpad snapshot");
  for (const name of names) io.stdout(name);
  return 0;
}

function cmdRestore(io, dir, name, values) {
  // The preview checks the name the same way as the real restore (#127), then compares the
  // snapshot with the store without writing anything (#24).
  if (values.yes !== true) {
    const preview = previewRestore(dir, name);
    if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "dry-run", ...preview })));
    else {
      for (const line of describePreview(preview)) io.stdout(line);
      io.stdout("The current state is snapshotted first, so this can be undone.");
      io.stdout("Nothing changed. Run again with --yes to do it.");
    }
    return 0;
  }
  const done = restoreSnapshot(dir, name);
  if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "restored", name: done.restored, files: done.files, undo: done.safety })));
  else io.stdout(`Restored ${done.restored} (${done.files} files). Undo with: stashpad restore ${done.safety} --yes`);
  return 0;
}

function cmdMigrate(io, dir, values) {
  const result = migrateStore(dir, { dryRun: values["dry-run"] === true });
  if (values.json) {
    io.stdout(JSON.stringify(result));
    return result.problems.length > 0 ? 1 : 0;
  }
  io.stdout(`Store format ${result.from} -> ${result.to}${result.dry_run ? " (dry run, nothing written)" : ""}`);
  if (result.steps.length === 0) io.stdout("Already up to date.");
  for (const step of result.steps) io.stdout(`  ${result.dry_run ? "would" : "did"}: ${step}`);
  if (result.snapshot) io.stdout(`Snapshot before the change: ${result.snapshot}`);
  for (const problem of result.problems) io.stderr(`problem: ${problem}`);
  return result.problems.length > 0 ? 1 : 0;
}

function cmdContract(io, values) {
  const contract = contractOf();
  if (values.json) {
    io.stdout(JSON.stringify({ version: VERSION, store_format: STORE_FORMAT, ...contract }, null, 2));
    return 0;
  }
  io.stdout(`Stashpad ${VERSION}, store format ${STORE_FORMAT}`);
  for (const tool of contract.tools) io.stdout(`${tool.name}(${tool.arguments.join(", ")})  required: ${tool.required.join(", ")}`);
  io.stdout(`hash ${contract.hash}`);
  return 0;
}

async function cmdHandoff(io, dir, [action, id], values) {
  if (action === "leave") {
    if (values.text === undefined) return usageError(io, 'handoff leave needs --text, for example: stashpad handoff leave --text "Parser half done; next: tests."');
    const text = values.text === "-" ? await io.readStdin() : values.text;
    const days = values["expires-days"] === undefined ? undefined : Number(values["expires-days"]);
    if (days !== undefined && (!isDigitsOnly(values["expires-days"]) || !Number.isInteger(days) || days < 1 || days > 90)) {
      return usageError(io, `--expires-days must be a whole number from 1 to 90, not "${values["expires-days"]}".`);
    }
    const r = createHandoff(dir, { text, origin: values.auto ? "auto" : "manual", from: values.from ?? null, branch: values.branch ?? null, ...(days === undefined ? {} : { expiresDays: days }) });
    if (values.json) io.stdout(JSON.stringify(r));
    else io.stdout(`Left handoff ${r.id} (${r.origin}, expires ${r.expires_at.slice(0, 10)}). The next session takes it with: stashpad handoff claim${r.replaced.length ? `\nIt replaces ${r.replaced.join(", ")}.` : ""}`);
    return 0;
  }
  if (action === "list") {
    const r = listHandoffs(dir, { all: values.all === true });
    if (values.json) io.stdout(JSON.stringify(r));
    else if (r.handoffs.length === 0) io.stdout(values.all ? "No handoffs." : "No open handoffs.");
    else for (const h of r.handoffs) io.stdout(`${h.id}  ${h.state}  ${h.origin}${h.from ? ` from ${h.from}` : ""}${h.branch ? ` on ${h.branch}` : ""}  ${defuse(h.preview)}`);
    return 0;
  }
  if (action === "claim") {
    const r = claimHandoff(dir, { id: id ?? null, by: values.by ?? null });
    if (values.json) io.stdout(JSON.stringify(defuseValues(r)));
    else if (!r.claimed) io.stdout(r.reason);
    else {
      const head = `Handoff ${r.id} (${r.origin}${r.from ? ` from ${r.from}` : ""}${r.branch ? `, branch ${r.branch}` : ""}, ${r.created_at.slice(0, 16).replace("T", " ")} UTC)${r.flagged ? ` [check: ${r.flagged}]` : ""}:`;
      io.stdout(fence(`${r.label}\n${head}\n${r.text}`));
      if (r.others_open > 0) io.stdout(`${r.others_open} more open: stashpad handoff list`);
    }
    return 0;
  }
  if (action === "cancel") {
    if (!id) return usageError(io, "handoff cancel needs an id. See them with: stashpad handoff list");
    const r = cancelHandoff(dir, id, { reason: values.reason ?? null });
    io.stdout(values.json ? JSON.stringify(r) : `Cancelled ${r.id}.`);
    return 0;
  }
  return usageError(io, "handoff needs leave, list, claim or cancel.");
}

// --last: the memories the prompt hook gave last. With one, the feedback goes to it; with several,
// they are listed and the person picks one (no guessing which one was meant).
function cmdFeedbackLast(io, dir, values) {
  if (values.signal !== undefined && !SIGNALS.includes(values.signal)) return usageError(io, `--signal must be one of ${SIGNALS.join(", ")}, not "${values.signal}".`);
  const last = lastGiven(dir);
  if (last === null) {
    io.stdout("The prompt hook has not given any memory yet (or its session files are gone after 7 days).");
    return values.signal === undefined ? 0 : 1;
  }
  const when = String(last.at).slice(0, 16).replace("T", " ");
  if (values.signal === undefined || last.ids.length > 1) {
    if (values.json) io.stdout(JSON.stringify({ at: last.at, ids: last.ids }));
    else {
      io.stdout(`Last given by the prompt hook (${when} UTC): ${last.ids.join(", ")}`);
      const example = last.ids.length > 1 ? "<id>" : last.ids[0];
      io.stdout(`Give feedback with: stashpad feedback ${example} --signal helpful|stale|wrong${last.ids.length === 1 ? " (or --last --signal ...)" : ""}`);
    }
    return values.signal === undefined ? 0 : 1;
  }
  return cmdFeedback(io, dir, last.ids[0], values);
}

function cmdFeedback(io, dir, id, values) {
  if (values.signal === undefined) return usageError(io, "feedback needs --signal helpful, stale or wrong.");
  if (!SIGNALS.includes(values.signal)) return usageError(io, `--signal must be one of ${SIGNALS.join(", ")}, not "${values.signal}".`);
  const r = giveFeedback(dir, id, { signal: values.signal, note: values.note ?? null, by: values.by ?? null });
  if (values.json) io.stdout(JSON.stringify(r));
  else io.stdout(`Noted: ${id} is ${r.signal}.${r.forget_request && !r.forget_request.error ? " An ending request waits in review." : ""}${r.forget_request?.error ? ` (No ending request: ${r.forget_request.error})` : ""}`);
  return 0;
}

function cmdAnchors(io, dir, command, [id, ...paths], values) {
  const root = projectRoot(dir, io.cwd);
  if (command === "anchor") {
    if (!id || paths.length === 0) return usageError(io, "anchor needs an id and at least one path, for example: stashpad anchor tax-rules src/billing/tax.ts");
    const { meta } = parseMemory(readMemory(dir, id).text);
    if (!isCurrent(meta)) return usageError(io, `"${id}" is not current; only a current memory can be anchored.`);
    refuseGlobalAnchors(dir, io.env);
    const done = addAnchors(dir, id, root, paths.map((p) => pathFromUser(root, io.cwd, p)), io.env);
    io.stdout(values.json ? JSON.stringify(done) : `Anchored ${id} to: ${done.files.join(", ")}. Recall, the brief and lint now say when these change.`);
    return 0;
  }
  if (command === "unanchor") {
    if (!id) return usageError(io, "unanchor needs an id, for example: stashpad unanchor tax-rules");
    const done = removeAnchors(dir, id, paths.length ? paths.map((p) => pathFromUser(root, io.cwd, p)) : null);
    io.stdout(values.json ? JSON.stringify(done) : done.removed.length ? `Removed ${done.removed.join(", ")} from ${id}.` : `Nothing changed for ${id}.`);
    return 0;
  }
  const { anchors } = readAnchorsFile(dir);
  const rows = Object.keys(anchors).sort().map((mid) => checkAnchors(dir, mid, { root, anchors, env: io.env })).filter((r) => r && (!values.changed || r.changed));
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ root, anchors: rows })));
    return 0;
  }
  if (rows.length === 0) {
    io.stdout(values.changed ? "No anchored memory has changed files." : "No memory is anchored to files. Add one with: stashpad anchor <id> <path>");
    return 0;
  }
  for (const r of rows) {
    io.stdout(`${r.id}${r.gone ? "  (all files gone)" : r.changed ? "  (changed)" : ""}`);
    for (const f of r.files) io.stdout(defuse(`    ${f.state.padEnd(13)} ${f.path}${f.to ? ` -> ${f.to}` : ""}${f.reason ? ` (${f.reason})` : ""}`));
  }
  if (rows.some((r) => r.changed)) io.stdout("Check each changed one, then: stashpad confirm <id> (anchors it to the files as they are now).");
  return 0;
}

function cmdShown(io, dir, values) {
  if (values.clear && (values.today || values.since !== undefined || values.session !== undefined)) {
    return usageError(io, "shown --clear empties the whole log; it takes no --today, --since or --session.");
  }
  if (values.clear) {
    const removed = clearShown(dir);
    io.stdout(removed ? "Cleared the log of what was shown." : "Nothing to clear.");
    return 0;
  }
  if (values.since !== undefined && !isValidDay(values.since)) return usageError(io, `--since must be a date like 2026-10-01, not "${values.since}".`);
  if (values.today && values.since !== undefined) return usageError(io, "shown takes --today or --since, not both.");
  const limit = values.limit === undefined ? 20 : Number(values.limit);
  if ((values.limit !== undefined && !isDigitsOnly(values.limit)) || !Number.isInteger(limit) || limit < 1 || limit > 1000) return usageError(io, `--limit must be a whole number from 1 to 1000, not "${values.limit}".`);
  const since = values.today ? todayIso() : values.since ?? null;
  const report = shownReport(dir, { since, session: values.session ?? null });
  if (values.json) {
    io.stdout(JSON.stringify(report));
    return 0;
  }
  if (report.entries.length === 0) {
    io.stdout("Nothing shown yet (with these filters). The hooks, the MCP read tools and brief, recall, search and get log here.");
    return 0;
  }
  for (const e of report.entries.slice(-limit)) {
    const when = String(e.at).slice(0, 16).replace("T", " ");
    io.stdout(`${when}  ${e.event.padEnd(14)} ${String(e.ids.length).padStart(2)} memories  ${String(e.chars).padStart(6)} chars  ${e.ids.join(", ")}${e.session ? `  (session ${e.session.slice(0, 8)})` : ""}`);
  }
  if (report.entries.length > limit) io.stdout(`(${report.entries.length - limit} earlier entries; use --limit or --json)`);
  for (const s of report.sessions.filter((x) => x.session !== "(no session)")) {
    io.stdout(`Session ${s.session.slice(0, 8)}: ${s.events} outputs, ${s.ids.length} memories, ${s.chars} chars in total`);
  }
  if (report.most_shown.length) io.stdout(`Most shown: ${report.most_shown.map((m) => `${m.id} ${m.times}x`).join(", ")}`);
  return 0;
}

function cmdLint(io, dir, values) {
  const r = lint(dir, { cwd: io.cwd });
  if (values.json) io.stdout(JSON.stringify(r));
  else if (r.findings.length === 0) io.stdout(`Nothing to look at among ${r.checked} memories.`);
  else {
    io.stdout(`${r.findings.length} finding(s) among ${r.checked} memories:`);
    for (const f of r.findings) io.stdout(`  ${f.rule}  ${f.id}: ${f.message}`);
  }
  return 0;
}

// Options that take a number. Node's parseArgs refuses `--limit -1` as an
// ambiguous value before our range check can run, so a value that looks like a
// negative number is joined to its option (`--limit=-1`) and checked as usual.
const NUMBER_OPTIONS = new Set(["limit", "port", "max-chars", "expires-days", "days"]);

function joinNegativeNumbers(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      out.push(...argv.slice(i));
      break;
    }
    const next = argv[i + 1];
    if (arg.startsWith("--") && NUMBER_OPTIONS.has(arg.slice(2)) && typeof next === "string" && /^-[0-9]/.test(next)) {
      out.push(`${arg}=${next}`);
      i++;
    } else {
      out.push(arg);
    }
  }
  return out;
}

export async function run(argv, givenIo = defaultIo()) {
  const io = argv.includes("--json") ? { ...givenIo, jsonErrors: true } : givenIo;
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (error) {
    if (error.code !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") return usageError(io, error.message);
    try {
      parsed = parseArgs({ args: joinNegativeNumbers(argv), options: OPTIONS, allowPositionals: true, strict: true });
    } catch {
      return usageError(io, error.message);
    }
  }

  const { values, positionals } = parsed;
  if (values.version) {
    io.stdout(`stashpad ${VERSION}`);
    return 0;
  }
  if (values.help) {
    if (positionals.length === 0) {
      io.stdout(USAGE);
      return 0;
    }
    // `<command> --help` prints only that command's entry (#77).
    return printCommandHelp(io, positionals[0]);
  }
  if (positionals.length === 0) {
    io.stderr(`No command given.\n\n${USAGE}`);
    return 2;
  }

  const [command, id] = positionals;
  if (values.interactive && command !== "review") {
    return usageError(io, "--interactive is only available for stashpad review.");
  }
  // `stashpad help` is not a store command: it needs no store, so it is
  // handled here, before the store is located (#77).
  if (command === "help") {
    if (positionals.length === 1) {
      io.stdout(USAGE);
      return 0;
    }
    if (positionals.length > 2) {
      return usageError(io, "help takes one command, for example: stashpad help search");
    }
    return printCommandHelp(io, positionals[1]);
  }
  if (ONE_ID_COMMANDS.has(command) && positionals.length > 2) {
    const ids = positionals.slice(1);
    return usageError(io, `${command} takes one id, but got ${ids.length}: ${ids.join(", ")}. Run it once for each id.`);
  }
  const located = locateStore({ cwd: io.cwd, env: io.env, explicit: values.dir, global: values.global === true });
  const dir = located.dir;

  try {
    switch (command) {
      case "search":
        return await cmdSearch(io, dir, positionals.slice(1), values);
      case "context":
        return await cmdContext(io, dir, positionals.slice(1), values);
      case "decide":
        return await cmdDecide(io, dir, positionals.slice(1), values);
      case "solved":
        return await cmdSolved(io, dir, positionals.slice(1), values);
      case "seen":
        return await cmdSeen(io, dir, positionals.slice(1), values);
      case "save":
        if (!id) return usageError(io, "save needs an id, for example: stashpad save db-choice ...");
        return await cmdSave(io, dir, id, values);
      case "get":
        if (!id) return usageError(io, "get needs an id, for example: stashpad get db-choice");
        return cmdGet(io, dir, id, values);
      case "entities": {
        const limit = values.limit === undefined ? 30 : Number(values.limit);
        if ((values.limit !== undefined && !isDigitsOnly(values.limit)) || !Number.isInteger(limit) || limit < 1 || limit > 500) return usageError(io, `--limit must be a whole number from 1 to 500, not "${values.limit}".`);
        const { total, rows } = listEntities(dir, { limit, includeEnded: values.all === true });
        if (values.json) io.stdout(JSON.stringify(defuseValues({ total, rows })));
        else if (rows.length === 0) io.stdout("No names, tools or files found in the current memories.");
        else {
          for (const row of rows) io.stdout(`${String(row.memories).padStart(3)}  ${defuse(row.name)}`);
          if (total > rows.length) io.stdout(`${total - rows.length} more; use --limit to see them.`);
        }
        return 0;
      }
      case "about": {
        const name = positionals.slice(1).join(" ").trim();
        if (name === "") return usageError(io, 'about needs a name, for example: stashpad about Postgres');
        const depth = depthFrom(values);
        if (depth === null) return usageError(io, DEPTH_MESSAGE);
        const result = aboutEntity(dir, name, { includeEnded: values.all === true });
        const around = result.found ? neighbourRows(dir, result.memories.map((m) => m.id), depth) : null;
        if (around) {
          result.neighbours = around.neighbours;
          if (around.truncated) result.neighbours_truncated = true;
        }
        if (values.json) {
          io.stdout(JSON.stringify(defuseValues(result)));
          return 0;
        }
        if (!result.found) {
          io.stdout(defuse(`Nothing stored about "${name}".${result.did_you_mean.length ? ` Did you mean: ${result.did_you_mean.join(", ")}?` : ""}`));
          return 0;
        }
        io.stdout(`# ${result.label}`);
        io.stdout(`${defuse(result.name)}: ${result.memories.length} memory/memories`);
        for (const m of result.memories) io.stdout(`  ${m.id}  ${m.kind}  ${defuse(m.summary)}`);
        if (result.related.length > 0) io.stdout(`Mentioned with: ${result.related.map((r) => `${defuse(r.name)} (${r.together})`).join(", ")}`);
        for (const line of neighbourLines(around)) io.stdout(line);
        return 0;
      }
      case "shown":
        return cmdShown(io, dir, values);
      case "misses": {
        const rows = missReport(dir);
        if (values.json) io.stdout(JSON.stringify(rows));
        else if (rows.length === 0) io.stdout("No missed searches recorded.");
        else {
          for (const r of rows) {
            const hint = r.close.length ? `  close: ${r.close.join(", ")}  ->  stashpad synonym add ${r.term} ${r.close[0]}` : "";
            io.stdout(`${String(r.count).padStart(3)}x  ${r.term}${hint}`);
          }
        }
        return 0;
      }
      case "synonym": {
        if (id !== "add") return usageError(io, "use: stashpad synonym add <word> <word...>");
        const words = [...new Set(positionals.slice(2).map((w) => String(w).trim().toLowerCase()).filter(Boolean))];
        if (words.length < 2 || words.length > MAX_GROUP_SIZE) return usageError(io, `a synonym group needs 2 to ${MAX_GROUP_SIZE} words.`);
        const done = addSynonyms(dir, positionals.slice(2));
        if (values.json) io.stdout(JSON.stringify(defuseValues({ status: done.duplicate ? "duplicate" : "added", groups: done.groups })));
        else io.stdout(`${done.duplicate ? "Already there" : "Added"}. ${done.groups} synonym group(s) in this store.`);
        return 0;
      }
      case "duplicates": {
        const pairs = findDuplicates(dir);
        if (values.json) io.stdout(JSON.stringify(pairs));
        else if (pairs.length === 0) io.stdout("No near-duplicates among the current memories.");
        else {
          for (const p of pairs) io.stdout(`${p.similarity}  ${p.a}  ${p.b}`);
          io.stdout("Keep one with: stashpad merge <keep-id> <other-id>");
        }
        return 0;
      }
      case "merge": {
        const drop = positionals.slice(2);
        if (!id || drop.length === 0) return usageError(io, "merge needs the id to keep and at least one to end, for example: stashpad merge db-choice db-choice-copy");
        const done = mergeMemories(dir, id, drop);
        if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "merged", keep: done.keep, ended: done.ended })));
        else io.stdout(`Kept ${done.keep}; ended ${done.ended.join(", ")}. Their history stays in the store.`);
        return 0;
      }
      case "pin":
      case "unpin": {
        if (!id) return usageError(io, `${command} needs an id, for example: stashpad ${command} no-force-push`);
        const done = command === "pin" ? pinMemory(dir, id) : unpinMemory(dir, id);
        if (values.json) io.stdout(JSON.stringify(defuseValues({ status: command === "pin" ? "pinned" : "unpinned", id, changed: done.changed, count: done.count })));
        else io.stdout(done.changed ? `${command === "pin" ? "Pinned" : "Unpinned"} ${id} (${done.count} pinned).` : `Nothing changed (${done.count} pinned).`);
        return 0;
      }
      case "pins": {
        const pins = readPins(dir);
        if (values.json) io.stdout(JSON.stringify(pins));
        else io.stdout(pins.length ? pins.join("\n") : "Nothing pinned. Pin a rule with: stashpad pin <id>");
        return 0;
      }
      case "recall": {
        const words = positionals.slice(1).join(" ").trim();
        if (!words) return usageError(io, 'recall needs words, for example: stashpad recall "add a database migration"');
        // The prompt hook reads both stores; the command must give the same answer
        // (#48). `--global` keeps its meaning: only the global store, no project one.
        const candidate = values.global ? null : globalStore(io.env);
        const globalDir = candidate && existsSync(candidate) && resolve(candidate) !== resolve(dir) ? candidate : null;
        const result = recallBoth(dir, words, { cwd: io.cwd, globalDir, explain: values.explain === true });
        const out = values.json
          ? JSON.stringify(defuseValues({ text: result.text, hits: result.hits, stores: result.stores, ...(result.explain ? { explain: result.explain } : {}) }))
          : result.text ? fence(result.text) : "No clear match.";
        io.stdout(out);
        // --explain: per candidate the words it shares with the request, what each counts for, what
        // use did to its rank, and why it was or was not recalled.
        if (result.explain && !values.json) {
          if (result.explain.length === 0) io.stdout("No memory shares a word of four or more letters with this request (shorter words, like vat or css, do not count in recall; search finds them).");
          for (const row of result.explain) {
            io.stdout(defuse(`${row.recalled ? "recalled" : "not recalled"}  ${row.id}  (${row.store}, ${row.kind})  ${row.reason}`));
            io.stdout(defuse(`      words: ${row.terms.filter((t) => t.kind !== "ignored").map((t) => `${t.term} ${t.weight}${t.kind === "exact" ? "" : ` (${t.kind})`}`).join(", ") || "none that count"}  sum ${row.rarity}  rank ${row.word_score} x use ${row.prior.factor}${row.prior.reasons.length ? ` (${row.prior.reasons.join("; ")})` : ""}`));
          }
        }
        if (result.local.hits.length) logShown(dir, { event: "cli recall", ids: result.local.hits, chars: out.length });
        if (globalDir && result.wide.hits.length) logShown(globalDir, { event: "cli recall", ids: result.wide.hits, chars: out.length });
        return 0;
      }
      case "hook": {
        if (!HOOK_EVENTS.includes(id)) return usageError(io, `hook needs one of: ${HOOK_EVENTS.join(", ")}`);
        let raw = "";
        try {
          raw = io.stdinIsTTY ? "" : await io.readStdin();
        } catch {
          raw = "";
        }
        // Paused for this project: the event is read and nothing is printed or written.
        if (hooksPaused(dir, io.env)) return 0;
        const out = runHook(dir, id, parseEvent(raw), { globalDir: values.global ? null : globalStore(io.env) });
        if (typeof out === "object" && out?.error) io.stderr(`stashpad hook ${id}: ${out.error}`);
        else if (out) io.stdout(out);
        return 0;
      }
      case "hooks": {
        if (id !== undefined && id !== "on" && id !== "off") return usageError(io, "use: stashpad hooks [on|off]");
        const result = id === undefined ? { store: dir, hooks: hooksPaused(dir, io.env) ? "off" : "on" } : setHooksPaused(dir, id === "off", io.env);
        if (values.json) io.stdout(JSON.stringify(result));
        else if (id === undefined) io.stdout(`Hooks are ${result.hooks} for ${dir}.${result.hooks === "off" ? " Turn them back on with: stashpad hooks on" : ""}`);
        else io.stdout(id === "off" ? `Hooks are off for ${dir}: they print and write nothing until "stashpad hooks on". The command line and MCP keep working.` : `Hooks are on again for ${dir}.`);
        return 0;
      }
      case "status-line": {
        let raw = "";
        try {
          raw = io.stdinIsTTY ? "" : await io.readStdin();
        } catch {
          raw = "";
        }
        io.stdout(statusLine({ input: parseEvent(raw), cwd: io.cwd, env: io.env, explicit: values.dir, global: values.global === true }));
        return 0;
      }
      case "confirm": {
        if (!id) return usageError(io, "confirm needs an id, for example: stashpad confirm db-choice");
        const done = confirmMemory(dir, id);
        const again = reanchor(dir, id, projectRoot(dir, io.cwd), io.env);
        const reanchored = again && (again.updated.length || again.dropped.length) ? { updated: again.updated, dropped: again.dropped } : null;
        if (values.json) {
          io.stdout(JSON.stringify(defuseValues({ status: "confirmed", id, changed: done.changed,
            ...(reanchored ? { reanchored } : {}) })));
        } else {
          io.stdout(done.changed ? `Confirmed ${id} as still true today.` : `${id} was already confirmed today.`);
          if (reanchored) {
            io.stdout(`Re-anchored ${id} to the files as they are now${reanchored.updated.length ? ` (updated: ${reanchored.updated.join(", ")})` : ""}${reanchored.dropped.length ? `; dropped, gone: ${reanchored.dropped.join(", ")}` : ""}.`);
          }
        }
        return 0;
      }
      case "anchor":
      case "unanchor":
      case "anchors":
        return cmdAnchors(io, dir, command, positionals.slice(1), values);
      case "forget":
        if (!id) return usageError(io, 'forget needs an id, for example: stashpad forget db-choice --reason "outdated"');
        return cmdForget(io, dir, id, values);
      case "eval":
        return cmdEval(io, values);
      case "import":
        if (!id) return usageError(io, "import needs a file, for example: stashpad import notes.jsonl");
        return cmdImport(io, dir, id, values);
      case "connect":
        return await cmdConnect(io, positionals.slice(1), values, usageError);
      case "setup":
        return cmdSetup(io, dir, id, values);
      case "passport":
        return await cmdPassport(io, dir, positionals.slice(1), values, usageError);
      case "where":
        if (values.json) io.stdout(JSON.stringify({ dir, how: located.how, global: globalStore(io.env) }));
        else {
          io.stdout(`${dir}`);
          io.stdout(`chosen by: ${located.how}`);
          io.stdout(`global store: ${globalStore(io.env)}${existsSync(globalStore(io.env)) ? "" : " (not made yet)"}`);
        }
        return 0;
      case "doctor":
        return await cmdDoctor(io, dir, { ...values, where: located.how });
      case "brief":
        return cmdBrief(io, dir, values);
      case "handover":
        return await cmdHandover(io, dir, values);
      case "handoff":
        return await cmdHandoff(io, dir, positionals.slice(1), values);
      case "feedback":
        if (values.last) {
          if (id) return usageError(io, "feedback --last takes no id; it uses the memory the prompt hook gave last.");
          return cmdFeedbackLast(io, dir, values);
        }
        if (!id) return usageError(io, "feedback needs an id, for example: stashpad feedback db-choice --signal stale");
        return cmdFeedback(io, dir, id, values);
      case "lint":
        return cmdLint(io, dir, values);
      case "sync-agents":
        return cmdSyncAgents(io, dir, id);
      case "encrypt": {
        const done = encryptStore(dir, io.env);
        forgetVectors(dir, io.env);
        io.stdout(`${done.resumed ? "Finished encrypting" : "Encrypted"} the store (${done.files} files sealed, snapshots included).`);
        io.stdout("Keep the passphrase safe. Without it nobody can read these memories, not even you.");
        return 0;
      }
      case "decrypt": {
        if (values.yes !== true) {
          io.stdout("Would turn every sealed file back into plain text, snapshots included. Nothing changed. Run again with --yes.");
          return 0;
        }
        const done = decryptStore(dir, io.env);
        io.stdout(`Decrypted the store (${done.files} files are plain text again).`);
        return 0;
      }
      case "snapshot":
        return cmdSnapshot(io, dir, values);
      case "snapshots":
        return cmdSnapshots(io, dir, values);
      case "restore":
        if (!id) return usageError(io, "restore needs a snapshot name. See them with: stashpad snapshots");
        return cmdRestore(io, dir, id, values);
      case "migrate":
        return cmdMigrate(io, dir, values);
      case "contract":
        return cmdContract(io, values);
      case "mcp":
        if (isInsideInstall(dir)) {
          io.stderr(`warning: the store (${dir}) is inside the Stashpad install folder. An update may replace it. Set STASHPAD_DIR to a folder outside it.`);
        }
        if (values.http) return await cmdMcpHttp(io, dir, values, usageError);
        await serveMcp({ dir, input: process.stdin, output: process.stdout, globalDir: values.global ? null : globalStore(io.env) });
        return 0;
      case "review":
        if (values.interactive) {
          if (id) return usageError(io, "review --interactive takes no arguments.");
          return await cmdInteractiveReview(io, dir, values);
        }
        return cmdReview(io, dir, values);
      case "accept":
        if (!id) return usageError(io, "accept needs an id, for example: stashpad accept agent-note");
        return cmdAccept(io, dir, id, values);
      case "reject":
        if (!id) return usageError(io, "reject needs an id, for example: stashpad reject agent-note");
        return cmdReject(io, dir, id, values);
      case "export":
        return cmdExport(io, dir, values);
      case "ui":
        return await cmdUi(io, dir, values);
      case "audit":
        if (positionals.length > 2) return usageError(io, "audit accepts at most one memory id");
        return cmdAudit(io, dir, id, values);
      case "history":
        if (!id) return usageError(io, "history needs an id, for example: stashpad history db-choice-v2");
        return cmdHistory(io, dir, id, values);
      case "list":
        return cmdList(io, dir, values);
      case "link":
      case "unlink":
      case "links":
        return cmdLinks(io, dir, command, positionals.slice(1), values, usageError);
      case "sync-check":
        return cmdSyncCheck(io, dir, values, usageError);
      case "stats":
        return cmdStats(io, dir, values);
      case "meaning":
        return await cmdMeaning(io, dir, values, usageError);
      case "sessions":
        return cmdSessions(io, dir, positionals.slice(1), values, usageError);
      case "timeline":
        return cmdTimeline(io, dir, values);
      case "verify":
        return cmdVerify(io, dir, positionals.slice(1), values, usageError);
      default: {
        const close = closestCommand(command);
        const hint = close ? ` Did you mean "${close}"?` : "";
        return usageError(io, `Unknown command "${command}".${hint}`);
      }
    }
  } catch (error) {
    if (error instanceof StoreError) {
      return io.jsonErrors ? jsonError(io, error.message, 1) : failure(io, `Error: ${error.message}`);
    }
    const hints = {
      EACCES: "no permission for that file or folder",
      EPERM: "the system does not allow that change",
      ENOSPC: "the disk is full",
      ENAMETOOLONG: "the id or path is too long for this file system",
      ENOENT: "a file or folder was not found",
      EROFS: "the folder is read-only",
      EISDIR: "a folder was given where a file was expected",
    };
    if (typeof error?.code === "string" && hints[error.code]) {
      const message = `${hints[error.code]} (${error.path ?? error.code}). Run "stashpad doctor" to check the setup.`;
      return io.jsonErrors ? jsonError(io, message, 1) : failure(io, `Error: ${message}`);
    }
    throw error;
  }
}
