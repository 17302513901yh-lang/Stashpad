// What an agent should know before it starts on a task, in one call and within a character budget:
// the person's pinned rules, what is known about the files it will touch, the memories that match the
// task (decisions with what was rejected, solved problems with what did not work), and what those are
// linked to. Fixed rules, no model. The parts are filled in that order until the budget is used up;
// what did not fit is named, so nothing is left out in silence.
//
// A memory the code or a newer memory disproves is not given as knowledge. It is named with the
// reason, so the agent does not find it with a search and believe it.
import { cleanPath, projectRoot, readAnchors } from "./anchors.mjs";
import { WHY_QUESTION, decisionLine } from "./decisions.mjs";
import { StoreError } from "./errors.mjs";
import { fixLine } from "./fixes.mjs";
import { gitOpenFiles } from "./git.mjs";
import { openHandoffSummary } from "./handoff.mjs";
import { neighboursOf } from "./links.mjs";
import { covers, projectPath } from "./pathrecall.mjs";
import { readPins } from "./pins.mjs";
import { rankedSearch } from "./rank.mjs";
import { judge } from "./recall.mjs";
import { keyTerms } from "./search.mjs";
import { DATA_LABEL, findInstructionLikeText } from "./security.mjs";
import { isCurrent, readEntries, todayIso } from "./store.mjs";
import { shortCheck, verifier } from "./verify.mjs";

export const DEFAULT_CONTEXT_CHARS = 3000;
export const MIN_CONTEXT_CHARS = 500;
export const MAX_CONTEXT_CHARS = 20000;
const LINE_CHARS = 420;
const RULE_SHARE = 0.4; // pinned rules use at most this part of the budget
const MAX_OPEN_FILES = 200;
const MAX_MAYBE = 3;
const MAX_NAMED = 10;

const TITLES = {
  rules: "Pinned by a person (standing rules):",
  files: "About the files of this task:",
  task: "On this task:",
  linked: "Linked to the ones above:",
  maybe: "Perhaps on this task (a weaker match):",
};

const oneLine = (text, max) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

// Files as given (absolute, or relative to cwd or to the project), as project paths. Without a list:
// the files git says are not committed yet.
function taskFiles(root, cwd, given) {
  if (given === null) {
    const open = gitOpenFiles(root);
    return { files: (open ?? []).slice(0, MAX_OPEN_FILES), from: open === null || open.length === 0 ? "none" : "git: not committed yet" };
  }
  const files = given.map((file) => {
    const path = projectPath(root, cwd, String(file)) ?? cleanPath(String(file));
    if (path === null) throw new StoreError(`"${String(file).slice(0, 100)}" is not a path inside the project.`);
    return path;
  });
  return { files: [...new Set(files)], from: files.length ? "given" : "none" };
}

// The current memories of the global store whose id the project does not use itself. A global store
// that cannot be read (encrypted, no passphrase) adds nothing.
function globalEntries(globalDir, own, today) {
  if (!globalDir) return [];
  try {
    return readEntries(globalDir).entries.filter((entry) => !own.has(entry.id) && isCurrent(entry.meta, today));
  } catch (error) {
    if (error instanceof StoreError) return [];
    throw error;
  }
}

// Returns { text, sections: { rules, files, task, linked, maybe }: [{ id, kind, line, why, check? }],
// disproved: [{ id, verdict, why }], left_out: [ids], files, files_from, open_handoffs, chars,
// tokens_estimate, budget, store: { memories, chars } }.
//
// globalDir adds the global store (what is true in every project): its pinned rules after the
// project's own, and its memories in the one ranking. They carry store: "global".
export function taskContext(dir, task, { files = null, maxChars = DEFAULT_CONTEXT_CHARS, cwd = process.cwd(), today = todayIso(), globalDir = null, meaning = null } = {}) {
  const request = String(task ?? "").trim().slice(0, 4000);
  if (request === "") throw new StoreError("say what the task is, in a sentence or a few words.");
  const root = projectRoot(dir, cwd);
  const about = taskFiles(root, cwd, files);
  const { entries } = readEntries(dir);
  const current = entries.filter((entry) => isCurrent(entry.meta, today));
  const byId = new Map(current.map((entry) => [entry.id, entry]));
  const wide = globalEntries(globalDir, new Set(entries.map((entry) => entry.id)), today);
  for (const entry of wide) byId.set(entry.id, entry);
  const globalIds = new Set(wide.map((entry) => entry.id));
  const found = { rules: [], files: [], task: [], linked: [], maybe: [] };
  const placed = new Set();
  const disproved = [];
  let held = 0;
  let round = null;
  try {
    round = verifier(dir, { cwd, today });
  } catch {
    round = null;
  }
  const place = (section, id, why) => {
    const entry = byId.get(id);
    if (!entry || placed.has(id)) return;
    placed.add(id);
    // Text that reads like an order is held back, as in the brief: a person should look at it first.
    if (section !== "rules" && findInstructionLikeText(entry.body)) {
      held += 1;
      return;
    }
    let check = null;
    try {
      check = round === null || globalIds.has(id) ? null : shortCheck(round.verify(entry));
    } catch {
      check = null;
    }
    if (section !== "rules" && (check?.verdict === "broken" || check?.verdict === "contradicted")) {
      disproved.push({ id, verdict: check.verdict, why: oneLine(check.why ?? "", 200) });
      return;
    }
    const full = (entry.meta.kind === "decision" ? decisionLine(entry.body) : fixLine(entry.body)) ?? entry.body;
    const doubt = check && check.verdict !== "confirmed" && check.verdict !== "unchecked" && check.why ? ` (${check.verdict}: ${oneLine(check.why, 160)})` : "";
    found[section].push({ id, kind: entry.meta.kind, trust: entry.meta.trust, line: `${oneLine(full, LINE_CHARS)}${doubt}`, why, ...(globalIds.has(id) ? { store: "global" } : {}), ...(check ? { check } : {}) });
  };

  for (const id of readPins(dir)) place("rules", id, "pinned");
  if (wide.length > 0) for (const id of readPins(globalDir)) if (globalIds.has(id)) place("rules", id, "pinned in the global store");

  // Anchored to a file of the task: about the file itself before about a folder above it, decisions first.
  const anchored = [];
  let anchors = {};
  try {
    anchors = readAnchors(dir);
  } catch {
    anchors = {};
  }
  for (const [id, hashes] of Object.entries(anchors)) {
    if (!byId.has(id)) continue;
    const hit = Object.keys(hashes).map((anchor) => [anchor, about.files.find((file) => covers(anchor, file))]).filter(([, file]) => file !== undefined);
    if (hit.length > 0) anchored.push({ id, exact: hit.some(([anchor, file]) => anchor === file), why: `about ${hit[0][1]}` });
  }
  const decisionFirst = (a, b) => (byId.get(b.id).meta.kind === "decision") - (byId.get(a.id).meta.kind === "decision");
  anchored.sort((a, b) => Number(b.exact) - Number(a.exact) || decisionFirst(a, b) || a.id.localeCompare(b.id));
  for (const { id, why } of anchored) place("files", id, why);

  // The task's own words, judged as recall does; the best of the rest go last.
  const { results } = rankedSearch(dir, request, { limit: 30, explain: true, cwd, globalDir, meaning });
  const how = { short: new Set(keyTerms(request)).size <= 2, why: WHY_QUESTION.test(request) };
  const unsure = [];
  for (const row of results) {
    if (!row.fuzzy && !row.meaning && judge(globalIds.has(row.id) ? globalDir : dir, row, how).clear) place("task", row.id, `matches: ${row.snippet_terms.slice(0, 5).join(", ") || row.id}`);
    else unsure.push(row);
  }
  const base = [...found.files, ...found.task].map((row) => row.id).filter((id) => !globalIds.has(id));
  if (base.length > 0) {
    for (const n of neighboursOf(dir, base, 1, { today }).neighbours) if (n.current) place("linked", n.id, `${n.via.from} ${n.via.type} ${n.via.to}`);
  }
  for (const row of unsure.slice(0, MAX_MAYBE)) place("maybe", row.id, row.meaning ? "close in meaning, no word in common" : row.fuzzy ? "close words only" : `matches: ${row.snippet_terms.slice(0, 5).join(", ")}`);

  // Fill the budget, part by part.
  const handoff = openHandoffSummary(dir);
  const head = [DATA_LABEL, `Stashpad context for: ${oneLine(request, 160)}`];
  if (handoff) head.push(`${handoff.count === 1 ? "A handoff is" : `${handoff.count} handoffs are`} waiting: take it once with stashpad_handoff (action claim) if you go on with that work.`);
  const lines = [...head];
  let used = head.join("\n").length;
  const kept = { rules: [], files: [], task: [], linked: [], maybe: [] };
  const leftOut = [];
  const reserve = 90 + Math.min(disproved.length, 5) * 120;
  for (const [section, rows] of Object.entries(found)) {
    const limit = section === "rules" ? Math.min(maxChars * RULE_SHARE + used, maxChars - reserve) : maxChars - reserve;
    let titled = false;
    for (const row of rows) {
      const line = `- [${row.kind}] ${row.id}${row.store ? " (global)" : ""}: ${row.line}`;
      const cost = line.length + 1 + (titled ? 0 : TITLES[section].length + 1);
      if (used + cost > limit) {
        leftOut.push(row.id);
        continue; // a shorter one after it may still fit
      }
      if (!titled) lines.push(TITLES[section]);
      titled = true;
      lines.push(line);
      used += cost;
      kept[section].push(row);
    }
  }
  const tail = [];
  if (disproved.length > 0) {
    tail.push("No longer true, so do not rely on it:");
    for (const d of disproved.slice(0, 5)) tail.push(`- ${d.id} (${d.verdict}): ${d.why}`);
  }
  if (leftOut.length > 0) tail.push(`Did not fit: ${leftOut.slice(0, MAX_NAMED).join(", ")}${leftOut.length > MAX_NAMED ? ` and ${leftOut.length - MAX_NAMED} more` : ""}. Read one with stashpad_get.`);
  if (held > 0) tail.push(`${held} held back because the text reads like an instruction; a person should check it.`);
  const given = Object.values(kept).reduce((sum, rows) => sum + rows.length, 0);
  if (given === 0 && disproved.length === 0) tail.push("Nothing stored matches this task. Say so; do not guess.");
  while (tail.length > 0 && used + tail.join("\n").length + 1 > maxChars) tail.pop();
  const text = [...lines, ...tail].join("\n");
  return {
    text,
    sections: kept,
    disproved,
    left_out: leftOut,
    held_back: held,
    files: about.files.slice(0, 50),
    files_from: about.from,
    open_handoffs: handoff?.count ?? 0,
    given,
    chars: text.length,
    tokens_estimate: Math.ceil(text.length / 4),
    budget: maxChars,
    store: { memories: current.length, chars: current.reduce((sum, entry) => sum + entry.body.length, 0) },
  };
}
