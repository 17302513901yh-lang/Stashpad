// "stashpad eval --dataset <file>": retrieval-only scores on a public recall benchmark that the person
// supplies. Nothing is bundled and nothing is downloaded. No language model is called and there is no
// LLM judge: a question counts as found when a passage the dataset marks as evidence is among the top
// results of Stashpad's own search. So the numbers are recall@k and MRR of retrieval, not the
// question-answering accuracy that papers report for these benchmarks; the two are not comparable.
//
// Formats:
//   longmemeval  the LongMemEval JSON files: one haystack of chat sessions per question; a passage is one
//                session, the evidence is answer_session_ids.
//   locomo       the LoCoMo JSON file: one conversation per sample with many questions; a passage is one
//                dialogue turn (dia_id), the evidence is each question's "evidence" list.
//   jsonl        Stashpad's own plain form, one object per line: {"id","text"} is a passage,
//                {"question","gold":["id",...]} is a question (optional "type"). One shared haystack.
//
// Each haystack is written to a temporary store in the normal memory file format and searched with
// searchMemories, the same function the CLI and the agent tools use. A passage longer than one memory
// may be (4000 characters) is cut into parts; a part that is found counts for its passage. Passages the
// store would refuse (a secret, invisible characters) are left out and counted in the report.
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { StoreError } from "./errors.mjs";
import { MAX_TEXT_CHARS, findHiddenCharacters, findSecrets } from "./security.mjs";
import { renderMemory, searchMemories } from "./store.mjs";
import { VERSION } from "./version.mjs";

export const BENCHMARK_FORMATS = ["longmemeval", "locomo", "jsonl"];
export const KS = [1, 3, 5, 10];
const MAX_FILE_BYTES = 400 * 1024 * 1024;
const SEARCH_LIMIT = 60;
const DAY = "2026-01-01";

const text = (value) => (typeof value === "string" ? value : value === null || value === undefined ? "" : String(value));

function parseJson(content, what) {
  try {
    return JSON.parse(content);
  } catch {
    throw new StoreError(`the dataset is not valid JSON (${what}).`);
  }
}

// LongMemEval: [{ question_id, question_type, question, haystack_session_ids, haystack_sessions, answer_session_ids }]
function fromLongMemEval(data) {
  if (!Array.isArray(data)) throw new StoreError("a LongMemEval file is a JSON array of questions.");
  return data.map((item, index) => {
    const ids = Array.isArray(item?.haystack_session_ids) ? item.haystack_session_ids.map(text) : [];
    const sessions = Array.isArray(item?.haystack_sessions) ? item.haystack_sessions : [];
    const docs = sessions.map((turns, i) => ({
      id: ids[i] ?? `session-${i + 1}`,
      text: (Array.isArray(turns) ? turns : []).map((t) => `${text(t?.role)}: ${text(t?.content)}`).join("\n"),
    }));
    return {
      id: text(item?.question_id) || `q${index + 1}`,
      type: text(item?.question_type) || "unknown",
      question: text(item?.question),
      gold: Array.isArray(item?.answer_session_ids) ? item.answer_session_ids.map(text) : [],
      haystack: { key: `q${index}`, docs },
    };
  });
}

// "D1:3", or several in one string ("D8:6; D9:17").
function evidenceIds(value) {
  const out = [];
  for (const item of Array.isArray(value) ? value : [value]) {
    for (const part of text(item).split(/[^A-Za-z0-9:]+/)) if (part.includes(":")) out.push(part);
  }
  return out;
}

// LoCoMo: [{ sample_id, conversation: { session_1: [{ speaker, dia_id, text }], ... }, qa: [{ question, evidence, category }] }]
function fromLocomo(data) {
  if (!Array.isArray(data)) throw new StoreError("a LoCoMo file is a JSON array of samples.");
  const cases = [];
  data.forEach((sample, s) => {
    const conversation = sample?.conversation ?? {};
    const docs = [];
    for (const [key, turns] of Object.entries(conversation)) {
      if (!/^session_\d+$/.test(key) || !Array.isArray(turns)) continue;
      const when = text(conversation[`${key}_date_time`]);
      for (const turn of turns) {
        if (!turn || typeof turn !== "object" || !turn.dia_id) continue;
        docs.push({ id: text(turn.dia_id), text: `${when ? `[${when}] ` : ""}${text(turn.speaker)}: ${text(turn.text)}${turn.blip_caption ? ` (image: ${text(turn.blip_caption)})` : ""}` });
      }
    }
    const haystack = { key: `s${s}`, docs };
    (Array.isArray(sample?.qa) ? sample.qa : []).forEach((qa, q) => {
      cases.push({
        id: `${text(sample?.sample_id) || `sample-${s + 1}`}#${q + 1}`,
        type: qa?.category === undefined ? "unknown" : `category-${text(qa.category)}`,
        question: text(qa?.question),
        gold: evidenceIds(qa?.evidence ?? []),
        haystack,
      });
    });
  });
  return cases;
}

function fromJsonl(content) {
  const docs = [];
  const queries = [];
  content.split("\n").forEach((line, index) => {
    if (line.trim() === "") return;
    const item = parseJson(line, `line ${index + 1}`);
    if (item && typeof item === "object" && typeof item.question === "string") {
      queries.push({ id: text(item.id) || `q${queries.length + 1}`, type: text(item.type) || "unknown", question: item.question, gold: Array.isArray(item.gold) ? item.gold.map(text) : [] });
    } else if (item && typeof item === "object" && item.id !== undefined && typeof item.text === "string") {
      docs.push({ id: text(item.id), text: item.text });
    } else {
      throw new StoreError(`line ${index + 1} is neither a passage ({"id","text"}) nor a question ({"question","gold":[...]}).`);
    }
  });
  const haystack = { key: "all", docs };
  return queries.map((q) => ({ ...q, haystack }));
}

export function detectFormat(file, content) {
  if (/\.jsonl$/i.test(file)) return "jsonl";
  const head = content.slice(0, 20000);
  if (head.includes('"haystack_sessions"') || head.includes('"haystack_session_ids"')) return "longmemeval";
  if (head.includes('"conversation"') || head.includes('"dia_id"')) return "locomo";
  return null;
}

// The questions of a dataset in one shape: { id, type, question, gold: [passage id], haystack: { key, docs } }.
export function loadCases(content, format) {
  if (content.startsWith("﻿")) content = content.slice(1);
  if (format === "jsonl") return fromJsonl(content);
  if (format === "longmemeval") return fromLongMemEval(parseJson(content, "longmemeval"));
  if (format === "locomo") return fromLocomo(parseJson(content, "locomo"));
  throw new StoreError(`unknown dataset format "${format}". Use one of: ${BENCHMARK_FORMATS.join(", ")}.`);
}

// Cuts a long passage into parts of at most `max` characters, at a line or word break where one is near.
function parts(body, max) {
  const out = [];
  let rest = body.trim();
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n", max);
    if (cut < max / 2) cut = rest.lastIndexOf(" ", max);
    if (cut < max / 2) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest !== "") out.push(rest);
  return out.filter((p) => p !== "");
}

// Writes a haystack as memory files. Returns the map from memory id to passage id, and what was left out.
function buildStore(dir, docs) {
  mkdirSync(dir, { recursive: true });
  const owner = new Map();
  let refused = 0;
  let memories = 0;
  docs.forEach((doc, d) => {
    parts(doc.text, MAX_TEXT_CHARS).forEach((body, p) => {
      if (findSecrets(body).length > 0 || findHiddenCharacters(body).length > 0) {
        refused += 1;
        return;
      }
      const id = `p${d + 1}-${p + 1}`;
      const meta = {
        id, kind: "fact", created_at: DAY, valid_from: DAY, valid_to: null, supersedes: null, superseded_by: null,
        source_type: "tool", source_ref: "benchmark passage", trust: "external", last_confirmed_at: DAY,
      };
      writeFileSync(join(dir, `${id}.md`), renderMemory(meta, body), { flag: "wx" });
      owner.set(id, doc.id);
      memories += 1;
    });
  });
  return { owner, refused, memories };
}

const round = (n) => Math.round(n * 10000) / 10000;

function blank() {
  return { questions: 0, mrr: 0, hit: Object.fromEntries(KS.map((k) => [k, 0])), recall: Object.fromEntries(KS.map((k) => [k, 0])) };
}

function finish(sum) {
  const n = sum.questions || 1;
  return {
    questions: sum.questions,
    ...Object.fromEntries(KS.map((k) => [`hit_at_${k}`, round(sum.hit[k] / n)])),
    ...Object.fromEntries(KS.map((k) => [`recall_at_${k}`, round(sum.recall[k] / n)])),
    mrr: round(sum.mrr / n),
  };
}

// Runs the benchmark. `limit` scores only the first N usable questions. Returns the report (plain data).
export function runBenchmark(file, { format = null, limit = null, tempRoot = tmpdir() } = {}) {
  let size;
  try {
    size = statSync(file).size;
  } catch {
    throw new StoreError(`dataset file not found: ${file}`);
  }
  if (size > MAX_FILE_BYTES) {
    throw new StoreError(`the dataset is ${Math.round(size / (1024 * 1024))} MB; the limit is ${MAX_FILE_BYTES / (1024 * 1024)} MB. Use a smaller split of it (for LongMemEval: the oracle or S file).`);
  }
  const bytes = readFileSync(file);
  const content = bytes.toString("utf8");
  const used = format ?? detectFormat(file, content);
  if (used === null) throw new StoreError(`cannot tell the dataset format of ${basename(file)}. Give --format ${BENCHMARK_FORMATS.join("|")}.`);
  const all = loadCases(content, used);

  const skipped = { no_evidence: 0, empty_question: 0, evidence_not_in_haystack: 0, over_limit: 0 };
  const usable = [];
  for (const item of all) {
    if (item.question.trim() === "") skipped.empty_question += 1;
    else if (item.gold.length === 0) skipped.no_evidence += 1;
    else if (!item.gold.some((g) => item.haystack.docs.some((d) => d.id === g))) skipped.evidence_not_in_haystack += 1;
    else if (limit !== null && usable.length >= limit) skipped.over_limit += 1;
    else usable.push(item);
  }

  const total = blank();
  const byType = new Map();
  let open = null; // the one haystack on disk: { key, dir, owner }
  const built = { haystacks: 0, passages: 0, memories: 0, passages_refused_parts: 0 };
  const root = mkdtempSync(join(tempRoot, "stashpad-bench-"));
  try {
    for (const item of usable) {
      if (open === null || open.key !== item.haystack.key) {
        // Questions arrive grouped by haystack, so one store at a time is enough.
        if (open !== null) rmSync(open.dir, { recursive: true, force: true });
        built.haystacks += 1;
        const dir = join(root, `h${built.haystacks}`);
        const made = buildStore(dir, item.haystack.docs);
        open = { key: item.haystack.key, dir, owner: made.owner };
        built.passages += item.haystack.docs.length;
        built.memories += made.memories;
        built.passages_refused_parts += made.refused;
      }
      const { dir, owner } = open;
      let hits = [];
      try {
        hits = searchMemories(dir, item.question, { limit: SEARCH_LIMIT, today: DAY }).results;
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
      }
      const ranked = [];
      for (const hit of hits) {
        const passage = owner.get(hit.id);
        if (passage !== undefined && !ranked.includes(passage)) ranked.push(passage);
      }
      const gold = [...new Set(item.gold)];
      const first = ranked.findIndex((id) => gold.includes(id));
      const reciprocal = first >= 0 && first < KS.at(-1) ? 1 / (first + 1) : 0;
      if (!byType.has(item.type)) byType.set(item.type, blank());
      for (const sum of [total, byType.get(item.type)]) {
        sum.questions += 1;
        sum.mrr += reciprocal;
        for (const k of KS) {
          const top = ranked.slice(0, k);
          const found = gold.filter((g) => top.includes(g)).length;
          if (found > 0) sum.hit[k] += 1;
          sum.recall[k] += found / gold.length;
        }
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }

  return {
    tool: "stashpad",
    version: VERSION,
    benchmark: used,
    dataset: { file: basename(file), bytes: size, sha256: createHash("sha256").update(bytes).digest("hex") },
    method: "retrieval only: BM25 word search over a temporary store, no language model, no LLM judge",
    models: "none",
    passage: used === "longmemeval" ? "one chat session" : used === "locomo" ? "one dialogue turn" : "one line with id and text",
    questions: { in_file: all.length, scored: total.questions, skipped },
    store: built,
    metrics: finish(total),
    by_type: Object.fromEntries([...byType.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([type, sum]) => [type, finish(sum)])),
    definitions: {
      hit_at_k: "share of questions with at least one evidence passage in the top k passages",
      recall_at_k: "share of a question's evidence passages in the top k, averaged over questions",
      mrr: `1 / rank of the first evidence passage, 0 when it is not in the top ${KS.at(-1)}, averaged over questions`,
    },
    notes:
      "Retrieval scores are not the answer accuracy that papers report for this benchmark; do not compare them with LLM-judged numbers. Questions without evidence in the haystack (for example abstention questions) are skipped and counted.",
  };
}
