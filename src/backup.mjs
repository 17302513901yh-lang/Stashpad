// A lossless backup of a store's memories, and its way back.
//   export --format full      one JSON file: every memory (current and ended) with all eleven
//                             frontmatter fields and its text, so replacement chains are whole, plus the
//                             pins, file anchors, links and synonym groups.
//   import <file> --restore   a person puts that file back, as it is: no review queue, the dates,
//                             chains, pins, anchors and links stay what they were. Without --yes it only
//                             says what it would do.
// Restore is for a person at the command line only; no agent tool reaches it. It writes into an empty
// store, or into one where every id it shares with the file holds the very same memory; one id with
// two different memories stops the whole restore before anything is written. Every memory is checked
// like a new one (format, secrets, invisible characters). A snapshot is taken first when the store
// already holds memories. Not in the file: waiting and rejected writes, handoffs, the audit log,
// feedback and raw source copies; "stashpad snapshot" or a copy of the folder keeps those.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MAX_ANCHORS, cleanPath, readAnchorsFile, setAnchors } from "./anchors.mjs";
import { auditAuthor } from "./author.mjs";
import { StoreError } from "./errors.mjs";
import { readLinks, replaceLinks } from "./links.mjs";
import { withStoreLock } from "./lock.mjs";
import { REQUIRED_KEYS, hasValidIdShape, validateDocuments, validateMemory } from "./memory-format.mjs";
import { MAX_PINS, pinMemory, readPins } from "./pins.mjs";
import { hasPrivate } from "./private.mjs";
import { createSnapshot, prepareForWrite } from "./safety.mjs";
import { MAX_TEXT_CHARS, findHiddenCharacters, findSecrets } from "./security.mjs";
import { appendLine, writeNew } from "./fsx.mjs";
import { contentHash, isCurrent, readEntries, renderMemory, todayIso } from "./store.mjs";
import { loadStoreSynonyms } from "./synonyms.mjs";
import { keyFor, sealAt, sealLine } from "./vault.mjs";
import { STORE_FORMAT, VERSION } from "./version.mjs";

export const BACKUP_VERSION = 1;
export const MAX_BACKUP_BYTES = 200 * 1024 * 1024;
const LISTED = 20;

// The whole store as one JSON document. Ended memories are always included: a backup without them
// would cut the replacement chains.
export function exportFull(dir, { now = new Date() } = {}) {
  const { entries, skipped } = readEntries(dir);
  const memories = entries.map(({ meta, body }) => ({ ...Object.fromEntries(REQUIRED_KEYS.map((key) => [key, meta[key] ?? null])), text: body }));
  let anchors = { anchors: {}, sizes: {} };
  try {
    const file = readAnchorsFile(dir);
    anchors = { anchors: file.anchors, sizes: file.sizes };
  } catch {
    // an unreadable anchors.json is reported by doctor; the backup goes on without it
  }
  let pins = [];
  try {
    pins = readPins(dir);
  } catch {
    pins = [];
  }
  const backup = {
    stashpad_backup: BACKUP_VERSION,
    written_by: `stashpad ${VERSION}`,
    store_format: STORE_FORMAT,
    exported_at: now.toISOString(),
    counts: { memories: memories.length, current: entries.filter((e) => isCurrent(e.meta)).length, pins: pins.length, anchored: Object.keys(anchors.anchors).length },
    memories,
    pins,
    anchors,
    links: readLinks(dir),
    synonyms: loadStoreSynonyms(dir).groups,
    not_included: ["pending", "rejected", "handoffs", "audit.jsonl", "feedback.jsonl", "misses.jsonl", "sources"],
  };
  backup.counts.links = backup.links.length;
  return { text: `${JSON.stringify(backup, null, 2)}\n`, count: memories.length, skipped };
}

function parseBackup(content) {
  let data;
  try {
    data = JSON.parse(content.startsWith("﻿") ? content.slice(1) : content);
  } catch {
    throw new StoreError('this is not a Stashpad backup: the file is not valid JSON. Make one with "stashpad export --format full --out <file>".');
  }
  if (!data || typeof data !== "object" || Array.isArray(data) || !Number.isInteger(data.stashpad_backup)) {
    throw new StoreError('this is not a Stashpad backup (no "stashpad_backup" field). A JSON Lines export goes through "stashpad import <file>" and waits for review.');
  }
  if (data.stashpad_backup > BACKUP_VERSION) {
    throw new StoreError(`this backup has version ${data.stashpad_backup}; this Stashpad (${VERSION}) reads version ${BACKUP_VERSION}. Update Stashpad first.`);
  }
  if (!Array.isArray(data.memories)) throw new StoreError('this backup has no "memories" list.');
  return data;
}

const text = (value) => (typeof value === "string" ? value : "");

// What a restore would do, worked out without writing. `ok` is false when it must not run.
export function planRestore(dir, content, { today = todayIso() } = {}) {
  const data = parseBackup(content);
  const problems = [];
  const incoming = new Map();
  for (const [index, item] of data.memories.entries()) {
    const id = item && typeof item === "object" ? item.id : undefined;
    const where = hasValidIdShape(id) ? id : `memory ${index + 1}`;
    if (!hasValidIdShape(id)) {
      problems.push(`${where}: the id is missing or not lowercase letters, digits and hyphens`);
      continue;
    }
    if (incoming.has(id)) {
      problems.push(`${id}: listed twice in the backup`);
      continue;
    }
    const body = text(item.text).trim();
    const meta = Object.fromEntries(REQUIRED_KEYS.map((key) => [key, item[key] === undefined ? null : item[key]]));
    if (REQUIRED_KEYS.some((key) => meta[key] !== null && typeof meta[key] !== "string") || /[\r\n]/.test(REQUIRED_KEYS.map((key) => meta[key] ?? "").join(""))) {
      problems.push(`${id}: a field is not one line of text`);
      continue;
    }
    for (const key of REQUIRED_KEYS) if (typeof meta[key] === "string") meta[key] = meta[key].trim();
    const rendered = renderMemory(meta, body);
    const { errors } = validateMemory(rendered, id);
    if (errors.length > 0) {
      problems.push(`${id}: ${errors[0]}`);
      continue;
    }
    if (body.length > MAX_TEXT_CHARS) problems.push(`${id}: the text is ${body.length} characters; the limit is ${MAX_TEXT_CHARS}`);
    else if (findHiddenCharacters(`${body}\n${meta.source_ref}`).length > 0) problems.push(`${id}: the text holds invisible characters`);
    else if (findSecrets(`${body}\n${meta.source_ref}`).length > 0) problems.push(`${id}: the text looks like a secret`);
    else if (hasPrivate(body)) problems.push(`${id}: the text holds a <private> span`);
    incoming.set(id, { meta, body, rendered });
  }

  // What is in the store now. A file the store cannot read still owns its id.
  const present = new Map();
  if (existsSync(dir)) {
    const { entries, skipped } = readEntries(dir);
    for (const e of entries) present.set(e.id, { rendered: renderMemory(e.meta, e.body), valid: true });
    for (const s of skipped) present.set(s.file.replace(/\.md$/, ""), { rendered: null, valid: false });
  }
  const waiting = new Set();
  try {
    for (const name of readdirSync(join(dir, "pending"))) if (name.endsWith(".md")) waiting.add(name.slice(0, -3));
  } catch {
    // no review queue
  }

  const add = [];
  const same = [];
  const conflicts = [];
  for (const [id, item] of incoming) {
    const have = present.get(id);
    if (!have) {
      if (waiting.has(id)) conflicts.push({ id, reason: "a memory with this id waits in review" });
      else add.push(id);
    } else if (have.valid && have.rendered === item.rendered) same.push(id);
    else conflicts.push({ id, reason: have.valid ? "the store holds a different memory under this id" : "the store holds an unreadable file under this id" });
  }

  // Chains must resolve in the store as it would be afterwards.
  if (problems.length === 0 && conflicts.length === 0) {
    const files = [
      ...[...present.entries()].filter(([, v]) => v.valid).map(([id, v]) => ({ name: `${id}.md`, text: v.rendered })),
      ...add.map((id) => ({ name: `${id}.md`, text: incoming.get(id).rendered })),
    ];
    const mine = new Set(add.map((id) => `${id}.md`));
    for (const p of validateDocuments(files)) if (mine.has(p.file)) problems.push(`${p.file.slice(0, -3)}: ${p.message}`);
  }

  const after = new Set([...present.keys(), ...add]);
  const currentAfter = (id) => {
    const item = incoming.get(id);
    return after.has(id) && (item ? isCurrent(item.meta, today) : true);
  };
  let pinned = [];
  try {
    pinned = readPins(dir);
  } catch {
    pinned = [];
  }
  const wantedPins = (Array.isArray(data.pins) ? data.pins : []).filter((id) => hasValidIdShape(id) && !pinned.includes(id));
  const pinAdd = wantedPins.filter(currentAfter).slice(0, Math.max(0, MAX_PINS - pinned.length));
  const pinSkip = wantedPins.filter((id) => !pinAdd.includes(id));

  let anchored = {};
  let anchorsReadable = true;
  try {
    anchored = readAnchorsFile(dir).anchors;
  } catch {
    anchorsReadable = false;
  }
  const anchorAdd = {};
  for (const [id, files] of Object.entries(data.anchors?.anchors ?? {})) {
    if (!hasValidIdShape(id) || !after.has(id) || anchored[id] || !files || typeof files !== "object" || Array.isArray(files)) continue;
    const kept = Object.entries(files).filter(([path, hash]) => typeof hash === "string" && hash.length <= 200 && cleanPath(path) === path).slice(0, MAX_ANCHORS);
    if (kept.length > 0) anchorAdd[id] = Object.fromEntries(kept);
  }

  const haveLinks = readLinks(dir);
  const key = (l) => `${l.from}\u0000${l.to}\u0000${l.type}`;
  const linkKeys = new Set(haveLinks.map(key));
  const linkAdd = (Array.isArray(data.links) ? data.links : []).filter((l) => l && typeof l === "object" && hasValidIdShape(l.from) && hasValidIdShape(l.to) && typeof l.type === "string" && !linkKeys.has(key(l)));

  const groups = Array.isArray(data.synonyms) ? data.synonyms.filter((g) => Array.isArray(g) && g.length >= 2 && g.every((w) => typeof w === "string")) : [];
  const synonyms = groups.length === 0 ? "none" : existsSync(join(dir, "synonyms.json")) ? "kept (the store has its own synonyms.json)" : "add";

  return {
    backup: { version: data.stashpad_backup, exported_at: text(data.exported_at) || null, written_by: text(data.written_by) || null, memories: data.memories.length },
    memories: { add, same, conflicts },
    problems,
    pins: { add: pinAdd, skipped: pinSkip },
    anchors: { add: Object.keys(anchorAdd), readable: anchorsReadable },
    links: { add: linkAdd.length },
    synonyms,
    ok: problems.length === 0 && conflicts.length === 0,
    // not part of the printed plan: what apply needs
    _apply: { incoming, anchorAdd, linkAdd, haveLinks, groups },
  };
}

// The plan without its working data, for --json and the preview.
export function publicPlan(plan) {
  const { _apply, ...rest } = plan;
  return rest;
}

export function describePlan(plan, { applied = false } = {}) {
  const will = applied ? "" : "would ";
  const lines = [];
  const m = plan.memories;
  lines.push(`Backup from ${plan.backup.exported_at ?? "an unknown time"}${plan.backup.written_by ? ` (${plan.backup.written_by})` : ""}: ${plan.backup.memories} memories.`);
  lines.push(`  memories   ${will}add ${m.add.length}${m.same.length ? `, ${m.same.length} already here and the same` : ""}`);
  for (const c of m.conflicts.slice(0, LISTED)) lines.push(`  conflict   ${c.id}: ${c.reason}`);
  if (m.conflicts.length > LISTED) lines.push(`  conflict   … and ${m.conflicts.length - LISTED} more`);
  for (const p of plan.problems.slice(0, LISTED)) lines.push(`  problem    ${p}`);
  if (plan.problems.length > LISTED) lines.push(`  problem    … and ${plan.problems.length - LISTED} more`);
  lines.push(`  pins       ${will}add ${plan.pins.add.length}${plan.pins.skipped.length ? `, skip ${plan.pins.skipped.length} (not current, or over the limit of ${MAX_PINS})` : ""}`);
  lines.push(`  anchors    ${will}add file anchors for ${plan.anchors.add.length} memory/memories${plan.anchors.readable ? "" : " (the store's anchors.json cannot be read, so none are added)"}`);
  lines.push(`  links      ${will}add ${plan.links.add}`);
  lines.push(`  synonyms   ${plan.synonyms === "add" ? `${will}add the backup's groups` : plan.synonyms}`);
  return lines;
}

function audit(dir, entry) {
  appendLine(join(dir, "audit.jsonl"), sealLine(dir, JSON.stringify({ at: new Date().toISOString(), ...auditAuthor(dir), ...entry })));
}

// Puts a backup into the store. Throws, having written nothing, when the plan is not ok.
export function applyRestore(dir, content, { file = "backup", today = todayIso() } = {}) {
  mkdirSync(dir, { recursive: true });
  return withStoreLock(dir, () => {
    keyFor(dir);
    const plan = planRestore(dir, content, { today });
    if (!plan.ok) {
      const first = plan.memories.conflicts[0] ? `${plan.memories.conflicts[0].id}: ${plan.memories.conflicts[0].reason}` : plan.problems[0];
      throw new StoreError(`not restored, nothing was written: ${plan.memories.conflicts.length} conflict(s) and ${plan.problems.length} problem(s), for example ${first}. Run it without --yes for the full list.`);
    }
    prepareForWrite(dir);
    const { incoming, anchorAdd, linkAdd, haveLinks, groups } = plan._apply;
    let snapshot = null;
    if (readdirSync(dir).some((name) => name.endsWith(".md"))) snapshot = createSnapshot(dir, "before-import-restore").name;

    for (const id of plan.memories.add) {
      const item = incoming.get(id);
      const path = join(dir, `${id}.md`);
      writeNew(path, sealAt(dir, path, item.rendered));
      audit(dir, { action: "saved", id, hash: contentHash(item.body), source_type: item.meta.source_type, source_ref: item.meta.source_ref, supersedes: item.meta.supersedes, reason: "import --restore" });
    }
    const pinned = [];
    for (const id of plan.pins.add) {
      try {
        pinMemory(dir, id);
        pinned.push(id);
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
      }
    }
    let anchored = 0;
    if (plan.anchors.readable) {
      for (const [id, hashes] of Object.entries(anchorAdd)) {
        setAnchors(dir, id, hashes);
        anchored += 1;
      }
    }
    if (linkAdd.length > 0) replaceLinks(dir, [...haveLinks, ...linkAdd]);
    if (plan.synonyms === "add") writeFileSync(join(dir, "synonyms.json"), `${JSON.stringify({ groups }, null, 2)}\n`, { flag: "wx" });
    audit(dir, { action: "import-restore", id: "store", reason: `${plan.memories.add.length} memories from ${String(file).slice(0, 120)}${snapshot ? `; snapshot ${snapshot}` : ""}` });
    return { ...publicPlan(plan), pins: { add: pinned, skipped: [...plan.pins.skipped, ...plan.pins.add.filter((id) => !pinned.includes(id))] }, anchors: { ...plan.anchors, added: anchored }, snapshot };
  });
}

// Reads a backup file a person named, with a size limit.
export function readBackupFile(file) {
  let content;
  try {
    content = readFileSync(file);
  } catch (error) {
    if (error.code === "ENOENT") throw new StoreError(`backup file not found: ${file}`);
    throw error;
  }
  if (content.length > MAX_BACKUP_BYTES) throw new StoreError(`the backup is larger than ${MAX_BACKUP_BYTES / (1024 * 1024)} MB.`);
  return content.toString("utf8");
}

