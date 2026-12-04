// "stashpad doctor": checks that Stashpad can run here and that the store is healthy, and says
// in plain words what to do about each problem. Nothing is changed.
import { accessSync, constants, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateDocuments } from "./memory-format.mjs";
import { handleMessage, TOOLS } from "./mcp.mjs";
import { MARKER, hasSealedFiles, isInsideInstall, listSnapshots, markerRescue, readStoreFormat } from "./safety.mjs";
import { loadStoreSynonyms } from "./synonyms.mjs";
import { MAX_WAITING } from "./security.mjs";
import { contentHash, listPending, readAuditLog, saveMemory, staleMemories } from "./store.mjs";
import { parseMemory } from "./memory-format.mjs";
import { encryptionOf, keyFor, openLine, readMemoryData, storeAccess } from "./vault.mjs";
import { oldSealFiles, plainFilesInEncryptedStore } from "./encrypt.mjs";
import { STORE_FORMAT, VERSION } from "./version.mjs";
import { ANCHORS_FILE, readAnchorsFile } from "./anchors.mjs";
import { hooksPaused } from "./hookswitch.mjs";
import { gitRoot } from "./locate.mjs";
import { homedir } from "node:os";
import { danglingLinks } from "./links.mjs";
import { syncFindings } from "./synccheck.mjs";

const ok = (name, detail) => ({ name, status: "ok", detail });
const warn = (name, detail, fix) => ({ name, status: "warn", detail, fix });
const fail = (name, detail, fix) => ({ name, status: "fail", detail, fix });

function checkNode(version) {
  const major = Number(String(version).replace(/^v/, "").split(".")[0]);
  return major >= 20
    ? ok("node", `Node ${version}`)
    : fail("node", `Node ${version} is too old`, "Install Node 20 or newer (https://nodejs.org).");
}

// Saves, searches and reads one memory through the same code the agent tools use, in a temp folder.
function selfTest() {
  const temp = mkdtempSync(join(tmpdir(), "stashpad-doctor-"));
  const dir = join(temp, "store");
  try {
    saveMemory(dir, { id: "selftest", kind: "fact", text: "Doctor round trip works fine.", sourceType: "user", sourceRef: "doctor" });
    const call = (name, args) =>
      handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { dir }).result;
    const found = call("stashpad_search", { query: "doctor" });
    if (found.isError || !found.content[0].text.includes("selftest")) throw new Error("search did not find the test memory");
    const got = call("stashpad_get", { id: "selftest" });
    if (got.isError) throw new Error("get failed");
    const listed = handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" }, { dir }).result.tools;
    if (listed.length !== TOOLS.length) throw new Error("tool list is incomplete");
    return ok("self-test", `save, search and get work; ${listed.length} agent tools are served`);
  } catch (error) {
    return fail("self-test", `the built-in round trip failed: ${error.message}`, "Reinstall Stashpad. If it still fails, report this message.");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function checkStore(dir) {
  const checks = [];
  if (!existsSync(dir)) {
    checks.push(ok("store", `${dir} does not exist yet; it is created on the first save`));
    return checks;
  }
  if (!statSync(dir).isDirectory()) {
    checks.push(fail("store", `${dir} is not a folder`, "Point STASHPAD_DIR or --dir at a folder."));
    return checks;
  }
  try {
    accessSync(dir, constants.R_OK | constants.W_OK);
    checks.push(ok("store", `${dir} can be read and written`));
  } catch {
    checks.push(fail("store", `${dir} cannot be read or written`, "Fix the folder permissions, or choose another folder with STASHPAD_DIR."));
    return checks;
  }

  try {
    const format = readStoreFormat(dir);
    if (format === null) {
      checks.push(warn("format", "this store has no format marker (made by an older version)", 'Run "stashpad migrate --dry-run", then "stashpad migrate".'));
    } else if (format > STORE_FORMAT) {
      checks.push(fail("format", `store format ${format} is newer than this Stashpad (${VERSION})`, "Update Stashpad. Reading works; writing is blocked to protect the files."));
    } else {
      checks.push(ok("format", `store format ${format}`));
    }
  } catch (error) {
    checks.push(fail("format", error.message, `Restore from a snapshot ("stashpad snapshots"), or remove ${MARKER} and run "stashpad migrate".`));
  }

  if (encryptionOf(dir) === null && hasSealedFiles(dir)) {
    const rescue = markerRescue(dir);
    checks.push(
      fail(
        "encryption",
        "the store holds sealed files but its marker has no encryption settings",
        rescue ? `Run "stashpad migrate": it puts the marker back from ${rescue.from}.` : "Find .stashpad-store.json in a backup of this folder and put it back. Do not run encrypt: a new key would lock the old files for good.",
      ),
    );
    return checks;
  }
  if (encryptionOf(dir) !== null) {
    try {
      keyFor(dir);
      const plain = plainFilesInEncryptedStore(dir);
      const oldSeal = oldSealFiles(dir).length;
      if (plain > 0) {
        checks.push(warn("encryption", `on, but ${plain} file(s) are still plain text; plain memory files are not read`, 'If they are yours (a run of "stashpad encrypt" that stopped halfway), run "stashpad encrypt" again to seal them. If not, delete them.'));
      } else if (oldSeal > 0 || encryptionOf(dir).envelope !== 2) {
        checks.push(warn("encryption", `on; every data file is sealed, but ${oldSeal} memory file(s) use the older seal that is not bound to the place of the file`, 'Run "stashpad migrate": it seals them again, so a sealed file that is moved or copied to another place is refused (docs/ENCRYPTION.md).'));
      } else {
        checks.push(ok("encryption", "on; every data file is sealed, and memory files are bound to their place"));
      }
    } catch (error) {
      checks.push(fail("encryption", error.message, "Set STASHPAD_PASSPHRASE or STASHPAD_KEY_FILE to the passphrase used for this store."));
      return checks;
    }
  }
  const names = readdirSync(dir).filter((name) => name.endsWith(".md"));
  const links = names.filter((name) => lstatSync(join(dir, name)).isSymbolicLink());
  if (links.length > 0) {
    checks.push(warn("links", `${links.length} memory file(s) are links and are skipped: ${links.slice(0, 3).join(", ")}`, "Replace each link with a real file, or delete it."));
  }
  // Each file on its own: one that cannot be opened is named, and the others are still checked.
  const files = [];
  const unreadable = [];
  const access = storeAccess(dir);
  for (const name of names.filter((n) => !links.includes(n))) {
    try {
      files.push({ name, text: readMemoryData(dir, join(dir, name), access) });
    } catch (error) {
      unreadable.push({ name, reason: error.message });
    }
  }
  if (unreadable.length > 0) {
    checks.push(
      fail(
        "unreadable",
        `${unreadable.length} memory file(s) cannot be read and are skipped: ${unreadable.slice(0, 5).map((u) => u.name).join(", ")}. First one: ${unreadable[0].reason}`,
        'Restore each file from a snapshot ("stashpad snapshots", "stashpad restore"), or move it out of the store. The other memories keep working.',
      ),
    );
  }
  const problems = validateDocuments(files);
  checks.push(
    problems.length === 0
      ? ok("memories", `${files.length} memory files, all valid`)
      : fail("memories", `${problems.length} problem(s), for example ${problems[0].file}: ${problems[0].message}`, "Invalid files are skipped by search. Fix or restore them; see docs/FORMAT.md."),
  );
  try {
    const { skipped } = listPending(dir);
    if (skipped.length > 0) {
      checks.push(warn("waiting files", `${skipped.length} file(s) in pending/ cannot be read and are not shown in review: ${skipped.slice(0, 5).map((f) => f.file).join(", ")}. First one: ${skipped[0].reason}`, 'Reject each one ("stashpad reject <id>") or move it out of pending/.'));
    }
  } catch (error) {
    checks.push(warn("waiting files", `pending/ cannot be read: ${error.message}`, "Check the folder permissions."));
  }
  try {
    const { entries, unreadable: badLines } = readAuditLog(dir);
    if (badLines > 0) {
      checks.push(warn("audit log", `${badLines} line(s) of audit.jsonl cannot be read (cut short by a crash, or damaged); the other ${entries.length} are used`, "Nothing is lost by leaving them. To tidy up, compare audit.jsonl with the copy in a snapshot."));
    }
  } catch (error) {
    checks.push(warn("audit log", `audit.jsonl cannot be read: ${error.message}`, "Check the file permissions."));
  }

  const pending = join(dir, "pending");
  const waiting = existsSync(pending) ? readdirSync(pending).length : 0;
  if (waiting >= MAX_WAITING) {
    checks.push(fail("review queue", `full: ${waiting} of ${MAX_WAITING}; new agent notes are being refused`, 'Run "stashpad review" (or "stashpad ui") and accept or reject.'));
  } else if (waiting > 0) {
    checks.push(warn("review queue", `${waiting} of ${MAX_WAITING} write(s) waiting for review`, 'Run "stashpad review", then accept or reject.'));
  }
  if (problems.length === 0) {
    const edited = editedByHand(dir, files);
    if (edited.length > 0) {
      checks.push(warn("edited by hand", `${edited.length} memory file(s) changed outside Stashpad since they were saved: ${edited.slice(0, 3).join(", ")}`, "Fine if you edited them yourself. If not, compare with a snapshot (stashpad snapshots)."));
    }
    const stale = staleMemories(dir);
    if (stale.length > 0) {
      checks.push(warn("not confirmed", `${stale.length} memory/memories from agents, tools or the web not confirmed in 180 days, oldest: ${stale.slice(0, 3).map((s) => s.id).join(", ")}`, 'Check each one: "stashpad confirm <id>" if still true, "stashpad forget <id>" if not.'));
    }
  }
  const synonyms = loadStoreSynonyms(dir);
  if (synonyms.problem !== null) {
    checks.push(warn("synonyms", synonyms.problem, "Fix or delete synonyms.json. Search works without it."));
  }
  if (existsSync(join(dir, ANCHORS_FILE))) {
    try {
      const { anchors } = readAnchorsFile(dir);
      checks.push(ok("anchors", `${Object.keys(anchors).length} memory/memories anchored to files (stashpad anchors)`));
    } catch (error) {
      checks.push(warn("anchors", error.message, "Fix anchors.json or restore it from a snapshot. Recall works without it."));
    }
  }
  // Damage a git merge can leave, and links that point at a memory that is not there.
  checks.push(...syncFindings(dir));
  try {
    const dangling = danglingLinks(dir);
    if (dangling.length > 0) {
      checks.push(warn("dangling links", `${dangling.length} link(s) point to a memory that is not in the store, for example ${dangling[0].from} -> ${dangling[0].to} (${dangling[0].type})`, 'See them with "stashpad links". Remove a stored one with "stashpad unlink <from> <to>"; a [[id]] in a text stays until that memory is replaced.'));
    }
  } catch {
    // unreadable memories are reported above
  }
  checks.push(ok("snapshots", `${listSnapshots(dir).length} snapshot(s)`));
  if (isInsideInstall(dir)) {
    checks.push(warn("location", "the store is inside the Stashpad folder", "Set STASHPAD_DIR to a folder outside it, so an update cannot replace your memories."));
  }
  return checks;
}

// Compares each file's text with the last fingerprint the audit log holds for it.
function editedByHand(dir, files) {
  const path = join(dir, "audit.jsonl");
  if (!existsSync(path)) return [];
  const last = new Map();
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const entry = JSON.parse(openLine(dir, line));
      if (typeof entry.hash === "string" && ["saved", "confirmed"].includes(entry.action)) last.set(entry.id, entry.hash);
    } catch {
      // a broken audit line is not this check's business
    }
  }
  return files
    .filter((f) => last.has(f.name.slice(0, -3)) && last.get(f.name.slice(0, -3)) !== contentHash(parseMemory(f.text).body))
    .map((f) => f.name.slice(0, -3));
}

function readSmall(path) {
  try {
    const info = statSync(path);
    return info.isFile() && info.size <= 1024 * 1024 ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

// Whether something runs the Stashpad hooks here: the Claude Code plugin, or hook entries in the
// settings files of Claude Code, Codex or Cursor (project and user). Only reads; never edits.
export function findHookWiring({ cwd = process.cwd(), home = homedir() } = {}) {
  const found = [];
  const root = gitRoot(cwd) ?? cwd;
  const userSettings = readSmall(join(home, ".claude", "settings.json"));
  try {
    const plugins = JSON.parse(userSettings ?? "{}").enabledPlugins ?? {};
    if (Object.entries(plugins).some(([name, on]) => on === true && /^stashpad@/.test(name))) found.push("Claude Code plugin (enabled in ~/.claude/settings.json)");
  } catch {
    // not JSON: nothing to read here
  }
  const files = [
    [join(root, ".claude", "settings.json"), ".claude/settings.json"],
    [join(root, ".claude", "settings.local.json"), ".claude/settings.local.json"],
    [join(home, ".claude", "settings.json"), "~/.claude/settings.json"],
    [join(root, ".codex", "hooks.json"), ".codex/hooks.json"],
    [join(home, ".codex", "hooks.json"), "~/.codex/hooks.json"],
    [join(root, ".cursor", "hooks.json"), ".cursor/hooks.json"],
    [join(home, ".cursor", "hooks.json"), "~/.cursor/hooks.json"],
  ];
  for (const [path, label] of files) {
    const text = readSmall(path);
    if (text && /stashpad[^"\n]*\bhook\s+(?:session-start|prompt|pre-compact|session-end|pre-tool|post-tool)\b/.test(text)) found.push(`hooks in ${label}`);
  }
  return [...new Set(found)];
}

function checkHooks(dir, { cwd, home, env }) {
  if (hooksPaused(dir, env)) return warn("hooks", "the hooks are off for this project (stashpad hooks off)", "Turn them back on with: stashpad hooks on");
  const found = findHookWiring({ cwd, home });
  if (found.length > 0) return ok("hooks", `wired: ${found.join(", ")}`);
  return { name: "hooks", status: "ok", detail: "no Stashpad hooks found here (optional: without them memory does not come back by itself after compaction)", fix: "Claude Code: install the plugin (/plugin install stashpad@stashpad). Other agents: see docs/HOOKS.md." };
}

export function runDoctor(dir, { nodeVersion = process.version, cwd = process.cwd(), home = homedir(), env = process.env } = {}) {
  const checks = [checkNode(nodeVersion), selfTest(), ...checkStore(dir), checkHooks(dir, { cwd, home, env })];
  return { version: VERSION, store: dir, checks, healthy: checks.every((c) => c.status !== "fail") };
}
