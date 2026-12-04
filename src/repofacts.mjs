// What the repository says about itself, for verify.mjs: which scripts, make targets, packages and
// runtime versions its manifests name, whether a path exists and where a file of that name is now,
// and the text of a project file. Read-only and lazy: a manifest is parsed the first time a claim
// needs it, once per round. Paths go through anchors.mjs (inside the project, no links out, at most
// 5 MB a file), and one round reads at most MAX_READ_BYTES of file text.
//
// Manifests read: package.json (the root one; in a workspace also the nested ones), Makefile,
// requirements*.txt in the project folder, pyproject.toml, Cargo.toml, go.mod, .nvmrc, .node-version, .python-version.
// They are parsed line by line with fixed rules; a manifest this cannot read counts as not there.
import { readFileSync, readdirSync } from "node:fs";
import { anchorContext, locate } from "./anchors.mjs";

export const MAX_READ_BYTES = 20 * 1024 * 1024;
const MAX_NESTED_MANIFESTS = 40;
const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];
const RUNTIME_NAMES = { node: "node", "node.js": "node", nodejs: "node", python: "python", python3: "python", go: "go", golang: "go" };

const pyName = (name) => name.toLowerCase().replace(/[._]+/g, "-");

// The lowest version a manifest's range allows: { parts: [1, 2, 3], atLeast } or null when the
// range names no number ("*", "latest", "workspace:*", a git URL).
export function parseSpec(spec) {
  let text = String(spec ?? "").trim();
  if (text === "" || text.includes("://") || /^(?:git|file|link|github):/i.test(text)) return null;
  text = text.replace(/^(?:workspace|npm):/i, "");
  if (text.includes("@")) text = text.split("@").at(-1);
  const match = /(\d{1,6})(?:\.(\d{1,6}))?(?:\.(\d{1,6}))?/.exec(text);
  if (!match) return null;
  return { parts: match.slice(1).filter((p) => p !== undefined).map(Number), atLeast: /^\s*>=?/.test(text) };
}

// Does a version a memory names agree with a manifest's range? true, false, or null (cannot tell).
// Only the parts the memory names are compared: "express 4" agrees with "^4.18.2".
export function versionAgrees(claimed, plus, spec) {
  const parsed = parseSpec(spec);
  if (parsed === null) return null;
  const want = String(claimed).split(".").map(Number);
  const have = parsed.parts;
  const compare = () => {
    for (let i = 0; i < want.length; i += 1) {
      const h = have[i] ?? 0;
      if (want[i] !== h) return want[i] < h ? -1 : 1;
    }
    return 0;
  };
  const order = compare(); // -1: the memory names an older version than the manifest's lowest
  if (order === 0) return true;
  if (parsed.atLeast) return order > 0; // ">=18" allows 20
  if (plus) return order < 0; // "Node 20+" agrees with 22
  return false;
}

function parsePackageJson(text) {
  try {
    const data = JSON.parse(text);
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function tomlTables(text, visit) {
  let table = "";
  let array = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (line === "" || line.startsWith("#")) continue;
    const header = /^\[{1,2}([^\]]{1,120})\]{1,2}$/.exec(line);
    if (header) {
      table = header[1].trim();
      array = null;
      continue;
    }
    if (array !== null) {
      visit(table, array, line, true);
      if (line.includes("]")) array = null;
      continue;
    }
    const key = /^([A-Za-z0-9_."-]{1,80})\s*=\s*(.*)$/.exec(line);
    if (!key) continue;
    const name = key[1].replace(/^"|"$/g, "");
    if (key[2].startsWith("[") && !key[2].includes("]")) array = name;
    visit(table, name, key[2], false);
  }
}

const quotedStrings = (text) => [...text.matchAll(/"([^"\n]{1,200})"|'([^'\n]{1,200})'/g)].map((m) => m[1] ?? m[2]);
const PY_REQUIREMENT = /^([A-Za-z0-9][A-Za-z0-9._-]{0,80})\s*(?:\[[^\]]{0,80}\])?\s*([=<>!~^][^;#]{0,80})?/;

// One round's view of the repository. context is an anchorContext (its file list and hash cache
// are shared with the anchor checks of the same round).
export function repoFacts(root, context = anchorContext(root)) {
  let read = 0;
  const texts = new Map();
  let manifests = null;

  const kindOf = (path) => {
    try {
      const where = locate(root, path);
      return where.abs ? where.kind : null;
    } catch {
      return null;
    }
  };

  // The text of a project file, or null (missing, refused, binary, or over the round's budget).
  const readText = (path) => {
    if (texts.has(path)) return texts.get(path);
    let text = null;
    try {
      const where = locate(root, path);
      if (where.abs && where.kind === "file") {
        const buffer = readFileSync(where.abs);
        if (read + buffer.length <= MAX_READ_BYTES && !buffer.subarray(0, 8000).includes(0)) {
          read += buffer.length;
          text = buffer.toString("utf8").replace(/\r\n/g, "\n");
        }
      }
    } catch {
      text = null;
    }
    texts.set(path, text);
    return text;
  };

  const load = () => {
    if (manifests !== null) return manifests;
    const m = { files: [], scripts: new Map(), make: null, deps: new Map(), runtimes: new Map(), rootDependencies: null };
    const dep = (name, spec, file, key = name.toLowerCase()) => {
      if (!m.deps.has(key)) m.deps.set(key, []);
      m.deps.get(key).push({ name, spec: String(spec ?? ""), file });
    };
    const runtime = (name, spec, file) => {
      if (!m.runtimes.has(name)) m.runtimes.set(name, []);
      m.runtimes.get(name).push({ spec: String(spec).trim(), file });
    };
    // Nested package.json files count only in a workspace (the root names "workspaces", or pnpm's
    // workspace file is there): then, and only then, the project's files are listed.
    const rootData = parsePackageJson(readText("package.json") ?? "");
    let nested = [];
    if (rootData?.workspaces !== undefined || kindOf("pnpm-workspace.yaml") === "file") {
      try {
        nested = context.files().filter((f) => f.endsWith("/package.json")).slice(0, MAX_NESTED_MANIFESTS);
      } catch {
        nested = [];
      }
    }
    let top = [];
    try {
      top = readdirSync(root).sort();
    } catch {
      top = [];
    }
    for (const file of ["package.json", ...nested]) {
      const data = parsePackageJson(readText(file) ?? "");
      if (!data) continue;
      m.files.push(file);
      if (data.scripts && typeof data.scripts === "object") for (const name of Object.keys(data.scripts)) if (!m.scripts.has(name)) m.scripts.set(name, file);
      for (const field of DEP_FIELDS) {
        if (data[field] && typeof data[field] === "object") for (const [name, spec] of Object.entries(data[field])) dep(name, typeof spec === "string" ? spec : "", file);
      }
      if (file === "package.json") {
        m.rootDependencies = data.dependencies && typeof data.dependencies === "object" ? Object.keys(data.dependencies) : [];
        if (typeof data.engines?.node === "string") runtime("node", data.engines.node, "package.json (engines.node)");
      }
    }
    for (const file of [".nvmrc", ".node-version"]) {
      const text = readText(file);
      if (text && /\d/.test(text)) {
        m.files.push(file);
        runtime("node", text.split("\n")[0], file);
      }
    }
    const python = readText(".python-version");
    if (python && /\d/.test(python)) {
      m.files.push(".python-version");
      runtime("python", python.split("\n")[0], ".python-version");
    }
    for (const file of ["Makefile", "makefile", "GNUmakefile"]) {
      const text = readText(file);
      if (text === null) continue;
      m.files.push(file);
      m.make = { file, targets: new Set() };
      for (const line of text.split("\n")) {
        const target = /^([A-Za-z0-9][A-Za-z0-9_. -]{0,120}):(?!=)/.exec(line);
        if (target) for (const name of target[1].trim().split(/\s+/)) m.make.targets.add(name);
      }
      break;
    }
    for (const file of top.filter((f) => /^(?:dev-)?requirements[A-Za-z0-9._-]*\.txt$/.test(f)).slice(0, 10)) {
      const text = readText(file);
      if (text === null) continue;
      m.files.push(file);
      for (const line of text.split("\n")) {
        const found = PY_REQUIREMENT.exec(line.trim());
        if (found && !line.trim().startsWith("-")) dep(found[1], found[2] ?? "", file, pyName(found[1]));
      }
    }
    const pyproject = readText("pyproject.toml");
    if (pyproject !== null) {
      m.files.push("pyproject.toml");
      tomlTables(pyproject, (table, key, value, inArray) => {
        const listTable = table === "project" ? key === "dependencies" : table === "project.optional-dependencies" || table === "dependency-groups";
        if (listTable) {
          for (const item of quotedStrings(value)) {
            const found = PY_REQUIREMENT.exec(item);
            if (found) dep(found[1], found[2] ?? "", "pyproject.toml", pyName(found[1]));
          }
        } else if (!inArray && /^tool\.poetry\.(?:dependencies|dev-dependencies|group\.[^.]+\.dependencies)$/.test(table)) {
          const spec = quotedStrings(value)[0] ?? "";
          if (key === "python") runtime("python", spec, "pyproject.toml");
          else dep(key, spec, "pyproject.toml", pyName(key));
        } else if (!inArray && table === "project" && key === "requires-python") runtime("python", quotedStrings(value)[0] ?? "", "pyproject.toml (requires-python)");
      });
    }
    const cargo = readText("Cargo.toml");
    if (cargo !== null) {
      m.files.push("Cargo.toml");
      tomlTables(cargo, (table, key, value, inArray) => {
        if (inArray || !/^(?:workspace\.)?(?:dev-|build-)?dependencies$/.test(table)) return;
        const version = /version\s*=\s*"([^"]{1,60})"/.exec(value)?.[1] ?? (value.startsWith('"') ? quotedStrings(value)[0] : "");
        dep(key, version ?? "", "Cargo.toml");
      });
    }
    const gomod = readText("go.mod");
    if (gomod !== null) {
      m.files.push("go.mod");
      for (const raw of gomod.split("\n")) {
        const line = raw.replace(/\/\/.*$/, "").trim();
        const go = /^go\s+(\d[\d.]*)$/.exec(line);
        if (go) runtime("go", go[1], "go.mod");
        const need = /^(?:require\s+)?([A-Za-z0-9][A-Za-z0-9._~/-]{2,200})\s+(v\d[^\s]{0,60})$/.exec(line);
        if (need) {
          dep(need[1], need[2], "go.mod");
          const last = need[1].split("/").filter((p) => !/^v\d+$/.test(p)).at(-1);
          if (last && last !== need[1]) dep(need[1], need[2], "go.mod", last.toLowerCase());
        }
      }
    }
    manifests = m;
    return m;
  };

  return {
    root,
    kindOf,
    readText,
    get manifestFiles() {
      return load().files;
    },
    // The file that defines this package script, or null. hasScripts says whether any package.json was read.
    script(name) {
      return load().scripts.get(name) ?? null;
    },
    get hasPackageJson() {
      return load().rootDependencies !== null || load().scripts.size > 0;
    },
    get scriptNames() {
      return [...load().scripts.keys()].sort();
    },
    get make() {
      return load().make;
    },
    // Where a package is listed: [{ name, spec, file }] (empty when no manifest lists it).
    dependency(name) {
      const m = load();
      const lower = String(name).toLowerCase();
      return m.deps.get(lower) ?? m.deps.get(pyName(lower)) ?? m.deps.get(lower.replace(/\.js$/, "")) ?? [];
    },
    runtime(name) {
      const key = RUNTIME_NAMES[String(name).toLowerCase()];
      return key ? load().runtimes.get(key) ?? [] : [];
    },
    // The packages the root package.json lists under "dependencies", or null without a package.json.
    get rootDependencies() {
      return load().rootDependencies;
    },
    get hasDependencyManifest() {
      const m = load();
      return m.files.some((f) => !/^(?:Makefile|makefile|GNUmakefile|\.nvmrc|\.node-version|\.python-version)$/.test(f));
    },
    // Project files with this file name, for "where did it go". Not looked for in a round that
    // skips the search for moved files (the hooks).
    named(base) {
      if (context.moves === false) return [];
      try {
        return context.files().filter((f) => f.split("/").at(-1) === base).slice(0, 5);
      } catch {
        return [];
      }
    },
  };
}
