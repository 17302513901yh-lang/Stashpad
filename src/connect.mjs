// "stashpad connect": put Stashpad in the settings of the agent apps on this computer. It shows its
// plan first and writes only with --yes. The rules, because these files belong to other programs:
//   - only the entry named "stashpad" is added, repaired or removed; the rest stays as it was;
//   - a file that is not plain JSON (comments, a syntax error) is never rewritten: the block to paste
//     is printed instead;
//   - the file as it was is copied to Stashpad's own folder first (these files can hold keys, so the
//     copy is readable by you only and never lands in a repository);
//   - a settings file inside a project that is a link is refused: a cloned repository could point it
//     at any file of yours.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { APPS, isInstalled, isObject, places, userFile } from "./clients.mjs";
import { findHookWiring } from "./doctor.mjs";
import { writeAtomic } from "./fsx.mjs";
import { configDir, locateStore, worktreeRoot } from "./locate.mjs";
import { binPath, launcher } from "./setup.mjs";

const NAME = "stashpad";
const MAX_FILE = 5 * 1024 * 1024;

const quote = (word) => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : `"${word}"`);

// The project this command runs in, or null: a git checkout, or a folder with a store of its own.
function projectOf(cwd, env, home) {
  const root = worktreeRoot(cwd);
  // A home folder kept in git (dotfiles) is not a project.
  if (root) return root === resolve(home) ? null : root;
  const { dir, how } = locateStore({ cwd, env: { ...env, STASHPAD_DIR: undefined } });
  return how.startsWith("nearest") ? dirname(dirname(dir)) : null;
}

// What one app gets: the file, the way to start the server, and in words which memories it will use.
function target(app, context) {
  const { where, project, pinned, useGlobal, run } = context;
  const inProject = app.store === "project" && project !== null;
  const file = app.format === "command" ? null : inProject ? join(project, app.project) : userFile(app, where);
  if (pinned) return { file, inProject, run, env: { STASHPAD_DIR: pinned }, memory: `the store ${pinned}` };
  if (useGlobal || app.store === "global" || (app.store === "project" && !inProject)) {
    return { file, inProject, run: { ...run, args: [...run.args, "--global"] }, env: null, memory: "your global store (this app does not say which project it is in)", global: true };
  }
  if (inProject) return { file, inProject, run, env: { STASHPAD_DIR: context.projectStore }, memory: "this project's store, and the global one" };
  return { file, inProject, run, env: null, memory: "the store of the project it is started in, and the global one" };
}

// ---- reading one entry ----

// Does this entry start Stashpad, whatever way it was written?
function wordsOf(entry) {
  if (!isObject(entry)) return [];
  return [entry.command ?? entry.cmd, entry.args].flat().filter((w) => typeof w === "string");
}
const startsStashpad = (words) => words.some((w) => /^stashpad(?:\.(?:mjs|cmd|exe))?(?:@.*)?$/i.test(w.split(/[\\/]/).pop()));
// A full path in it that is gone: Node was updated or Stashpad moved, and the app can no longer start it.
const lostPath = (words) => words.slice(0, 2).find((w) => isAbsolute(w) && !existsSync(w)) ?? null;

const getAt = (doc, path) => path.reduce((value, key) => (isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined), doc);

function setAt(doc, path, value) {
  let here = doc;
  for (const key of path.slice(0, -1)) {
    if (!Object.hasOwn(here, key)) here[key] = {};
    here = here[key];
    if (!isObject(here)) throw new Error(`"${key}" in this file is not an object`);
  }
  here[path.at(-1)] = value;
}

function readSettings(file, inProject, project) {
  if (inProject) {
    // Every part below the project must be a real folder or file, not a link.
    let current = project;
    for (const part of relative(project, file).split(sep)) {
      current = join(current, part);
      if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) return { problem: `${current} is a link, and a settings file in a project is only written when it is a real file` };
    }
  }
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() && !existsSync(file)) return { problem: "this file is a link that points nowhere" };
  if (!existsSync(file)) return { text: null };
  const info = statSync(file);
  if (!info.isFile() || info.size > MAX_FILE) return { problem: "this is not an ordinary settings file" };
  return { text: readFileSync(file, "utf8") };
}

function parseJson(text) {
  if (text === null || text.trim() === "") return { doc: {} };
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return { problem: "the file has comments or is not plain JSON, so Stashpad leaves it alone" };
  }
  if (!isObject(doc)) return { problem: "the file does not hold a JSON object" };
  // JSON.parse would round such a number, and writing the file back would change it.
  if (/[:[,]\s*-?\d{16,}/.test(text)) return { problem: "the file holds a number too long to write back safely" };
  return { doc };
}

function renderJson(doc, before) {
  const indent = /^[ \t]+(?=")/m.exec(before ?? "")?.[0] ?? "  ";
  const text = JSON.stringify(doc, null, indent) + (before === null || before.trim() === "" || /\n$/.test(before) ? "\n" : "");
  return before?.includes("\r\n") ? text.replace(/\n/g, "\r\n") : text;
}

// ---- TOML: only whole tables are added or removed; nothing else in the file is touched ----

const tomlHeader = /^\s*\[\s*mcp_servers\s*\.\s*(?:stashpad|"stashpad"|'stashpad')\s*(?:\.[^\]]*)?\]\s*(?:#.*)?$/;
const anyHeader = /^\s*\[{1,2}[^[\]]+\]{1,2}\s*(?:#.*)?$/;

export function tomlBlock(run, env) {
  return [
    "[mcp_servers.stashpad]",
    `command = ${JSON.stringify(run.command)}`,
    `args = [${run.args.map((a) => JSON.stringify(a)).join(", ")}]`,
    ...(env ? ["", "[mcp_servers.stashpad.env]", ...Object.entries(env).map(([k, v]) => `${k} = ${JSON.stringify(v)}`)] : []),
    "",
  ].join("\n");
}

function readToml(text) {
  if (/"""|'''/.test(text)) return { problem: "the file has multi-line texts, so Stashpad leaves it alone" };
  const lines = text.split("\n");
  const kept = [];
  const own = [];
  let inside = false;
  for (const line of lines) {
    if (anyHeader.test(line)) inside = tomlHeader.test(line);
    (inside ? own : kept).push(line);
  }
  if (own.length === 0 && /^\s*mcp_servers\s*(?:=|\.\s*["']?stashpad)|^\s*["']?stashpad["']?\s*=\s*\{/m.test(text)) {
    return { problem: "the file lists its servers in a form Stashpad does not change" };
  }
  const words = own
    .filter((line) => /^\s*(?:command|args)\s*=/.test(line))
    .flatMap((line) => [...line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((m) => (m[1] === undefined ? m[2] : m[1].replace(/\\(["\\])/g, "$1"))));
  return { exists: own.length > 0, words, without: kept.join("\n").replace(/\n{3,}$/, "\n\n") };
}

// ---- the plan ----

function pasteBlock(app, at, entry, run, env) {
  if (app.format === "toml") return tomlBlock(run, env).trimEnd();
  if (app.format === "yaml") return `${at.join(".")}:\n  ${NAME}: ${JSON.stringify(entry)}`;
  const doc = {};
  setAt(doc, [...at, NAME], entry);
  return JSON.stringify(doc, null, 2);
}

function planClaude(app, context, goal, undo) {
  const { where, home, cwd } = context;
  const base = { id: app.id, name: app.name, memory: goal.memory };
  if (!undo && findHookWiring({ cwd, home }).some((w) => w.startsWith("Claude Code plugin"))) return { ...base, status: "connected", detail: "the Stashpad plugin is on" };
  const file = join(where.env.CLAUDE_CONFIG_DIR || home, ".claude.json");
  let entry;
  try {
    entry = getAt(JSON.parse(readFileSync(file, "utf8")), ["mcpServers", NAME]);
  } catch {
    // no settings yet
  }
  if (undo && entry === undefined) return { ...base, status: "absent" };
  if (!undo && entry !== undefined && !lostPath(wordsOf(entry))) return { ...base, status: "connected", detail: file };
  // Claude Code writes this file all the time while it runs, so its own command makes the change.
  const remove = ["mcp", "remove", "-s", "user", NAME];
  const add = ["mcp", "add", "-s", "user", ...Object.entries(goal.env ?? {}).flatMap(([k, v]) => ["-e", `${k}=${v}`]), NAME, "--", goal.run.command, ...goal.run.args];
  const commands = undo ? [remove] : entry === undefined ? [add] : [remove, add];
  const shown = commands.map((args) => ["claude", ...args].map(quote).join(" ")).join("\n");
  const status = undo ? "remove" : entry === undefined ? "add" : "repair";
  if (!context.canRunClaude()) return { ...base, status: "manual", detail: 'run this yourself (the "claude" command cannot be started from here)', paste: shown };
  return { ...base, status, detail: shown, commands };
}

function planApp(app, context, undo) {
  const goal = target(app, context);
  if (app.format === "command") return planClaude(app, context, goal, undo);
  const base = { id: app.id, name: app.name, file: goal.file, memory: goal.memory, inProject: goal.inProject };
  const entry = app.entry(goal.run, goal.env);
  const manual = (detail, at = typeof app.at === "function" ? ["mcp"] : app.at) => ({ ...base, status: "manual", detail, paste: undo ? null : pasteBlock(app, at, entry, goal.run, goal.env) });
  let read;
  try {
    read = readSettings(goal.file, goal.inProject, context.project);
  } catch (error) {
    return manual(`the file cannot be read (${error.code ?? error.message})`);
  }
  if (read.problem) return manual(read.problem);
  const { text } = read;

  if (app.format === "yaml") {
    const mentioned = text !== null && /^\s+["']?stashpad["']?\s*:/m.test(text);
    if (undo) return mentioned ? manual('remove the "stashpad" entry yourself; Stashpad does not change YAML files') : { ...base, status: "absent" };
    return mentioned ? { ...base, status: "connected" } : manual("Stashpad does not change YAML files; add this yourself");
  }

  if (app.format === "toml") {
    const toml = readToml(text ?? "");
    if (toml.problem) return manual(toml.problem);
    if (undo) return toml.exists ? { ...base, status: "remove", text, next: toml.without } : { ...base, status: "absent" };
    if (toml.exists) {
      if (!startsStashpad(toml.words)) return manual('there is already an entry named "stashpad" that starts something else');
      const lost = lostPath(toml.words);
      return lost ? manual(`its "stashpad" entry starts ${lost}, which is gone; replace command and args with these`) : { ...base, status: "connected" };
    }
    const before = text === null || text === "" ? "" : `${text.replace(/\n*$/, "")}\n\n`;
    return { ...base, status: "add", text, next: before + tomlBlock(goal.run, goal.env) };
  }

  const json = parseJson(text);
  if (json.problem) return manual(json.problem);
  const at = typeof app.at === "function" ? app.at(json.doc) : app.at;
  const now = getAt(json.doc, [...at, NAME]);
  if (undo) {
    if (now === undefined) return { ...base, status: "absent" };
    if (!startsStashpad(wordsOf(now))) return manual('its entry named "stashpad" starts something else, so it stays');
    const servers = getAt(json.doc, at);
    delete servers[NAME];
    return { ...base, status: "remove", text, next: renderJson(json.doc, text) };
  }
  if (now !== undefined) {
    const words = wordsOf(now);
    if (!startsStashpad(words)) return manual('there is already an entry named "stashpad" that starts something else', at);
    const lost = lostPath(words);
    if (!lost) return { ...base, status: "connected" };
    // Only the way to start it is repaired; options after "mcp", the environment and the rest stay.
    const after = words.slice(words.indexOf("mcp") + 1);
    const command = [context.run.command, ...context.run.args, ...(words.includes("mcp") ? after : [])];
    const fixed = Array.isArray(now.command) ? { ...now, command } : { ...now, command: command[0], args: command.slice(1) };
    setAt(json.doc, [...at, NAME], fixed);
    return { ...base, status: "repair", detail: `${lost} is gone`, text, next: renderJson(json.doc, text) };
  }
  try {
    setAt(json.doc, [...at, NAME], entry);
  } catch (error) {
    return manual(error.message, at);
  }
  return { ...base, status: "add", text, next: renderJson(json.doc, text) };
}

export function findApps(names) {
  const unknown = names.filter((n) => !APPS.some((a) => a.id === n));
  return { apps: APPS.filter((a) => names.includes(a.id)), unknown };
}

// What would happen, per app. Reads only.
export function planConnect({ names = [], undo = false, cwd = process.cwd(), env = process.env, home = homedir(), platform = process.platform, dir = null, useGlobal = false, bin = binPath(), nodePath = process.execPath, runCommand = defaultRun } = {}) {
  const where = places({ home, env, platform });
  const project = projectOf(cwd, env, home);
  let claude = null;
  const context = {
    where, home, cwd, project, useGlobal,
    run: launcher(bin, nodePath),
    pinned: dir === null ? null : resolve(cwd, dir),
    projectStore: project === null ? null : locateStore({ cwd: project, env: {} }).dir,
    // On Windows "claude" is a script that needs a shell, and quoting for that shell is not safe enough.
    canRunClaude: () => (claude ??= platform !== "win32" && runCommand("claude", ["--version"], env).ok),
  };
  const chosen = names.length > 0 ? findApps(names).apps : APPS.filter((app) => isInstalled(app, where) || (app.project && project !== null && existsSync(join(project, dirname(app.project)))));
  const plan = chosen.map((app) => planApp(app, context, undo)).filter((step) => step.status !== "absent" || names.length > 0);
  return { project, plan, notFound: names.length > 0 ? [] : APPS.filter((a) => !chosen.includes(a)).map((a) => a.id) };
}

function defaultRun(command, args, env) {
  const result = spawnSync(command, args, { env, encoding: "utf8", timeout: 30_000 });
  return { ok: !result.error && result.status === 0, detail: (result.stderr || result.stdout || result.error?.message || "").trim().slice(0, 400) };
}

function keepCopy(step, folder) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const path = join(folder, `${stamp}-${randomBytes(3).toString("hex")}-${step.id}-${basename(step.file)}`);
  writeFileSync(path, step.text, { flag: "wx", mode: 0o600 });
  return path;
}

// Carries out the steps that change something. One app that fails does not stop the others.
export function applyConnect(plan, { env = process.env, runCommand = defaultRun } = {}) {
  const folder = join(configDir(env), "connect-backups");
  return plan.map((step) => {
    if (!["add", "repair", "remove"].includes(step.status)) return step;
    try {
      if (step.commands) {
        for (const args of step.commands) {
          const result = runCommand("claude", args, env);
          if (!result.ok) throw new Error(result.detail || "the claude command failed");
        }
        return { ...step, done: true };
      }
      const exists = step.text !== null;
      const real = exists ? realpathSync(step.file) : step.file;
      const mode = exists ? statSync(real).mode & 0o777 : null;
      const now = exists ? readFileSync(real, "utf8") : null;
      if (now !== step.text) throw new Error("the file changed in the meantime; run the command again");
      const backup = exists ? keepCopy(step, folder) : null;
      if (!exists) mkdirSync(dirname(real), { recursive: true });
      writeAtomic(real, step.next, mode ?? undefined);
      if (mode !== null) chmodSync(real, mode);
      return { ...step, done: true, backup };
    } catch (error) {
      return { ...step, done: false, error: error.message };
    }
  });
}

// The same steps for --json: without the text of anyone's settings file.
export const publicStep = ({ text, next, commands, ...step }) => step;
