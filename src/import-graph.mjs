// The reference MCP memory server writes one entity or relation per line.
import { createHash } from "node:crypto";
import { isValidId } from "./memory-format.mjs";
import { findSecrets } from "./security.mjs";

export function guessImportFormat(file, content) {
  const fallback = file.endsWith(".jsonl") ? "jsonl" : "text";
  if (fallback === "text" && !file.endsWith(".json")) return fallback;
  let found = false;
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record?.type !== "entity" && record?.type !== "relation") return fallback;
      found = true;
    } catch {
      return fallback;
    }
  }
  return found ? "mcp-memory" : fallback;
}

function entityId(name, used) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (isValidId(slug) && !slug.startsWith("forget-") && !used.has(slug) && !findSecrets(name).length) return slug;
  const digest = createHash("sha256").update(name).digest("hex").slice(0, 10);
  return "entity-" + digest;
}

const present = (value) => typeof value === "string" && value.trim() !== "";
const quote = (name) => "`" + name + "`";
const sentence = (text) => /[.!?。！？]$/u.test(text) ? text : text + ".";

export function parseGraph(content) {
  const entities = new Map();
  const relations = [];
  const errors = [];
  content.split("\n").forEach((raw, index) => {
    if (!raw.trim()) return;
    const line = index + 1;
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      errors.push({ line, reason: "not valid JSON" });
      return;
    }
    if (row?.type === "entity" && present(row.name) && present(row.entityType)
        && Array.isArray(row.observations) && row.observations.every(present)) {
      if (entities.has(row.name)) errors.push({ line, reason: "duplicate entity name" });
      else entities.set(row.name, { row, outgoing: [] });
    } else if (row?.type === "relation" && [row.from, row.to, row.relationType].every(present)) {
      relations.push({ line, row });
    } else {
      errors.push({ line, reason: "expected an MCP memory entity or relation" });
    }
  });

  // Relations can precede their source, and the target need not be in the export.
  for (const { line, row } of relations) {
    const source = entities.get(row.from);
    if (!source) errors.push({ line, reason: "relation source is missing from the graph" });
    else if (findSecrets(row.relationType).length) errors.push({ line, reason: "relation type looks like a secret" });
    else source.outgoing.push(quote(row.from) + " " + row.relationType.replaceAll("_", " ") + " " + quote(row.to) + ".");
  }

  const used = new Set();
  const items = [];
  for (const [name, { row, outgoing }] of entities) {
    const id = entityId(name, used);
    used.add(id);
    const observations = row.observations.map(sentence).join(" ");
    const description = quote(name) + " (" + row.entityType + "): " + observations;
    items.push({ id, kind: "fact", text: [description.trimEnd(), ...outgoing].join("\n") });
  }
  return { items, errors };
}
