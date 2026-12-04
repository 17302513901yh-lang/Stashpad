// The little Stashpad asks git about a working copy: the branch, and which files are not committed.
// The branch is read from the HEAD file, with no command. The file list needs "git status", which is
// run carefully, because a repository's own config can name programs for git to run:
//   - git is found as an absolute path in an absolute PATH folder (never "." or a relative folder),
//   - core.fsmonitor is switched off (it names a program that git status would start),
//   - every GIT_* variable is left out of its environment (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE,
//     GIT_CONFIG_* ... set by a git hook or a shell would point it at another repository or config),
//   - GIT_OPTIONAL_LOCKS=0, so it never takes the index lock from the user's own git,
//   - a 2 second time limit, and any failure is simply "no answer".
// This does not make git status safe in a repository you do not trust: a filter driver named in the
// repository's config and .gitattributes (filter.<name>.clean or .process) can still run when git
// looks at a changed file's content. Stashpad runs it only in the folder the agent is working in.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";

let cachedGit;

export function gitBinary(env = process.env) {
  if (cachedGit !== undefined && env === process.env) return cachedGit;
  const names = process.platform === "win32" ? ["git.exe"] : ["git"];
  let found = null;
  for (const folder of String(env.PATH ?? env.Path ?? "").split(delimiter)) {
    if (!folder || !isAbsolute(folder)) continue;
    for (const name of names) {
      const candidate = join(folder, name);
      try {
        if (statSync(candidate).isFile()) {
          found = candidate;
          break;
        }
      } catch {
        // not here
      }
    }
    if (found) break;
  }
  if (env === process.env) cachedGit = found;
  return found;
}

// The .git folder of the working copy that holds `start` (for a worktree or submodule: the folder its
// .git file points to), or null.
function gitDirOf(start) {
  let current = resolve(start);
  for (;;) {
    const marker = join(current, ".git");
    if (existsSync(marker)) {
      try {
        if (statSync(marker).isDirectory()) return marker;
        const match = /^gitdir:\s*(.+)$/m.exec(readFileSync(marker, "utf8"));
        if (match) return isAbsolute(match[1].trim()) ? match[1].trim() : resolve(current, match[1].trim());
      } catch {
        return null;
      }
      return null;
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

// The checked-out branch, or null (no git, detached HEAD, unreadable).
export function currentBranch(start) {
  try {
    const gitdir = gitDirOf(start);
    if (!gitdir) return null;
    const head = readFileSync(join(gitdir, "HEAD"), "utf8").trim();
    const match = /^ref:\s*refs\/heads\/(.+)$/.exec(head);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

// { branch, files } for a working copy, or null when git is missing, fails or takes too long.
// The environment for git: the caller's, without any GIT_* variable, plus Stashpad's own settings.
export function gitEnv(env = process.env) {
  const out = {};
  for (const [name, value] of Object.entries(env ?? {})) {
    if (!/^GIT_/i.test(name)) out[name] = value;
  }
  return { ...out, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" };
}

export function gitStatus(cwd, { timeout = 2000, env = process.env } = {}) {
  const git = gitBinary(env);
  if (!git || !cwd || !existsSync(cwd)) return null;
  let out;
  try {
    out = execFileSync(git, ["-c", "core.fsmonitor=", "-c", "core.untrackedCache=false", "status", "--porcelain=v1", "--branch", "--untracked-files=normal"], {
      cwd,
      timeout,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      env: gitEnv(env),
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
  } catch {
    return null;
  }
  let branch = currentBranch(cwd);
  const files = [];
  for (const line of out.split("\n")) {
    if (line.startsWith("## ")) {
      const name = line.slice(3).split("...")[0].trim();
      if (!branch && name && !name.startsWith("HEAD") && !name.startsWith("No commits yet on ")) branch = name;
      else if (!branch && name.startsWith("No commits yet on ")) branch = name.slice("No commits yet on ".length);
      continue;
    }
    if (line.length < 4) continue;
    let path = line.slice(3);
    if (path.includes(" -> ")) path = path.split(" -> ").at(-1);
    files.push(path.replace(/^"(.*)"$/, "$1"));
  }
  return { branch, files };
}

function runGit(cwd, args, { timeout = 3000, env = process.env, input = undefined, maxBuffer = 16 * 1024 * 1024 } = {}) {
  const git = gitBinary(env);
  if (!git || !cwd || !existsSync(cwd)) return null;
  try {
    return execFileSync(git, ["-c", "core.fsmonitor=", ...args], {
      cwd,
      timeout,
      input,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
      env: gitEnv(env),
      maxBuffer,
      windowsHide: true,
    });
  } catch {
    return null;
  }
}

// The content of blobs git already holds, by blob id: Map(id -> text). An anchor's hash is the git
// blob id of the file as it was when a person confirmed the memory, so this is "the file as it was
// then" whenever that version was ever added or committed. "git cat-file --batch-check" first gives
// the sizes, so only blobs of at most maxBlob are read, in batches of at most batchBytes: one big
// file can neither overflow the buffer nor cost the others. cat-file only reads objects (no filter,
// no hook, no diff program runs). Ids git does not have, binary content and blobs over maxBlob are
// left out; a batch that fails (too slow) leaves out its own ids only, and lists them in the map's
// `failed` set, so a caller can ask for one of them again by itself.
export function gitBlobs(cwd, ids, { env = process.env, maxBlob = 1024 * 1024, maxIds = 200, batchBytes = 16 * 1024 * 1024 } = {}) {
  const out = new Map();
  out.failed = new Set();
  const wanted = [...new Set(ids)].filter((id) => /^[0-9a-f]{40}$/.test(id)).slice(0, maxIds);
  if (wanted.length === 0) return out;
  const sizes = runGit(cwd, ["cat-file", "--batch-check"], { env, input: `${wanted.join("\n")}\n` });
  if (sizes === null) return out;
  const batches = [];
  let batch = { ids: [], bytes: 0 };
  for (const line of sizes.toString("latin1").split("\n")) {
    const [id, type, size] = line.split(" ");
    if (type !== "blob" || !/^[0-9]{1,12}$/.test(size ?? "") || Number(size) > maxBlob) continue;
    if (batch.ids.length && batch.bytes + Number(size) > batchBytes) {
      batches.push(batch);
      batch = { ids: [], bytes: 0 };
    }
    batch.ids.push(id);
    batch.bytes += Number(size) + 64;
  }
  if (batch.ids.length) batches.push(batch);
  for (const { ids: some, bytes } of batches) {
    const raw = runGit(cwd, ["cat-file", "--batch"], { env, input: `${some.join("\n")}\n`, maxBuffer: bytes + 64 * 1024 });
    if (raw === null) {
      for (const id of some) out.failed.add(id);
      continue;
    }
    let at = 0;
    while (at < raw.length) {
      const end = raw.indexOf(10, at);
      if (end === -1) break;
      const header = raw.subarray(at, end).toString("latin1").split(" ");
      at = end + 1;
      if (header.length !== 3 || !/^[0-9]+$/.test(header[2])) continue; // "<id> missing"
      const size = Number(header[2]);
      const body = raw.subarray(at, at + size);
      at += size + 1;
      if (header[1] === "blob" && size <= maxBlob && body.length === size && !body.subarray(0, 8000).includes(0)) out.set(header[0], body.toString("utf8"));
    }
  }
  return out;
}

// A revision name a person typed (a branch, a tag, a commit id, HEAD~3): plain characters only and
// never an option.
export const validRevision = (ref) => typeof ref === "string" && /^[A-Za-z0-9_][A-Za-z0-9_.\/~^@{}-]{0,199}$/.test(ref) && !ref.includes("..");

// The files that differ between a revision and HEAD, as paths relative to cwd (the project folder;
// files outside it are left out), or null when git cannot say (no git, an unknown revision). Two
// commits are compared, so no working file is read and no filter runs; add gitOpenFiles for what is
// not committed yet. A rename gives both paths.
export function gitChangedSince(cwd, ref, { env = process.env } = {}) {
  if (!validRevision(ref)) return null;
  const raw = runGit(cwd, ["diff", "--name-only", "-z", "--no-renames", "--relative", "--no-ext-diff", "--no-textconv", `${ref}`, "HEAD", "--"], { env });
  if (raw === null) return null;
  return raw.toString("utf8").split("\0").filter(Boolean);
}

// The files not committed yet (staged, unstaged, untracked, both sides of a rename), as paths
// relative to cwd (the project folder; files outside it are left out), or null when git cannot say.
// NUL-separated, so a name with spaces or non-ASCII letters comes back as it is; every file in a new
// folder is listed, not the folder.
export function gitOpenFiles(cwd, { env = process.env } = {}) {
  const prefix = runGit(cwd, ["rev-parse", "--show-prefix"], { env });
  if (prefix === null) return null;
  const inside = prefix.toString("utf8").trim();
  const raw = runGit(cwd, ["-c", "core.untrackedCache=false", "-c", "core.quotePath=false", "status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--", "."], { env, maxBuffer: 64 * 1024 * 1024 });
  if (raw === null) return null;
  const files = [];
  const entries = raw.toString("utf8").split("\0");
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.length < 4) continue;
    files.push(entry.slice(3));
    // A rename or copy (when git reports one anyway) is followed by its original path.
    if (/^[RC]/.test(entry) || /^.[RC]/.test(entry)) {
      i += 1;
      if (entries[i]) files.push(entries[i]);
    }
  }
  return [...new Set(files.filter((f) => f.startsWith(inside) && f.length > inside.length).map((f) => f.slice(inside.length)))];
}
