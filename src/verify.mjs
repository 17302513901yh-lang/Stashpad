// Truth maintenance: is a memory still true for the code as it is now? A memory that says "we use X
// in file Y" stays in the store long after the code moved on, and an agent then repeats it with
// full confidence. verify holds every current memory against the repository and against the other
// memories and gives each a verdict with the evidence for it:
//
//   confirmed     at least one thing it says was checked, and everything checked still holds
//   drifted       the ground moved (an anchored file changed or moved, someone marked it stale), but
//                 nothing it says was disproved
//   broken        something it says is no longer so: a file it names is gone, a script, make target
//                 or package it names is not in the manifests, a version differs, a name it quotes
//                 from an anchored file was there when a person confirmed it and is gone now
//   contradicted  a newer memory says the thing it relies on was replaced, or someone marked it wrong
//   unchecked     it says nothing this can check (most preferences and many decisions)
//
// What is checked, all with fixed rules (claims.mjs) and local reads (repofacts.mjs), no model:
//   anchors   the files a memory is anchored to (anchors.mjs). When a file changed, git is asked for
//             the file as it was at the last confirmation (the anchor's hash is its git blob id), so
//             the check is by region: "the lines that name parseConfig are as they were" is confirmed,
//             "parseConfig was there and is gone" is broken. Without that old copy it stays drifted.
//   text      paths, `npm run <script>`, `make <target>`, packages and versions the text names, and
//             "no dependencies".
//   memories  feedback (stale, wrong), "replaced X" in a newer memory, name@version against name@version.
//
// Nothing is ever rewritten here. A verdict lowers a memory in search (VERIFY_FACTORS) and gives it
// a trust score from 0 to 100; proposeCorrections puts a proposed fix in the review queue, where a
// person accepts or rejects it like any other write.
import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";
import { anchorContext, checkAnchors, isGlobalStore, projectRoot, readAnchors, requestAnchors } from "./anchors.mjs";
import { extractClaims, firstWord, mayContradict, namesWord, reliance } from "./claims.mjs";
import { StoreError } from "./errors.mjs";
import { readFeedback } from "./feedback.mjs";
import { standingText } from "./fixes.mjs";
import { gitBlobs } from "./git.mjs";
import { isValidId } from "./memory-format.mjs";
import { repoFacts, versionAgrees } from "./repofacts.mjs";
import { isCurrent, listPending, queueForget, readAuditLog, readEntries, saveMemory, todayIso } from "./store.mjs";

export const VERDICTS = ["confirmed", "drifted", "broken", "contradicted", "unchecked"];
// What a verdict does to a memory's place in search. Pinned memories are never lowered (rank.mjs).
export const VERIFY_FACTORS = { confirmed: 1, unchecked: 1, drifted: 0.85, broken: 0.6, contradicted: 0.5 };
export const MAX_EVIDENCE = 12;
const MAX_BLOBS = 200;
// "replaced X" terms the whole store may hold for one round, and memories kept per term.
const MAX_REPLACED_TERMS = 500;
const MAX_PER_TERM = 20;
// Feedback lines are read from a synced file: what they add to a verdict is clipped to the limits
// giveFeedback writes with.
const MAX_NOTE_CHARS = 300;
const MAX_BY_CHARS = 80;
const MAX_WHY_CHARS = 400;
const MAX_EXTRA_GIT_CALLS = 20;
// Trust score: where the memory came from, then what the checks and people said about it.
const BASE_TRUST = { "user-stated": 80, "agent-inferred": 60, external: 50 };
const VERDICT_POINTS = { confirmed: 15, unchecked: 0, drifted: -20, broken: -45, contradicted: -50 };
const FADE_AFTER_DAYS = 90;
const FADE_FULL_DAYS = 365;
const FADE_MAX = 15;
const MANIFESTS = new Set(["package.json", "Makefile", "makefile", "GNUmakefile", "pyproject.toml", "Cargo.toml", "go.mod", ".nvmrc", ".node-version", ".python-version"]);
// Is this file (a project path) one repofacts.mjs reads scripts, targets, packages or versions from?
export const isManifest = (path) => {
  const name = String(path).split("/").filter(Boolean).at(-1) ?? "";
  return MANIFESTS.has(name) || /^(?:dev-)?requirements[A-Za-z0-9._-]*\.txt$/.test(name);
};
// Which manifests a check of the text is held against.
const MANIFEST_OF = {
  script: (name) => name === "package.json",
  make: (name) => /^(?:Makefile|makefile|GNUmakefile)$/.test(name),
  dependency: (name) => !/^(?:Makefile|makefile|GNUmakefile|\.nvmrc|\.node-version|\.python-version)$/.test(name),
  version: (name) => !/^(?:Makefile|makefile|GNUmakefile)$/.test(name),
};

// Is this piece of evidence about the file at `path` (a project path)? A quoted name, a region or an
// anchor of that file; a path the text names that is that file; a script, target, package or version
// when the file is the manifest it is held against. Feedback and other memories are about no file.
export function evidenceAbout(e, path) {
  const subject = String(e.subject ?? "");
  if (e.check === "anchor" || e.check === "region" || e.check === "symbol" || e.check === "path") {
    return subject === path || subject === `${path}/` || (subject.endsWith("/") && path.startsWith(subject));
  }
  const holds = MANIFEST_OF[e.check];
  return holds !== undefined && isManifest(path) && holds(path.split("/").at(-1));
}
const RANK = { ok: 0, skipped: 0, drift: 1, broken: 2, contradicted: 3 };

function insideFolder(path, folder) {
  const real = (p) => quiet(() => realpathSync(p), resolve(p));
  const inner = real(path);
  const outer = real(folder);
  return inner === outer || inner.startsWith(outer.endsWith(sep) ? outer : outer + sep);
}

const quiet = (read, fallback) => {
  try {
    return read();
  } catch {
    return fallback;
  }
};
const clip = (text, max) => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);
const list = (names) => names.map((n) => `\`${n}\``).join(", ");
// The part of a quoted name that must be in the file: "Store.save" is looked for as "save".
const leaf = (symbol) => symbol.split(/\.|::|#/).at(-1);
const linesNaming = (text, word) => text.split("\n").filter((line) => namesWord(line, word)).map((line) => line.trim()).join("\n");

// One round of verification over a store. Everything read from disk (anchors, manifests, feedback,
// the other memories, old file versions from git) is read at most once per round.
//   moves     false skips the search for moved files (the hooks)
//   history   false never asks git for the earlier version of a changed file
//   entries   the store's memories when the caller has read them already
export function verifier(dir, { cwd = process.cwd(), env = process.env, today = todayIso(), moves = true, history = true, entries = null } = {}) {
  const global = isGlobalStore(dir, env);
  const root = projectRoot(dir, cwd);
  const anchors = global ? {} : quiet(() => readAnchors(dir), {});
  // What a text names (paths, scripts, packages) is held against the project the store lives in. A
  // store kept somewhere else (STASHPAD_DIR or --dir outside the project) may serve several
  // projects, so only its anchors are checked, as recall already does.
  const inProject = !global && insideFolder(dir, root);
  const context = anchorContext(root, { moves });
  const facts = repoFacts(root, context);
  const claimCache = new Map();
  const relianceCache = new Map();
  const relianceOf = (entry) => {
    if (!relianceCache.has(entry.id)) relianceCache.set(entry.id, reliance(standingText(entry.body)));
    return relianceCache.get(entry.id);
  };
  const claimsOf = (entry) => {
    if (!claimCache.has(entry.id)) claimCache.set(entry.id, extractClaims(standingText(entry.body), { kind: entry.meta.kind }));
    return claimCache.get(entry.id);
  };

  // The latest feedback per memory. A stale or wrong mark is settled once a person acted on the
  // memory after it: confirmed it (still true), or rejected the ending request a mark queued.
  let feedback = null;
  let settled = null;
  const feedbackFor = (id) => {
    if (feedback === null) {
      feedback = new Map();
      for (const f of quiet(() => readFeedback(dir), [])) {
        if (!f || typeof f.id !== "string") continue;
        const seen = feedback.get(f.id) ?? { helpful: 0 };
        feedback.set(f.id, { latest: f, helpful: f.signal === "helpful" ? seen.helpful + 1 : 0 });
      }
    }
    const said = feedback.get(id) ?? null;
    if (said && (said.latest.signal === "stale" || said.latest.signal === "wrong")) {
      if (settled === null) {
        settled = new Map();
        for (const e of quiet(() => readAuditLog(dir).entries, [])) {
          if (typeof e.id !== "string" || typeof e.at !== "string") continue;
          const target = e.action === "confirmed" ? e.id : e.action === "rejected" && e.id.startsWith("forget-") ? e.id.slice("forget-".length) : null;
          if (target !== null && e.at > (settled.get(target) ?? "")) settled.set(target, e.at);
        }
      }
      if ((settled.get(id) ?? "") > String(said.latest.at ?? "")) return null;
    }
    return said;
  };
  const oneLine = (value, max) => (typeof value === "string" && value.trim() ? clip(value.replace(/\s+/g, " ").trim(), max) : null);
  const markDetail = (word, latest) => {
    const by = oneLine(latest.by, MAX_BY_CHARS);
    const note = oneLine(latest.note, MAX_NOTE_CHARS);
    return `marked ${word} on ${String(latest.at ?? "").slice(0, 10)}${by ? ` by ${by}` : ""}${note ? `: ${note}` : ""}`;
  };

  let current = null;
  const currentEntries = () => {
    current ??= (entries ?? quiet(() => readEntries(dir).entries, [])).filter((e) => isCurrent(e.meta, today));
    return current;
  };
  // What the current memories say was given up, and the exact name@version pairs they state. The
  // terms are indexed by their first word, so a memory is held only against the terms it names:
  // a round costs the words of each memory, not every memory times every term in the store.
  let index = null;
  const others = () => {
    if (index === null) {
      index = { terms: new Map(), byWord: new Map(), versions: new Map() };
      for (const entry of currentEntries()) {
        if (!mayContradict(entry.body)) continue;
        const found = claimsOf(entry);
        for (const r of found.replaced) {
          const key = `${r.weak ? "q" : "w"}:${r.term.toLowerCase()}`;
          let term = index.terms.get(key);
          if (!term) {
            const word = firstWord(r.term);
            if (word === null || index.terms.size >= MAX_REPLACED_TERMS) continue;
            term = { term: r.term, weak: r.weak === true, order: index.terms.size, by: [] };
            index.terms.set(key, term);
            if (!index.byWord.has(word)) index.byWord.set(word, []);
            index.byWord.get(word).push(term);
          }
          if (term.by.length < MAX_PER_TERM) term.by.push({ sentence: r.sentence, entry });
        }
        for (const c of found.claims) {
          if (c.type !== "version" || !c.exact || c.absent) continue;
          const key = c.value.toLowerCase();
          if (!index.versions.has(key)) index.versions.set(key, []);
          index.versions.get(key).push({ version: c.version, entry });
        }
      }
    }
    return index;
  };

  // The earlier version of changed anchored files, from git, fetched once for the whole round.
  let blobs = null;
  const asked = new Set();
  let extraCalls = 0;
  const blobOf = (hash) => {
    if (!history || !/^[0-9a-f]{40}$/.test(hash)) return null;
    if (blobs === null) {
      const wanted = [hash];
      for (const files of Object.values(anchors)) for (const h of Object.values(files)) wanted.push(h);
      for (const h of [...new Set(wanted)].slice(0, MAX_BLOBS)) asked.add(h);
      blobs = quiet(() => gitBlobs(root, [...asked], { env, maxIds: MAX_BLOBS }), new Map());
      // Ids of a batch git did not answer in time can still be asked for one by one.
      for (const h of blobs.failed ?? []) asked.delete(h);
    } else if (!asked.has(hash) && extraCalls < MAX_EXTRA_GIT_CALLS) {
      // A store with more anchored files than one batch holds: this one is asked for by itself.
      asked.add(hash);
      extraCalls += 1;
      for (const [id, text] of quiet(() => gitBlobs(root, [hash], { env }), new Map())) blobs.set(id, text);
    }
    return blobs.get(hash) ?? null;
  };

  function checkAnchored(entry, symbols, evidence, moved) {
    const status = quiet(() => checkAnchors(dir, entry.id, { root, anchors, context, env }), null);
    if (!status) return;
    for (const f of status.files) {
      const add = (state, detail) => evidence.push({ check: "anchor", state, subject: f.path, detail });
      if (f.state === "same") add("ok", `${f.path} is as it was when this was confirmed`);
      else if (f.state === "gone") add("broken", `${f.path} is gone`);
      else if (f.state === "missing") add("skipped", `${f.path} is not at that path; a move was not looked for here (stashpad verify does)`);
      else if (f.state === "refused") add("skipped", `${f.path} was not checked: ${f.reason}`);
      else if (f.state === "moved") {
        moved.push({ from: f.path, to: f.to });
        add("drift", `${f.path} moved to ${f.to} (same content)`);
      } else if (f.state === "moved-changed") {
        moved.push({ from: f.path, to: f.to });
        add("drift", `${f.path} is gone; the only file of that name is ${f.to}, with other content`);
      } else if (f.path.endsWith("/")) add("drift", `files under ${f.path} changed since this was confirmed`);
      else checkRegions(entry, f.path, symbols, evidence);
    }
  }

  // An anchored file changed. By the names the memory quotes: are they still there, and are the
  // lines that carry them as they were?
  function checkRegions(entry, path, symbols, evidence) {
    const add = (state, detail, check = "region") => evidence.push({ check, state, subject: path, detail });
    const now = facts.readText(path);
    const names = [...new Set(symbols.map(leaf))];
    if (now === null || names.length === 0) {
      add("drift", `${path} changed since this was confirmed${names.length === 0 ? "; the memory quotes no name from it, so a person has to look" : ""}`, "anchor");
      return;
    }
    const old = blobOf(anchors[entry.id][path]);
    if (old === null) {
      const absent = names.filter((n) => !namesWord(now, n));
      add("drift", absent.length
        ? `${path} changed since this was confirmed, and ${list(absent)} ${absent.length === 1 ? "is" : "are"} not in it now (git holds no copy of the earlier version to compare)`
        : `${path} changed since this was confirmed; it still names ${list(names)} (git holds no copy of the earlier version to compare)`);
      return;
    }
    const were = names.filter((n) => namesWord(old, n));
    if (were.length === 0) {
      add("drift", `${path} changed since this was confirmed; none of the names the memory quotes were in it then`, "anchor");
      return;
    }
    const gone = were.filter((n) => !namesWord(now, n));
    if (gone.length) add("broken", `${list(gone)} ${gone.length === 1 ? "was" : "were"} in ${path} when this was confirmed and ${gone.length === 1 ? "is" : "are"} no longer there`, "symbol");
    const kept = were.filter((n) => !gone.includes(n));
    const touched = kept.filter((n) => linesNaming(old, n) !== linesNaming(now, n));
    if (touched.length) add("drift", `${path}: the lines that name ${list(touched)} changed since this was confirmed`);
    const still = kept.filter((n) => !touched.includes(n));
    if (still.length && gone.length === 0 && touched.length === 0) add("ok", `${path} changed elsewhere; the lines that name ${list(still)} are as they were when this was confirmed`);
  }

  function checkText(entry, found, evidence, moved) {
    const anchored = Object.keys(anchors[entry.id] ?? {});
    for (const claim of found.claims) {
      const add = (state, detail, check = claim.type) => evidence.push({ check, state, subject: claim.value, detail });
      if (claim.type === "path") {
        if (anchored.some((a) => a === claim.value || a === `${claim.value}/`)) continue; // the anchor check covers it
        // "We removed src/db.ts": that it is still there proves nothing either way.
        if (claim.absent) continue;
        const kind = facts.kindOf(claim.value.replace(/\/$/, ""));
        if (kind) add("ok", `${claim.value} exists`);
        else {
          const known = moved.find((m) => m.from === claim.value);
          const named = known ? [known.to] : facts.named(claim.value.split("/").filter(Boolean).at(-1));
          if (!known && named.length === 1 && !claim.value.endsWith("/")) moved.push({ from: claim.value, to: named[0] });
          add("broken", `${claim.value} does not exist${named.length === 1 ? `; a file of that name is at ${named[0]}` : ""}`);
        }
      } else if (claim.type === "script") {
        if (claim.absent || !facts.hasPackageJson) continue;
        const file = facts.script(claim.value);
        if (file) add("ok", `"${claim.value}" is a script in ${file}`);
        else if (claim.value !== "start") add("broken", `\`${claim.tool} ${NPM_SHORT.has(claim.value) && claim.tool === "npm" ? "" : "run "}${claim.value}\`: package.json has no script "${claim.value}"${facts.scriptNames.length ? ` (it has: ${facts.scriptNames.slice(0, 8).join(", ")}${facts.scriptNames.length > 8 ? ", …" : ""})` : ""}`);
      } else if (claim.type === "make") {
        if (claim.absent) continue;
        if (!facts.make) add("broken", `\`make ${claim.value}\`: the project has no Makefile`);
        else if (facts.make.targets.has(claim.value)) add("ok", `"${claim.value}" is a target in ${facts.make.file}`);
        else add("broken", `\`make ${claim.value}\`: ${facts.make.file} has no target "${claim.value}"`);
      } else if (claim.type === "dependency" || claim.type === "word") {
        if (claim.absent) continue;
        const listed = facts.dependency(claim.value);
        if (listed.length) add("ok", `${claim.value} is listed in ${listed[0].file}${listed[0].spec ? ` (${listed[0].spec})` : ""}`, "dependency");
        else if (claim.type === "dependency" && facts.hasDependencyManifest) add("broken", `${claim.value} is not listed in any manifest (read: ${facts.manifestFiles.slice(0, 6).join(", ")})`);
      } else if (claim.type === "version") {
        if (claim.absent) continue;
        const listed = [...facts.runtime(claim.value), ...(facts.runtime(claim.value).length ? [] : facts.dependency(claim.value))];
        const judged = listed.map((l) => ({ ...l, agrees: versionAgrees(claim.version, claim.plus, l.spec, { bare: l.bare }) })).filter((l) => l.agrees !== null);
        if (judged.length === 0) continue;
        const says = `${claim.value} ${claim.version}${claim.plus ? "+" : ""}`;
        const yes = judged.find((l) => l.agrees);
        if (yes) add("ok", `${says} agrees with ${yes.file} (${yes.spec})`);
        else add("broken", `the memory says ${says}; ${judged[0].file} has ${judged[0].spec}`);
      }
    }
    if (found.zeroDeps && facts.rootDependencies !== null) {
      const deps = facts.rootDependencies;
      evidence.push(deps.length === 0
        ? { check: "dependency", state: "ok", subject: "dependencies", detail: "package.json lists no dependencies, as the memory says" }
        : { check: "dependency", state: "broken", subject: "dependencies", detail: `the memory says there are no dependencies; package.json lists ${deps.length} (${deps.slice(0, 5).join(", ")}${deps.length > 5 ? ", …" : ""})` });
    }
  }

  function checkMemories(entry, found, evidence) {
    const said = feedbackFor(entry.id);
    if (said?.latest.signal === "wrong") evidence.push({ check: "feedback", state: "contradicted", subject: entry.id, detail: markDetail("wrong", said.latest) });
    if (said?.latest.signal === "stale") evidence.push({ check: "feedback", state: "drift", subject: entry.id, detail: markDetail("stale", said.latest) });
    if (!isCurrent(entry.meta, today)) return;
    const seen = new Set();
    const { terms, byWord } = others();
    if (terms.size > 0) {
      const relied = relianceOf(entry);
      const named = [];
      for (const word of relied.words) for (const t of byWord.get(word) ?? []) if (relied.names(t.term, t.weak)) named.push(t);
      for (const t of named.sort((a, b) => a.order - b.order)) {
        for (const { sentence, entry: other } of t.by) {
          if (other.id === entry.id || seen.has(other.id) || other.meta.valid_from < entry.meta.valid_from) continue;
          seen.add(other.id);
          evidence.push({ check: "memory", state: "contradicted", subject: other.id, detail: `this memory relies on ${t.term}; the ${other.meta.valid_from > entry.meta.valid_from ? "newer " : ""}memory ${other.id} (${other.meta.valid_from}) says: "${clip(sentence, 160)}"` });
        }
      }
    }
    for (const claim of found.claims) {
      if (claim.type !== "version" || !claim.exact || claim.absent) continue;
      // The manifest decides when it can; two memories are only compared when it cannot.
      if (evidence.some((e) => e.check === "version" && e.subject === claim.value)) continue;
      const rival = (others().versions.get(claim.value.toLowerCase()) ?? []).find((v) => v.entry.id !== entry.id && v.version !== claim.version && !v.version.startsWith(`${claim.version}.`) && !claim.version.startsWith(`${v.version}.`) && v.entry.meta.valid_from >= entry.meta.valid_from && !seen.has(v.entry.id));
      if (!rival) continue;
      seen.add(rival.entry.id);
      // Saved the same day: neither is known to be the later word, so both only drift (a person
      // looks), and neither is proposed for ending.
      const tie = rival.entry.meta.valid_from === entry.meta.valid_from;
      evidence.push({ check: "memory", state: tie ? "drift" : "contradicted", subject: rival.entry.id, detail: `this memory says ${claim.value}@${claim.version}; the ${tie ? "same-day " : "newer "}memory ${rival.entry.id} (${rival.entry.meta.valid_from}) says ${claim.value}@${rival.version}` });
    }
  }

  function trustScore(entry, verdict) {
    const reasons = [];
    let score = BASE_TRUST[entry.meta.trust] ?? 50;
    reasons.push(`${entry.meta.trust}: ${score}`);
    const step = (points, why) => {
      if (points === 0) return;
      score += points;
      reasons.push(`${why}: ${points > 0 ? "+" : ""}${points}`);
    };
    step(VERDICT_POINTS[verdict], verdict);
    const said = feedbackFor(entry.id);
    if (said?.latest.signal === "helpful") step(Math.min(10, 5 * said.helpful), `marked helpful ${said.helpful}x`);
    if (said?.latest.signal === "stale" && verdict !== "drifted") step(-10, "marked stale");
    const age = entry.meta.source_type === "user" ? 0 : daysBetween(entry.meta.last_confirmed_at, today);
    if (age > FADE_AFTER_DAYS) step(-Math.round(FADE_MAX * Math.min(1, (age - FADE_AFTER_DAYS) / (FADE_FULL_DAYS - FADE_AFTER_DAYS))), `not confirmed for ${age} days`);
    else if (entry.meta.last_confirmed_at > entry.meta.created_at && daysBetween(entry.meta.last_confirmed_at, today) <= 30) step(5, "confirmed by a person in the last 30 days");
    return { score: Math.max(0, Math.min(100, score)), reasons };
  }

  // What would put the memory right, as a proposal for the review queue (proposeCorrections).
  function fixFor(entry, verdict, evidence, moved) {
    const worst = evidence.find((e) => e.state === (verdict === "contradicted" ? "contradicted" : "broken"));
    let text = entry.body;
    const files = [];
    const named = [];
    for (const m of moved) {
      const next = replacePath(text, m.from, m.to);
      if (next === text) continue;
      text = next;
      files.push(m.to);
      named.push(m);
    }
    if (text !== entry.body) {
      const kept = Object.keys(anchors[entry.id] ?? {}).map((p) => moved.find((m) => m.from === p)?.to ?? p).filter((p) => facts.kindOf(p.replace(/\/$/, "")));
      return { action: "supersede", text, files: [...new Set([...kept, ...files])], reason: named.map((m) => `${m.from} is now ${m.to}`).join("; ") };
    }
    if (verdict === "broken" || verdict === "contradicted") return { action: "end", reason: worst?.detail ?? verdict };
    if (verdict === "drifted") return { action: "look", reason: `read it against the code, then: stashpad confirm ${entry.id} (still true; anchors it to the files as they are now), or save the new fact with --supersedes ${entry.id}` };
    return null;
  }

  // The verdict for one memory ({ id, meta, body } as readEntries gives it).
  function verify(entry) {
    const found = claimsOf(entry);
    const evidence = [];
    const moved = [];
    if (!global) {
      const symbols = found.claims.filter((c) => c.type === "symbol" && !c.absent).map((c) => c.value);
      quiet(() => checkAnchored(entry, symbols, evidence, moved), null);
      if (inProject) quiet(() => checkText(entry, found, evidence, moved), null);
    }
    quiet(() => checkMemories(entry, found, evidence), null);
    quiet(() => context.flush?.(), null);
    const worst = evidence.reduce((max, e) => Math.max(max, RANK[e.state]), 0);
    const passed = evidence.filter((e) => e.state === "ok").length;
    const verdict = worst === 3 ? "contradicted" : worst === 2 ? "broken" : worst === 1 ? "drifted" : passed > 0 ? "confirmed" : "unchecked";
    const trust = trustScore(entry, verdict);
    // The evidence that decided comes first; passes are cut before failures.
    const ordered = [...evidence].sort((a, b) => RANK[b.state] - RANK[a.state]);
    const fix = fixFor(entry, verdict, ordered, moved);
    return {
      id: entry.id,
      kind: entry.meta.kind,
      verdict,
      trust_score: trust.score,
      trust_reasons: trust.reasons,
      checks: { passed, failed: evidence.filter((e) => RANK[e.state] > 0).length, skipped: evidence.filter((e) => e.state === "skipped").length },
      evidence: ordered.slice(0, MAX_EVIDENCE),
      ...(ordered.length > MAX_EVIDENCE ? { evidence_omitted: ordered.length - MAX_EVIDENCE } : {}),
      ...(fix ? { fix } : {}),
    };
  }

  // Does this memory speak about one of these project paths (for verify --changed and the hook)?
  // paths is a list, or pathSet(list) made once for many memories.
  function touches(entry, paths) {
    const changed = Array.isArray(paths) ? pathSet(paths) : paths;
    const mine = Object.keys(anchors[entry.id] ?? {});
    const found = claimsOf(entry);
    const named = found.claims.filter((c) => c.type === "path").map((c) => c.value);
    const manifest = found.zeroDeps !== null || found.claims.some((c) => c.type !== "path" && c.type !== "symbol");
    // A changed file is the path, under it (a folder), or inside a folder git listed as a whole.
    const under = (path) => {
      const folder = path.endsWith("/") ? path : `${path}/`;
      if (changed.files.has(path) || changed.folders.has(folder)) return true;
      for (let at = path.indexOf("/"); at !== -1 && at < path.length - 1; at = path.indexOf("/", at + 1)) if (changed.files.has(path.slice(0, at + 1))) return true;
      return false;
    };
    return mine.some(under) || named.some(under) || (manifest && changed.manifest);
  }

  return { root, global, inProject, verify, touches, currentEntries };
}

const NPM_SHORT = new Set(["test", "start", "stop", "restart"]);

// Changed project paths, ready to be asked many times: the files, every folder above them ("src/",
// "src/billing/"), and whether a manifest is among them. A path git gives as a folder ("lib/") counts
// as that folder.
export function pathSet(paths) {
  const files = new Set();
  const folders = new Set();
  let manifest = false;
  for (const path of paths) {
    if (typeof path !== "string" || path === "") continue;
    files.add(path);
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i += 1) folders.add(`${parts.slice(0, i).join("/")}/`);
    if (isManifest(path)) manifest = true;
  }
  return { files, folders, manifest };
}

// The characters a path is made of (claims.mjs): a match must not run on into more of them.
const PATH_CHAR = /[A-Za-z0-9_.@+\/-]/;

// The text with every whole mention of path `from` replaced by `to`: "src/conf.js" is not touched
// inside "src/conf.jsx" or "test/src/conf.js"; a full stop after it still ends it. One pass with indexOf.
export function replacePath(text, from, to) {
  if (!from) return text;
  let out = "";
  let last = 0;
  let at = text.indexOf(from);
  while (at !== -1) {
    const before = text[at - 1];
    const after = text[at + from.length];
    const afterNext = text[at + from.length + 1];
    const runsOn = after !== undefined && PATH_CHAR.test(after) && !(after === "." && (afterNext === undefined || !/[A-Za-z0-9_]/.test(afterNext)));
    if ((before === undefined || !PATH_CHAR.test(before)) && !runsOn) {
      out += text.slice(last, at) + to;
      last = at + from.length;
      at = text.indexOf(from, last);
    } else at = text.indexOf(from, at + 1);
  }
  return out + text.slice(last);
}

// The short form that goes with every recalled memory: the verdict, the score and the one line
// that decided it.
export function shortCheck(result) {
  const why = result.evidence.find((e) => e.state !== "ok" && e.state !== "skipped") ?? null;
  return { verdict: result.verdict, trust_score: result.trust_score, ...(why ? { why: clip(String(why.detail), MAX_WHY_CHARS) } : {}) };
}

// Verifies the current memories of a store (or the ones named), most doubtful first.
//   ids      only these (an unknown or ended id is an error)
//   paths    only memories that speak about one of these project paths
//   only     only these verdicts
// Returns { root, checked, counts, results }.
export function verifyStore(dir, { ids = null, paths = null, only = null, cwd = process.cwd(), env = process.env, today = todayIso(), history = true, moves = true } = {}) {
  const { entries } = readEntries(dir);
  const round = verifier(dir, { cwd, env, today, history, moves, entries });
  let chosen = round.currentEntries();
  if (ids) {
    const byId = new Map(entries.map((e) => [e.id, e]));
    chosen = [...new Set(ids)].map((id) => {
      const entry = byId.get(id);
      if (!entry) throw new StoreError(`no memory with id "${String(id).slice(0, 80)}". Use "stashpad list" to see the ids.`);
      if (!isCurrent(entry.meta, today)) throw new StoreError(`"${id}" has ended; only current memories are verified.`);
      return entry;
    });
  }
  if (paths) {
    const changed = pathSet(paths);
    chosen = chosen.filter((entry) => round.touches(entry, changed));
  }
  const all = chosen.map((entry) => round.verify(entry));
  const counts = Object.fromEntries(VERDICTS.map((v) => [v, all.filter((r) => r.verdict === v).length]));
  const order = { contradicted: 0, broken: 1, drifted: 2, confirmed: 3, unchecked: 4 };
  const results = all.filter((r) => !only || only.includes(r.verdict)).sort((a, b) => order[a.verdict] - order[b.verdict] || a.trust_score - b.trust_score || a.id.localeCompare(b.id));
  return { root: round.root, global: round.global, checked: all.length, counts, results };
}

function nextId(id, taken) {
  const match = /^(.*)-v(\d{1,4})$/.exec(id);
  const stem = match ? match[1] : id;
  for (let n = match ? Number(match[2]) + 1 : 2; n < 1000; n += 1) {
    const candidate = `${stem.slice(0, 58)}-v${n}`;
    if (isValidId(candidate) && !taken.has(candidate)) return candidate;
  }
  return null;
}

// Puts the proposed fix of each result in the review queue: a superseding memory when the fix is
// mechanical (a file moved), an ending request when the memory is broken or contradicted. A person
// accepts or rejects each one; nothing in the store changes here. A memory that already has a
// proposal waiting is left alone, so running this twice queues nothing twice, and an ending a person
// already rejected for the same reason is not asked for again.
export function proposeCorrections(dir, results, { cwd = process.cwd(), env = process.env } = {}) {
  const proposals = [];
  const { entries } = readEntries(dir);
  const byId = new Map(entries.map((e) => [e.id, e]));
  const waiting = quiet(() => listPending(dir).rows, []);
  const taken = new Set([...entries.map((e) => e.id), ...waiting.map((w) => w.id)]);
  let rejected = null;
  const rejectedBefore = (id, reason) => {
    if (rejected === null) {
      rejected = new Map();
      const asked = new Map();
      for (const e of quiet(() => readAuditLog(dir).entries, [])) {
        if (typeof e.id !== "string" || !e.id.startsWith("forget-")) continue;
        if (e.action === "queued") asked.set(e.id, e.reason);
        else if (e.action === "rejected" && asked.has(e.id)) {
          if (!rejected.has(e.id)) rejected.set(e.id, new Set());
          rejected.get(e.id).add(asked.get(e.id));
        }
      }
    }
    return rejected.get(`forget-${id}`)?.has(reason) === true;
  };
  for (const result of [...new Map(results.map((r) => [r.id, r])).values()]) {
    const fix = result.fix;
    if (!fix || fix.action === "look") continue;
    const entry = byId.get(result.id);
    const done = (status, extra = {}) => proposals.push({ id: result.id, action: fix.action, status, ...extra });
    if (!entry) continue;
    if (waiting.some((w) => w.supersedes === result.id || w.id === `forget-${result.id}`)) {
      done("skipped", { reason: "a proposal for this memory is already waiting for review" });
      continue;
    }
    try {
      if (fix.action === "supersede") {
        const id = nextId(result.id, taken);
        if (id === null) throw new StoreError("no free id for the new memory");
        saveMemory(dir, { id, kind: entry.meta.kind, text: fix.text, sourceType: "tool", sourceRef: clip(`stashpad verify: ${fix.reason}`.replace(/\s+/g, " "), 480), supersedes: result.id });
        taken.add(id);
        if (fix.files.length && !isGlobalStore(dir, env)) quiet(() => requestAnchors(dir, id, fix.files, env), null);
        done("queued", { queued: id, reason: fix.reason });
      } else {
        const reason = clip(`stashpad verify (${result.verdict}): ${fix.reason}`.replace(/\s+/g, " "), 900);
        if (rejectedBefore(result.id, reason)) {
          done("skipped", { reason: "a person already rejected ending it for this reason" });
          continue;
        }
        queueForget(dir, result.id, reason, "stashpad verify", "tool");
        done("queued", { queued: `forget-${result.id}`, reason: fix.reason });
      }
    } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      done("skipped", { reason: error.message });
    }
  }
  return proposals;
}

// The verdict for one memory by id, or null when it has ended, cannot be read or cannot be checked.
// Never throws: the caller is showing a memory, and a check that fails must not hide it.
export function checkOne(dir, id, { round = null, ...options } = {}) {
  try {
    round ??= verifier(dir, options);
    const entry = round.currentEntries().find((e) => e.id === id);
    return entry ? round.verify(entry) : null;
  } catch {
    return null;
  }
}

// How many memories got each verdict, and the ones that need a look (most doubtful first, at most
// `limit`), for the tools that list memories.
export function verificationDigest(dir, { limit = 20, ...options } = {}) {
  const found = verifyStore(dir, options);
  const doubtful = found.results.filter((r) => r.verdict !== "confirmed" && r.verdict !== "unchecked");
  return {
    checked: found.checked,
    counts: found.counts,
    attention: doubtful.slice(0, limit).map((r) => ({ id: r.id, ...shortCheck(r) })),
    ...(doubtful.length > limit ? { attention_omitted: doubtful.length - limit } : {}),
    byId: new Map(found.results.map((r) => [r.id, r])),
  };
}
