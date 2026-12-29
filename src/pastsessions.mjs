// "stashpad sessions": look something up in the earlier sessions of the coding agents on this computer.
// What was tried on Tuesday in another app is often in no memory, but it is in that app's own session
// files. They are read on request, from the place the app keeps them; nothing is copied, indexed on
// disk or saved, and nothing is changed. The limits, on purpose:
//   - only sessions that ran in this project (its folder or a worktree of it);
//   - only what the person and the agent said: no tool output, no thinking, no injected context;
//   - text marked <private> is left out, secrets are masked, and everything is labelled as data;
//   - a person can switch it off for this computer: stashpad sessions --off.
// None of these file formats is promised by its app, so a line that does not fit is skipped.
import { createHash } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { isGlobalStore, projectRoot } from "./anchors.mjs";
import { StoreError } from "./errors.mjs";
import { configDir, gitRoot, globalStore } from "./locate.mjs";
import { stripPrivate } from "./private.mjs";
import { bm25Rank, isFunctionTerm, stem, tokenize } from "./search.mjs";
import { redactSecrets } from "./security.mjs";
import { bestLine, fitBudget } from "./snippet.mjs";

export const PAST_AGENTS = ["claude-code", "codex", "gemini", "qwen", "copilot", "pi"];
export const DEFAULT_PAST_CHARS = 6000;
const OFF_FILE = "sessions-off";
const MAX_FILE = 100 * 1024 * 1024;
const MAX_TOTAL = 200 * 1024 * 1024;
const MAX_FILES = 5000;
const MAX_MESSAGE = 20_000;
const SNIPPET = 400;
// A message must hold at least this share of the words asked for, so one common word is no match.
const MIN_SHARE = 0.5;
const PER_SESSION = 3;

export const pastSessionsOff = (env = process.env) => /^(?:off|0|false|no)$/i.test(env.STASHPAD_SESSIONS ?? "") || existsSync(join(configDir(env), OFF_FILE));

export function setPastSessions(on, env = process.env) {
  const path = join(configDir(env), OFF_FILE);
  if (on) rmSync(path, { force: true });
  else {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "stashpad sessions --on turns the lookup in earlier sessions on again.\n");
  }
}

// ---- which project ----

const real = (path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

function inside(root, path) {
  const way = relative(root, path);
  return way === "" || (way !== ".." && !way.startsWith(`..${sep}`) && !/^(?:[A-Za-z]:)?[\\/]/.test(way));
}

// The folders that count as this project: the checkout, and for a worktree also the main one.
function rootsOf(dir, cwd, env, home) {
  if (isGlobalStore(dir, env) || real(dir) === real(globalStore(env))) return [];
  const own = projectRoot(dir, cwd);
  const roots = [own, gitRoot(own)].filter(Boolean);
  const all = [...new Set([...roots, ...roots.map(real)])];
  // A session anywhere under the home folder is not "this project".
  return all.filter((root) => root !== resolve(home) && root !== real(home) && dirname(root) !== root);
}

// ---- where each app keeps its sessions ----

const list = (path) => {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch {
    return [];
  }
};
const folders = (path) => list(path).filter((e) => e.isDirectory()).map((e) => join(path, e.name));
const filesIn = (path, pattern) => list(path).filter((e) => e.isFile() && pattern.test(e.name)).map((e) => join(path, e.name));

function head(path, bytes = 64 * 1024) {
  let fd;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(bytes);
    return buffer.subarray(0, readSync(fd, buffer, 0, bytes, 0)).toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// The first "cwd" in a file's first lines, without parsing them whole: such a line can be very long.
function cwdIn(path) {
  const match = /"cwd"\s*:\s*("(?:[^"\\]|\\.)*")/.exec(head(path));
  try {
    return match ? JSON.parse(match[1]) : null;
  } catch {
    return null;
  }
}

const slug = (path) => path.replace(/[^a-zA-Z0-9]/g, "-").toLowerCase();

// Claude Code and Qwen Code: one folder per folder a session was started in, named after its path. A
// session started above the project can have worked in it, so the folders above count too; those apps
// write the working folder on every line, and only the lines in the project are used.
function bySlug(base, roots, deeper = null) {
  const wanted = roots.map(slug);
  const above = new Set();
  for (const root of roots) for (let path = dirname(root); dirname(path) !== path; path = dirname(path)) above.add(slug(path));
  return folders(base)
    .filter((path) => above.has(basename(path).toLowerCase()) || wanted.some((w) => basename(path).toLowerCase().startsWith(w)))
    .flatMap((path) => filesIn(deeper ? join(path, deeper) : path, /\.jsonl$/));
}

// Codex: sessions/2026/12/29/rollout-….jsonl, newest day first.
function codexFiles(home) {
  const days = (path, depth) => (depth === 0 ? [path] : folders(path).sort().reverse().flatMap((sub) => days(sub, depth - 1)));
  return [...days(join(home, "sessions"), 3).flatMap((day) => filesIn(day, /^rollout-.*\.jsonl$/)), ...filesIn(join(home, "archived_sessions"), /^rollout-.*\.jsonl$/)];
}

// Gemini CLI: tmp/<project>/chats, where the folder holds the project's path or is named after its hash.
function geminiFiles(home, roots) {
  const hashes = new Set(roots.map((root) => createHash("sha256").update(root).digest("hex")));
  return folders(join(home, "tmp"))
    .filter((path) => {
      if (hashes.has(basename(path))) return true;
      const root = head(join(path, ".project_root"), 4096).trim();
      return root !== "" && roots.some((r) => inside(r, root));
    })
    .flatMap((path) => filesIn(join(path, "chats"), /^session-.*\.jsonl?$/));
}

function copilotFiles(home, roots) {
  return folders(join(home, "session-state"))
    .filter((path) => {
      const cwd = /^cwd:\s*(.+?)\s*$/m.exec(head(join(path, "workspace.yaml"), 16 * 1024))?.[1]?.replace(/^(["'])(.*)\1$/, "$2");
      return cwd !== undefined && roots.some((r) => inside(r, cwd));
    })
    .map((path) => join(path, "events.jsonl"))
    .filter((path) => existsSync(path));
}

// ---- what a line says: { role, text, at, cwd (when every line has it) } or null ----

const textOf = (content) => {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((p) => typeof p?.text === "string" && !p.thought && (p.type === undefined || /^(?:input_|output_)?text$/.test(p.type))).map((p) => p.text).join("\n");
};

const READERS = {
  "claude-code": (e) => (!e.isMeta && !e.isCompactSummary && !e.isSidechain && (e.type === "user" || e.type === "assistant") ? { role: e.type, text: textOf(e.message?.content), at: e.timestamp, cwd: e.cwd ?? "" } : null),
  codex: (e) => (e.type === "response_item" && e.payload?.type === "message" && ["user", "assistant"].includes(e.payload.role) ? { role: e.payload.role, text: textOf(e.payload.content), at: e.timestamp } : null),
  gemini: (e) => (e.type === "user" || e.type === "gemini" ? { role: e.type === "user" ? "user" : "assistant", text: textOf(e.content), at: e.timestamp } : null),
  qwen: (e) => ((e.type === "user" || e.type === "assistant") && e.subtype === undefined ? { role: e.type, text: textOf(e.message?.parts), at: e.timestamp, cwd: e.cwd ?? "" } : null),
  copilot: (e) => (e.type === "user.message" || e.type === "assistant.message" ? { role: e.type === "user.message" ? "user" : "assistant", text: textOf(e.data?.content), at: e.timestamp } : null),
  pi: (e) => (e.type === "message" && ["user", "assistant"].includes(e.message?.role) ? { role: e.message.role, text: textOf(e.message.content), at: e.timestamp } : null),
};

function* entriesOf(text, path) {
  // Older Gemini CLI sessions are one JSON object with a list.
  if (path.endsWith(".json")) {
    try {
      yield* JSON.parse(text).messages ?? [];
    } catch {
      // cut short or another shape
    }
    return;
  }
  let from = 0;
  while (from < text.length) {
    let to = text.indexOf("\n", from);
    if (to === -1) to = text.length;
    if (to > from) {
      try {
        yield JSON.parse(text.slice(from, to));
      } catch {
        // a line still being written, or damaged
      }
    }
    from = to + 1;
  }
}

function readMessages(agent, path, roots) {
  const messages = [];
  const seen = new Set();
  for (const entry of entriesOf(readFileSync(path, "utf8"), path)) {
    if (entry === null || typeof entry !== "object") continue;
    const said = READERS[agent](entry);
    if (!said?.text) continue;
    if (said.cwd !== undefined && !roots.some((root) => inside(root, said.cwd))) continue;
    // Agent apps put their own context in the person's messages: tags, AGENTS.md, caveats.
    if (said.role === "user" && /^\s*(?:<|Caveat:|# AGENTS\.md)/.test(said.text)) continue;
    const text = stripPrivate(said.text).text.slice(0, MAX_MESSAGE).trim();
    // The same message can be written twice (an update of the line, or a resumed session).
    const key = `${said.role}\n${text}`;
    if (text === "" || seen.has(key)) continue;
    seen.add(key);
    messages.push({ role: said.role, text, at: typeof said.at === "string" ? said.at : null });
  }
  return messages;
}

// Read files are kept in memory while the server runs, until they change.
const cache = new Map();
const CACHE_CHARS = 60_000_000;
let cachedChars = 0;
function messagesOf(file) {
  const key = [file.path, ...file.roots].join("\n");
  const known = cache.get(key);
  if (known && known.size === file.size && known.mtime === file.mtime) return known.messages;
  const messages = readMessages(file.agent, file.path, file.roots);
  const chars = messages.reduce((sum, m) => sum + m.text.length, 0);
  if (known) cachedChars -= known.chars;
  cachedChars += chars;
  if (cachedChars > CACHE_CHARS) {
    cache.clear();
    cachedChars = chars;
  }
  cache.set(key, { size: file.size, mtime: file.mtime, messages, chars });
  return messages;
}

// This project's session files, newest first. Names and folders are only a first sieve: for the apps
// that write it, the working folder in the file itself decides.
function sessionFiles(roots, { agent = null, env, home }) {
  const at = {
    "claude-code": () => bySlug(join(env.CLAUDE_CONFIG_DIR || join(home, ".claude"), "projects"), roots),
    codex: () => codexFiles(env.CODEX_HOME || join(home, ".codex")),
    gemini: () => geminiFiles(join(home, ".gemini"), roots),
    qwen: () => bySlug(join(home, ".qwen", "projects"), roots, "chats"),
    copilot: () => copilotFiles(env.COPILOT_HOME || join(home, ".copilot"), roots),
    pi: () => folders(join(home, ".pi", "agent", "sessions")).flatMap((path) => filesIn(path, /\.jsonl$/)),
  };
  const files = [];
  let looked = 0;
  for (const name of agent ? [agent] : PAST_AGENTS) {
    for (const path of at[name]()) {
      looked += 1;
      if (looked > MAX_FILES) break;
      let info;
      try {
        info = statSync(path);
      } catch {
        continue;
      }
      if (["codex", "pi"].includes(name)) {
        const cwd = cwdIn(path);
        if (cwd === null || !roots.some((root) => inside(root, cwd))) continue;
      }
      const id = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}/i.exec(name === "copilot" ? basename(dirname(path)) : basename(path))?.[0] ?? basename(path).replace(/\.jsonl?$/, "").slice(-40);
      files.push({ agent: name, path, id, roots, size: info.size, mtime: info.mtimeMs });
    }
  }
  return files.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path));
}

function open(dir, { agent = null, env = process.env, cwd = process.cwd(), home = homedir() } = {}) {
  if (pastSessionsOff(env)) throw new StoreError("looking in earlier sessions is switched off on this computer (a person can turn it on: stashpad sessions --on).");
  if (agent !== null && !PAST_AGENTS.includes(agent)) throw new StoreError(`agent must be one of: ${PAST_AGENTS.join(", ")}`);
  const roots = rootsOf(dir, cwd, env, home);
  if (roots.length === 0) throw new StoreError("earlier sessions are looked up per project, and this is the global store or no project folder. Run it in the project.");
  return sessionFiles(roots, { agent, env, home });
}

const shortId = (id) => (/^[0-9a-f]{8}-/i.test(id) ? id.slice(0, 13) : id);
const refOf = (file, index) => `${file.agent}/${shortId(file.id)}/${index + 1}`;
const mask = (text) => redactSecrets(text).text;
const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);

// Messages that hold the words asked for, best first.
export function searchSessions(dir, query, { limit = 5, maxChars = DEFAULT_PAST_CHARS, since = null, ...where } = {}) {
  const asked = [...new Set(tokenize(query).map(stem))].filter((term) => !isFunctionTerm(term));
  if (asked.length === 0) throw new StoreError("give a few words that were said, such as a name, a file or an error.");
  const files = open(dir, where).filter((file) => since === null || new Date(file.mtime).toISOString().slice(0, 10) >= since);
  const docs = [];
  let total = 0;
  let skipped = 0;
  let searched = 0;
  files.forEach((file, number) => {
    if (file.size > MAX_FILE || total + file.size > MAX_TOTAL) {
      skipped += 1;
      return;
    }
    total += file.size;
    let messages;
    try {
      messages = messagesOf(file);
    } catch {
      skipped += 1;
      return;
    }
    if (messages.length > 0) searched += 1;
    messages.forEach((message, index) => {
      if (since === null || message.at === null || message.at.slice(0, 10) >= since) docs.push({ id: `${String(number).padStart(5, "0")}/${String(index).padStart(6, "0")}`, text: message.text, source: message, file, index, messages });
    });
  });
  const byId = new Map(docs.map((doc) => [doc.id, doc]));
  const perSession = new Map();
  const texts = new Set();
  const rows = [];
  let found = 0;
  for (const hit of bm25Rank(docs, query)) {
    const { file, index, messages, source: message } = byId.get(hit.id);
    const share = hit.terms.filter((t) => asked.includes(t.term)).length / asked.length;
    // A resumed session repeats the one before it; the same words count once.
    if (share < MIN_SHARE || texts.has(message.text)) continue;
    texts.add(message.text);
    found += 1;
    const already = perSession.get(file.path) ?? 0;
    if (rows.length >= limit || already >= PER_SESSION) continue;
    perSession.set(file.path, already + 1);
    const text = mask(message.text);
    const before = message.role === "assistant" ? messages.slice(0, index).findLast((m) => m.role === "user") : null;
    rows.push({
      ref: refOf(file, index),
      at: message.at,
      role: message.role,
      snippet: bestLine(text, new Map(hit.terms.map((t) => [t.term, t.score])), SNIPPET).snippet,
      ...(before ? { asked: clip(mask(before.text).replace(/\s+/g, " "), 160) } : {}),
      match: Math.round(share * 100) / 100,
    });
  }
  const { results, omitted } = fitBudget(rows, maxChars);
  return { results, ...(omitted + found - rows.length > 0 ? { more: omitted + found - rows.length } : {}), sessions: searched, ...(skipped > 0 ? { not_searched: skipped } : {}) };
}

// What was said around one message.
export function readSession(dir, ref, { maxChars = DEFAULT_PAST_CHARS, ...where } = {}) {
  const match = /^([a-z-]+)\/([\w.-]{4,80})\/(\d{1,7})$/.exec(String(ref).trim());
  if (!match || !PAST_AGENTS.includes(match[1])) throw new StoreError('a ref looks like "codex/0199f3a2-7c1e/12"; take it from a search in the earlier sessions.');
  const file = open(dir, { ...where, agent: match[1] }).find((f) => shortId(f.id) === match[2]);
  const messages = file && file.size <= MAX_FILE ? messagesOf(file) : [];
  const middle = Number(match[3]) - 1;
  if (!messages[middle]) throw new StoreError(`no message ${match[0]} in the earlier sessions of this project.`);
  const show = (index, max) => ({ ref: refOf(file, index), at: messages[index].at, role: messages[index].role, text: clip(mask(messages[index].text), max) });
  // The message itself first, then the ones after and before it in turn, while they fit.
  const rows = [show(middle, Math.max(200, Math.floor(maxChars * 0.6)))];
  let left = maxChars - rows[0].text.length;
  let [low, high] = [middle, middle];
  for (let turn = 0; left > 200 && rows.length < 20 && (low > 0 || high < messages.length - 1); turn += 1) {
    const after = turn % 2 === 0 ? high < messages.length - 1 : low <= 0;
    const row = show(after ? (high += 1) : (low -= 1), Math.min(1500, left));
    left -= row.text.length;
    if (after) rows.push(row);
    else rows.unshift(row);
  }
  return { agent: file.agent, session: file.id, messages: rows, before: low, after: messages.length - 1 - high };
}
