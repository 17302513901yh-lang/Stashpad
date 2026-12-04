// What a restore would change, worked out without writing anything: no snapshot, no store lock and no
// audit line. Memories are compared by id and by their opened content, never by bytes: in an encrypted
// store every file is sealed with a fresh random IV, so the same memory differs byte for byte between
// the store and a snapshot. Snapshot files are opened with the live store's key (a snapshot taken before
// "stashpad encrypt" keeps a marker copy without encryption settings, so it cannot be opened as a store).
// This module imports safety.mjs, never the other way round, because store.mjs imports safety.mjs.
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { StoreError } from "./errors.mjs";
import { parseMemory, validateMemory } from "./memory-format.mjs";
import { checkSnapshotName } from "./safety.mjs";
import { defuse } from "./security.mjs";
import { isCurrent, todayIso } from "./store.mjs";
import { readData } from "./vault.mjs";

const isFile = (path) => existsSync(path) && lstatSync(path).isFile();

// The opened content of one file, or a marker when it cannot be opened (damaged, or sealed for another
// place). One damaged file must not stop the preview: putting a snapshot back is how it gets repaired.
function readOrMark(dir, path) {
  try {
    return readData(dir, path);
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    return `<unreadable: ${error.message}>`;
  }
}

function filesIn(folder, keep) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder).filter((name) => keep(name) && isFile(join(folder, name))).sort();
}

// id -> { valid, validFrom, validTo, confirmed, other, text } for every memory file at the top of a folder.
// "other" is the rest of the frontmatter (kind, source and so on), normalised so that formatting alone is
// not a difference. A file that fails the same check the store applies when it reads (a missing required
// key counts) is not valid: the store skips it, so it is not searchable, and a missing valid_to is not the
// same as a valid null one.
function readMemories(dir, folder) {
  const memories = new Map();
  for (const name of filesIn(folder, (n) => n.endsWith(".md"))) {
    const text = readOrMark(dir, join(folder, name));
    const id = name.slice(0, -3);
    const { errors } = validateMemory(text, id);
    const { meta, body } = parseMemory(text);
    memories.set(
      id,
      errors.length
        ? { valid: false, validFrom: null, validTo: null, confirmed: null, other: "", text: text.replace(/\r\n/g, "\n").trim() }
        : { valid: true, meta, validFrom: meta.valid_from, validTo: meta.valid_to, confirmed: meta.last_confirmed_at ?? null, other: otherMeta(meta), text: body },
    );
  }
  return memories;
}

function otherMeta(meta) {
  const rest = Object.entries(meta).filter(([key]) => key !== "valid_to" && key !== "last_confirmed_at");
  return JSON.stringify(rest.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

// name -> opened content for every regular file at the top of a folder (waiting writes, handoffs).
function readRecords(dir, folder) {
  return new Map(filesIn(folder, () => true).map((name) => [name, readOrMark(dir, join(folder, name))]));
}

// Counts, plus the names that a restore would add, drop or rewrite (so equal counts cannot hide a swap).
function compareRecords(dir, now, after) {
  const a = readRecords(dir, now);
  const b = readRecords(dir, after);
  const changed = [...new Set([...a.keys(), ...b.keys()])].filter((name) => a.get(name) !== b.get(name)).sort();
  return { now: a.size, after: b.size, changed };
}

// Files at the top of the store that a restore also puts back, besides memories and pins (file anchors,
// synonyms, feedback). Compared by opened content, like waiting writes. A file that is missing on one side
// counts as different from one that is there.
const SIDECARS = ["anchors.json", "synonyms.json", "feedback.jsonl", "links.json"];

function readSidecar(dir, folder, name) {
  const path = join(folder, name);
  return isFile(path) ? readOrMark(dir, path) : null;
}

function readPinned(dir, folder) {
  const path = join(folder, "pins.json");
  if (!isFile(path)) return [];
  try {
    const data = JSON.parse(readData(dir, path));
    return Array.isArray(data.pinned) ? data.pinned.filter((id) => typeof id === "string") : [];
  } catch (error) {
    if (error instanceof StoreError) throw error;
    return [];
  }
}

const sameList = (a, b) => a.length === b.length && a.every((id, i) => id === b[i]);

// Throws the same errors as a real restore for a bad or unknown name.
export function previewRestore(dir, name, today = todayIso()) {
  const source = checkSnapshotName(dir, name);
  const now = readMemories(dir, dir);
  const after = readMemories(dir, source);

  const bringBack = [];
  const remove = [];
  const end = [];
  const changeText = [];
  const confirmation = [];
  const otherChange = [];
  const readable = [];
  for (const id of [...after.keys()].sort()) {
    const was = now.get(id);
    const will = after.get(id);
    if (!was) {
      bringBack.push({ id, reason: "not in the store now" });
      continue;
    }
    if (was.valid !== will.valid) {
      readable.push({ id, reason: will.valid ? "damaged now; readable after" : "readable now; damaged after" });
    } else if (was.valid) {
      // What matters is whether the memory is in force today, not whether it has an end date: a future end
      // date is still current, and a start date in the future is not.
      const wasCurrent = isCurrent(was.meta, today);
      const willCurrent = isCurrent(will.meta, today);
      if (!wasCurrent && willCurrent) {
        bringBack.push({ id, reason: `${was.validTo !== null && was.validTo <= today ? `ended ${was.validTo}` : `starts ${was.validFrom}`}; current again` });
      } else if (wasCurrent && !willCurrent) {
        end.push({ id, validTo: will.validTo, validFrom: will.validFrom });
      } else if (was.validTo !== will.validTo) {
        otherChange.push(id);
      }
    }
    if (was.valid !== will.valid) continue; // said above; the two sides are not comparable field by field
    if (was.text !== will.text) changeText.push(id);
    if (was.confirmed !== will.confirmed) confirmation.push(id);
    if (was.other !== will.other && !otherChange.includes(id)) otherChange.push(id);
  }
  for (const id of [...now.keys()].sort()) if (!after.has(id)) remove.push(id);

  const waiting = compareRecords(dir, join(dir, "pending"), join(source, "pending"));
  const handoffCount = compareRecords(dir, join(dir, "handoffs"), join(source, "handoffs"));
  const pins = { now: readPinned(dir, dir), after: readPinned(dir, source) };
  const sidecars = SIDECARS.filter((file) => readSidecar(dir, dir, file) !== readSidecar(dir, source, file));

  return {
    name,
    bringBack,
    remove,
    end,
    changeText,
    confirmation,
    otherChange,
    readable,
    sidecars,
    waiting,
    handoffs: handoffCount,
    pins,
    nothingToChange:
      !bringBack.length && !remove.length && !end.length && !changeText.length && !confirmation.length && !otherChange.length &&
      !readable.length && !sidecars.length && !waiting.changed.length && !handoffCount.changed.length && sameList(pins.now, pins.after),
  };
}

// Ids and pins come from file names and file contents, so they are made safe before they are shown.
const safe = (value) => defuse(String(value)).replace(/\s+/g, " ");
const names = (list) => list.map(safe).join(", ");

function recordRow(record) {
  const same = record.now === record.after;
  return `${record.now} now, ${record.after} after${same ? `; different: ${names(record.changed)}` : ""}`;
}

export function describePreview(preview) {
  if (preview.nothingToChange) {
    return [`Restoring ${safe(preview.name)} would not change any memory, waiting write, handoff, pin or other store file.`];
  }
  const lines = [`Restoring ${safe(preview.name)} would:`];
  const row = (label, text) => lines.push(`  ${label.padEnd(12)} ${text}`);
  for (const item of preview.bringBack) row("bring back", `${safe(item.id)} (${safe(item.reason)})`);
  if (preview.remove.length) row("remove", `${names(preview.remove)} (saved after the snapshot; kept in the safety snapshot)`);
  for (const item of preview.readable ?? []) row("readability", `${safe(item.id)} (${safe(item.reason)})`);
  for (const item of preview.end) {
    row("end", `${safe(item.id)} (${item.validTo === null ? `starts ${safe(item.validFrom)}` : `ends ${safe(item.validTo)}`} in the snapshot)`);
  }
  if (preview.changeText.length) row("change text", names(preview.changeText));
  if (preview.confirmation.length) row("confirmed", `${names(preview.confirmation)} (last confirmed date changes)`);
  if (preview.otherChange.length) row("change info", `${names(preview.otherChange)} (kind, dates or source)`);
  if (preview.sidecars?.length) row("other files", `${names(preview.sidecars)} (file anchors, synonyms, feedback)`);
  if (preview.waiting.changed.length) row("waiting", recordRow(preview.waiting));
  if (preview.handoffs.changed.length) row("handoffs", recordRow(preview.handoffs));
  if (!sameList(preview.pins.now, preview.pins.after)) {
    row("pins", `${names(preview.pins.now) || "none"}  ->  ${names(preview.pins.after) || "none"}`);
  }
  return lines;
}
