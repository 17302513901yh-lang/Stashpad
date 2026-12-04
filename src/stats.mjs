// "stashpad stats": one digest of a store, built from what the other commands already know (list,
// review, lint, shown, pins, anchors, links, snapshots). Read-only; it writes nothing and logs nothing.
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { readAnchors } from "./anchors.mjs";
import { listHandoffs } from "./handoff.mjs";
import { allLinks } from "./links.mjs";
import { KINDS, SOURCE_TYPES } from "./memory-format.mjs";
import { readPins } from "./pins.mjs";
import { listSnapshots } from "./safety.mjs";
import { MAX_WAITING } from "./security.mjs";
import { lastShown } from "./shown.mjs";
import { isCurrent, readEntries, staleMemories, todayIso } from "./store.mjs";

const AGES = [["7 days", 7], ["30 days", 30], ["90 days", 90], ["1 year", 365]];
const TOP = 10;
const MAX_WALK = 20000;

function daysBetween(from, to) {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
}

// Bytes and file count under a folder; links are not followed, and the walk stops at MAX_WALK files.
function sizeOf(folder, skip = () => false) {
  let bytes = 0;
  let files = 0;
  const walk = (dir) => {
    let names;
    try {
      names = readdirSync(dir);
    } catch {
      return;
    }
    for (const name of names) {
      if (files >= MAX_WALK) return;
      const path = join(dir, name);
      let info;
      try {
        info = lstatSync(path);
      } catch {
        continue;
      }
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        if (!skip(path, name)) walk(path);
      } else if (info.isFile()) {
        bytes += info.size;
        files += 1;
      }
    }
  };
  if (existsSync(folder)) walk(folder);
  return { bytes, files, complete: files < MAX_WALK };
}

function countFiles(folder, keep) {
  try {
    return readdirSync(folder).filter(keep).length;
  } catch {
    return 0;
  }
}

const safely = (fn, fallback) => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

// The digest. `disk: false` leaves the sizes out (the agent tool does that: counts only, no paths).
export function storeStats(dir, { today = todayIso(), staleDays = 180, disk = true, now = new Date() } = {}) {
  const { entries, skipped } = readEntries(dir);
  const current = entries.filter((e) => isCurrent(e.meta, today));
  const tally = (list, keys, pick) => Object.fromEntries(keys.map((k) => [k, list.filter((e) => pick(e) === k).length]));

  const age = Object.fromEntries([...AGES.map(([label]) => [`within ${label}`, 0]), ["older", 0]]);
  for (const e of current) {
    const days = daysBetween(e.meta.created_at, today);
    const bucket = AGES.find(([, max]) => days <= max);
    age[bucket ? `within ${bucket[0]}` : "older"] += 1;
  }
  const dates = current.map((e) => e.meta.created_at).sort();

  const pendingDir = join(dir, "pending");
  const waitingMemories = countFiles(pendingDir, (n) => n.endsWith(".md"));
  const waitingEndings = countFiles(pendingDir, (n) => n.startsWith("forget-") && n.endsWith(".json"));

  const stale = safely(() => staleMemories(dir, { days: staleDays, today }), []);
  const shown = lastShown(dir);
  const currentIds = new Set(current.map((e) => e.id));
  const neverShown = shown.since === null ? [] : current.filter((e) => !shown.last[e.id]).map((e) => e.id);
  const topShown = Object.entries(shown.count)
    .filter(([id]) => currentIds.has(id))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, TOP)
    .map(([id, times]) => ({ id, times, last: shown.last[id] ?? null }));

  const pins = safely(() => readPins(dir), []);
  const anchors = readAnchors(dir);
  const links = safely(() => allLinks(dir, entries), []);
  const handoffs = safely(() => listHandoffs(dir, { now }).handoffs.length, 0);
  const snapshots = safely(() => listSnapshots(dir), []);

  const stats = {
    store: dir,
    exists: existsSync(dir),
    today,
    memories: {
      total: entries.length,
      current: current.length,
      ended: entries.length - current.length,
      unreadable: skipped.length,
      oldest: dates[0] ?? null,
      newest: dates.at(-1) ?? null,
    },
    by_kind: tally(current, KINDS, (e) => e.meta.kind),
    by_source: tally(current, SOURCE_TYPES, (e) => e.meta.source_type),
    by_age: age,
    review_queue: { waiting: waitingMemories + waitingEndings, memories: waitingMemories, endings: waitingEndings, limit: MAX_WAITING, rejected: countFiles(join(dir, "rejected"), () => true) },
    unconfirmed: { days: staleDays, count: stale.length, oldest: stale.slice(0, TOP) },
    shown: {
      log_since: shown.since,
      never_shown: neverShown.length,
      never_shown_ids: neverShown.slice(0, TOP),
      top: topShown,
    },
    pins: pins.length,
    anchored: Object.keys(anchors).length,
    links: { stored: links.filter((l) => l.stored).length, mentions: links.filter((l) => !l.stored).length },
    open_handoffs: handoffs,
    snapshots: snapshots.length,
  };
  if (disk) {
    let memoryBytes = 0;
    for (const e of entries) memoryBytes += safely(() => lstatSync(join(dir, `${e.id}.md`)).size, 0);
    const snaps = sizeOf(join(dir, ".snapshots"));
    const rest = sizeOf(dir, (_path, name) => name === ".snapshots");
    stats.disk = {
      memory_files_bytes: memoryBytes,
      store_bytes: rest.bytes,
      snapshots_bytes: snaps.bytes,
      files: rest.files + snaps.files,
      complete: rest.complete && snaps.complete,
    };
  }
  return stats;
}

function human(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const pairs = (object) => Object.entries(object).filter(([, n]) => n > 0).map(([k, n]) => `${k} ${n}`).join(", ") || "none";

// The digest as lines of text for a person.
export function describeStats(s) {
  const lines = [];
  if (!s.exists) return [`No store at ${s.store} yet. It is created on the first save.`];
  lines.push(`Store: ${s.store}`);
  lines.push(`Memories: ${s.memories.current} current, ${s.memories.ended} ended${s.memories.unreadable ? `, ${s.memories.unreadable} unreadable (stashpad doctor)` : ""}${s.memories.oldest ? `  (written ${s.memories.oldest} to ${s.memories.newest})` : ""}`);
  lines.push(`By kind: ${pairs(s.by_kind)}`);
  lines.push(`By source: ${pairs(s.by_source)}`);
  lines.push(`By age: ${pairs(s.by_age)}`);
  lines.push(`Review queue: ${s.review_queue.waiting} of ${s.review_queue.limit} waiting${s.review_queue.endings ? ` (${s.review_queue.endings} ending request(s))` : ""}, ${s.review_queue.rejected} rejected${s.review_queue.waiting ? "  ->  stashpad review" : ""}`);
  lines.push(`Not confirmed for ${s.unconfirmed.days}+ days: ${s.unconfirmed.count}${s.unconfirmed.count ? `  (oldest: ${s.unconfirmed.oldest.slice(0, 3).map((x) => x.id).join(", ")})  ->  stashpad lint` : ""}`);
  if (s.shown.log_since === null) lines.push("Shown to agents: nothing logged yet.");
  else {
    lines.push(`Never shown to an agent since ${s.shown.log_since}: ${s.shown.never_shown}${s.shown.never_shown ? `  (${s.shown.never_shown_ids.slice(0, 5).join(", ")}${s.shown.never_shown > 5 ? ", …" : ""})` : ""}`);
    lines.push(`Most recalled: ${s.shown.top.length ? s.shown.top.slice(0, 5).map((t) => `${t.id} ${t.times}x`).join(", ") : "none"}`);
  }
  lines.push(`Pins ${s.pins}, anchored to files ${s.anchored}, links ${s.links.stored} stored + ${s.links.mentions} in text, open handoffs ${s.open_handoffs}, snapshots ${s.snapshots}`);
  if (s.disk) lines.push(`On disk: memory files ${human(s.disk.memory_files_bytes)}, whole store ${human(s.disk.store_bytes)}, snapshots ${human(s.disk.snapshots_bytes)} (${s.disk.files}${s.disk.complete ? "" : "+"} files)`);
  return lines;
}
