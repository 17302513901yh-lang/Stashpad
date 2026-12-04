// What a memory says about the project in a form that can be checked: the paths it names, the
// commands it tells an agent to run, the packages and versions it mentions, the names it quotes
// from the code, and what it says was replaced. Fixed rules, no model: the same text always gives
// the same claims. verify.mjs holds each claim against the repository; nothing is read here.
//
// A sentence that speaks of removal ("we dropped X", "no longer uses Y") names things that are meant
// to be absent, and a task or a plan ("will add docs/x.md") names things that may not exist yet, so
// what they name is not checked for existence. Every loop is one pass over a text of at most
// MAX_TEXT_CHARS; the regular expressions have no nested repeats.
import { cleanPath } from "./anchors.mjs";

export const MAX_CLAIMS = 60;

const REMOVAL = /\b(?:removed?|removing|deleted?|deleting|dropped|dropping|no longer|not anymore|got rid of|replaced?|replaces|replacing|renamed|moved (?:away )?from|migrated (?:away )?from|migrating (?:away )?from|switched (?:away )?from|stopped using|deprecated|instead of|used to|formerly|previously|does not exist|do not use|don't use|never use|verwijderd|vervangen|niet meer|hernoemd|in plaats van|gestopt met|overgestapt van)\b/i;
const PLANNED = /\b(?:todo|to-do|will (?:add|create|write|introduce)|plans? to|planned|not yet|to be (?:added|created|written)|nog niet|gaan we)\b/i;
const ZERO_DEPS = /\b(?:no|zero|without(?: any)?|geen)\s+(?:runtime\s+|external\s+|third-party\s+|npm\s+)?(?:dependenc(?:y|ies)|afhankelijkheden)\b|\bdependency-free\b/i;
const WHOLE_PROJECT = /\b(?:project|package|repo|repository|codebase|code base|library|app|application|tool|cli|runtime|external|third-party|dependency-free)\b/i;
// What a newer memory says was given up: "replaced Jest with Vitest", "no longer uses `left-pad`",
// "instead of Redux, …". Only when the thing itself is what was given up: the name must be followed
// by "with", "by", "to", "for", a clause or the end of the sentence, so "replaced the README intro",
// "no longer use Node 18 in CI" and "dropped Windows support" name nothing here.
const GIVEN_UP = /\b(?:replaced|replaces|replacing|migrated (?:away )?from|migrating (?:away )?from|switched (?:away )?from|moved (?:away )?from|no longer us(?:e|es|ing)|stopped using|instead of|in plaats van|gestopt met|overgestapt van)\s+(?:the\s+|our\s+|de\s+|het\s+)?(`[^`\n]{1,60}`|[A-Za-z][A-Za-z0-9.+#_-]{1,40})(?=\s+(?:with|by|to|in favou?r of|for|we|and|but|because|since|door|voor|naar|met|en|maar|omdat)\b|\s*[.,;:)!?]|\s*$)/gi;

const SCRIPT_RUNNERS = /\b(npm|pnpm|yarn|bun)\s+(?:(run|run-script)\s+)?([A-Za-z0-9][A-Za-z0-9:_.-]{0,60})/g;
const NPM_SHORT = new Set(["test", "start", "stop", "restart"]);
// Words after pnpm/yarn/bun that are the tool's own commands, not scripts of the project.
const BUILTIN = new Set(["install", "i", "ci", "add", "remove", "rm", "uninstall", "update", "up", "upgrade", "dlx", "exec", "x", "create", "init", "why", "link", "unlink", "publish", "pack", "audit", "outdated", "global", "workspace", "workspaces", "cache", "config", "set", "version", "login", "logout", "info", "list", "ls", "dedupe", "prune", "rebuild", "import", "store", "patch", "pm", "run", "node", "self-update", "policies", "bin", "owner", "tag", "team", "view", "search", "help", "explore", "fund", "doctor", "ping", "prefix", "root", "token", "whoami", "access", "adduser", "completion", "diff", "dist-tag", "docs", "edit", "find-dupes", "hook", "org", "pkg", "profile", "query", "repo", "sbom", "shrinkwrap", "star", "stars", "unpublish", "unstar"]);
const INSTALL = /\b(?:npm (?:install|i|add)|pnpm add|yarn add|bun add|pip3? install|cargo add|go get)\s+((?:-{1,2}[A-Za-z][A-Za-z-]*\s+)*)([@A-Za-z0-9][A-Za-z0-9@._/-]{0,80})/g;
const NAMED_DEP = /(?:depends on|dependency on|dependenc(?:y|ies):?)\s+`([^`\n]{1,80})`|`([^`\n]{1,80})`\s+(?:package|library|dependency|module|crate|gem|plugin)\b/gi;
const AT_VERSION = /(^|[\s`("'])(@?[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)?)@v?(\d{1,4}(?:\.\d{1,5}){0,2})\b/g;
const NAME_VERSION = /(^|[\s`("'])([A-Za-z][A-Za-z0-9.+#_-]{0,40})\s+v?(\d{1,4}(?:\.\d{1,5}){0,2})(\+?)(?=$|[\s`)"',;:!?]|\.(?:\s|$))/g;
// Words that stand before a number without naming a package or a runtime ("is 3", "step 2").
const PLAIN_WORDS = new Set(["is", "are", "was", "were", "be", "at", "to", "of", "in", "on", "by", "for", "and", "or", "than", "with", "from", "about", "after", "before", "has", "have", "takes", "took", "step", "phase", "port", "version", "line", "lines", "page", "issue", "pr", "top", "max", "min", "least", "most", "only", "over", "under", "within", "every", "each", "all", "the", "a", "an", "day", "days", "week", "weeks", "level", "tier", "part", "chapter", "section", "rule", "item", "option", "round", "run", "try", "retry", "retries", "attempt", "attempts", "limit", "timeout", "exit", "code", "status", "error", "http", "is", "wordt", "van", "op", "in", "stap", "regel"]);
const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*(?:(?:\.|::|#)[A-Za-z_$][A-Za-z0-9_$]*)*(?:\(\))?$/;
const FLAG = /^--[a-z][a-z0-9-]{1,40}$/;
const PATH_CHARS = /^[A-Za-z0-9_.@+/-]+$/;
export const MAX_REPLACED = 20;
// Words that are never the name of a thing given up, even in backticks.
const COMMON_WORDS = new Set(("the this that these those then than them they their there here what which when where who why how " +
  "and but for nor not yet also only just with without from into onto over under about after before " +
  "all any each every some none one two old new other others same such more most less many much " +
  "use used uses using get gets set sets put run runs add adds make makes take takes call calls do does done " +
  "can could will would should may might must has have had was were are been being its our your his her " +
  "code file files data test tests app thing things way ways part parts step steps text name names type types " +
  "value values item items list lists line lines time times work works stuff default config setting settings " +
  "het een van voor met door naar maar ook niet dat die dit deze wat wie hoe waar").split(" "));
const EXTENSION = /\.[A-Za-z0-9]{1,8}$/;
// Folders whose content is made by a build or an install: a path into them is not a claim about the project.
const MADE = new Set(["node_modules", "dist", "build", "target", "out", "coverage", ".venv", "venv", "__pycache__", ".git", ".next", ".cache"]);

function sentencesOf(body) {
  const out = [];
  for (const line of String(body).split("\n")) {
    for (const part of line.split(/(?<=[.!?])\s+(?=[A-Z`"(])/)) {
      const text = part.trim();
      if (text) out.push(text);
    }
  }
  return out;
}

const spansOf = (sentence) => [...sentence.matchAll(/`([^`\n]{1,200})`/g)].map((m) => m[1].trim()).filter(Boolean);

// A word as it stands in a sentence, without the punctuation around it.
function bare(token) {
  return token.replace(/^[`'"(\[<{]+/, "").replace(/[`'")\]>},;:!?.]+$/, "");
}

// A project path named in a text, or null: it has a slash, only path characters, no "..", and
// either a file extension, a trailing slash, or backticks around it.
function pathFrom(token, quoted) {
  let text = token.replace(/:\d+(?:-\d+)?$/, "").replace(/#L\d+.*$/, "").replace(/^\.\//, "");
  if (!text.includes("/") || text.includes("://") || text.includes("*") || !PATH_CHARS.test(text)) return null;
  if (text.startsWith("/") || text.startsWith("~") || text.startsWith("@") || text.startsWith("-")) return null;
  const clean = cleanPath(text);
  if (clean === null) return null;
  const parts = clean.split("/").filter(Boolean);
  if (parts.some((p) => MADE.has(p))) return null;
  const folder = clean.endsWith("/");
  if (!folder && !EXTENSION.test(parts.at(-1)) && !quoted) return null;
  // "and/or", "client/server": two plain words are not a path unless they were written as code.
  if (!quoted && !folder && parts.length === 2 && !EXTENSION.test(parts[1])) return null;
  return clean;
}

function symbolFrom(span) {
  if (FLAG.test(span)) return span;
  if (span.length < 3 || span.length > 80 || !IDENT.test(span)) return null;
  const name = span.replace(/\(\)$/, "");
  const codeLike = span.endsWith("()") || /[._$#:]/.test(name) || /[a-z0-9][A-Z]/.test(name) || /^[A-Z][A-Z0-9_]{2,}$/.test(name);
  return codeLike ? name : null;
}

// Returns { claims, replaced, zeroDeps }:
//   claims    [{ type: "path" | "script" | "make" | "dependency" | "version" | "symbol" | "word", value, version?, plus?, sentence, absent }]
//             absent: true when the sentence speaks of removal or of a plan, so a missing thing is expected
//   replaced  [{ term, sentence }] what the text says was given up (for contradictions between memories)
//   zeroDeps  the sentence that says the project has no dependencies, or null
export function extractClaims(body, { kind = "fact" } = {}) {
  const claims = [];
  const replaced = [];
  let zeroDeps = null;
  const seen = new Set();
  const add = (claim) => {
    const key = `${claim.type}\u0000${claim.value}\u0000${claim.version ?? ""}`;
    if (seen.has(key) || claims.length >= MAX_CLAIMS) return;
    seen.add(key);
    claims.push(claim);
  };
  for (const sentence of sentencesOf(body)) {
    const removal = REMOVAL.test(sentence);
    const absent = removal || kind === "task" || PLANNED.test(sentence);
    const short = sentence.length <= 200 ? sentence : `${sentence.slice(0, 199).trimEnd()}…`;
    const spans = spansOf(sentence);
    const quoted = new Set(spans.flatMap((s) => s.split(/\s+/)));

    for (const raw of sentence.split(/\s+/)) {
      const token = bare(raw);
      const path = token ? pathFrom(token, quoted.has(token) || raw.includes("`")) : null;
      if (path) add({ type: "path", value: path, sentence: short, absent });
    }
    for (const match of sentence.matchAll(SCRIPT_RUNNERS)) {
      const [, tool, run] = match;
      const name = match[3].replace(/[.:]+$/, "");
      if (name === "") continue;
      if (tool === "npm" ? !run && !NPM_SHORT.has(name) : !run && BUILTIN.has(name)) continue;
      // Without "run", only a command written as code counts: "yarn build" in prose is too loose.
      if (!run && tool !== "npm" && !spans.some((s) => s.includes(`${tool} ${name}`))) continue;
      add({ type: "script", value: name, tool, sentence: short, absent });
    }
    for (const span of spans) {
      const make = /^make\s+([A-Za-z0-9][A-Za-z0-9_.-]{0,60})\b/.exec(span);
      if (make) add({ type: "make", value: make[1], sentence: short, absent });
      const symbol = symbolFrom(span);
      if (symbol) add({ type: "symbol", value: symbol, sentence: short, absent });
      // A single quoted word may be a package: it counts only when a manifest lists it.
      else if (/^@?[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)?$/.test(span) && span.length >= 2) add({ type: "word", value: span, sentence: short, absent });
    }
    // An install command counts when it is written as code: "pnpm add is fine" in prose names no package.
    for (const match of spans.flatMap((span) => [...span.matchAll(INSTALL)])) {
      const name = match[2].replace(/@[^@/]*$/, "") || match[2];
      // "pip install -r requirements.txt", "-e .", a global tool: not a package this project lists.
      if (/(?:^|\s)(?:-r|-e|-c|-g|--global|--requirement|--editable)\s/.test(match[1]) || /\.(?:txt|toml|json|cfg|whl|tgz)$/.test(name)) continue;
      if (!name.startsWith("-") && !name.includes("://") && !/^[./]/.test(name)) add({ type: "dependency", value: name, sentence: short, absent });
    }
    for (const match of sentence.matchAll(NAMED_DEP)) {
      const name = (match[1] ?? match[2]).trim();
      if (/^@?[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)?$/.test(name)) add({ type: "dependency", value: name, sentence: short, absent });
    }
    for (const match of sentence.matchAll(AT_VERSION)) add({ type: "version", value: match[2], version: match[3], plus: false, exact: true, sentence: short, absent });
    for (const match of sentence.matchAll(NAME_VERSION)) if (!PLAIN_WORDS.has(match[2].toLowerCase())) add({ type: "version", value: match[2], version: match[3], plus: match[4] === "+", exact: false, sentence: short, absent });
    // "The parser has no dependencies besides node" is about one part; only a sentence about the
    // whole project is held against the manifest.
    if (!removal && zeroDeps === null && ZERO_DEPS.test(sentence) && WHOLE_PROJECT.test(sentence) && !/\b(?:besides|except|other than|apart from|beyond|behalve)\b/i.test(sentence)) zeroDeps = short;
    for (const match of sentence.matchAll(GIVEN_UP)) {
      const quotedTerm = match[1].startsWith("`");
      const term = quotedTerm ? match[1].slice(1, -1).trim() : match[1].replace(/[.,;:]+$/, "");
      // A plain lowercase word ("removed the old code") is not a thing with a name, and a common
      // word ("the", "This", `get`) is never one, quoted or not: it would contradict every memory.
      const named = /[A-Z0-9._@/#:$-]/.test(term);
      if (term.length < 3 || !/[A-Za-z0-9_$]/.test(term) || COMMON_WORDS.has(term.toLowerCase()) || (!quotedTerm && !named)) continue;
      // A quoted plain word (`moment`) is a weak name: it only contradicts a memory that quotes it too.
      if (replaced.length < MAX_REPLACED && !replaced.some((r) => r.term.toLowerCase() === term.toLowerCase())) replaced.push({ term, sentence: short, ...(named ? {} : { weak: true }) });
    }
  }
  return { claims, replaced, zeroDeps };
}

// A cheap test before the full reading: can this text say that something was given up, or state an
// exact name@version? Most memories cannot, and a search need not read those twice.
const GIVEN_UP_WORDS = /\b(?:replac|migrat|switched|moved|no longer|stopped using|instead of|in plaats van|gestopt met|overgestapt van)/i;
export const mayContradict = (body) => GIVEN_UP_WORDS.test(body) || /@v?\d/.test(body);

// Does a text name this term as a whole word (letters, digits, "_" and "$" on either side break it)?
// One pass with indexOf: no regular expression is built from stored text.
export function namesWord(text, term, { caseSensitive = true } = {}) {
  const hay = caseSensitive ? text : text.toLowerCase();
  const needle = caseSensitive ? term : term.toLowerCase();
  if (needle === "") return false;
  const wordChar = (c) => c !== undefined && /[A-Za-z0-9_$]/.test(c);
  let at = hay.indexOf(needle);
  while (at !== -1) {
    const before = hay[at - 1];
    const after = hay[at + needle.length];
    if (!(wordChar(before) && wordChar(needle[0])) && !(wordChar(after) && wordChar(needle.at(-1)))) return true;
    at = hay.indexOf(needle, at + 1);
  }
  return false;
}

// The sentences of a text that name a term without speaking of its removal: the memory relies on it.
// weak: only a sentence that quotes the term as code counts.
export function reliesOn(body, term, { weak = false } = {}) {
  return sentencesOf(body).filter((s) => !REMOVAL.test(s) && namesTerm(s, term, weak));
}

const namesTerm = (text, term, weak) => (weak
  ? spansOf(text).some((span) => span.toLowerCase() === term.toLowerCase())
  : namesWord(text, term, { caseSensitive: false }));

// What a text relies on, read once: the sentences that do not speak of removal, and the words in
// them (lowercase runs of letters, digits, "_" and "$"), so a term can be looked up instead of
// searched for. reliance(body).names(term, weak) answers as reliesOn(body, term).length > 0 does.
export function reliance(body) {
  const text = sentencesOf(body).filter((s) => !REMOVAL.test(s)).join("\n");
  const words = new Set(text.toLowerCase().match(/[a-z0-9_$]+/g) ?? []);
  return { words, names: (term, weak = false) => namesTerm(text, term, weak) };
}

// The first word of a term, as reliance() splits words: a text that names the term has this word.
export const firstWord = (term) => /[a-z0-9_$]+/.exec(String(term).toLowerCase())?.[0] ?? null;
