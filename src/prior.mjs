// A ranking prior from how memories were used. Search ranks by words (BM25); this multiplies that
// score by a small factor built only from data the store already keeps:
//   feedback.jsonl     the latest signal per memory: helpful lifts it, stale or wrong lowers it
//   .sessions/shown.jsonl   how often an agent or person opened it by id (get): a little lift
//   last_confirmed_at  an agent, tool or web memory nobody confirmed for more than 90 days fades
// The factor stays between 0.5 and 1.3, so words still decide; it only orders near-equal matches and
// pushes doubtful memories down. A pinned memory is never lowered. Fixed rules, no model; every
// reason is listed, so `--explain` can show why a memory moved. Never fails a search: unreadable
// data means no prior (factor 1).
import { readFeedback } from "./feedback.mjs";
import { readPins } from "./pins.mjs";
import { readShown } from "./shown.mjs";
import { todayIso } from "./store.mjs";

export const HELPFUL_STEP = 0.1;
export const HELPFUL_MAX = 0.2;
export const OPENED_STEP = 0.02;
export const OPENED_MAX = 0.1;
export const STALE_FACTOR = 0.8;
export const WRONG_FACTOR = 0.6;
export const FADE_AFTER_DAYS = 90;
export const FADE_FULL_DAYS = 365;
export const FADE_MAX = 0.15;

const quiet = (read, fallback) => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const round = (n) => Math.round(n * 100) / 100;

// Reads the usage data once and returns a function: entry -> { factor, reasons }.
export function usePrior(dir, { today = todayIso() } = {}) {
  const latest = new Map();
  const helpful = new Map();
  for (const f of quiet(() => readFeedback(dir), [])) {
    if (typeof f.id !== "string") continue;
    latest.set(f.id, f.signal);
    if (f.signal === "helpful") helpful.set(f.id, (helpful.get(f.id) ?? 0) + 1);
    else helpful.delete(f.id); // a later stale or wrong takes the earlier praise back
  }
  const opened = new Map();
  for (const e of quiet(() => readShown(dir), [])) {
    if (e.event !== "mcp get" && e.event !== "cli get") continue;
    for (const id of Array.isArray(e.ids) ? e.ids : []) opened.set(id, (opened.get(id) ?? 0) + 1);
  }
  const pinned = new Set(quiet(() => readPins(dir), []));

  return (entry) => {
    const reasons = [];
    let factor = 1;
    const signal = latest.get(entry.id);
    if (signal === "helpful") {
      const lift = Math.min(HELPFUL_MAX, HELPFUL_STEP * (helpful.get(entry.id) ?? 1));
      factor += lift;
      reasons.push(`marked helpful ${helpful.get(entry.id) ?? 1}x: +${round(lift)}`);
    }
    const gets = opened.get(entry.id) ?? 0;
    if (gets > 0) {
      const lift = Math.min(OPENED_MAX, OPENED_STEP * gets);
      factor += lift;
      reasons.push(`opened ${gets}x: +${round(lift)}`);
    }
    if (signal === "stale") {
      factor *= STALE_FACTOR;
      reasons.push(`marked stale: x${STALE_FACTOR}`);
    }
    if (signal === "wrong") {
      factor *= WRONG_FACTOR;
      reasons.push(`marked wrong: x${WRONG_FACTOR}`);
    }
    const age = entry.meta.source_type === "user" ? 0 : daysBetween(entry.meta.last_confirmed_at, today);
    if (age > FADE_AFTER_DAYS) {
      const fade = FADE_MAX * Math.min(1, (age - FADE_AFTER_DAYS) / (FADE_FULL_DAYS - FADE_AFTER_DAYS));
      factor *= 1 - fade;
      reasons.push(`not confirmed for ${age} days: x${round(1 - fade)}`);
    }
    if (pinned.has(entry.id) && factor < 1) {
      factor = 1;
      reasons.push("pinned: never lowered");
    }
    return { factor: round(factor), reasons, pinned: pinned.has(entry.id) };
  };
}
