// "stashpad sync-check": is this store ready to be shared through git, and did a merge leave damage?
// A store is plain files, so a team can commit it. Three things go wrong in practice:
//   - the append-only logs (audit.jsonl, feedback.jsonl, misses.jsonl) conflict on every merge. Git's
//     built-in "union" merge keeps the lines of both sides; one .gitattributes line turns it on;
//   - a merge leaves conflict markers inside a memory file, which then no longer parses;
//   - two people use one id for two different memories, or both replace the same old memory.
// Without --fix nothing is written. --fix only adds lines to <store>/.gitattributes and
// <store>/.gitignore; conflicts and diverged ids are for a person to settle.
import { existsSync, lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { authorName, authorSetting } from "./author.mjs";
import { StoreError } from "./errors.mjs";
import { writeAtomic } from "./fsx.mjs";
import { gitRoot } from "./locate.mjs";
import { withStoreLock } from "./lock.mjs";
import { hasValidIdShape } from "./memory-format.mjs";
import { readStoreFormat, writeMarker } from "./safety.mjs";
import { isCurrent, readEntries, todayIso } from "./store.mjs";
import { openLine } from "./vault.mjs";

export const UNION_LINE = "*.jsonl merge=union";
export const IGNORE_LINES = [".stashpad.lock", "*.tmp"];
const MAX_SCAN_BYTES = 5 * 1024 * 1024;
const MAX_LISTED = 20;
const SUBFOLDERS = ["pending", "rejected", "handoffs"];

const isFile = (path) => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
};

function linesOf(path) {
  if (!isFile(path)) return [];
  try {
    return readFileSync(path, "utf8").split(/\r?\n/).map((line) => line.trim());
  } catch {
    return [];
  }
}

function storeFiles(dir) {
  const out = [];
  const add = (folder, prefix) => {
    let names;
    try {
      names = readdirSync(folder);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      if (!/\.(md|json|jsonl)$/.test(name)) continue;
      const path = join(folder, name);
      if (isFile(path)) out.push({ path, name: `${prefix}${name}` });
    }
  };
  add(dir, "");
  for (const sub of SUBFOLDERS) add(join(dir, sub), `${sub}/`);
  return out;
}

// Files that still hold git conflict markers (a line that starts with seven < or seven >).
export function findConflictMarkers(dir) {
  const found = [];
  for (const file of storeFiles(dir)) {
    let text;
    try {
      if (lstatSync(file.path).size > MAX_SCAN_BYTES) continue;
      text = readFileSync(file.path, "utf8");
    } catch {
      continue;
    }
    if (!text.includes("<<<<<<<") && !text.includes(">>>>>>>")) continue;
    const lines = text.split("\n");
    const at = lines.findIndex((line) => line.startsWith("<<<<<<<") || line.startsWith(">>>>>>>"));
    if (at !== -1) found.push({ file: file.name, line: at + 1 });
  }
  return found;
}

function auditEntries(dir) {
  const path = join(dir, "audit.jsonl");
  if (!isFile(path)) return [];
  const out = [];
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const entry = JSON.parse(openLine(dir, line.trim()));
      if (entry && typeof entry === "object") out.push(entry);
    } catch {
      // a damaged or unreadable line is reported as a conflict marker or by doctor, not here
    }
  }
  return out;
}

// One id that stands for two things. Each row: { id, problem, detail }.
export function findDivergence(dir, { today = todayIso() } = {}) {
  const rows = [];
  if (!existsSync(dir)) return rows;
  let entries = [];
  try {
    entries = readEntries(dir).entries;
  } catch {
    return rows; // an unreadable store (wrong passphrase) is doctor's to report
  }
  const byId = new Map(entries.map((e) => [e.id, e]));

  // The same id in the store and in the review queue: accepting the waiting one would fail.
  try {
    for (const name of readdirSync(join(dir, "pending")).sort()) {
      if (name.endsWith(".md") && byId.has(name.slice(0, -3))) {
        rows.push({ id: name.slice(0, -3), problem: "in-store-and-waiting", detail: "a memory with this id is in the store and another waits in review; reject the waiting one, or save it again under a new id." });
      }
    }
  } catch {
    // no review queue
  }

  // Two memories that both replace the same old one: the history forked.
  const replacers = new Map();
  for (const e of entries) {
    if (e.meta.supersedes === null) continue;
    if (!replacers.has(e.meta.supersedes)) replacers.set(e.meta.supersedes, []);
    replacers.get(e.meta.supersedes).push(e.id);
  }
  for (const [old, ids] of [...replacers.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (ids.length < 2) continue;
    const live = ids.filter((id) => isCurrent(byId.get(id).meta, today));
    rows.push({ id: old, problem: "replaced-twice", detail: `${ids.join(" and ")} both replace it${live.length > 1 ? `, and ${live.length} of them are current: keep one with "stashpad merge <keep-id> <other-id>"` : ""}.` });
  }
  // The old memory names another replacement than the one that names it.
  for (const e of entries) {
    const next = e.meta.superseded_by === null ? null : byId.get(e.meta.superseded_by);
    if (next && next.meta.supersedes !== e.id) {
      rows.push({ id: e.id, problem: "chain-mismatch", detail: `says it was replaced by ${next.id}, but ${next.id} replaces ${next.meta.supersedes ?? "nothing"}.` });
    }
  }

  // The audit log (union-merged) says the id was saved twice with different text.
  const saved = new Map();
  for (const entry of auditEntries(dir)) {
    if (entry.action !== "saved" || !hasValidIdShape(entry.id) || typeof entry.hash !== "string") continue;
    if (!saved.has(entry.id)) saved.set(entry.id, new Set());
    saved.get(entry.id).add(entry.hash);
  }
  for (const [id, hashes] of [...saved.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (hashes.size > 1) rows.push({ id, problem: "saved-twice", detail: `the audit log records ${hashes.size} different texts saved under this id; the file holds one of them. Compare with "git log -p -- ${id}.md".` });
  }
  return rows;
}

const ok = (name, detail) => ({ name, status: "ok", detail });
const warn = (name, detail, fix) => ({ name, status: "warn", detail, fix });
const fail = (name, detail, fix) => ({ name, status: "fail", detail, fix });

function addLines(path, wanted, header) {
  if (existsSync(path) && !isFile(path)) throw new StoreError(`${path} must be a normal file, not a link or folder.`);
  let before = "";
  try {
    before = readFileSync(path, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const have = before.split(/\r?\n/).map((line) => line.trim());
  const missing = wanted.filter((line) => !have.includes(line));
  if (missing.length === 0) return [];
  const gap = before === "" || before.endsWith("\n") ? "" : "\n";
  writeAtomic(path, `${before}${gap}${before === "" ? `${header}\n` : ""}${missing.join("\n")}\n`);
  return missing;
}

export const GUIDANCE = [
  "Commit the store folder (.stashpad/memories) with the project: memories, pending/, rejected/, handoffs/, audit.jsonl, pins.json, anchors.json, links.json and .stashpad-store.json.",
  "Keep .sessions/ (it ignores itself), .stashpad.lock and *.tmp out of git. Snapshots (.snapshots/) are local safety copies: commit them or ignore them, but decide once for the team.",
  `Keep "${UNION_LINE}" in the store's .gitattributes: the logs only ever get new lines, so a merge keeps both sides instead of conflicting.`,
  "A memory is never edited into a new value, so two branches rarely touch the same file. When both add the same id, git reports an add/add conflict: keep both texts under two ids, then run this check again.",
  "Review waiting memories (pending/) in the pull request, like code: accept or reject before merging, so the queue does not grow on the main branch.",
  'Run "stashpad sync-check" after a merge or in CI: it exits 1 on conflict markers. "stashpad doctor" runs the same two checks.',
  'Optional: "stashpad sync-check --author on" records who made each change in the audit log (the name from git config, never the e-mail).',
  "An encrypted store can be shared too, but sealed memory files cannot be merged by git: two people changing the same file means choosing one side.",
];

// Turns the author on audit lines on or off for this store (kept in the store marker, so it travels with the store).
export function setAuditAuthor(dir, on) {
  if (!existsSync(dir)) throw new StoreError(`no store at ${dir} yet. Save a memory first.`);
  return withStoreLock(dir, () => {
    const format = readStoreFormat(dir);
    if (format === null) throw new StoreError('this store has no format marker. Run "stashpad migrate" first.');
    writeMarker(dir, format, { audit_author: on ? true : undefined });
    return { audit_author: on };
  });
}

export function syncCheck(dir, { fix = false, env = process.env } = {}) {
  const checks = [];
  const fixed = [];
  if (!existsSync(dir)) {
    return { store: dir, in_git: false, checks: [ok("store", `${dir} does not exist yet; it is created on the first save`)], fixed, healthy: true, guidance: GUIDANCE };
  }
  const root = gitRoot(dir);
  checks.push(root ? ok("git", `the store is inside the git project ${root}`) : ok("git", "the store is not inside a git project; the merge settings below only matter once it is"));

  const attributes = join(dir, ".gitattributes");
  const ignore = join(dir, ".gitignore");
  if (fix) {
    for (const line of addLines(attributes, [UNION_LINE], "# Stashpad: the logs only get new lines, so a merge keeps both sides")) fixed.push(`.gitattributes: ${line}`);
    for (const line of addLines(ignore, IGNORE_LINES, "# Stashpad: files that belong to one computer")) fixed.push(`.gitignore: ${line}`);
  }
  checks.push(
    linesOf(attributes).includes(UNION_LINE)
      ? ok("merge driver", `.gitattributes has "${UNION_LINE}"`)
      : warn("merge driver", "audit.jsonl and the other logs will conflict on every merge", `Run "stashpad sync-check --fix": it adds "${UNION_LINE}" to ${attributes}.`),
  );
  const notIgnored = IGNORE_LINES.filter((line) => !linesOf(ignore).includes(line));
  checks.push(
    notIgnored.length === 0
      ? ok("ignored files", `.gitignore keeps ${IGNORE_LINES.join(" and ")} out of git`)
      : warn("ignored files", `${notIgnored.join(" and ")} could be committed by accident`, `Run "stashpad sync-check --fix": it adds ${notIgnored.length === 1 ? "that line" : "those lines"} to ${ignore}.`),
  );

  const markers = findConflictMarkers(dir);
  checks.push(
    markers.length === 0
      ? ok("conflict markers", "no file holds merge conflict markers")
      : fail("conflict markers", `${markers.length} file(s) hold merge conflict markers: ${markers.slice(0, MAX_LISTED).map((m) => `${m.file}:${m.line}`).join(", ")}${markers.length > MAX_LISTED ? ", …" : ""}`, "Open each file, keep the right side (or both, as two memories), remove the <<<<<<< ======= >>>>>>> lines, then run this again."),
  );
  const diverged = findDivergence(dir);
  checks.push(
    diverged.length === 0
      ? ok("same id", "no id stands for two different memories")
      : warn("same id", `${diverged.length} id(s) diverged: ${diverged.slice(0, MAX_LISTED).map((d) => `${d.id} (${d.problem})`).join(", ")}${diverged.length > MAX_LISTED ? ", …" : ""}`, diverged[0].detail),
  );

  const on = authorSetting(dir);
  const name = authorName(dir, env);
  checks.push(ok("audit author", name ? `audit lines carry "by": "${name}"${on ? "" : " (from STASHPAD_AUTHOR)"}` : on ? "on, but git config user.name is not set, so no name is written" : 'off (optional: "stashpad sync-check --author on")'));

  return { store: dir, in_git: root !== null, checks, markers, diverged, fixed, healthy: checks.every((c) => c.status !== "fail"), guidance: GUIDANCE };
}

// For doctor: the two findings that mean damage, as doctor checks (or none when all is well).
export function syncFindings(dir) {
  const out = [];
  const markers = findConflictMarkers(dir);
  if (markers.length > 0) {
    out.push(fail("conflict markers", `${markers.length} file(s) hold git merge conflict markers, for example ${markers[0].file} (line ${markers[0].line})`, 'Resolve each one by hand and remove the marker lines; "stashpad sync-check" lists them all.'));
  }
  const diverged = findDivergence(dir);
  if (diverged.length > 0) {
    out.push(warn("same id", `${diverged.length} id(s) stand for two things, for example ${diverged[0].id}: ${diverged[0].detail}`, 'Run "stashpad sync-check" for the full list.'));
  }
  return out;
}

