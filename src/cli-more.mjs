// Commands added after 0.4: the benchmark runner, sync-check, links, the full backup and its restore,
// the exports for other tools, the HTTP transport and stats. cli.mjs parses the arguments and
// dispatches here; each function prints through io and returns an exit code, like the ones in cli.mjs.
import { existsSync, lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { applyRestore, describePlan, exportFull, planRestore, publicPlan, readBackupFile } from "./backup.mjs";
import { BENCHMARK_FORMATS, KS, runBenchmark } from "./benchmark.mjs";
import { checkClientLaunch } from "./clientcheck.mjs";
import { APPS } from "./clients.mjs";
import { applyConnect, findApps, planConnect, publicStep } from "./connect.mjs";
import { StoreError } from "./errors.mjs";
import { isValidDay } from "./memory-format.mjs";
import { DEFAULT_TYPE, MAX_DEPTH, addLink, checkLinkType, listLinks, neighboursOf, removeLink } from "./links.mjs";
import { globalStore } from "./locate.mjs";
import { MCP_HTTP_PORT, startMcpHttp } from "./mcp-http.mjs";
import { DEFAULT_PAST_CHARS, readSession, searchSessions, setPastSessions } from "./pastsessions.mjs";
import { DATA_LABEL, defuse, defuseValues, fence } from "./security.mjs";
import { describeStats, storeStats } from "./stats.mjs";
import { listMemories } from "./store.mjs";
import { setAuditAuthor, syncCheck } from "./synccheck.mjs";
import { DEFAULT_MEANING, buildMeaning, localAddress, meaningSettings, setMeaning, tryMeaning } from "./meaning.mjs";
import { VENDOR_FORMATS, vendorExport } from "./vendor.mjs";
import { encryptionOf } from "./vault.mjs";
import { projectRoot } from "./anchors.mjs";
import { gitChangedSince, gitOpenFiles, validRevision } from "./git.mjs";
import { decodeCursor, encodeCursor } from "./paging.mjs";
import { MAX_PASSPORT_CHARS, MIN_PASSPORT_CHARS, makePassport, openPassport } from "./passport.mjs";
import { VERDICTS, proposeCorrections, verifyStore } from "./verify.mjs";

export const MORE_EXPORT_FORMATS = ["full", ...VENDOR_FORMATS];
export const isMoreExportFormat = (format) => MORE_EXPORT_FORMATS.includes(format);

const digits = (text) => /^[0-9]+$/.test(text);

// --depth as a number from 0 to MAX_DEPTH; undefined when not given, null when it is not valid.
export function depthFrom(values) {
  if (values.depth === undefined) return undefined;
  const n = Number(values.depth);
  return digits(values.depth) && Number.isInteger(n) && n <= MAX_DEPTH ? n : null;
}
export const DEPTH_MESSAGE = `--depth must be a whole number from 0 to ${MAX_DEPTH}`;

// The memories linked to these ids, for get and about. Returns null when --depth is 0 or not given.
export function neighbourRows(dir, ids, depth) {
  return depth ? neighboursOf(dir, ids, depth) : null;
}

export function neighbourLines(around) {
  if (!around || around.neighbours.length === 0) return around ? ["# linked: none"] : [];
  const lines = ["# linked memories (nearest first):"];
  for (const n of around.neighbours) {
    lines.push(defuse(`  ${n.id}  ${n.kind}${n.current ? "" : "  (ended)"}  step ${n.depth}, ${n.via.type}: ${n.via.from} -> ${n.via.to}  ${n.summary}`));
  }
  if (around.truncated) lines.push("  (more are linked; ask for fewer steps, or look at one of these)");
  return lines;
}

// stashpad eval --dataset <file>
export function cmdBenchmark(io, values, usageError) {
  const format = values.format ?? null;
  if (format !== null && !BENCHMARK_FORMATS.includes(format)) return usageError(io, `eval --format must be one of: ${BENCHMARK_FORMATS.join(", ")}`);
  let limit = null;
  if (values.limit !== undefined) {
    limit = Number(values.limit);
    if (!digits(values.limit) || !Number.isInteger(limit) || limit < 1 || limit > 1000000) return usageError(io, "eval --limit must be a whole number from 1 to 1000000 (how many questions to score)");
  }
  const report = runBenchmark(values.dataset, { format, limit });
  if (values.json) {
    io.stdout(JSON.stringify(report, null, 2));
    return 0;
  }
  io.stdout(`Stashpad retrieval benchmark: ${report.benchmark} (${report.dataset.file}, sha256 ${report.dataset.sha256.slice(0, 12)}…)`);
  io.stdout(`Method: ${report.method}`);
  const s = report.questions.skipped;
  io.stdout(`Questions: ${report.questions.scored} scored of ${report.questions.in_file} (skipped: ${s.no_evidence} without evidence, ${s.evidence_not_in_haystack} with evidence outside the haystack, ${s.empty_question} empty, ${s.over_limit} over --limit)`);
  io.stdout(`Haystacks: ${report.store.haystacks}, passages ${report.store.passages} (${report.passage}), stored as ${report.store.memories} memories${report.store.passages_refused_parts ? `, ${report.store.passages_refused_parts} part(s) refused by the store's own checks` : ""}`);
  const row = (name, m) => `${name.padEnd(28)} ${String(m.questions).padStart(6)}  ${KS.map((k) => `hit@${k} ${m[`hit_at_${k}`].toFixed(3)}`).join("  ")}  recall@${KS.at(-1)} ${m[`recall_at_${KS.at(-1)}`].toFixed(3)}  MRR ${m.mrr.toFixed(3)}`;
  io.stdout(row("all", report.metrics));
  for (const [type, m] of Object.entries(report.by_type)) io.stdout(row(defuse(type).slice(0, 28), m));
  io.stdout(report.notes);
  return 0;
}

// One line on stderr with exit code 1, or the same as one JSON object with --json, as cli.mjs does.
function refuse(io, message) {
  io.stderr(io.jsonErrors ? JSON.stringify(defuseValues({ error: message, exit_code: 1 })) : message);
  return 1;
}

// What is at this name, without following a link: null when nothing is, also not a link that points nowhere.
function whatIs(path) {
  try {
    return lstatSync(path);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function writeFolder(out, files) {
  const there = whatIs(out);
  if (there !== null && !there.isDirectory()) throw new StoreError(`refusing to write into ${out}: it is not a folder. Give a new or empty folder with --out.`);
  if (there !== null && readdirSync(out).length > 0) throw new StoreError(`refusing to write into ${out}: it is not empty. Choose a new folder.`);
  mkdirSync(out, { recursive: true });
  for (const file of files) {
    if (!/^[A-Za-z0-9._-]+$/.test(file.name)) throw new StoreError(`cannot write a file named "${file.name}".`);
    writeFileSync(join(out, file.name), file.text, { flag: "wx" });
  }
}

// stashpad export --format full | obsidian | claude-memory | cursor-mdc
export function cmdExportMore(io, dir, values, usageError) {
  const format = values.format;
  if (encryptionOf(dir) !== null) io.stderr("note: this store is encrypted; the export is plain text. Keep it somewhere safe.");
  if (format === "full") {
    const { text, count, skipped } = exportFull(dir);
    for (const item of skipped) io.stderr(`skipped ${item.file}: ${item.reason}`);
    if (values.out === undefined) {
      io.stdout(text.replace(/\n$/, ""));
      return 0;
    }
    // lstat, not existsSync: a link that points nowhere is a taken name too.
    if (whatIs(values.out) !== null) return refuse(io, `refusing to overwrite ${values.out}. Choose another name.`);
    try {
      writeFileSync(values.out, text, { flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST") return refuse(io, `refusing to overwrite ${values.out}. Choose another name.`);
      throw error;
    }
    if (values.json) io.stdout(JSON.stringify({ status: "exported", format, memories: count, out: values.out, skipped }));
    else io.stdout(`Backed up ${count} memories (current and ended) with pins, anchors and links to ${values.out}. Put it back with: stashpad import ${values.out} --restore`);
    return 0;
  }
  if (values.out === undefined) return usageError(io, `export --format ${format} writes several files: give a new folder with --out <folder>`);
  const { files, count, skipped } = vendorExport(dir, format, { includeEnded: values.all === true });
  for (const item of skipped) io.stderr(`skipped ${item.file}: ${item.reason}`);
  if (count === 0) {
    io.stderr("No memories to export.");
    return 0;
  }
  writeFolder(values.out, files);
  if (values.json) io.stdout(JSON.stringify({ status: "exported", format, memories: count, files: files.length, out: values.out, skipped }));
  else {
    io.stdout(`Exported ${count} memories as ${files.length} file(s) to ${values.out} (${format}).`);
    if (format !== "obsidian") io.stdout("These files are read as guidance by that tool. They are copies: change a memory in Stashpad and export again.");
  }
  return 0;
}

// stashpad import <backup.json> --restore [--yes]
export function cmdImportRestore(io, dir, file, values) {
  const content = readBackupFile(file);
  if (values.yes !== true) {
    const plan = planRestore(dir, content);
    if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "dry-run", ...publicPlan(plan) })));
    else {
      for (const line of describePlan(plan)) io.stdout(defuse(line));
      io.stdout(plan.ok
        ? "Memories go in as they are in the backup: no review queue, their own dates. Nothing changed. Run again with --yes to do it."
        : "This backup cannot be restored into this store as it is. Nothing changed. Restore into an empty store (--dir <new folder>), or settle the lines above first.");
    }
    return plan.ok ? 0 : 1;
  }
  const done = applyRestore(dir, content, { file: basename(file) });
  if (values.json) io.stdout(JSON.stringify(defuseValues({ status: "restored", ...done })));
  else {
    for (const line of describePlan(done, { applied: true })) io.stdout(defuse(line));
    io.stdout(`Restored ${done.memories.add.length} memories from ${file}.${done.snapshot ? ` Undo with: stashpad restore ${done.snapshot} --yes` : ""}`);
  }
  return 0;
}

// stashpad passport make | open: the approved knowledge in one file, to and from another AI (passport.mjs)
export async function cmdPassport(io, dir, [action, file, ...rest], values, usageError) {
  if (action === "make" && file === undefined) return passportMake(io, dir, values, usageError);
  if (action === "open" && file !== undefined && rest.length === 0) return passportOpen(io, dir, file, values);
  return usageError(io, "use: stashpad passport make [--out <file>], or: stashpad passport open <file> [--mine] [--yes]");
}

const listOf = (values) => values.flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
const named = (ids, max = 8) => `${ids.slice(0, max).join(", ")}${ids.length > max ? ` and ${ids.length - max} more` : ""}`;

function passportMake(io, dir, values, usageError) {
  let maxChars = null;
  if (values["max-chars"] !== undefined) {
    maxChars = Number(values["max-chars"]);
    if (!digits(values["max-chars"]) || maxChars < MIN_PASSPORT_CHARS || maxChars > MAX_PASSPORT_CHARS) return usageError(io, `--max-chars must be a whole number from ${MIN_PASSPORT_CHARS} to ${MAX_PASSPORT_CHARS}`);
  }
  if (values.out !== undefined && whatIs(values.out) !== null) return refuse(io, `refusing to overwrite ${values.out}. Choose another name.`);
  const { text, ...made } = makePassport(dir, {
    kinds: values.kind === undefined ? null : listOf([values.kind]),
    exclude: listOf(values.exclude ?? []),
    history: values.history === true,
    handoff: values["no-handoff"] !== true,
    maxChars,
    cwd: io.cwd,
  });
  // Details of a person or a computer: the person decides, before there is a file to send.
  const blocked = made.personal.length > 0 && values.yes !== true;
  const write = values.out !== undefined && !blocked;
  if (write) {
    try {
      writeFileSync(values.out, text, { flag: "wx" });
    } catch (error) {
      if (error.code === "EEXIST") return refuse(io, `refusing to overwrite ${values.out}. Choose another name.`);
      throw error;
    }
  }
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ status: write ? "made" : blocked && values.out !== undefined ? "needs-yes" : "dry-run", ...(write ? { out: values.out } : {}), ...made })));
    return blocked && values.out !== undefined ? 1 : 0;
  }
  const names = { rules: "standing rules", decisions: "decisions", solved: "solved problems", preferences: "preferences", tasks: "tasks", facts: "facts", doubt: "in doubt", history: "no longer valid" };
  io.stdout(defuse(`Passport of ${made.project}: ${made.count} memories, ${made.chars.toLocaleString("en")} characters (about ${made.tokens_estimate.toLocaleString("en")} tokens)${made.handoff ? ", with the open handoff" : ""}.`));
  for (const [name, ids] of Object.entries(made.sections)) if (ids.length > 0) io.stdout(`  ${names[name]}: ${named(ids)}`);
  for (const row of made.kept_out) io.stdout(defuse(`  kept out: ${row.id}: ${row.reason}`));
  if (made.left_out.length > 0) io.stdout(`  left out for the size: ${named(made.left_out)}`);
  for (const row of made.personal) io.stdout(`  personal: ${row.id} seems to hold ${row.found.join(" and ")}`);
  for (const row of made.skipped) io.stderr(`skipped ${row.file}: ${row.reason}`);
  if (write) {
    io.stdout(`Wrote ${values.out}. Read it before you send it: it is plain text, and what you give another company's service is out of your hands.`);
    io.stdout(`Another AI: paste or upload it. Another Stashpad: stashpad passport open ${values.out}`);
  } else if (blocked) io.stdout(`${values.out === undefined ? "Nothing written." : `Not written.`} Leave those out with --exclude ${made.personal.filter((row) => row.id !== "the handoff").map((row) => row.id).join(",") || "<id>"}${made.personal.some((row) => row.id === "the handoff") ? " or --no-handoff" : ""}, or add --yes if they may go along.`);
  else io.stdout("Nothing written. Add --out <file> to make it.");
  return blocked && values.out !== undefined ? 1 : 0;
}

async function passportOpen(io, dir, file, values) {
  const content = file === "-" ? await io.readStdin() : readBackupFile(file);
  const done = openPassport(dir, content, { mine: values.mine === true, apply: values.yes === true, file: file === "-" ? "stdin" : basename(file) });
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues(done)));
    return done.ok ? 0 : 1;
  }
  const out = (line) => io.stdout(defuse(line));
  const p = done.passport;
  out(p.memories > 0 || p.project ? `Passport${p.project ? ` of ${p.project}` : ""}${p.made ? `, made ${p.made}` : ""}: ${p.memories} memories${p.additions ? ` and ${p.additions} new note(s) from an assistant` : ""}.` : `${p.additions} new note(s) from an assistant${done.handoff_back ? ", and where the work stopped" : ""}.`);
  if (p.intact === false) out("It was changed after it was made, so read every proposal closely.");
  if (done.restore) for (const line of describePlan(done.restore, { applied: values.yes === true }).slice(1)) out(line);
  if (done.chains_cut?.length) out(`  history    not in this file for: ${named(done.chains_cut)}`);
  const verb = values.yes === true ? "proposed" : "would be proposed";
  for (const row of done.propose ?? []) if (values.yes !== true) out(`  ${row.replaces ? `replaces ${row.replaces}: ` : "new: "}${row.id}`);
  if (values.yes !== true) for (const id of done.notes ?? []) out(`  note: ${id}`);
  if (done.same?.length) out(`  already here and the same: ${done.same.length}`);
  for (const row of done.skipped ?? []) out(`  skipped ${row.id}: ${row.reason}`);
  for (const row of done.refused ?? []) out(`  refused ${row.id}: ${row.reason}`);
  if (done.mode === "review" && done.pins.length) out(`  pinned there: ${named(done.pins)}. Pin them here yourself after you accept them.`);
  if (done.mode === "review" && done.handoff) out(`  where the work stood: ${done.handoff.replace(/\s+/g, " ").slice(0, 300)}`);
  if (values.yes !== true) {
    if (!done.ok) out("It cannot go in as it is; nothing changed. Open it without --mine, so that what differs waits for your review.");
    else if (done.mode === "mine") out("Nothing changed. Add --yes to put them in as your own, with their dates, trust, pins and files.");
    else out(`${(done.propose?.length ?? 0) + (done.notes?.length ?? 0)} ${verb}. Nothing changed. Add --yes to queue them for your review${p.memories > 0 && p.intact === true ? ", or --mine --yes when this is your own passport and you trust it as it is" : ""}.`);
    return done.ok ? 0 : 1;
  }
  if (done.mode === "mine") out(`Opened as your own: ${done.restore.memories.add.length} memories added.${done.restore.snapshot ? ` Undo with: stashpad restore ${done.restore.snapshot} --yes` : ""}`);
  if (done.queued.length > 0 || done.mode === "review") out(`${done.queued.length} ${verb}. They wait for you: stashpad review -i, or stashpad ui.`);
  if (done.handoffs.length > 0) out("Where the work stands is left as a handoff for the next session.");
  return 0;
}

// stashpad link | unlink | links
export function cmdLinks(io, dir, command, [a, b, ...rest], values, usageError) {
  if (command === "links") {
    if (b !== undefined) return usageError(io, "links takes at most one id, for example: stashpad links db-choice --depth 2");
    const depth = depthFrom(values);
    if (depth === null) return usageError(io, DEPTH_MESSAGE);
    const listed = listLinks(dir, a ?? null);
    const around = a !== undefined ? neighbourRows(dir, [a], depth ?? 1) : null;
    if (values.json) {
      io.stdout(JSON.stringify(defuseValues({ ...listed, ...(around ? { neighbours: around.neighbours, truncated: around.truncated } : {}) })));
      return 0;
    }
    if (listed.links.length === 0) {
      io.stdout(a ? `${a} has no links. Link it with: stashpad link ${a} <other-id>, or write [[other-id]] in a memory's text.` : "No links yet. Link two memories with: stashpad link <from-id> <to-id> [--type depends-on]");
      return 0;
    }
    for (const l of listed.links) io.stdout(`${l.from}  --${l.type}-->  ${l.to}${l.stored ? "" : "  (in the text)"}${l.missing.length ? `  [missing: ${l.missing.join(", ")}]` : ""}`);
    for (const line of neighbourLines(around)) io.stdout(line);
    return 0;
  }
  if (!a || !b || rest.length > 0) return usageError(io, `${command} needs two ids, for example: stashpad ${command} api-rate-limit db-choice${command === "link" ? " --type depends-on" : ""}`);
  if (values.type !== undefined) {
    try {
      checkLinkType(values.type);
    } catch (error) {
      return usageError(io, error.message);
    }
  }
  if (command === "link") {
    const done = addLink(dir, a, b, values.type ?? DEFAULT_TYPE);
    if (values.json) io.stdout(JSON.stringify(defuseValues({ status: done.changed ? "linked" : "unchanged", from: a, to: b, type: done.type, count: done.count })));
    else io.stdout(done.changed ? `Linked ${a} --${done.type}--> ${b} (${done.count} stored link(s)).` : `Nothing changed: that link is already there (${done.count} stored link(s)).`);
    return 0;
  }
  const done = removeLink(dir, a, b, values.type ?? null);
  if (values.json) io.stdout(JSON.stringify(defuseValues({ status: done.removed.length ? "unlinked" : "unchanged", removed: done.removed, count: done.count })));
  else io.stdout(done.removed.length ? `Removed ${done.removed.length} link(s) between ${a} and ${b} (${done.count} left).` : `Nothing changed: no stored link between ${a} and ${b}. A [[id]] in a memory's text is not removed here.`);
  return 0;
}

// stashpad sync-check [--fix] [--author on|off]
export function cmdSyncCheck(io, dir, values, usageError) {
  if (values.author !== undefined && values.author !== "on" && values.author !== "off") return usageError(io, `--author must be on or off, not "${values.author}".`);
  if (values.author !== undefined) setAuditAuthor(dir, values.author === "on");
  const report = syncCheck(dir, { fix: values.fix === true, env: io.env });
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues(report), null, 2));
    return report.healthy ? 0 : 1;
  }
  io.stdout(`Store: ${dir}`);
  for (const line of report.fixed) io.stdout(`FIXED ${line}`);
  for (const c of report.checks) {
    io.stdout(defuse(`${c.status.toUpperCase().padEnd(4)}  ${c.name}: ${c.detail}`));
    if (c.fix) io.stdout(defuse(`        fix: ${c.fix}`));
  }
  for (const d of (report.diverged ?? []).slice(0, 20)) io.stdout(defuse(`        ${d.id}: ${d.detail}`));
  io.stdout("Sharing a store through git:");
  for (const line of report.guidance) io.stdout(`  - ${line}`);
  io.stdout(report.healthy ? "No merge damage found." : "A merge left damage. See the FAIL lines above.");
  return report.healthy ? 0 : 1;
}

// stashpad stats
export function cmdStats(io, dir, values) {
  const stats = storeStats(dir);
  const wide = values.global ? null : globalStore(io.env);
  if (wide && existsSync(wide) && wide !== dir) {
    try {
      stats.global_store = { store: wide, current: listMemories(wide).rows.length };
    } catch {
      // the global store is a second store; a problem there is not this command's to report
    }
  }
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues(stats), null, 2));
    return 0;
  }
  for (const line of describeStats(stats)) io.stdout(defuse(line));
  if (stats.global_store) io.stdout(`Global store: ${stats.global_store.current} current memories in ${stats.global_store.store} (stashpad stats --global)`);
  return 0;
}

// stashpad mcp --http [--port N]
export async function cmdMcpHttp(io, dir, values, usageError) {
  const portText = values.port;
  const port = portText === undefined ? MCP_HTTP_PORT : Number(portText);
  if ((portText !== undefined && !digits(portText)) || !Number.isInteger(port) || port < 0 || port > 65535) return usageError(io, "--port must be a whole number from 0 to 65535");
  let server;
  try {
    server = await startMcpHttp({ dir, port, env: io.env, globalDir: values.global ? null : globalStore(io.env) });
  } catch (error) {
    const hint = "Pick another with --port N, or use --port 0 to let the system choose.";
    if (error?.syscall === "listen" && error.code === "EADDRINUSE") throw new StoreError(`port ${port} is already in use. ${hint}`);
    if (error?.syscall === "listen" && error.code === "EACCES") throw new StoreError(`no permission to listen on port ${port}. ${hint}`);
    throw error;
  }
  io.stdout(`Stashpad MCP over HTTP: ${server.url}`);
  io.stdout(server.token_from === "random"
    ? `Send this header with every request:  Authorization: Bearer ${server.token}`
    : "Send the token from STASHPAD_MCP_TOKEN with every request:  Authorization: Bearer <token>");
  io.stdout(`Only this computer can reach it. It stays open until you press Ctrl+C. Store: ${dir}`);
  await new Promise(() => {});
  return 0;
}

// stashpad verify [<id>...] [--changed] [--since <revision>] [--only a,b] [--propose] [--strict]
// Holds memories against the code and the other memories. Reads only, unless --propose: then the
// proposed fixes go to the review queue, where a person accepts or rejects them.
export function cmdVerify(io, dir, ids, values, usageError) {
  ids = [...new Set(ids)];
  let only = null;
  if (values.only !== undefined) {
    only = [...new Set(values.only.split(",").map((v) => v.trim()).filter(Boolean))];
    const bad = only.filter((v) => !VERDICTS.includes(v));
    if (only.length === 0 || bad.length) return usageError(io, `--only takes verdicts from: ${VERDICTS.join(", ")}`);
  }
  let limit = 50;
  if (values.limit !== undefined) {
    limit = Number(values.limit);
    if (!digits(values.limit) || !Number.isInteger(limit) || limit < 1 || limit > 500) return usageError(io, "--limit must be a whole number from 1 to 500");
  }
  if (values.since !== undefined && !validRevision(values.since)) return usageError(io, "verify --since takes a git revision (a branch, a tag, a commit id, HEAD~3)");
  if (ids.length && (values.changed || values.since !== undefined)) return usageError(io, "verify takes ids, or --changed / --since, not both");
  const request = { ids: ids.join(","), changed: values.changed === true, since: values.since ?? null, only: only ? only.join(",") : null, limit };
  const offset = decodeCursor(values.cursor, request);

  let paths = null;
  if (values.changed || values.since !== undefined) {
    // The files git says changed: not committed yet, plus everything since the revision. git runs in
    // the project folder (in a monorepo the package that holds the store), so the paths are the
    // project paths that anchors and memories use.
    const root = projectRoot(dir, io.cwd);
    const open = gitOpenFiles(root, { env: io.env });
    const since = values.since === undefined ? [] : gitChangedSince(root, values.since, { env: io.env });
    if (open === null || since === null) throw new StoreError(values.since !== undefined && open !== null ? `git does not know the revision "${values.since}" here.` : "git could not list the changed files here. Run verify without --changed to check every memory.");
    paths = [...new Set([...open, ...since])];
  }
  const found = verifyStore(dir, { ids: ids.length ? ids : null, paths, only, cwd: io.cwd, env: io.env });
  const proposals = values.propose ? proposeCorrections(dir, found.results, { cwd: io.cwd, env: io.env }) : null;
  // --strict fails on every broken or contradicted memory checked, also the ones --only leaves out.
  const failing = found.counts.broken + found.counts.contradicted;
  const code = values.strict && failing > 0 ? 1 : 0;
  const page = found.results.slice(offset, offset + limit);
  const next = offset + page.length < found.results.length ? encodeCursor(offset + page.length, request) : null;

  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({
      root: found.root,
      checked: found.checked,
      counts: found.counts,
      ...(paths ? { changed_files: paths.length } : {}),
      results: page,
      total: found.results.length,
      ...(next ? { next_cursor: next } : {}),
      ...(proposals ? { proposals } : {}),
    })));
    return code;
  }
  const scope = paths ? ` that speak about the ${paths.length} changed file(s)` : "";
  if (found.checked === 0) {
    io.stdout(paths ? (paths.length ? "No memory speaks about the files that changed." : "No file changed; nothing to verify.") : "No current memory to verify.");
    return 0;
  }
  io.stdout(`Verified ${found.checked} memories${scope} against ${found.root}: ${VERDICTS.filter((v) => found.counts[v] > 0).map((v) => `${found.counts[v]} ${v}`).join(", ")}.`);
  // Without ids or --only, the memories that hold (or say nothing to check) are counted, not listed.
  const quietOnes = ids.length === 0 && only === null;
  const shown = quietOnes ? page.filter((r) => r.verdict !== "confirmed" && r.verdict !== "unchecked") : page;
  for (const r of shown) {
    io.stdout(defuse(`${r.verdict.padEnd(13)} ${r.id}  (${r.kind}, trust ${r.trust_score}/100)`));
    for (const e of r.evidence) io.stdout(defuse(`    ${e.state.padEnd(13)} ${e.detail}`));
    if (r.evidence_omitted) io.stdout(`    (${r.evidence_omitted} more; --json has the same cut)`);
    if (r.fix?.action === "supersede") io.stdout(defuse(`    fix: replace it with the same text, ${r.fix.reason}`));
    else if (r.fix?.action === "end") io.stdout(defuse(`    fix: end it (stashpad forget ${r.id} --reason "..."), or save what is true now with --supersedes ${r.id}`));
    else if (r.fix?.action === "look") io.stdout(defuse(`    next: ${r.fix.reason}`));
  }
  if (quietOnes && shown.length === 0 && page.length > 0 && failing === 0 && found.counts.drifted === 0) io.stdout("Nothing the code or another memory disproves. See each one with: stashpad verify <id>");
  if (next) io.stdout(`(${found.results.length - offset - page.length} more; --limit, or --json with --cursor)`);
  if (proposals) {
    const queued = proposals.filter((p) => p.status === "queued");
    for (const p of proposals) io.stdout(defuse(p.status === "queued" ? `Proposed for review: ${p.queued} (${p.action === "supersede" ? `replaces ${p.id}` : `ends ${p.id}`})` : `Not proposed for ${p.id}: ${p.reason}`));
    io.stdout(queued.length ? `${queued.length} proposal(s) wait for a person: stashpad review` : "Nothing to propose.");
  } else if (found.results.some((r) => r.fix && r.fix.action !== "look")) io.stdout("Put the fixes in the review queue with: stashpad verify --propose (a person accepts or rejects each one)");
  return code;
}

const CONNECT_WORDS = { add: "add", repair: "repair", remove: "remove", connected: "already connected", manual: "yours to do", absent: "nothing to remove" };

// "stashpad connect": see connect.mjs for what it will and will not touch.
export async function cmdConnect(io, names, values, usageError) {
  if (values.dir !== undefined && values.global) return usageError(io, "connect takes --dir or --global, not both.");
  const { unknown } = findApps(names);
  if (unknown.length > 0) return usageError(io, `Unknown app "${unknown[0]}". Choose from: ${APPS.map((a) => a.id).join(", ")}. For any other MCP app: stashpad setup generic`);
  const undo = values.undo === true;
  const dir = values.dir ?? (values.global ? null : io.env.STASHPAD_DIR ?? null);
  const options = { names, undo, cwd: io.cwd, env: io.env, dir, useGlobal: values.global === true, ...(io.home ? { home: io.home } : {}), ...(io.platform ? { platform: io.platform } : {}), ...(io.runCommand ? { runCommand: io.runCommand } : {}) };
  const { project, plan, notFound } = planConnect(options);
  const steps = values.yes ? applyConnect(plan, options) : plan;
  const changes = steps.filter((s) => ["add", "repair", "remove"].includes(s.status));
  const failed = steps.filter((s) => s.done === false);
  // Started once the way an app does it, so a server that cannot start is known now and not in the app.
  const launch = values.yes && !undo && changes.some((s) => s.done) ? await checkClientLaunch({ dir: globalStore(io.env), env: io.env }) : null;
  const code = failed.length > 0 || launch?.ok === false ? 1 : 0;
  if (values.json) {
    io.stdout(JSON.stringify({ applied: values.yes === true, project, apps: steps.map(publicStep), not_found: notFound, ...(launch ? { server: { ok: launch.ok, detail: launch.detail } } : {}) }, null, 2));
    return code;
  }
  if (steps.length === 0) {
    io.stdout(undo ? "Stashpad is not in the settings of any agent app found here." : `No agent app found on this computer. Name one to connect it anyway: ${APPS.map((a) => a.id).join(", ")}`);
    return code;
  }
  for (const s of steps) {
    const word = s.done === true ? { add: "added", repair: "repaired", remove: "removed" }[s.status] : s.done === false ? "failed" : CONNECT_WORDS[s.status];
    io.stdout(`${s.name}: ${word}${s.file ? `  ${s.file}` : ""}`);
    if (s.error) io.stdout(`    ${s.error}`);
    if (s.detail) io.stdout(`    ${s.detail.replace(/\n/g, "\n    ")}${s.paste ? ":" : ""}`);
    if (s.paste) io.stdout(`    ${s.paste.replace(/\n/g, "\n    ")}`);
    if (!undo && (s.status === "add" || s.status === "manual")) io.stdout(`    memory: ${s.memory}`);
    if (s.backup) io.stdout(`    copy of the old file: ${s.backup}`);
  }
  if (!undo && changes.some((s) => s.inProject)) io.stdout("A settings file in the project holds paths of this computer; think twice before you commit it.");
  if (launch) io.stdout(launch.ok ? `The server ${launch.detail}. Restart the apps, then ask one: "what do you remember about this project?"` : `The server does not start: ${launch.detail}. ${launch.fix}`);
  if (!values.yes && changes.length > 0) io.stdout(`Nothing is changed yet. To do this: stashpad connect${names.length ? ` ${names.join(" ")}` : ""}${undo ? " --undo" : ""}${values.dir === undefined ? "" : ` --dir "${values.dir}"`}${values.global ? " --global" : ""} --yes`);
  else if (values.yes && !undo && changes.some((s) => s.done)) io.stdout("To take it out again: stashpad connect --undo --yes");
  return code;
}

// "stashpad sessions": see pastsessions.mjs.
export function cmdSessions(io, dir, words, values, usageError) {
  if (values.on || values.off) {
    if (values.on && values.off) return usageError(io, "sessions takes --on or --off, not both.");
    setPastSessions(values.on === true, io.env);
    io.stdout(values.on ? "Earlier agent sessions can be looked up again." : "Earlier agent sessions are no longer looked up on this computer, from the command line or by an agent.");
    return 0;
  }
  const number = (name, low, high, fallback) => {
    if (values[name] === undefined) return fallback;
    const n = Number(values[name]);
    return digits(values[name]) && n >= low && n <= high ? n : null;
  };
  const limit = number("limit", 1, 20, 5);
  if (limit === null) return usageError(io, `--limit must be a whole number from 1 to 20, not "${values.limit}".`);
  const maxChars = number("max-chars", 500, 20000, DEFAULT_PAST_CHARS);
  if (maxChars === null) return usageError(io, `--max-chars must be a whole number from 500 to 20000, not "${values["max-chars"]}".`);
  if (values.since !== undefined && !isValidDay(values.since)) return usageError(io, `--since must be a date like 2026-10-01, not "${values.since}".`);
  const where = { env: io.env, cwd: io.cwd, maxChars, ...(io.home ? { home: io.home } : {}) };
  const when = (at) => (at ? at.slice(0, 16).replace("T", " ") : "no date");
  if (values.read !== undefined) {
    if (words.length > 0) return usageError(io, "sessions takes words to search or --read <ref>, not both.");
    const found = readSession(dir, values.read, where);
    if (values.json) io.stdout(JSON.stringify(defuseValues({ label: DATA_LABEL, ...found })));
    else io.stdout(fence(found.messages.map((m) => `[${m.ref}] ${when(m.at)} ${m.role}: ${m.text}`).join("\n\n")));
    return 0;
  }
  if (words.length === 0) return usageError(io, 'sessions needs words that were said, for example: stashpad sessions "retry queue"');
  const found = searchSessions(dir, words.join(" "), { ...where, limit, agent: values.agent ?? null, since: values.since ?? null });
  if (values.json) {
    io.stdout(JSON.stringify(defuseValues({ label: DATA_LABEL, ...found })));
    return 0;
  }
  const note = found.not_searched ? ` (${found.not_searched} too large or not readable)` : "";
  if (found.results.length === 0) io.stdout(`Nothing found in ${found.sessions} earlier session(s) of this project${note}.`);
  else {
    io.stdout(fence(found.results.map((r) => `[${r.ref}] ${when(r.at)} ${r.role}: ${r.snippet}${r.asked ? `\n    asked: ${r.asked}` : ""}`).join("\n")));
    io.stdout(`${found.sessions} session(s) searched${note}${found.more ? `, ${found.more} more match(es)` : ""}. Read around one: stashpad sessions --read ${found.results[0].ref}`);
  }
  return 0;
}

// "stashpad meaning": see meaning.mjs.
export async function cmdMeaning(io, dir, values, usageError) {
  if (values.on && values.off) return usageError(io, "meaning takes --on or --off, not both.");
  if (!values.on && (values.url !== undefined || values.model !== undefined)) return usageError(io, "--url and --model go with --on.");
  const say = (state, text) => {
    io.stdout(values.json ? JSON.stringify(state) : text);
    return 0;
  };
  if (values.off) {
    setMeaning(null, io.env);
    return say({ meaning: "off" }, "Search by meaning is off, and its vectors are removed. Searching by words works as before.");
  }
  if (!values.on) {
    const now = meaningSettings(io.env);
    return now
      ? say({ meaning: "on", ...now }, `Search by meaning is on: ${now.model} at ${now.url}`)
      : say({ meaning: "off" }, `Search by meaning is off. With Ollama: "ollama pull ${DEFAULT_MEANING.model}", then "stashpad meaning --on". Another local server: --url <address> --model <name>`);
  }
  const settings = { url: localAddress(values.url ?? DEFAULT_MEANING.url), model: values.model ?? DEFAULT_MEANING.model };
  try {
    await tryMeaning(settings);
    const { memories, made } = await buildMeaning(dir, settings, { env: io.env, onProgress: (done, all) => all > 100 && io.stderr(`${done} of ${all} memories`) });
    setMeaning(settings, io.env);
    return say({ meaning: "on", ...settings, memories, embedded: made }, `Search by meaning is on: ${settings.model} at ${settings.url}, ${memories} memories in this store ready. Results that share no word with a question are marked.`);
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw new StoreError(`search by meaning stays off: ${settings.model} at ${settings.url} does not work: ${error.message}`);
  }
}
