// <private>…</private> spans: text a person marks as not to be kept. A handoff or an automatic session
// summary drops the span before it is stored; "save" refuses the whole text, because a memory is kept
// as written and silently cutting it would change what it says. Tags match in any letter case; a
// <private> that is never closed hides everything after it. Plain scanning, no regular expression.
const OPEN = "<private>";
const CLOSE = "</private>";

export const PRIVATE_REFUSAL =
  "not saved: the text holds a <private> span. Text marked private is never stored. Remove the span (and what is inside it) and save again.";

export function hasPrivate(text) {
  if (typeof text !== "string") return false;
  const lower = text.toLowerCase();
  return lower.includes(OPEN) || lower.includes(CLOSE);
}

// Returns { text, removed }: the text without its private spans, and how many spans were cut.
export function stripPrivate(text) {
  if (typeof text !== "string" || !hasPrivate(text)) return { text, removed: 0 };
  const lower = text.toLowerCase();
  let out = "";
  let removed = 0;
  let at = 0;
  for (;;) {
    const open = lower.indexOf(OPEN, at);
    if (open === -1) break;
    out += text.slice(at, open);
    removed += 1;
    const close = lower.indexOf(CLOSE, open + OPEN.length);
    if (close === -1) {
      at = text.length;
      break;
    }
    at = close + CLOSE.length;
  }
  out += text.slice(at);
  // A closing tag with no opening one is only a leftover: drop the tag, keep the text.
  let clean = "";
  let from = 0;
  const outLower = out.toLowerCase();
  for (;;) {
    const stray = outLower.indexOf(CLOSE, from);
    if (stray === -1) break;
    clean += out.slice(from, stray);
    from = stray + CLOSE.length;
  }
  clean += out.slice(from);
  return { text: clean.replace(/[ \t]{2,}/g, " ").trim(), removed };
}
