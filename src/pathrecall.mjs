// Recall by path: the memories anchored to the file an agent is about to edit. A decision about
// src/billing/tax.ts matters most at the moment that file is changed, and the prompt may never have
// named it. Used by the pre-tool hook, so it does little: it reads anchors.json and the few memory
// files that match, and never walks the project or asks git anything.
import { realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DATA_LABEL, findInstructionLikeText } from "./security.mjs";
import { parseMemory } from "./memory-format.mjs";
import { isCurrent, readMemory } from "./store.mjs";
import { cleanPath, projectRoot, readAnchors } from "./anchors.mjs";
import { decisionLine } from "./decisions.mjs";
import { fixLine } from "./fixes.mjs";

export const DEFAULT_PATH_CHARS = 500;
export const MAX_PATH_HITS = 3;

function oneLine(text, max) {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

// The file as a project-relative path with forward slashes, or null when it is outside the project.
// The folder is resolved through links when it exists, so /tmp and /private/tmp name the same file.
export function projectPath(root, cwd, file) {
  if (typeof file !== "string" || file === "" || file.length > 1000) return null;
  const abs = isAbsolute(file) ? resolve(file) : resolve(cwd, file);
  const real = (path) => {
    try {
      return realpathSync(path);
    } catch {
      return null;
    }
  };
  const candidates = [[resolve(root), abs]];
  const folder = real(dirname(abs));
  const realRoot = real(root);
  if (folder && realRoot) candidates.push([realRoot, join(folder, basename(abs))]);
  for (const [from, to] of candidates) {
    const rel = relative(from, to);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
    const clean = cleanPath(rel.split(sep).join("/"));
    if (clean !== null) return clean;
  }
  return null;
}

// Does an anchored path cover this file? The file itself, or a folder ("src/billing/") above it.
export const covers = (anchor, path) => anchor === path || (anchor.endsWith("/") && path.startsWith(anchor));

// Returns { text, hits, path }: a short block naming the current memories anchored to the file
// (decisions first, a memory about the file itself before one about a folder above it), or an
// empty text. Memories that read like instructions are left out, as in the brief.
export function recallForFile(dir, file, { cwd = process.cwd(), exclude = [], limit = MAX_PATH_HITS, maxChars = DEFAULT_PATH_CHARS } = {}) {
  const none = { text: "", hits: [], path: null };
  const anchors = readAnchors(dir);
  if (Object.keys(anchors).length === 0) return none;
  const path = projectPath(projectRoot(dir, cwd), cwd, file);
  if (path === null) return none;
  const skip = new Set(exclude);
  const found = [];
  for (const [id, files] of Object.entries(anchors)) {
    if (skip.has(id)) continue;
    const paths = Object.keys(files).filter((anchor) => covers(anchor, path));
    if (paths.length === 0) continue;
    try {
      const { meta, body } = parseMemory(readMemory(dir, id).text);
      if (!isCurrent(meta) || findInstructionLikeText(body)) continue;
      found.push({ id, kind: meta.kind, exact: paths.includes(path), line: (meta.kind === "decision" ? decisionLine(body) : fixLine(body)) || body });
    } catch {
      // an anchor whose memory is gone or unreadable is lint's business
    }
  }
  if (found.length === 0) return { ...none, path };
  found.sort((a, b) => (b.kind === "decision") - (a.kind === "decision") || Number(b.exact) - Number(a.exact) || a.id.localeCompare(b.id));
  const lines = [DATA_LABEL, `Stashpad memories about ${path}, the file about to be changed:`];
  let used = lines.join("\n").length;
  const hits = [];
  for (const item of found) {
    if (hits.length >= limit) break;
    const line = `- [${item.kind}] ${item.id}: ${oneLine(item.line, 200)}`;
    if (used + line.length + 1 > maxChars) break;
    lines.push(line);
    used += line.length + 1;
    hits.push(item.id);
  }
  return { text: hits.length ? lines.join("\n") : "", hits, path };
}
