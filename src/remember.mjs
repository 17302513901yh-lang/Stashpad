// Explicit "remember" capture: when the user says "remember that …", "from now on …", "always …" or
// "never …" (English), or "onthoud dat …", "vanaf nu …", "altijd …" or "nooit …" (Dutch), the session
// hooks (pre-compact, session-end) propose that sentence as a memory. It only ever lands in the review
// queue: a person accepts or rejects it, like any other write that did not come from the command line.
// Fixed rules, no model. A sentence with a secret is refused by the normal save path; a sentence that
// was proposed before (waiting, accepted or rejected) is not proposed again; at most MAX_PER_SESSION
// proposals per session.
import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readSync } from "node:fs";
import { basename, join } from "node:path";
import { StoreError } from "./errors.mjs";
import { readSession, updateSession } from "./sessions.mjs";
import { saveMemory } from "./store.mjs";

export const MAX_PER_SESSION = 3;
export const REMEMBER_PREFIX = "remember-";
const MIN_CHARS = 12;
const MAX_CHARS = 300;
const MAX_SENTENCES = 400;

// Words a person puts in front before getting to the point.
const LEAD_INS = ["please", "ok", "okay", "and", "also", "so", "oh", "hey", "claude", "graag", "en", "ook", "dus", "alsjeblieft"];

// [words the sentence starts with, keep the trigger in the memory text?]. Dutch "onthoud dat" keeps it:
// the clause after it has verb-last word order and does not read as a sentence on its own.
const TRIGGERS = [
  ["remember that", false],
  ["remember to", true],
  ["remember:", false],
  ["remember this:", false],
  ["keep in mind that", false],
  ["from now on", true],
  ["always", true],
  ["never", true],
  ["onthoud dat", true],
  ["onthoud:", false],
  ["onthou dat", true],
  ["vanaf nu", true],
  ["altijd", true],
  ["nooit", true],
];
// "never mind" and "nooit meer gezien"-style small talk are not rules.
const NOT_A_RULE = ["never mind", "nevermind", "always nice", "always a pleasure", "nooit gedacht", "altijd leuk", "altijd goed"];

function sentencesOf(text) {
  const out = [];
  let current = "";
  const push = () => {
    const s = current.replace(/\s+/g, " ").trim();
    if (s) out.push(s);
    current = "";
  };
  for (let i = 0; i < text.length && out.length < MAX_SENTENCES; i += 1) {
    const ch = text[i];
    if (ch === "\n" || ch === "\r") {
      push();
      continue;
    }
    current += ch;
    const next = text[i + 1];
    if ((ch === "." || ch === "!" || ch === "?") && (next === undefined || next === " " || next === "\n" || next === "\r" || next === "\t")) push();
  }
  push();
  return out;
}

function stripLeadIns(sentence) {
  let s = sentence.replace(/^[-*>\s"'“‘]+/, "");
  for (let round = 0; round < 3; round += 1) {
    const lower = s.toLowerCase();
    const lead = LEAD_INS.find((w) => lower.startsWith(w) && /^[\s,:!]/.test(lower.slice(w.length)));
    if (!lead) break;
    s = s.slice(lead.length).replace(/^[\s,:!]+/, "");
  }
  return s;
}

const upperFirst = (s) => (s === "" ? s : s[0].toUpperCase() + s.slice(1));

// The memory text for one sentence, or null when it is not an explicit "remember".
export function rememberText(sentence) {
  if (typeof sentence !== "string") return null;
  const s = stripLeadIns(sentence.trim());
  if (s.endsWith("?")) return null;
  const lower = s.toLowerCase();
  if (NOT_A_RULE.some((phrase) => lower.startsWith(phrase))) return null;
  for (const [trigger, keep] of TRIGGERS) {
    if (!lower.startsWith(trigger)) continue;
    const after = s.slice(trigger.length);
    // The trigger must end at a word boundary: "always" matches, "alwayson" does not.
    if (!trigger.endsWith(":") && after !== "" && !/^[\s,:]/.test(after)) continue;
    const rest = after.replace(/^[\s,:]+/, "").trim();
    const text = keep ? upperFirst(s) : upperFirst(rest);
    const words = rest.split(/\s+/).filter(Boolean).length;
    if (words < 2 || text.length < MIN_CHARS || text.length > MAX_CHARS) return null;
    return /[.!]$/.test(text) ? text : `${text}.`;
  }
  return null;
}

// Every explicit "remember" in what the user said. said: [{ line, text }] (line: 1-based transcript line, or null).
export function findRemembers(said) {
  const found = [];
  const seen = new Set();
  for (const message of said ?? []) {
    if (typeof message?.text !== "string") continue;
    for (const sentence of sentencesOf(message.text)) {
      const text = rememberText(sentence);
      if (text === null) continue;
      const key = text.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      found.push({ text, line: Number.isInteger(message.line) ? message.line : null });
    }
  }
  return found;
}

export function rememberId(text) {
  return `${REMEMBER_PREFIX}${createHash("sha256").update(text.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex").slice(0, 12)}`;
}

// How many line breaks sit before a byte offset of a file (so a tail line gets its real line number).
export function linesBefore(path, offset) {
  if (!offset || offset <= 0) return 0;
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let count = 0;
    let at = 0;
    while (at < offset) {
      const read = readSync(fd, buffer, 0, Math.min(buffer.length, offset - at), at);
      if (read <= 0) break;
      for (let i = 0; i < read; i += 1) if (buffer[i] === 10) count += 1;
      at += read;
    }
    return count;
  } finally {
    closeSync(fd);
  }
}

function wasProposedBefore(dir, id) {
  if (existsSync(join(dir, `${id}.md`)) || existsSync(join(dir, "pending", `${id}.md`))) return true;
  return existsSync(join(dir, "rejected", `${id}.md`));
}

// Proposes the explicit "remember" sentences of one session. Never throws; returns what happened.
//   said: [{ line, text }] from the transcript summary; transcript: its path (only the file name is kept);
//   tailStart: the byte offset where the summary started reading, so lines get their number in the whole file.
export function captureRemembers(dir, said, { transcript = null, session = null, tailStart = 0 } = {}) {
  const result = { queued: [], skipped: [] };
  try {
    const found = findRemembers(said);
    if (found.length === 0) return result;
    let lineOffset = 0;
    try {
      if (tailStart > 0 && typeof transcript === "string") lineOffset = linesBefore(transcript, tailStart);
    } catch {
      lineOffset = 0;
    }
    let used = 0;
    try {
      used = Number(readSession(dir, session)?.remembered) || 0;
    } catch {
      used = 0;
    }
    const file = typeof transcript === "string" && transcript ? basename(transcript).replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 80) : "session";
    for (const item of found) {
      const id = rememberId(item.text);
      if (wasProposedBefore(dir, id)) {
        result.skipped.push({ id, reason: "proposed before" });
        continue;
      }
      if (used >= MAX_PER_SESSION) {
        result.skipped.push({ id, reason: `over the limit of ${MAX_PER_SESSION} per session` });
        continue;
      }
      const line = item.line === null ? null : item.line + lineOffset;
      try {
        saveMemory(dir, {
          id,
          kind: "preference",
          text: item.text,
          sourceType: "tool",
          sourceRef: `transcript ${file}${line === null ? "" : `, line ${line}`} (the user said this; proposed by the session hook)`,
        });
        used += 1;
        result.queued.push(id);
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
        result.skipped.push({ id, reason: error.message.split("\n")[0] });
      }
    }
    if (result.queued.length > 0 && session) {
      try {
        updateSession(dir, session, (s) => (s.remembered = used));
      } catch {
        // the count is a convenience; the queue limit still holds
      }
    }
  } catch {
    // a hook must never fail the agent
  }
  return result;
}
