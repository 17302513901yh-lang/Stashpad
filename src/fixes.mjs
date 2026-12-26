// Problems that were solved before, with what did not work. The memory format stays the same: it is a
// memory of kind "fact" whose body follows a fixed layout, readable by a person and by this code:
//
//   Uploads fail on Windows with EBUSY: resource busy or locked
//   Cause: the virus scanner holds the new file open for a moment
//   Fix: retry the rename for two seconds
//   Did not work: a longer timeout; turning the file watcher off
//   Holds when: the store is on a local disk
//
// The first line is the problem as it showed itself; the labelled lines are optional, but one of Fix
// and Did not work is needed. solved.mjs finds them back from an error message.
import { slugId } from "./decisions.mjs";
import { StoreError } from "./errors.mjs";

const LABELS = { cause: "Cause", fix: "Fix", failed: "Did not work", when: "Holds when" };
const LINE = /^(Cause|Fix|Did not work|Holds when):\s*(.*)$/;
const MAX_PROBLEM = 400;
const MAX_LINE = 600;
const MAX_ATTEMPTS = 10;

function oneLine(value, what, max) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  if (text === "") return null;
  if (/[\r\n]/.test(text)) throw new StoreError(`${what} must be one line.`);
  if (text.length > max) throw new StoreError(`${what} is ${text.length} characters; the limit is ${max}.`);
  return text;
}

// "A; B" or ["A", "B; C"] -> ["A", "B", "C"]. Only a semicolon separates: an attempt can hold a comma.
export function splitAttempts(value) {
  const list = Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];
  return [...new Set(list.flatMap((v) => String(v).split(";")).map((v) => v.trim()).filter(Boolean))];
}

export function fixBody({ problem, cause = null, fix = null, failed = [], when = null }) {
  const first = oneLine(problem, "the problem", MAX_PROBLEM);
  if (!first) throw new StoreError('the problem comes first, for example: stashpad solved "Uploads fail with EBUSY" --worked "retry the rename for two seconds"');
  if (LINE.test(first)) throw new StoreError("the problem is the first line, without a label such as Fix: in front of it.");
  const attempts = splitAttempts(failed).map((a) => oneLine(a, "something that did not work", 300));
  if (attempts.length > MAX_ATTEMPTS) throw new StoreError(`at most ${MAX_ATTEMPTS} things that did not work per memory.`);
  const worked = oneLine(fix, "what worked", MAX_LINE);
  if (!worked && attempts.length === 0) throw new StoreError("give what worked, or what did not work: a problem alone does not help the next agent.");
  const lines = [first];
  const add = (key, text) => {
    if (text) lines.push(`${LABELS[key]}: ${text}`);
  };
  add("cause", oneLine(cause, "the cause", MAX_LINE));
  add("fix", worked);
  add("failed", attempts.join("; "));
  add("when", oneLine(when, "when it holds", MAX_LINE));
  return lines.join("\n");
}

// The parts of such a body, or null for a body that does not follow the layout.
export function parseFix(body) {
  const lines = String(body).split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2 || LINE.test(lines[0])) return null;
  const out = { problem: lines[0], cause: null, fix: null, did_not_work: [], holds_when: null };
  for (const line of lines.slice(1)) {
    const match = LINE.exec(line);
    if (!match) continue;
    if (match[1] === "Cause") out.cause = match[2];
    if (match[1] === "Fix") out.fix = match[2];
    if (match[1] === "Did not work") out.did_not_work = splitAttempts(match[2]);
    if (match[1] === "Holds when") out.holds_when = match[2];
  }
  return out.fix || out.did_not_work.length ? out : null;
}

// One line for recall and the brief, or null. What did not work comes right after the fix: it is what
// keeps the next agent from trying it again.
export function fixLine(body) {
  const f = parseFix(body);
  if (!f) return null;
  const extra = [];
  if (f.did_not_work.length) extra.push(`did not work: ${f.did_not_work.join("; ")}`);
  if (f.holds_when) extra.push(`holds when: ${f.holds_when}`);
  if (f.cause) extra.push(`cause: ${f.cause}`);
  return `${f.problem} -> ${f.fix ? `fix: ${f.fix}` : "not solved yet"}${extra.length ? ` (${extra.join("; ")})` : ""}`;
}

export const fixId = (problem, taken) => slugId("solved", problem, taken);

// What such a memory says about now, for verify: the fix and when it holds. The problem, its cause and
// what did not work tell of then: a file named there may be gone because of the fix. Any other memory
// is returned as it is.
export function standingText(body) {
  if (parseFix(body) === null) return body;
  return String(body).split("\n").map((l) => LINE.exec(l.trim())).filter((m) => m && (m[1] === "Fix" || m[1] === "Holds when")).map((m) => m[2]).join("\n");
}
