// Imports memories from a text export or JSON Lines. Every imported memory waits for review.
import { createHash } from "node:crypto";
import { parseGraph } from "./import-graph.mjs";
import { QUEUE_FULL, StoreError, saveMany } from "./store.mjs";

// JSON Lines: one object per line with id, kind, text, and optional valid_from and source_ref.
// Plain text: each paragraph (separated by a blank line) becomes one fact.
export function parseImport(content, format) {
  const items = [];
  const errors = [];
  if (content.startsWith("\uFEFF")) content = content.slice(1);

  if (format === "mcp-memory") return parseGraph(content);

  if (format === "jsonl") {
    content.split("\n").forEach((line, index) => {
      if (line.trim() === "") return;
      try {
        const item = JSON.parse(line);
        items.push({
          id: String(item.id ?? ""),
          kind: String(item.kind ?? "fact"),
          text: String(item.text ?? ""),
          validFrom: item.valid_from ?? undefined,
          sourceRef: item.source_ref ?? undefined,
          validTo: item.valid_to ?? undefined,
        });
      } catch {
        errors.push({ line: index + 1, reason: "not valid JSON" });
      }
    });
    return { items, errors };
  }

  if (format === "text") {
    content
      .replace(/\r\n/g, "\n")
      .split(/\n\s*\n/)
      .map((paragraph) => paragraph.trim())
      .filter((paragraph) => paragraph !== "")
      .forEach((paragraph) => {
        const digest = createHash("sha256").update(paragraph).digest("hex").slice(0, 10);
        items.push({ id: `import-${digest}`, kind: "fact", text: paragraph, validFrom: undefined, sourceRef: undefined });
      });
    return { items, errors };
  }

  throw new StoreError(`unknown format "${format}". Use jsonl, text or mcp-memory.`);
}

// Every item goes through the normal save path, so it is checked and queued for review. The store
// is locked and read once for the whole import. The result says how many items the file held
// (total), which were queued, which were skipped and why, and how many of the skipped ones were
// turned away only because the review queue was full (queue_full).
export function importMemories(dir, content, { format, sourceRef, today }) {
  const { items, errors } = parseImport(content, format);
  const queued = [];
  const skipped = errors.map((e) => ({ id: `line ${e.line}`, reason: e.reason }));
  let queueFull = 0;

  const inputs = [];
  for (const item of items) {
    // An ended memory from an export is history, not a current fact, so it is not imported as one.
    if (item.validTo) {
      skipped.push({ id: item.id || "(no id)", reason: "already ended in the export; only current facts are imported" });
      continue;
    }
    inputs.push({
      id: item.id,
      kind: item.kind,
      text: item.text,
      sourceType: "tool",
      sourceRef: item.sourceRef === undefined ? sourceRef : String(item.sourceRef),
      validFrom: item.validFrom,
    });
  }
  for (const { input, error } of inputs.length > 0 ? saveMany(dir, inputs, today) : []) {
    if (error === undefined) {
      queued.push(input.id);
      continue;
    }
    if (error.message === QUEUE_FULL) queueFull += 1;
    skipped.push({ id: input.id || "(no id)", reason: error.message.split("\n")[0] });
  }
  return { queued, skipped, total: items.length + errors.length, queue_full: queueFull };
}
