// Exports for other tools: the same memories as files another program reads. Export only: nothing
// here reads those formats back. Each exporter returns { files: [{ name, text }], count, skipped };
// the command line writes them into a new folder.
//   obsidian       a vault folder: one note per memory with properties, [[links]] and an index note.
//   claude-memory  a Claude Code memory folder: MEMORY.md as the index and one file per memory with
//                  name, description and type.
//   cursor-mdc     Cursor project rules (.mdc): pinned memories always apply, a memory anchored to
//                  files applies to those files (globs), the rest are grouped by kind.
// The text of a memory is copied as it is. In Cursor and Claude Code these files are read as
// guidance, so export only what you would want an agent to follow.
import { readAnchors } from "./anchors.mjs";
import { allLinks } from "./links.mjs";
import { KINDS, isReservedWindowsId } from "./memory-format.mjs";
import { readPins } from "./pins.mjs";
import { isCurrent, readEntries, todayIso } from "./store.mjs";

export const VENDOR_FORMATS = ["obsidian", "claude-memory", "cursor-mdc"];

const quote = (value) => JSON.stringify(String(value ?? ""));
const firstLine = (body) => body.split("\n")[0].trim();
const clip = (s, max) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
// A file name for an id that Windows would refuse gets an underscore.
const fileStem = (id) => (isReservedWindowsId(id) ? `${id}_` : id);

function load(dir, { includeEnded = false, today = todayIso() } = {}) {
  const { entries, skipped } = readEntries(dir);
  const chosen = entries.filter((e) => includeEnded || isCurrent(e.meta, today));
  let pins = [];
  try {
    pins = readPins(dir);
  } catch {
    pins = [];
  }
  return { entries, chosen, skipped, pins, today };
}

function obsidian(dir, options) {
  const { entries, chosen, skipped, pins, today } = load(dir, options);
  const exported = new Set(chosen.map((e) => e.id));
  const links = allLinks(dir, entries);
  const wiki = (id) => (exported.has(id) ? `[[${fileStem(id)}]]` : `\`${id}\``);
  const files = chosen.map((e) => {
    const m = e.meta;
    const front = [
      "---",
      `id: ${quote(e.id)}`,
      `kind: ${m.kind}`,
      `tags: [stashpad, stashpad/${m.kind}${isCurrent(m, today) ? "" : ", stashpad/ended"}]`,
      `created: ${m.created_at}`,
      `valid_from: ${m.valid_from}`,
      `valid_to: ${m.valid_to ?? ""}`,
      `source_type: ${m.source_type}`,
      `source: ${quote(m.source_ref)}`,
      `trust: ${m.trust}`,
      `last_confirmed: ${m.last_confirmed_at}`,
      `pinned: ${pins.includes(e.id)}`,
      "---",
    ];
    const related = [];
    if (m.supersedes) related.push(`- replaces ${wiki(m.supersedes)}`);
    if (m.superseded_by) related.push(`- replaced by ${wiki(m.superseded_by)}`);
    for (const l of links) {
      if (!l.stored) continue; // a [[mention]] is already a link in the text
      if (l.from === e.id) related.push(`- ${l.type} ${wiki(l.to)}`);
      else if (l.to === e.id) related.push(`- ${l.type} (from) ${wiki(l.from)}`);
    }
    return { name: `${fileStem(e.id)}.md`, text: `${front.join("\n")}\n\n${e.body}\n${related.length ? `\n## Links\n\n${related.join("\n")}\n` : ""}` };
  });
  const index = ["# Stashpad memories", "", `Exported ${today}. ${chosen.length} memories. Edit them in Stashpad, not here: this folder is a copy.`, ""];
  for (const kind of KINDS) {
    const rows = chosen.filter((e) => e.meta.kind === kind);
    if (rows.length === 0) continue;
    index.push(`## ${kind}`, "");
    for (const e of rows) index.push(`- [[${fileStem(e.id)}]]${isCurrent(e.meta, today) ? "" : ` (ended ${e.meta.valid_to})`}: ${clip(firstLine(e.body), 120)}`);
    index.push("");
  }
  files.push({ name: "_stashpad-index.md", text: `${index.join("\n")}` });
  return { files, count: chosen.length, skipped };
}

const CLAUDE_TYPE = { preference: "feedback", decision: "project", fact: "project", task: "project" };

function claudeMemory(dir, options) {
  const { chosen, skipped, pins, today } = load(dir, { ...options, includeEnded: false });
  const ordered = [...chosen.filter((e) => pins.includes(e.id)), ...chosen.filter((e) => !pins.includes(e.id))];
  const files = ordered.map((e) => ({
    name: `${fileStem(e.id)}.md`,
    text: [
      "---",
      `name: ${e.id}`,
      `description: ${quote(clip(firstLine(e.body), 150))}`,
      `type: ${CLAUDE_TYPE[e.meta.kind] ?? "project"}`,
      "---",
      "",
      e.body,
      "",
      `Source: ${e.meta.source_type} (${e.meta.trust}): ${e.meta.source_ref}. Valid from ${e.meta.valid_from}; last confirmed ${e.meta.last_confirmed_at}. Exported from Stashpad on ${today}.`,
      "",
    ].join("\n"),
  }));
  const index = ordered.map((e) => `- [${e.id}](${fileStem(e.id)}.md) — ${clip(firstLine(e.body), 110)}`);
  files.unshift({ name: "MEMORY.md", text: `${index.join("\n")}\n` });
  return { files, count: ordered.length, skipped };
}

const globOf = (path) => (path.endsWith("/") ? `${path}**` : path);

function mdc({ description, globs = null, always = false, title, rows }) {
  const front = ["---", `description: ${description}`, ...(globs ? [`globs: ${globs}`] : []), `alwaysApply: ${always}`, "---"];
  return `${front.join("\n")}\n\n# ${title}\n\n${rows.join("\n")}\n`;
}

const bullet = (e) => `- ${e.body.split("\n").join("\n  ")} (${e.id})`;
// One line of text for a frontmatter value: no line breaks, no colon-space that YAML would read as a key.
const plain = (s) => s.replace(/\s+/g, " ").replace(/: /g, " - ").replace(/^[-?:,[\]{}#&*!|>'"%@`]+/, "").trim();

function cursorMdc(dir, options) {
  const { chosen, skipped, pins } = load(dir, { ...options, includeEnded: false });
  const anchors = readAnchors(dir);
  const files = [];
  const used = new Set();
  const pinned = chosen.filter((e) => pins.includes(e.id));
  if (pinned.length > 0) {
    files.push({ name: "stashpad-pinned.mdc", text: mdc({ description: "Rules pinned in Stashpad; they hold in every session.", always: true, title: "Pinned rules", rows: pinned.map(bullet) }) });
    for (const e of pinned) used.add(e.id);
  }
  for (const e of chosen) {
    if (used.has(e.id) || !anchors[e.id]) continue;
    const globs = Object.keys(anchors[e.id]).filter((p) => !p.includes(",")).map(globOf);
    if (globs.length === 0) continue;
    used.add(e.id);
    files.push({ name: `stashpad-${fileStem(e.id)}.mdc`, text: mdc({ description: plain(clip(firstLine(e.body), 150)), globs: globs.join(","), title: e.id, rows: [e.body] }) });
  }
  for (const kind of KINDS) {
    const rows = chosen.filter((e) => e.meta.kind === kind && !used.has(e.id));
    if (rows.length === 0) continue;
    files.push({ name: `stashpad-${kind}s.mdc`, text: mdc({ description: `Project ${kind}s recorded in Stashpad. Read when the work touches what they are about.`, title: `${kind[0].toUpperCase()}${kind.slice(1)}s`, rows: rows.map(bullet) }) });
  }
  return { files, count: chosen.length, skipped };
}

export function vendorExport(dir, format, options = {}) {
  if (format === "obsidian") return obsidian(dir, options);
  if (format === "claude-memory") return claudeMemory(dir, options);
  if (format === "cursor-mdc") return cursorMdc(dir, options);
  throw new Error(`unknown vendor format ${format}`);
}
