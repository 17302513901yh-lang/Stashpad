// File-based store for Stashpad memories. No index: every read goes to the files.
// Layout in one folder:
//   <id>.md      memories in the store (list and search read only these)
//   pending/     writes from agents, tools and the web, waiting for a person to accept
//   rejected/    pending writes a person rejected, kept for review
//   audit.jsonl  one line per change: saved, queued, accepted, rejected
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { createHash } from "node:crypto";
import {
  KINDS,
  REQUIRED_KEYS,
  TRUST_BY_SOURCE,
  hasValidIdShape,
  invalidIdMessage,
  isValidDay,
  isValidId,
  isReservedWindowsId,
  parseMemory,
  renderScalar,
  validateMemory,
} from "./memory-format.mjs";
import { bm25Rank, contentTerms as keyTerms, docTerms } from "./search.mjs";
import { expander, vocabularyOf } from "./expand.mjs";
import { synonymMapFor, translationMap } from "./synonyms.mjs";
import { applyTemporalInvalidation } from "../third_party/graphiti/temporal.mjs";
import { MAX_REASON_CHARS, MAX_REF_CHARS, MAX_TEXT_CHARS, MAX_WAITING, capText, findHiddenCharacters, findInstructionLikeText, findSecrets } from "./security.mjs";
import { lstatSync } from "node:fs";

import { StoreError } from "./errors.mjs";
import { appendLine, moveFile, writeAtomic, writeNew } from "./fsx.mjs";
import { withStoreLock } from "./lock.mjs";
import { readPass, statOf } from "./readcache.mjs";
import { keyFor, openLine, readMemoryData, sealAt, sealLine, storeAccess } from "./vault.mjs";
import { gateReason, relatedTo, similarity } from "./gate.mjs";
import { autoSnapshot, prepareForWrite } from "./safety.mjs";
import { settleRequested } from "./anchors.mjs";
import { auditAuthor } from "./author.mjs";
import { PRIVATE_REFUSAL, hasPrivate } from "./private.mjs";

export { StoreError };

// Refuses to read or write through a symbolic link: a link could point outside the store.
function assertSafeFile(path) {
  if (isSymlink(path)) {
    throw new StoreError(`refusing to use a symbolic link in the store: ${path}`);
  }
}

function isSymlink(path) {
  return existsSync(path) && lstatSync(path).isSymbolicLink();
}

// Replaces a file in one step, so the old content stays whole if the new one cannot be written.

// A rejected write keeps its file name. If that name is taken, a number is added, so no earlier rejection is overwritten.
function uniquePath(folder, name) {
  const dot = name.lastIndexOf(".");
  const stem = name.slice(0, dot);
  const ext = name.slice(dot);
  let candidate = join(folder, name);
  for (let n = 2; existsSync(candidate); n += 1) {
    candidate = join(folder, `${stem}-${n}${ext}`);
  }
  return candidate;
}

// Current means in force on the given day: started on or before it, and not ended on or before it.
export function isCurrent(meta, today = todayIso()) {
  return meta.valid_from <= today && (meta.valid_to === null || meta.valid_to > today);
}

const PENDING = "pending";
const REJECTED = "rejected";
const AUDIT = "audit.jsonl";

export function todayIso(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function filePath(dir, id) {
  return join(dir, `${id}.md`);
}

export function renderMemory(meta, body) {
  const lines = ["---"];
  for (const key of REQUIRED_KEYS) {
    const value = meta[key];
    lines.push(`${key}: ${renderScalar(value)}`);
  }
  lines.push("---", body, "");
  return lines.join("\n");
}

function appendAudit(dir, entry) {
  mkdirSync(dir, { recursive: true });
  appendLine(join(dir, AUDIT), sealLine(dir, JSON.stringify({ at: new Date().toISOString(), ...auditAuthor(dir), ...entry })));
}

// Every audit entry that can be read, oldest first, and how many lines could not be read (cut
// short by a crash, or damaged). A bad line never hides the good ones.
export function readAuditLog(dir) {
  const path = join(dir, AUDIT);
  const entries = [];
  let unreadable = 0;
  if (!existsSync(path)) return { entries, unreadable };
  keyFor(dir); // a missing or wrong passphrase is not a damaged line
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (line.trim() === "") continue;
    try {
      const entry = JSON.parse(openLine(dir, line));
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error("not an object");
      entries.push(entry);
    } catch {
      unreadable += 1;
    }
  }
  return { entries, unreadable };
}

// Last `limit` audit entries, oldest first. When filtering by memory id, keep
// its own entries, its ending request, and entries that target it (for merges).
// Lines that cannot be read are left out; readAuditLog and "stashpad doctor" count them.
export function readAudit(dir, limit = 50, id) {
  const { entries } = readAuditLog(dir);
  const matching = id === undefined
    ? entries
    : entries.filter((entry) => entry.id === id || entry.id === `forget-${id}` || entry.target === id);
  return matching.slice(-limit);
}

// Builds and checks a new memory without writing anything.
function buildMemory(input, today) {
  const { id, kind, text, sourceType, sourceRef, validFrom, validTo = null, supersedes = null } = input;

  if (isReservedWindowsId(id)) {
    throw new StoreError(`invalid id "${id}". Windows reserves this name for a device. Pick another id.`);
  }
  if (!isValidId(id)) {
    throw new StoreError(invalidIdMessage(id));
  }
  if (id.startsWith("forget-")) {
    throw new StoreError(`invalid id "${id}". The prefix "forget-" is reserved for ending requests. Pick another id.`);
  }
  if (typeof sourceRef !== "string") {
    throw new StoreError("not saved: source-ref is needed, one line that says where the claim comes from.");
  }
  // Length limits come first: no scanner reads a text that is refused for its size anyway.
  capText(sourceRef, MAX_REF_CHARS, "not saved: source-ref", (message) => new StoreError(message));
  if (/[\r\n]/.test(sourceRef)) {
    throw new StoreError("source-ref must be one line of text");
  }
  if (typeof text !== "string" || text.trim() === "") {
    throw new StoreError("not saved: the memory text is empty.");
  }
  if (text.length > MAX_TEXT_CHARS) {
    throw new StoreError(
      `not saved: the text is ${text.length} characters; the limit is ${MAX_TEXT_CHARS}. Split it into separate memories.`,
    );
  }
  if (findHiddenCharacters(`${text}\n${sourceRef}`).length > 0) {
    throw new StoreError("not saved: the text holds invisible characters (zero-width or direction controls). Remove them.");
  }
  if (hasPrivate(`${text}\n${sourceRef}`)) throw new StoreError(PRIVATE_REFUSAL);
  const secrets = findSecrets(`${text}\n${sourceRef}`);
  if (secrets.length > 0) {
    throw new StoreError(
      `not saved: this looks like a secret (${secrets.join(", ")}). Remove it. Memories must not hold keys or passwords.`,
    );
  }

  const meta = {
    id,
    kind,
    created_at: today,
    valid_from: validFrom ?? today,
    valid_to: validTo ?? null,
    supersedes,
    superseded_by: null,
    source_type: sourceType,
    source_ref: sourceRef.trim(),
    trust: TRUST_BY_SOURCE[sourceType],
    last_confirmed_at: today,
  };
  const body = text.trim();
  if (meta.valid_to !== null && /^\d{4}-\d{2}-\d{2}$/.test(meta.valid_to) && meta.valid_to <= meta.valid_from) {
    throw new StoreError(`not saved: --expires ${meta.valid_to} must be after the start date ${meta.valid_from}.`);
  }

  const { errors } = validateMemory(renderMemory(meta, body), id);
  if (errors.length > 0) {
    throw new StoreError(`not saved, fix these first:\n- ${errors.join("\n- ")}`);
  }
  return { meta, body };
}

// Writes a memory into the store. Never overwrites. If it supersedes another memory,
// that one gets valid_to and superseded_by. Everything is checked before anything is written.
function commitMemory(dir, meta, body) {
  const { id, supersedes } = meta;

  let old = null;
  if (supersedes !== null) {
    const { text: oldText } = readMemory(dir, supersedes);
    const oldCheck = validateMemory(oldText, supersedes);
    if (oldCheck.errors.length > 0) {
      throw new StoreError(`"${supersedes}" has a problem, fix it first:\n- ${oldCheck.errors.join("\n- ")}`);
    }
    if (oldCheck.meta.valid_to !== null) {
      throw new StoreError(
        `"${supersedes}" already ended on ${oldCheck.meta.valid_to}. Supersede the memory that replaced it instead.`,
      );
    }
    if (meta.valid_from < oldCheck.meta.valid_from) {
      throw new StoreError(
        `valid_from ${meta.valid_from} is before "${supersedes}" started (${oldCheck.meta.valid_from}).`,
      );
    }
    old = { meta: oldCheck.meta, body: parseMemory(oldText).body };
  }

  mkdirSync(dir, { recursive: true });
  const path = filePath(dir, id);
  assertSafeFile(path);
  if (existsSync(path)) {
    throw new StoreError(
      `memory "${id}" already exists. Pick a new id. A changed fact gets a new memory, not an edit.`,
    );
  }
  // Ending the old memory edits a file in place, so take the daily snapshot first.
  if (old !== null) autoSnapshot(dir);
  writeNew(path, sealAt(dir, path, renderMemory(meta, body)));

  if (old !== null) {
    try {
      const ended = { ...old.meta, valid_to: meta.valid_from, superseded_by: id };
      writeAtomic(filePath(dir, supersedes), sealAt(dir, filePath(dir, supersedes), renderMemory(ended, old.body)));
    } catch (error) {
      rmSync(path, { force: true });
      throw error;
    }
  }

  appendAudit(dir, {
    action: "saved",
    id,
    hash: contentHash(body),
    source_type: meta.source_type,
    source_ref: meta.source_ref,
    supersedes,
  });
  return path;
}

// Bodies of the waiting writes, for the duplicate check.
function waitingBodies(dir) {
  const folder = join(dir, PENDING);
  const list = [];
  if (!existsSync(folder)) return list;
  const access = storeAccess(dir);
  for (const name of readdirSync(folder)) {
    if (!name.endsWith(".md")) continue;
    try {
      list.push({ id: name.slice(0, -3), body: parseMemory(readMemoryData(dir, join(folder, name), access)).body });
    } catch {
      // an unreadable waiting file is reported by review, not here
    }
  }
  return list;
}

// What a save compares a new memory with: the store's memories and the waiting writes. Read once
// per save; an import reads it once for all its items and keeps it up to date as it goes.
function saveContext(dir) {
  return { entries: readAll(dir).entries, waiting: waitingBodies(dir) };
}

// Bodies of current memories and waiting writes, for the duplicate check.
function comparableBodies(context, ownId) {
  const today = todayIso();
  // The entries themselves are passed on (only id and body are read), so their words are worked out once.
  const list = context.entries.filter((entry) => isCurrent(entry.meta, today));
  return [...list, ...context.waiting].filter((item) => item.id !== ownId);
}

export const QUEUE_FULL = `not queued: ${MAX_WAITING} writes are already waiting for review. Accept or reject some first ("stashpad review").`;

// Writes a memory that an agent, tool or web page proposed. It waits in pending/.
function queueForReview(dir, meta, body, context) {
  const { id } = meta;
  if (existsSync(filePath(dir, id))) {
    throw new StoreError(`memory "${id}" already exists. Pick a new id.`);
  }
  const folder = join(dir, PENDING);
  mkdirSync(folder, { recursive: true });
  // The memory this one replaces is not a rival copy: a correction often keeps most of its words.
  const refused = gateReason(body, comparableBodies(context, id).filter((item) => item.id !== meta.supersedes));
  if (refused !== null) {
    appendAudit(dir, { action: "refused", id, source_type: meta.source_type, source_ref: meta.source_ref, reason: refused });
    throw new StoreError(`not queued: ${refused}`);
  }
  if (readdirSync(folder).length >= MAX_WAITING) throw new StoreError(QUEUE_FULL);
  const path = join(folder, `${id}.md`);
  assertSafeFile(path);
  if (existsSync(path)) {
    throw new StoreError(`"${id}" is already waiting for review. Accept or reject it first with "stashpad review".`);
  }
  writeNew(path, sealAt(dir, path, renderMemory(meta, body)));
  context.waiting.push({ id, body });
  appendAudit(dir, { action: "queued", id, hash: contentHash(body), source_type: meta.source_type, source_ref: meta.source_ref });
  return path;
}

// User memories go straight into the store. Anything from an agent, tool or the web is queued.
function saveMemoryUnlocked(dir, input, today = todayIso(), shared = null) {
  const { meta, body } = buildMemory(input, today);
  prepareForWrite(dir);
  const context = shared ?? saveContext(dir);
  // Current memories of the same kind that look related: the new one may replace one of them.
  const today2 = todayIso();
  const related =
    meta.supersedes === null
      ? relatedTo(
          body,
          context.entries.filter((e) => e.id !== meta.id && e.meta.kind === meta.kind && isCurrent(e.meta, today2)),
        )
      : [];
  if (meta.source_type !== "user") {
    return { status: "queued", path: queueForReview(dir, meta, body, context), maybe_replaces: related };
  }
  const path = commitMemory(dir, meta, body);
  // Only a shared context lives on after this save (an import), so only that one is kept up to date.
  if (shared !== null) shared.entries = readAll(dir).entries;
  return { status: "saved", path, maybe_replaces: related };
}

// Saves many memories while holding the lock once and reading the store once. Each item is checked
// and written like a single save; one that is refused does not stop the others.
// Returns one { input, result } or { input, error } per item, in order.
function saveManyUnlocked(dir, inputs, today = todayIso()) {
  let context = null;
  return inputs.map((input) => {
    try {
      // Checked first, so a batch of refused items never has to read the store.
      buildMemory(input, today);
      context ??= saveContext(dir);
      return { input, result: saveMemoryUnlocked(dir, input, today, context) };
    } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      return { input, error };
    }
  });
}

// Path of a waiting write. A memory is <id>.md, an ending request is forget-<id>.json.
function pendingPath(dir, id) {
  const isForget = id.startsWith("forget-");
  const target = isForget ? id.slice("forget-".length) : id;
  if (!hasValidIdShape(target)) {
    throw new StoreError(invalidIdMessage(id));
  }
  const path = join(dir, PENDING, isForget ? `${id}.json` : `${id}.md`);
  if (!existsSync(path)) {
    throw new StoreError(`nothing waiting for review under "${id}". Run "stashpad review" to see what is queued.`);
  }
  return path;
}

// A request from an agent to end a memory. Nothing is deleted. The memory stays, with an end date.
function queueForgetUnlocked(dir, target, reason, sourceRef = "agent request", sourceType = "agent") {
  if (!hasValidIdShape(target)) {
    throw new StoreError(invalidIdMessage(target));
  }
  const { text } = readMemory(dir, target);
  const { meta: targetMeta } = parseMemory(text);
  if (targetMeta.valid_to !== null) {
    throw new StoreError(`"${target}" has already ended, so there is nothing to forget.`);
  }
  if (targetMeta.valid_from > todayIso()) {
    throw new StoreError(`"${target}" has not started yet (it starts ${targetMeta.valid_from}), so there is nothing to end yet.`);
  }
  if (typeof reason !== "string" || reason.trim() === "") {
    throw new StoreError("not requested: a reason is needed, one line that says why the memory should end.");
  }
  const tooLong = (message) => new StoreError(message);
  capText(reason, MAX_REASON_CHARS, "not requested: the reason", tooLong);
  capText(sourceRef, MAX_REF_CHARS, "not requested: source-ref", tooLong);
  const secrets = findSecrets(`${reason}\n${sourceRef}`);
  if (secrets.length > 0) {
    throw new StoreError(
      `not requested: the reason looks like a secret (${secrets.join(", ")}). Remove it. Reasons must not hold keys or passwords.`,
    );
  }
  prepareForWrite(dir);
  const folder = join(dir, PENDING);
  mkdirSync(folder, { recursive: true });
  const id = `forget-${target}`;
  const path = join(folder, `${id}.json`);
  assertSafeFile(path);
  if (existsSync(path)) {
    throw new StoreError(`an ending request for "${target}" is already waiting for review.`);
  }
  const request = { action: "forget", target, reason, source_type: sourceType, source_ref: sourceRef };
  writeNew(path, sealAt(dir, path, `${JSON.stringify(request, null, 2)}\n`));
  appendAudit(dir, { action: "queued", id, source_type: sourceType, source_ref: sourceRef, reason });
  return path;
}

// An ending request from pending/. A file that is not a request (damaged, or put there by hand)
// gives a clear error instead of a crash further on.
function readForgetRequest(dir, path, access = storeAccess(dir)) {
  let request;
  try {
    request = JSON.parse(readMemoryData(dir, path, access));
  } catch (error) {
    throw new StoreError(`cannot read this ending request: ${error instanceof StoreError ? error.message : "it is not valid JSON"}`);
  }
  if (typeof request !== "object" || request === null || typeof request.target !== "string" || !hasValidIdShape(request.target)) {
    throw new StoreError("cannot read this ending request: it names no memory.");
  }
  return { ...request, reason: String(request.reason ?? ""), source_type: String(request.source_type ?? "agent"), source_ref: String(request.source_ref ?? "") };
}

function applyForget(dir, id, path) {
  const request = readForgetRequest(dir, path);
  const { text } = readMemory(dir, request.target);
  const { meta, body } = parseMemory(text);
  if (meta.valid_to !== null) {
    throw new StoreError(`"${request.target}" already ended on ${meta.valid_to}.`);
  }
  autoSnapshot(dir);
  writeAtomic(filePath(dir, request.target), sealAt(dir, filePath(dir, request.target), renderMemory({ ...meta, valid_to: todayIso() }, body)));
  rmSync(path);
  appendAudit(dir, { action: "forgotten", id, target: request.target, reason: request.reason });
}

// Pairs of current memories that say almost the same thing, most alike first. Changes nothing.
export function findDuplicates(dir, { threshold = 0.6, today = todayIso() } = {}) {
  const current = readAll(dir).entries.filter((e) => isCurrent(e.meta, today));
  const terms = current.map((e) => new Set(keyTerms(e.body)));
  const pairs = [];
  for (let i = 0; i < current.length; i += 1) {
    for (let j = i + 1; j < current.length; j += 1) {
      if (current[i].meta.kind !== current[j].meta.kind) continue;
      const score = similarity(terms[i], terms[j]);
      if (score >= threshold) pairs.push({ a: current[i].id, b: current[j].id, similarity: Math.round(score * 100) / 100 });
    }
  }
  return pairs.sort((x, y) => y.similarity - x.similarity || x.a.localeCompare(y.a));
}

// A person keeps one memory and ends the others that say the same. Nothing is deleted: the ended
// ones keep their history, and the audit log says which one they were merged into.
function mergeMemoriesUnlocked(dir, keep, drop, today = todayIso()) {
  const kept = parseMemory(readMemory(dir, keep).text);
  if (!isCurrent(kept.meta, today)) throw new StoreError(`"${keep}" is not current; keep a current memory.`);
  const ended = [];
  for (const id of drop) {
    if (id === keep) throw new StoreError("a memory cannot be merged into itself.");
    const { meta, body } = parseMemory(readMemory(dir, id).text);
    if (!isCurrent(meta, today)) throw new StoreError(`"${id}" is not current, so there is nothing to merge.`);
    ended.push({ id, meta, body });
  }
  autoSnapshot(dir);
  for (const { id, meta, body } of ended) {
    writeAtomic(filePath(dir, id), sealAt(dir, filePath(dir, id), renderMemory({ ...meta, valid_to: today }, body)));
    appendAudit(dir, { action: "merged", id, target: keep, reason: `same as ${keep}` });
  }
  return { keep, ended: ended.map((e) => e.id) };
}

// Short fingerprint of a memory's text, kept in the audit log, so a later change to a file by hand
// can be spotted ("stashpad doctor") without storing anything extra in the memory itself.
export function contentHash(body) {
  return createHash("sha256").update(body.trim()).digest("hex").slice(0, 16);
}

// A person says a memory is still true. Only last_confirmed_at changes.
function confirmMemoryUnlocked(dir, id, today = todayIso()) {
  const { text } = readMemory(dir, id);
  const { meta, body } = parseMemory(text);
  if (!isCurrent(meta, today)) {
    throw new StoreError(`"${id}" is not current, so it cannot be confirmed. Save a new memory instead.`);
  }
  if (meta.last_confirmed_at === today) {
    // The file already says today, but the audit line still records that a person confirmed it
    // now: it settles a stale or wrong mark given since (verify.mjs).
    appendAudit(dir, { action: "confirmed", id, hash: contentHash(body) });
    return { id, changed: false };
  }
  autoSnapshot(dir);
  writeAtomic(filePath(dir, id), sealAt(dir, filePath(dir, id), renderMemory({ ...meta, last_confirmed_at: today }, body)));
  appendAudit(dir, { action: "confirmed", id, hash: contentHash(body) });
  return { id, changed: true };
}

// Memories from agents, tools or the web that nobody confirmed for a long time. Never changed here;
// a person decides with confirm or forget.
export function staleMemories(dir, { days = 180, today = todayIso() } = {}) {
  const cutoff = new Date(`${today}T00:00:00Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - days);
  const limit = cutoff.toISOString().slice(0, 10);
  return readAll(dir)
    .entries.filter((e) => e.meta.source_type !== "user" && isCurrent(e.meta, today) && e.meta.last_confirmed_at < limit)
    .map((e) => ({ id: e.id, last_confirmed_at: e.meta.last_confirmed_at }))
    .sort((a, b) => a.last_confirmed_at.localeCompare(b.last_confirmed_at));
}

// Every valid memory with its full text, for export. Files that break the format go to skipped.
export function readEntries(dir) {
  const { entries, skipped } = readAll(dir);
  return { entries, skipped };
}

// One waiting write in full, for the review page. Ending requests show their target and reason.
export function readPending(dir, id) {
  const path = pendingPath(dir, id);
  if (path.endsWith(".json")) {
    const request = readForgetRequest(dir, path);
    return {
      id,
      kind: "forget",
      source_type: request.source_type,
      source_ref: request.source_ref,
      valid_from: null,
      supersedes: null,
      target: request.target,
      text: `End request for "${request.target}". Reason: ${request.reason}`,
      conflicts: [],
      flagged: findInstructionLikeText(request.reason),
    };
  }
  assertSafeFile(path);
  const text = readMemoryData(dir, path);
  const { meta, errors } = validateMemory(text, id);
  if (errors.length > 0) throw new StoreError(`"${id}" has a problem: ${errors[0]}`);
  const { body } = parseMemory(text);
  return {
    id,
    kind: meta.kind,
    source_type: meta.source_type,
    source_ref: meta.source_ref,
    valid_from: meta.valid_from,
    supersedes: meta.supersedes,
    text: body,
    conflicts: findConflicts(conflictCandidates(readAll(dir).entries), meta, body),
    flagged: findInstructionLikeText(body),
  };
}

function conflictCandidates(entries, today = todayIso()) {
  return entries.filter((entry) => isCurrent(entry.meta, today)).map((entry) => ({ entry, terms: keyTerms(entry.body) }));
}

// Current memories of the same kind that share at least two meaningful words with this one.
// Each is marked with whether accepting this memory would end it (same rule as the Graphiti port).
// `current` comes from conflictCandidates: the store is read once, and each memory's words are
// worked out once, however many waiting writes are compared with it.
function findConflicts(current, meta, body) {
  const mine = new Set(keyTerms(body));
  const candidates = current
    .filter(({ entry, terms }) => entry.id !== meta.id && entry.meta.kind === meta.kind && terms.filter((term) => mine.has(term)).length >= 2)
    .map(({ entry }) => entry);
  if (candidates.length === 0) return [];

  const copies = candidates.map((entry) => ({
    id: entry.id,
    valid_from: entry.meta.valid_from,
    valid_to: entry.meta.valid_to,
  }));
  const ended = new Set(
    applyTemporalInvalidation({ id: meta.id, valid_from: meta.valid_from, valid_to: null }, copies).map((c) => c.id),
  );
  return candidates.map((entry) => ({ id: entry.id, would_end: ended.has(entry.id) }));
}

// Waiting writes, newest name order. Files that break the format go to skipped.
export function listPending(dir) {
  const rows = [];
  const skipped = [];
  const folder = join(dir, PENDING);
  if (!existsSync(folder)) return { rows, skipped };
  const access = storeAccess(dir);
  // The store is read once, and only when there is a waiting memory to compare it with.
  let current = null;

  for (const name of readdirSync(folder).filter((n) => n.endsWith(".md")).sort()) {
    const id = name.slice(0, -".md".length);
    if (isSymlink(join(folder, name))) {
      skipped.push({ file: name, reason: "symbolic link: not read" });
      continue;
    }
    let text;
    try {
      text = readMemoryData(dir, join(folder, name), access);
    } catch (error) {
      skipped.push({ file: name, reason: unreadableReason(error) });
      continue;
    }
    const { meta, errors } = validateMemory(text, id);
    if (errors.length > 0) {
      skipped.push({ file: name, reason: errors[0] });
      continue;
    }
    const body = parseMemory(text).body;
    rows.push({
      id,
      kind: meta.kind,
      source_type: meta.source_type,
      source_ref: meta.source_ref,
      supersedes: meta.supersedes,
      summary: body.split("\n")[0],
      flagged: findInstructionLikeText(body),
      conflicts: findConflicts((current ??= conflictCandidates(readAll(dir).entries)), meta, body),
    });
  }
  for (const name of readdirSync(folder).filter((n) => n.startsWith("forget-") && n.endsWith(".json")).sort()) {
    try {
      if (isSymlink(join(folder, name))) throw new StoreError("symbolic link: not read");
      const request = readForgetRequest(dir, join(folder, name), access);
      rows.push({
        id: name.slice(0, -".json".length),
        kind: "forget",
        source_type: request.source_type,
        source_ref: request.source_ref,
        supersedes: null,
        summary: `end "${request.target}": ${request.reason}`,
        flagged: findInstructionLikeText(request.reason),
        conflicts: [],
      });
    } catch (error) {
      skipped.push({ file: name, reason: error instanceof StoreError ? error.message : "cannot read this ending request" });
    }
  }
  return { rows, skipped };
}

// Accepts a waiting write (or ending request). If the store check fails, it stays in pending/.
function acceptPendingUnlocked(dir, id) {
  const path = pendingPath(dir, id);
  prepareForWrite(dir);
  if (path.endsWith(".json")) {
    applyForget(dir, id, path);
    return path;
  }
  assertSafeFile(path);
  const text = readMemoryData(dir, path);
  const { meta, errors } = validateMemory(text, id);
  if (errors.length > 0) {
    throw new StoreError(`"${id}" cannot be accepted, fix it first:\n- ${errors.join("\n- ")}`);
  }
  // The date a person confirmed it is the day of acceptance, not the day the agent proposed it.
  const written = commitMemory(dir, { ...meta, last_confirmed_at: todayIso() }, parseMemory(text).body);
  rmSync(path);
  appendAudit(dir, { action: "accepted", id, source_type: meta.source_type, source_ref: meta.source_ref });
  // Files the agent named are read now, when a person accepted the memory, not when it was proposed.
  settleRequested(dir, id, true);
  return written;
}

// In an encrypted store a sealed file is bound to its place, so it is opened and sealed again for
// rejected/. A file that cannot be opened (damaged, or not written by Stashpad) is moved as it is:
// rejecting is how a person gets it out of the queue.
function moveToRejected(dir, from, to) {
  assertSafeFile(from);
  const key = keyFor(dir);
  if (key !== null) {
    let text = null;
    try {
      text = readMemoryData(dir, from);
    } catch {
      text = null;
    }
    if (text !== null) {
      writeAtomic(to, sealAt(dir, to, text, key));
      rmSync(from);
      return;
    }
  }
  moveFile(from, to);
}

// Moves a waiting write to rejected/. It never reaches the store, and the reason is logged.
function rejectPendingUnlocked(dir, id, reason = null) {
  const from = pendingPath(dir, id);
  if (reason !== null) capText(reason, MAX_REASON_CHARS, "not rejected: the reason", (message) => new StoreError(message));
  if (reason !== null && findSecrets(reason).length > 0) {
    throw new StoreError("not rejected: the reason looks like a secret. Remove it and try again.");
  }
  prepareForWrite(dir);
  const folder = join(dir, REJECTED);
  mkdirSync(folder, { recursive: true });
  const to = uniquePath(folder, basename(from));
  moveToRejected(dir, from, to);
  if (!id.startsWith("forget-")) settleRequested(dir, id, false);
  appendAudit(dir, { action: "rejected", id, reason });
  return to;
}

// The full chain of memories a memory belongs to, oldest first.
export function historyOf(dir, id) {
  const load = (memId) => parseMemory(readMemory(dir, memId).text).meta;
  const start = load(id);

  const before = [];
  const seen = new Set([id]);
  let cursor = start;
  let brokenLink = null;
  while (cursor.supersedes !== null && !seen.has(cursor.supersedes)) {
    seen.add(cursor.supersedes);
    try {
      cursor = load(cursor.supersedes);
    } catch {
      brokenLink = cursor.supersedes;
      break;
    }
    before.unshift(cursor);
  }

  const after = [];
  cursor = start;
  while (cursor.superseded_by !== null && !seen.has(cursor.superseded_by)) {
    seen.add(cursor.superseded_by);
    try {
      cursor = load(cursor.superseded_by);
    } catch {
      brokenLink = cursor.superseded_by;
      break;
    }
    after.push(cursor);
  }

  const chain = [...before, start, ...after].map((meta) => ({
    id: meta.id,
    valid_from: meta.valid_from,
    valid_to: meta.valid_to,
    source_ref: meta.source_ref,
    trust: meta.trust,
    current: isCurrent(meta),
    requested: meta.id === id,
  }));
  return { chain, brokenLink };
}

export function readMemory(dir, id) {
  if (!hasValidIdShape(id)) {
    throw new StoreError(invalidIdMessage(id));
  }
  const path = filePath(dir, id);
  if (!existsSync(path)) {
    throw new StoreError(
      isValidId(id)
        ? `no memory named "${id}" in ${dir}. Run "stashpad list --all" to see what exists.`
        : invalidIdMessage(id),
    );
  }
  assertSafeFile(path);
  return { path, text: readMemoryData(dir, path) };
}

// Why one file could not be read, for the skipped list. Anything that is not a message for a
// person (a file system error) keeps its code.
function unreadableReason(error) {
  return error instanceof StoreError ? error.message : `cannot be read (${error?.code ?? "unexpected error"})`;
}

// One memory file: { entry } when it is valid, else { reason }. An entry can be shared between calls,
// so it is frozen: a change to a memory goes through its file.
function readOne(dir, name, access) {
  const id = name.slice(0, -".md".length);
  let text;
  try {
    text = readMemoryData(dir, join(dir, name), access);
  } catch (error) {
    return { reason: unreadableReason(error) };
  }
  const { meta, body, errors } = validateMemory(text, id);
  if (errors.length > 0) return { reason: errors[0] };
  return { entry: Object.freeze({ id, meta: Object.freeze(meta), body }) };
}

// Reads every valid memory in the store folder. Files that break the format go to skipped.
function readAll(dir, env = process.env) {
  const entries = [];
  const skipped = [];
  if (!existsSync(dir)) return { entries, skipped };

  // The passphrase is checked once, here: missing or wrong stops the whole read. After that a file
  // that cannot be opened is one damaged file, and the rest of the store stays usable.
  const access = storeAccess(dir, env);
  const names = readdirSync(dir).filter((name) => name.endsWith(".md")).sort();
  // Files this process read before and that did not change are not read again (readcache.mjs).
  const pass = access.key === null ? readPass(resolve(dir)) : null;
  for (const name of names) {
    const path = join(dir, name);
    const info = statOf(path);
    if (info?.isSymbolicLink()) {
      skipped.push({ file: name, reason: "symbolic link: not read" });
      continue;
    }
    const read = () => readOne(dir, name, access);
    const { entry, reason } = pass !== null && info !== null ? pass.get(name, info, read) : read();
    if (entry) entries.push(entry);
    else skipped.push({ file: name, reason });
  }
  return { entries, skipped, state: pass?.done() ?? null };
}

function summarize(entry) {
  return {
    id: entry.id,
    kind: entry.meta.kind,
    created_at: entry.meta.created_at,
    valid_from: entry.meta.valid_from,
    valid_to: entry.meta.valid_to,
    trust: entry.meta.trust,
    summary: entry.body.split("\n")[0],
  };
}

// Current memories only, unless includeEnded is true.
export function listMemories(dir, options = {}) {
  const { entries, skipped } = readAll(dir, options.env);
  const rows = filterEntries(entries, options).map(summarize);
  return { rows, skipped };
}

// Filters shared by list and search. Every filter is optional; together they must all hold (AND).
//   kinds: ["decision", ...]   sourceTypes: ["user", ...]
//   asOf: "YYYY-MM-DD"  what was valid on that day (ended memories included when they were valid then)
//   since / until: "YYYY-MM-DD" on valid_from
//   where: (entry) => true or false, for callers in this program
function filterEntries(entries, { includeEnded = false, today = todayIso(), kinds = null, sourceTypes = null, asOf = null, since = null, until = null, where = null } = {}) {
  for (const [name, value] of [["as-of", asOf], ["since", since], ["until", until]]) {
    if (value !== null && value !== undefined && !isValidDay(value)) {
      throw new StoreError(`--${name} must be a date like 2026-10-01, not "${value}".`);
    }
  }
  if (since && until && since > until) {
    throw new StoreError(`--since ${since} is later than --until ${until}.`);
  }
  if (kinds) {
    const bad = kinds.filter((k) => !KINDS.includes(k));
    if (bad.length > 0) throw new StoreError(`unknown kind "${bad[0]}". Use one of: ${KINDS.join(", ")}.`);
  }
  if (sourceTypes) {
    const bad = sourceTypes.filter((t) => !(t in TRUST_BY_SOURCE));
    if (bad.length > 0) throw new StoreError(`unknown source type "${bad[0]}". Use one of: ${Object.keys(TRUST_BY_SOURCE).join(", ")}.`);
  }
  const day = asOf ?? today;
  return entries.filter(
    (entry) =>
      (includeEnded || isCurrent(entry.meta, day)) &&
      (!kinds || kinds.includes(entry.meta.kind)) &&
      (!sourceTypes || sourceTypes.includes(entry.meta.source_type)) &&
      (!since || entry.meta.valid_from >= since) &&
      (!until || entry.meta.valid_from <= until) &&
      (!where || where(entry)),
  );
}

// Ranks memories against the query. total is how many memories were searched.
export function searchMemories(dir, query, options = {}) {
  const { limit = 10, explain = false } = options;
  const { searched, ranked, skipped } = searchEntries(dir, query, options);
  const byId = new Map(searched.map((entry) => [entry.id, entry]));
  const results = ranked.slice(0, limit).map((hit) => ({
    ...summarize(byId.get(hit.id)),
    score: Math.round(hit.score * 100) / 100,
    ...(explain ? { matched: hit.matched, source_type: byId.get(hit.id).meta.source_type } : {}),
  }));
  return { total: searched.length, results, skipped };
}

// Public write functions: each runs while holding the store lock.
export const saveMemory = (dir, input, today) => withStoreLock(dir, () => (keyFor(dir), saveMemoryUnlocked(dir, input, today)));
export const saveMany = (dir, inputs, today) => withStoreLock(dir, () => (keyFor(dir), saveManyUnlocked(dir, inputs, today)));
// The search before it is cut and summarized: the memories searched, what BM25 read of each and the
// whole ranking. rank.mjs builds snippets, the use prior and the fuzzy fallback on it.
const docOf = (entry) => ({
  id: entry.id,
  text: `${entry.id.replace(/-/g, " ")} ${entry.body}`,
  source: entry, // the split words are kept per entry, for as long as the entry itself is kept
});

// The words the stores use, kept until a file in one of them changes.
const vocabularies = new WeakMap();
function vocabulary(entries, state, wideState) {
  const keep = state !== null && wideState !== null; // null: an encrypted store, of which nothing is kept
  const known = keep ? vocabularies.get(state) : undefined;
  if (known !== undefined && known.wideState === wideState) return known.words;
  const words = vocabularyOf(entries.map((entry) => docTerms(docOf(entry))));
  if (keep) vocabularies.set(state, { words, wideState });
  return words;
}

// The memories of the global store that go next to those of a project (options.globalDir): all but the
// ones whose id the project uses itself. A global store that cannot be read, because it is encrypted
// and there is no passphrase, never fails a search in the project; it is named in skipped.
function readWide(globalDir, entries) {
  if (!globalDir) return { entries: [], skipped: [], state: undefined };
  try {
    const own = new Set(entries.map((entry) => entry.id));
    const { entries: all, skipped, state } = readAll(globalDir);
    return { entries: all.filter((entry) => !own.has(entry.id)), skipped, state };
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    return { entries: [], skipped: [{ file: "global store", reason: error.message }], state: undefined };
  }
}

// With globalDir both stores are ranked as one list: a score depends on how rare a word is in the
// memories it is worked out over, so two lists ranked apart cannot be put together. globalIds says
// which of the memories searched come from the global store; entries are those of the project alone.
export function searchEntries(dir, query, options = {}) {
  const { entries, skipped, state } = readAll(dir);
  const wide = readWide(options.globalDir, entries);
  const all = wide.entries.length > 0 ? [...entries, ...wide.entries] : entries;
  const searched = filterEntries(all, options);
  const docs = searched.map(docOf);
  const synonyms = options.globalDir ? synonymMapFor(dir, options.globalDir) : synonymMapFor(dir);
  const translations = translationMap();
  const expand = expander(() => vocabulary(all, state, wide.state), translations);
  return {
    searched, docs, synonyms, skipped: [...skipped, ...wide.skipped], entries,
    globalIds: new Set(wide.entries.map((entry) => entry.id)),
    ranked: bm25Rank(docs, query, { synonyms, translations, expand }),
  };
}

export const summarizeEntry = summarize;

export const queueForget = (dir, ...args) => withStoreLock(dir, () => (keyFor(dir), queueForgetUnlocked(dir, ...args)));
export const acceptPending = (dir, ...args) => withStoreLock(dir, () => (keyFor(dir), acceptPendingUnlocked(dir, ...args)));
export const confirmMemory = (dir, ...args) => withStoreLock(dir, () => (keyFor(dir), confirmMemoryUnlocked(dir, ...args)));
export const rejectPending = (dir, ...args) => withStoreLock(dir, () => (keyFor(dir), rejectPendingUnlocked(dir, ...args)));
export const mergeMemories = (dir, ...args) => withStoreLock(dir, () => (keyFor(dir), mergeMemoriesUnlocked(dir, ...args)));
