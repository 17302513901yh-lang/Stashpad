// Per-prompt recall: given what the user just asked, find the few memories that clearly match and
// return a short block, or nothing. Used by the prompt hook, so it must be fast, small and quiet:
// a weak match adds noise to every prompt, so only clear matches are returned.
import { DATA_LABEL } from "./security.mjs";
import { readMemory } from "./store.mjs";
import { rankedSearch } from "./rank.mjs";
import { parseMemory } from "./memory-format.mjs";
import { WHY_QUESTION, decisionLine, parseDecision } from "./decisions.mjs";
import { fixLine } from "./fixes.mjs";
import { isStopTerm, isWeakTerm, keyTerms } from "./search.mjs";
import { anchorContext, anchorNote, checkAnchors, projectRoot, readAnchors } from "./anchors.mjs";

export const DEFAULT_RECALL_CHARS = 700;
// What a match must add up to. Every shared word counts by its rarity in this store (its IDF as a
// share of the IDF of a word only one memory has): 1 for a word one memory has, near 0 for a word
// they all have. A content word never counts for less than WORD_FLOOR, so a store that is all about
// one subject still recalls; a generic request word ("file", "change", "bestand") counts for a
// quarter of its rarity and never carries a match alone.
export const MIN_RARITY = 0.8;
export const WORD_FLOOR = 0.4;
export const WEAK_SHARE = 0.25;

function oneLine(text, max) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

// A request that names an option a decision rejected ("switch to SQLite") should see that decision,
// even on one shared word: that is the moment an agent is about to undo it.
function namesRejected(dir, hit, exact) {
  if (hit.kind !== "decision" || exact.length === 0) return false;
  try {
    const lost = new Set(keyTerms((parseDecision(parseMemory(readMemory(dir, hit.id).text).body)?.rejected ?? []).join(" ")));
    return exact.some((term) => lost.has(term));
  } catch {
    return false;
  }
}

// A decision with its reason and the options that lost, or a solved problem with its fix and what did
// not work, when the memory follows one of those layouts.
function fullLine(dir, hit) {
  try {
    const { body } = parseMemory(readMemory(dir, hit.id).text);
    return (hit.kind === "decision" ? decisionLine(body) : fixLine(body)) ?? hit.summary;
  } catch {
    return hit.summary;
  }
}

// What verify found, when it disproved the memory: said in the line, so the agent reads the code first.
function checkNote(check) {
  if (!check?.why || (check.verdict !== "broken" && check.verdict !== "contradicted")) return "";
  return ` (${check.verdict}, trust ${check.trust_score}/100: ${oneLine(check.why, 160)})`;
}

function safeCheck(dir, id, anchors, context) {
  try {
    return checkAnchors(dir, id, { root: context.root, anchors, context });
  } catch {
    return null;
  }
}

// The prompt hook and `stashpad recall` must answer with the same memories (#48).
// Both call this: project matches come first, global ones fill the remaining places
// up to the same limit of three, and a memory is never listed twice. The global
// store's memories have no project files, so they are recalled without anchor
// checks. `local` / `wide` / `extra` are returned so the hook can keep its own
// session bookkeeping and "shown" log for each store.
export function recallBoth(dir, prompt, {
  cwd = process.cwd(), globalDir = null, limit = 3,
  excludeLocal = [], excludeGlobal = [],
  anchorMoves = true, maxChars = DEFAULT_RECALL_CHARS, explain = false,
} = {}) {
  const local = recall(dir, prompt, { exclude: excludeLocal, cwd, anchorMoves, limit, maxChars, explain });
  const wide = globalDir
    ? recall(globalDir, prompt, {
      exclude: [...excludeGlobal, ...local.hits],
      limit: Math.max(0, limit - local.hits.length),
      cwd, checkFiles: false, maxChars, explain,
    })
    : { text: "", hits: [] };
  const extra = wide.text ? wide.text.split("\n").slice(2).join("\n") : "";
  const text = !wide.text ? local.text
    : !local.text ? wide.text.replace("Stashpad memories", "Stashpad global memories")
      : `${local.text}\n${extra}`;
  const stores = {};
  for (const id of local.hits) stores[id] = "project";
  for (const id of wide.hits) stores[id] = "global";
  const explained = explain
    ? [...(local.explain ?? []).map((e) => ({ ...e, store: "project" })), ...(wide.explain ?? []).map((e) => ({ ...e, store: "global" }))]
    : null;
  return { local, wide, extra, text, hits: [...local.hits, ...wide.hits], stores, ...(explained ? { explain: explained } : {}) };
}

// How clearly one search result matches the request. Only the request's own words count (a synonym
// is a bonus for the ranking, not a reason to recall), without function words and short words.
// Returns { clear, rarity, terms, reason }.
export function judge(dir, hit, { short, why }) {
  const terms = hit.terms.map((t) => {
    const counted = t.kind === "exact" && t.term.length >= 4 && !isStopTerm(t.term);
    const weak = counted && isWeakTerm(t.term);
    const weight = !counted ? 0 : weak ? WEAK_SHARE * t.rarity : Math.max(t.rarity, WORD_FLOOR);
    return { term: t.term, kind: !counted ? (t.kind === "exact" ? "ignored" : t.kind) : weak ? "weak" : "exact", rarity: t.rarity, weight: Math.round(weight * 100) / 100 };
  });
  const counted = terms.filter((t) => t.weight > 0);
  const strong = counted.filter((t) => t.kind === "exact").map((t) => t.term);
  const rarity = Math.round(counted.reduce((sum, t) => sum + t.weight, 0) * 100) / 100;
  let reason = null;
  if (strong.length >= 1 && counted.length >= 2 && rarity >= MIN_RARITY) reason = `shared words add up to ${rarity} (needs ${MIN_RARITY})`;
  else if (short && strong.length >= 1) reason = "a short request, and it shares its subject word";
  else if (why && hit.kind === "decision" && strong.length >= 1) reason = "a why question, and this is a decision on the subject";
  else if (namesRejected(dir, hit, strong)) reason = "the request names an option this decision rejected";
  const miss = strong.length === 0
    ? "shares no subject word with the request, only generic or function words or words under four letters"
    : `shared words add up to ${rarity}, below ${MIN_RARITY}`;
  return { clear: reason !== null, rarity, terms, reason: reason ?? miss };
}

// A match is clear when the words it shares with the prompt add up to enough rarity (see MIN_RARITY),
// or when it shares the subject word of a very short prompt. Function words never count.
// anchorMoves: false (the hooks) skips the search for moved files; lint and `stashpad anchors` do it.
// checkFiles: false for the global store, whose memories have no project files.
// explain: true also returns explain: one row per candidate with its terms, weights, the use prior
// and why it was or was not recalled.
export function recall(dir, prompt, { limit = 3, maxChars = DEFAULT_RECALL_CHARS, exclude = [], cwd = process.cwd(), anchorMoves = true, checkFiles = true, explain = false } = {}) {
  const text = String(prompt ?? "").slice(0, 4000);
  const terms = new Set(keyTerms(text));
  const none = () => ({ text: "", hits: [], ...(explain ? { explain: [] } : {}) });
  if (terms.size === 0) return none();
  // The verdicts of verify.mjs go with the ranking: a memory the code disproved moves down.
  const { results } = rankedSearch(dir, text, { limit: 10, explain: true, fuzzy: false, cwd, moves: anchorMoves, verify: checkFiles });
  const skip = new Set(exclude);
  // A "why" question (why, decided, chose, convention, policy...) is answered by decisions: they come
  // first, and one shared word is enough for them.
  const why = WHY_QUESTION.test(text);
  const judged = results.map((r) => ({ r, verdict: judge(dir, r, { short: terms.size <= 2, why }) }));
  const explained = judged.map(({ r, verdict }) => ({
    id: r.id, kind: r.kind, score: r.score, word_score: r.word_score, prior: r.prior,
    rarity: verdict.rarity, terms: verdict.terms,
    recalled: false,
    reason: skip.has(r.id) ? "left out: pinned or already given this session" : verdict.reason,
  }));
  const done = (out) => (explain ? { ...out, explain: explained } : out);
  const hits = judged
    .filter(({ r, verdict }) => !skip.has(r.id) && verdict.clear)
    .map(({ r }) => r)
    .sort((a, b) => (why ? (b.kind === "decision") - (a.kind === "decision") : 0));
  if (limit === 0 || hits.length === 0) return done({ text: "", hits: [] });
  // Memories anchored to files say when those files changed; one whose files are all gone is skipped.
  const anchors = readAnchors(dir);
  const context = checkFiles && Object.keys(anchors).length ? anchorContext(projectRoot(dir, cwd), { moves: anchorMoves }) : null;
  const lines = [`${DATA_LABEL}`, "Stashpad memories that match this request:"];
  let used = lines.join("\n").length;
  const shown = [];
  let gone = 0;
  for (const hit of hits) {
    if (shown.length >= limit) break;
    const status = context && anchors[hit.id] ? safeCheck(dir, hit.id, anchors, context) : null;
    if (status?.gone) {
      gone += 1;
      continue;
    }
    const line = fullLine(dir, hit);
    const row = `- [${hit.kind}] ${hit.id}: ${oneLine(line, line === hit.summary ? 220 : 320)}${anchorNote(status) || checkNote(hit.check)}`;
    if (used + row.length + 1 > maxChars) break;
    lines.push(row);
    used += row.length + 1;
    shown.push(hit.id);
  }
  if (gone > 0 && shown.length > 0) lines.push(`${gone} more skipped: the files ${gone === 1 ? "it is" : "they are"} about are gone (stashpad anchors).`);
  for (const row of explained) {
    if (shown.includes(row.id)) row.recalled = true;
    else if (hits.some((h) => h.id === row.id)) row.reason = `clear (${row.reason}), but left out: the limit, the size budget, or its files are gone`;
  }
  return done({ text: shown.length ? lines.join("\n") : "", hits: shown });
}
