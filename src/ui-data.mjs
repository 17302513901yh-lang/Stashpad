// What the local page shows, as plain data: the overview, lists per kind, one memory in full, what
// needs attention, and the map of how memories hang together. Reading only; every change goes through
// the store functions in ui.mjs, the same ones the command line uses.
import { basename } from "node:path";
import { checkAnchors, projectRoot, readAnchors } from "./anchors.mjs";
import { parseDecision } from "./decisions.mjs";
import { parseFix } from "./fixes.mjs";
import { listHandoffs } from "./handoff.mjs";
import { allLinks, neighboursOf } from "./links.mjs";
import { parseMemory } from "./memory-format.mjs";
import { readPins } from "./pins.mjs";
import { listSnapshots } from "./safety.mjs";
import { storeStats } from "./stats.mjs";
import { findDuplicates, historyOf, isCurrent, readAudit, readEntries, readMemory, summarizeEntry, todayIso } from "./store.mjs";
import { encryptionOf } from "./vault.mjs";
import { checkOne, verifyStore } from "./verify.mjs";

const DOUBTFUL = ["contradicted", "broken", "drifted"];
const MAX_LIST = 500;
const MAX_NODES = 150;
const MAX_COMPARED = 1500;

const quiet = (read, fallback) => {
  try {
    return read();
  } catch {
    return fallback;
  }
};
const newestFirst = (a, b) => b.meta.valid_from.localeCompare(a.meta.valid_from) || a.id.localeCompare(b.id);
const currentOf = (dir) => readEntries(dir).entries.filter((entry) => isCurrent(entry.meta, todayIso())).sort(newestFirst);

// A row for a list, with the parts of a decision or a solved problem when it has them.
function rowOf(entry) {
  const decision = entry.meta.kind === "decision" ? parseDecision(entry.body) : null;
  const solution = entry.meta.kind === "fact" ? parseFix(entry.body) : null;
  return { ...summarizeEntry(entry), source_type: entry.meta.source_type, last_confirmed_at: entry.meta.last_confirmed_at, ...(decision ? { decision } : {}), ...(solution ? { solution } : {}) };
}

export function attention(dir, { cwd } = {}) {
  const report = verifyStore(dir, { cwd });
  const byId = new Map(currentOf(dir).map((entry) => [entry.id, entry]));
  const doubtful = report.results
    .filter((r) => DOUBTFUL.includes(r.verdict))
    .map((r) => ({ ...rowOf(byId.get(r.id)), verdict: r.verdict, trust_score: r.trust_score, evidence: r.evidence.filter((e) => e.state !== "ok").map((e) => e.detail).slice(0, 5) }));
  const stats = storeStats(dir, { disk: false });
  const unconfirmed = stats.unconfirmed.oldest.filter((row) => byId.has(row.id)).map((row) => rowOf(byId.get(row.id)));
  // Every pair is compared, so a large store is left to `stashpad duplicates`.
  const duplicates = byId.size > MAX_COMPARED ? null : quiet(() => findDuplicates(dir), []).slice(0, 20);
  return { checked: report.checked, counts: report.counts, doubtful, unconfirmed: { days: stats.unconfirmed.days, count: stats.unconfirmed.count, rows: unconfirmed }, duplicates };
}

export function overview(dir, { cwd } = {}) {
  const current = currentOf(dir);
  const stats = storeStats(dir, { disk: false });
  const report = verifyStore(dir, { cwd });
  return {
    project: basename(projectRoot(dir, cwd)),
    memories: stats.memories,
    by_kind: stats.by_kind,
    waiting: stats.review_queue.waiting,
    waiting_limit: stats.review_queue.limit,
    verdicts: report.counts,
    doubtful: DOUBTFUL.reduce((sum, verdict) => sum + report.counts[verdict], 0),
    unconfirmed: stats.unconfirmed.count,
    solved: current.filter((entry) => entry.meta.kind === "fact" && parseFix(entry.body) !== null).length,
    open_handoffs: stats.open_handoffs,
    snapshots: stats.snapshots,
    characters: current.reduce((sum, entry) => sum + entry.body.length, 0),
    recent: current.slice(0, 5).map(rowOf),
    decisions: current.filter((entry) => entry.meta.kind === "decision").slice(0, 5).map(rowOf),
  };
}

export function memoriesOf(dir, which) {
  const pick = {
    decisions: (entry) => entry.meta.kind === "decision",
    solved: (entry) => entry.meta.kind === "fact" && parseFix(entry.body) !== null,
  }[which];
  const rows = currentOf(dir).filter(pick);
  return { total: rows.length, rows: rows.slice(0, MAX_LIST).map(rowOf) };
}

// One memory with everything known about it. An ended one can be read too.
export function memoryPage(dir, id, { cwd } = {}) {
  const { meta, body } = parseMemory(readMemory(dir, id).text);
  const entry = { id, meta, body };
  const current = isCurrent(meta);
  const files = quiet(() => checkAnchors(dir, id, { root: projectRoot(dir, cwd) }), null);
  return {
    ...rowOf(entry),
    current,
    text: body,
    created_at: meta.created_at,
    source_ref: meta.source_ref,
    supersedes: meta.supersedes,
    superseded_by: meta.superseded_by,
    pinned: quiet(() => readPins(dir), []).includes(id),
    check: current ? quiet(() => checkOne(dir, id, { cwd }), null) : null,
    files: files?.files ?? [],
    links: quiet(() => neighboursOf(dir, id, 1).neighbours, []),
    history: quiet(() => historyOf(dir, id).chain, []),
    audit: readAudit(dir, 20, id).reverse(),
  };
}

// Memories that are linked to each other or anchored to the same files. A memory that hangs on nothing
// is counted, not drawn.
export function memoryMap(dir) {
  const entries = currentOf(dir);
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const nodes = new Map();
  const edges = [];
  const node = (key, make) => {
    if (nodes.has(key)) return true;
    if (nodes.size >= MAX_NODES) return false;
    nodes.set(key, make());
    return true;
  };
  const memory = (id) => node(id, () => ({ key: id, type: "memory", kind: byId.get(id).meta.kind, label: id, summary: byId.get(id).body.split("\n")[0] }));
  let cut = false;
  const connect = (a, b, type) => {
    if (a && b) edges.push(type);
    else cut = true;
  };
  for (const link of quiet(() => allLinks(dir, entries), [])) {
    if (!byId.has(link.from) || !byId.has(link.to)) continue;
    connect(memory(link.from), memory(link.to), { from: link.from, to: link.to, type: link.type });
  }
  for (const [id, files] of Object.entries(quiet(() => readAnchors(dir), {}))) {
    if (!byId.has(id)) continue;
    for (const path of Object.keys(files)) {
      const key = `file:${path}`;
      connect(memory(id), node(key, () => ({ key, type: "file", label: path })), { from: id, to: key, type: "is about" });
    }
  }
  const drawn = [...nodes.values()].filter((n) => n.type === "memory").length;
  return { nodes: [...nodes.values()], edges: edges.filter((e) => nodes.has(e.from) && nodes.has(e.to)), alone: entries.length - drawn, cut };
}

export function storePage(dir) {
  const stats = storeStats(dir);
  return { path: dir, encrypted: encryptionOf(dir) !== null, disk: stats.disk, memories: stats.memories, rejected: stats.review_queue.rejected, snapshots: listSnapshots(dir).reverse().slice(0, 50), shown_since: stats.shown.log_since };
}

export const openHandoffs = (dir) => listHandoffs(dir, { all: true }).handoffs.slice(0, 50);
