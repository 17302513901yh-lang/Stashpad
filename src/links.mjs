// Typed links between memories, and the memories around one ("neighbours").
// Two kinds of link, and neither changes a memory file (the frontmatter is fixed):
//   - stored links: <store>/links.json = { "links": [ { "from", "to", "type", "created_at" } ] },
//     written only by a person from the command line (stashpad link / unlink);
//   - mentions: [[id]] or [[id|label]] in a memory's text. They are read from the text each time, so
//     a memory an agent proposed links to another one as soon as a person accepts it.
// Links are followed in both directions. Reading never fails on a broken links.json: recall and get
// must keep working; "stashpad doctor" and "stashpad links" report the problem.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { StoreError } from "./errors.mjs";
import { writeAtomic } from "./fsx.mjs";
import { withStoreLock } from "./lock.mjs";
import { hasValidIdShape } from "./memory-format.mjs";
import { prepareForWrite } from "./safety.mjs";
import { isCurrent, readEntries, readMemory, todayIso } from "./store.mjs";
import { keyFor, openText, sealFor } from "./vault.mjs";

export const LINKS_FILE = "links.json";
export const MAX_LINKS = 5000;
export const MAX_LINKS_PER_MEMORY = 50;
export const MAX_DEPTH = 3;
export const MAX_NEIGHBOURS = 30;
export const MENTION_TYPE = "mentions";
export const DEFAULT_TYPE = "relates-to";
const MAX_MENTIONS = 50;
const TYPE = /^[a-z][a-z0-9-]{0,29}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function checkLinkType(type) {
  if (typeof type !== "string" || !TYPE.test(type)) {
    throw new StoreError(`a link type is one lowercase word with digits or hyphens (at most 30 characters), for example "depends-on", not "${String(type).slice(0, 40)}".`);
  }
  if (type === MENTION_TYPE) throw new StoreError(`"${MENTION_TYPE}" is the type of a [[id]] in a memory's text; pick another type for a stored link.`);
  return type;
}

// The [[id]] and [[id|label]] mentions in a text, each id once, in the order they appear.
export function mentionsIn(text) {
  const found = [];
  if (typeof text !== "string") return found;
  let at = 0;
  while (found.length < MAX_MENTIONS) {
    const open = text.indexOf("[[", at);
    if (open === -1) break;
    const close = text.indexOf("]]", open + 2);
    if (close === -1) break;
    const inner = text.slice(open + 2, close);
    at = close + 2;
    if (inner.length > 200 || inner.includes("\n") || inner.includes("[[")) {
      at = open + 2;
      continue;
    }
    const bar = inner.indexOf("|");
    const id = (bar === -1 ? inner : inner.slice(0, bar)).trim();
    if (hasValidIdShape(id) && !found.includes(id)) found.push(id);
  }
  return found;
}

const clean = (data) => {
  const out = [];
  const seen = new Set();
  for (const item of Array.isArray(data?.links) ? data.links : []) {
    if (!item || typeof item !== "object") continue;
    const { from, to, type } = item;
    if (!hasValidIdShape(from) || !hasValidIdShape(to) || from === to || typeof type !== "string" || !TYPE.test(type) || type === MENTION_TYPE) continue;
    const key = `${from}\u0000${to}\u0000${type}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ from, to, type, created_at: typeof item.created_at === "string" && DAY.test(item.created_at) ? item.created_at : null });
    if (out.length >= MAX_LINKS) break;
  }
  return out;
};

// The stored links. Throws a StoreError when links.json is there but cannot be read.
export function readLinksFile(dir) {
  const path = join(dir, LINKS_FILE);
  if (!existsSync(path)) return [];
  if (!lstatSync(path).isFile()) throw new StoreError(`${path} must be a normal file, not a link.`);
  let data;
  try {
    data = JSON.parse(openText(dir, readFileSync(path, "utf8")));
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw new StoreError(`${path} cannot be read (not valid JSON). Fix it, or restore it from a snapshot.`);
  }
  return clean(data);
}

// The stored links, or none when the file is missing or unreadable.
export function readLinks(dir) {
  try {
    return readLinksFile(dir);
  } catch {
    return [];
  }
}

const sortLinks = (links) => [...links].sort((a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to) || a.type.localeCompare(b.type));

// One link per line inside the array, sorted, so two people adding links on two branches merge cleanly.
export function renderLinks(links) {
  const rows = sortLinks(links).map((l) => `    ${JSON.stringify(l)}`);
  return `{\n  "links": [${rows.length ? `\n${rows.join(",\n")}\n  ` : ""}]\n}\n`;
}

function writeLinks(dir, links) {
  writeAtomic(join(dir, LINKS_FILE), sealFor(dir, renderLinks(links)));
}

// Puts a full list in place (used by "import --restore"). Entries that are not well-formed are left out.
export function replaceLinks(dir, links) {
  return withStoreLock(dir, () => {
    keyFor(dir);
    prepareForWrite(dir);
    const kept = clean({ links });
    writeLinks(dir, kept);
    return kept.length;
  });
}

// A person links two memories that are in the store. The same link twice changes nothing.
export function addLink(dir, from, to, type = DEFAULT_TYPE, today = todayIso()) {
  return withStoreLock(dir, () => {
    keyFor(dir);
    checkLinkType(type);
    if (from === to) throw new StoreError("a memory cannot be linked to itself.");
    readMemory(dir, from);
    readMemory(dir, to);
    prepareForWrite(dir);
    const links = readLinksFile(dir);
    if (links.some((l) => l.from === from && l.to === to && l.type === type)) return { from, to, type, changed: false, count: links.length };
    if (links.length >= MAX_LINKS) throw new StoreError(`already ${MAX_LINKS} links in this store. Remove some with "stashpad unlink".`);
    for (const id of [from, to]) {
      if (links.filter((l) => l.from === id || l.to === id).length >= MAX_LINKS_PER_MEMORY) {
        throw new StoreError(`"${id}" already has ${MAX_LINKS_PER_MEMORY} links. Remove one first with "stashpad unlink".`);
      }
    }
    links.push({ from, to, type, created_at: today });
    writeLinks(dir, links);
    return { from, to, type, changed: true, count: links.length };
  });
}

// Removes the links between two memories, in either direction; with a type, only links of that type.
// The memories need not exist any more, so a dangling link can always be cleaned up.
export function removeLink(dir, from, to, type = null) {
  return withStoreLock(dir, () => {
    keyFor(dir);
    for (const id of [from, to]) {
      if (!hasValidIdShape(id)) throw new StoreError(`invalid id "${id}". Use lowercase letters, digits and hyphens.`);
    }
    if (type !== null) checkLinkType(type);
    const links = readLinksFile(dir);
    const pair = (l) => ((l.from === from && l.to === to) || (l.from === to && l.to === from)) && (type === null || l.type === type);
    const removed = links.filter(pair);
    if (removed.length === 0) return { removed: [], count: links.length };
    prepareForWrite(dir);
    writeLinks(dir, links.filter((l) => !pair(l)));
    return { removed, count: links.length - removed.length };
  });
}

// Every link of the store as one list: stored links, then mentions read from the texts.
// entries: readEntries(dir).entries (passed in when the caller already has them).
export function allLinks(dir, entries = readEntries(dir).entries) {
  const out = readLinks(dir).map((l) => ({ from: l.from, to: l.to, type: l.type, stored: true }));
  const seen = new Set(out.map((l) => `${l.from}\u0000${l.to}`));
  for (const entry of entries) {
    for (const to of mentionsIn(entry.body)) {
      if (to === entry.id || seen.has(`${entry.id}\u0000${to}`)) continue;
      out.push({ from: entry.id, to, type: MENTION_TYPE, stored: false });
    }
  }
  return out;
}

// Links whose "from" or "to" is not a memory in the store.
export function danglingLinks(dir) {
  const entries = readEntries(dir).entries;
  const ids = new Set(entries.map((e) => e.id));
  return allLinks(dir, entries)
    .filter((l) => !ids.has(l.from) || !ids.has(l.to))
    .map((l) => ({ ...l, missing: [l.from, l.to].filter((id) => !ids.has(id)) }));
}

// A whole number from 0 to MAX_DEPTH; anything else is 0 (no neighbours).
export function clampDepth(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) return 0;
  return Math.min(n, MAX_DEPTH);
}

// The memories linked to the given ones, nearest first, up to `depth` steps away (breadth first) and at
// most MAX_NEIGHBOURS. Each row says how it was reached. Ended memories are included and marked, so a
// link to a fact that no longer holds is visible; ids with no memory file are left out (doctor lists them).
export function neighboursOf(dir, startIds, depth, { today = todayIso(), limit = MAX_NEIGHBOURS } = {}) {
  const steps = clampDepth(depth);
  const starts = (Array.isArray(startIds) ? startIds : [startIds]).filter((id) => typeof id === "string");
  if (steps === 0 || starts.length === 0) return { neighbours: [], truncated: false };
  const entries = readEntries(dir).entries;
  const byId = new Map(entries.map((e) => [e.id, e]));
  const edges = new Map();
  const edge = (a, b, link) => {
    if (!edges.has(a)) edges.set(a, []);
    edges.get(a).push({ other: b, link });
  };
  for (const link of allLinks(dir, entries)) {
    edge(link.from, link.to, link);
    edge(link.to, link.from, link);
  }
  const seen = new Set(starts);
  const neighbours = [];
  let frontier = starts;
  let truncated = false;
  for (let d = 1; d <= steps && frontier.length > 0 && !truncated; d += 1) {
    const next = [];
    for (const id of frontier) {
      for (const { other, link } of edges.get(id) ?? []) {
        if (seen.has(other)) continue;
        const entry = byId.get(other);
        if (!entry) continue;
        if (neighbours.length >= limit) {
          truncated = true;
          break;
        }
        seen.add(other);
        next.push(other);
        neighbours.push({
          id: other,
          depth: d,
          via: { from: link.from, to: link.to, type: link.type },
          kind: entry.meta.kind,
          current: isCurrent(entry.meta, today),
          summary: entry.body.split("\n")[0],
        });
      }
      if (truncated) break;
    }
    frontier = next;
  }
  return { neighbours, truncated };
}

// For "stashpad links": every link, or the links of one memory, with what is missing.
export function listLinks(dir, id = null) {
  const entries = readEntries(dir).entries;
  const ids = new Set(entries.map((e) => e.id));
  if (id !== null) readMemory(dir, id);
  const rows = allLinks(dir, entries)
    .filter((l) => id === null || l.from === id || l.to === id)
    .map((l) => ({ from: l.from, to: l.to, type: l.type, stored: l.stored, missing: [l.from, l.to].filter((x) => !ids.has(x)) }));
  return { links: rows, stored: rows.filter((r) => r.stored).length, mentions: rows.filter((r) => !r.stored).length };
}
