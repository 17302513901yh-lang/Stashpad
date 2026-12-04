// What happened, in order: one list from the three records a store keeps of time:
//   audit.jsonl       every change (saved, queued, accepted, rejected, confirmed, forgotten, merged,
//                     handoff-create, handoff-claim, handoff-cancel, restored, migrated)
//   handoffs/         when a note was left, taken or ran out (with a short preview)
//   the memories      supersede chains (A was replaced by B on a day) and memories ended or written
//                     without an audit line (imported or hand-written files)
// Read-only, newest first, cut to a window (around a memory or a day, since, until, the last N days)
// and paged. Events name ids and carry at most a short one-line summary, never a whole memory.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { StoreError } from "./errors.mjs";
import { isValidDay } from "./memory-format.mjs";
import { readEntries } from "./store.mjs";
import { listHandoffs } from "./handoff.mjs";
import { openLine, readData } from "./vault.mjs";

export const DEFAULT_TIMELINE_LIMIT = 30;
export const MAX_TIMELINE_LIMIT = 100;
export const MAX_TIMELINE_DAYS = 3650;
export const DEFAULT_AROUND_DAYS = 3;
const DAY_MS = 86400000;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

const oneLine = (text, max = 120) => {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

// Audit lines, oldest first. A line that cannot be read is skipped: one bad line must not hide the rest.
function auditLines(dir) {
  const path = join(dir, "audit.jsonl");
  if (!existsSync(path)) return [];
  const out = [];
  for (const line of readData(dir, path).split("\n")) {
    if (line.trim() === "") continue;
    try {
      const entry = JSON.parse(openLine(dir, line));
      if (entry && typeof entry === "object" && typeof entry.at === "string" && STAMP.test(entry.at) && typeof entry.action === "string") out.push(entry);
    } catch (error) {
      if (error instanceof StoreError) throw error;
    }
  }
  return out;
}

const startOf = (day) => `${day}T00:00:00.000Z`;
const endOf = (day) => `${day}T23:59:59.999Z`;

// Every event of the store, unsorted. Each: { at, type, id, source, ...details }.
export function allEvents(dir, { now = new Date() } = {}) {
  const events = [];
  const audit = auditLines(dir);
  const entries = readEntries(dir).entries;
  const byId = new Map(entries.map((e) => [e.id, e]));
  let handoffs = [];
  try {
    handoffs = listHandoffs(dir, { all: true, now }).handoffs;
  } catch {
    handoffs = [];
  }
  const handoffById = new Map(handoffs.map((h) => [h.id, h]));

  const written = new Set();
  const closed = new Set();
  const handoffSeen = new Set();
  for (const a of audit) {
    const id = typeof a.id === "string" ? a.id : "";
    const event = { at: a.at, type: a.action, id, source: "audit" };
    if (typeof a.target === "string") event.target = a.target;
    if (typeof a.supersedes === "string") event.supersedes = a.supersedes;
    if (typeof a.source_type === "string") event.source_type = a.source_type;
    if (typeof a.reason === "string" && a.reason) event.reason = oneLine(a.reason);
    if (typeof a.by === "string") event.by = a.by;
    if (a.action.startsWith("handoff-")) {
      handoffSeen.add(`${a.action}:${id}`);
      const record = handoffById.get(id);
      if (record) {
        event.preview = record.preview;
        if (record.from) event.from = record.from;
      }
    } else if (byId.has(id)) {
      event.kind = byId.get(id).meta.kind;
      event.summary = oneLine(byId.get(id).body.split("\n")[0]);
    }
    if (a.action === "saved" || a.action === "accepted") written.add(id);
    if (a.action === "forgotten" || a.action === "merged") closed.add(typeof a.target === "string" && a.action === "forgotten" ? a.target : id);
    events.push(event);
  }

  // Handoffs: what the audit log does not say (older stores), and notes that ran out.
  for (const h of handoffs) {
    const base = { id: h.id, source: "handoff", preview: h.preview, ...(h.from ? { from: h.from } : {}) };
    if (!handoffSeen.has(`handoff-create:${h.id}`) && STAMP.test(h.created_at ?? "")) events.push({ at: h.created_at, type: "handoff-create", ...base });
    if (h.claimed_at && !handoffSeen.has(`handoff-claim:${h.id}`) && STAMP.test(h.claimed_at)) events.push({ at: h.claimed_at, type: "handoff-claim", ...base, by: h.claimed_by });
    if (h.state === "expired" && STAMP.test(h.expires_at ?? "") && h.expires_at <= now.toISOString()) events.push({ at: h.expires_at, type: "handoff-expired", ...base, unread: h.unread_past_expiry === true });
  }

  // Memories: supersede chains, and writes and endings the audit log has no line for.
  for (const e of entries) {
    const short = { id: e.id, source: "memory", kind: e.meta.kind, summary: oneLine(e.body.split("\n")[0]) };
    if (!written.has(e.id) && isValidDay(e.meta.created_at)) events.push({ at: startOf(e.meta.created_at), type: "written", day_only: true, ...short });
    if (e.meta.valid_to !== null && isValidDay(e.meta.valid_to)) {
      if (e.meta.superseded_by) events.push({ at: startOf(e.meta.valid_to), type: "superseded", day_only: true, ...short, superseded_by: e.meta.superseded_by });
      else if (!closed.has(e.id)) events.push({ at: startOf(e.meta.valid_to), type: e.meta.valid_to <= now.toISOString().slice(0, 10) ? "ended" : "ends", day_only: true, ...short });
    }
  }
  return { events, byId, handoffById };
}

// The ids of one supersede chain, oldest first (the memory itself included).
function chainOf(byId, id) {
  const chain = [id];
  const seen = new Set(chain);
  for (let at = byId.get(id); at?.meta.supersedes && !seen.has(at.meta.supersedes); at = byId.get(at.meta.supersedes)) {
    chain.unshift(at.meta.supersedes);
    seen.add(at.meta.supersedes);
  }
  for (let at = byId.get(id); at?.meta.superseded_by && !seen.has(at.meta.superseded_by); at = byId.get(at.meta.superseded_by)) {
    chain.push(at.meta.superseded_by);
    seen.add(at.meta.superseded_by);
  }
  return chain;
}

function checkDay(name, value) {
  if (value === null || value === undefined) return null;
  if (!isValidDay(String(value))) throw new StoreError(`${name} must be a date like 2026-10-01, not "${String(value).slice(0, 40)}".`);
  return String(value);
}

function checkWhole(name, value, fallback, max) {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new StoreError(`${name} must be a whole number from 1 to ${max}.`);
  return n;
}

// The checks of timeline() that are about the option values alone, not about the store: the message
// of the first one that fails, or null. The command line answers these with a usage error.
export function timelineOptionError({ around = null, since = null, until = null, days = null, limit = null } = {}) {
  try {
    checkWhole("limit", limit, DEFAULT_TIMELINE_LIMIT, MAX_TIMELINE_LIMIT);
    checkWhole("days", days, null, MAX_TIMELINE_DAYS);
    const from = checkDay("since", since);
    const to = checkDay("until", until);
    if (around !== null && around !== undefined && (from || to)) throw new StoreError("give around, or since and until, not both.");
    if (from && to && from > to) throw new StoreError(`since ${from} is later than until ${to}.`);
  } catch (error) {
    if (error instanceof StoreError) return error.message;
    throw error;
  }
  return null;
}

// options: around (a memory id, a handoff id or a day), since, until (days), days, limit, offset.
//   around  the days before and after that memory was written (or that day); default 3 each way
//   since / until  a window by day; days alone means the last N days
// Returns { events (newest first), total, more, window, anchor }.
export function timeline(dir, { around = null, since = null, until = null, days = null, limit = null, offset = 0, now = new Date() } = {}) {
  const max = checkWhole("limit", limit, DEFAULT_TIMELINE_LIMIT, MAX_TIMELINE_LIMIT);
  const span = checkWhole("days", days, null, MAX_TIMELINE_DAYS);
  let from = checkDay("since", since);
  let to = checkDay("until", until);
  if (around !== null && around !== undefined && (from || to)) throw new StoreError("give around, or since and until, not both.");
  if (from && to && from > to) throw new StoreError(`since ${from} is later than until ${to}.`);
  const { events, byId, handoffById } = allEvents(dir, { now });

  let anchor = null;
  let lower = null;
  let upper = null;
  if (around !== null && around !== undefined) {
    const key = String(around);
    let at;
    let ids = [];
    if (isValidDay(key)) at = `${key}T12:00:00.000Z`;
    else if (byId.has(key)) {
      ids = chainOf(byId, key);
      const own = events.filter((e) => e.id === key).map((e) => e.at).sort();
      at = own[0] ?? startOf(byId.get(key).meta.created_at);
    } else if (handoffById.has(key)) {
      ids = [key];
      at = handoffById.get(key).created_at;
    } else {
      throw new StoreError(`around must be a memory id, a handoff id or a date like 2026-10-01; nothing is named "${key.slice(0, 80)}".`);
    }
    const each = (span ?? DEFAULT_AROUND_DAYS) * DAY_MS;
    lower = new Date(Date.parse(at) - each).toISOString();
    upper = new Date(Date.parse(at) + each).toISOString();
    anchor = { around: key, at, ...(ids.length > 1 ? { chain: ids } : {}) };
    const mine = new Set(ids);
    for (const e of events) if (mine.has(e.id) || mine.has(e.target) || mine.has(e.superseded_by)) e.anchor = true;
  } else {
    if (span !== null && !from) {
      const end = to ? Date.parse(endOf(to)) : now.getTime();
      from = new Date(end - span * DAY_MS).toISOString().slice(0, 10);
    }
    lower = from ? startOf(from) : null;
    upper = to ? endOf(to) : null;
  }

  const inWindow = events
    .filter((e) => (lower === null || e.at >= lower) && (upper === null || e.at <= upper))
    .sort((a, b) => b.at.localeCompare(a.at) || a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
  const start = Number.isInteger(offset) && offset > 0 ? offset : 0;
  const page = inWindow.slice(start, start + max).map((e) => {
    const { day_only: dayOnly, ...rest } = e;
    return dayOnly ? { ...rest, at: e.at.slice(0, 10) } : rest;
  });
  return {
    events: page,
    total: inWindow.length,
    more: start + page.length < inWindow.length,
    window: { from: lower, to: upper },
    ...(anchor ? { anchor } : {}),
  };
}
