// Search by meaning, for who wants it: a second opinion next to the word search, from an embedding
// model that runs on this computer (Ollama, LM Studio, llama.cpp, or anything else with the
// OpenAI-style /v1/embeddings address). Off until a person switches it on: stashpad meaning --on.
//   - Loopback only. An address on another computer is refused, so no memory leaves this one.
//   - The choice is a setting of this computer, never of a project: a cloned repository cannot
//     switch it on or point it somewhere.
//   - It never fails a search. Without an answer in time the word search stands alone, and says so.
//   - The vectors are kept in Stashpad's own folder, under a hash of the text they were made from.
//     For an encrypted store they are only kept in memory: a vector gives away what a text is about.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { StoreError } from "./errors.mjs";
import { writeAtomic } from "./fsx.mjs";
import { configDir } from "./locate.mjs";
import { isFunctionTerm, stem, tokenize } from "./search.mjs";
import { searchEntries } from "./store.mjs";
import { encryptionOf } from "./vault.mjs";

export const DEFAULT_MEANING = { url: "http://127.0.0.1:11434/v1", model: "nomic-embed-text" };
const SETTINGS = "meaning.json";
const BATCH = 32;
const MAX_TEXT = 6000;
const MAX_ANSWER = 64 * 1024 * 1024;
const TOP = 8;
// During a search: how long to wait in all. Memories not embedded by then are done in a later one.
const SEARCH_MS = 4000;

// What some models want in front of a text; without it they do clearly worse.
const PREFIXES = [
  [/nomic-embed/i, "search_document: ", "search_query: "],
  [/embeddinggemma/i, "title: none | text: ", "task: search result | query: "],
  [/(?:^|[/_-])e5(?:[_-]|$)/i, "passage: ", "query: "],
  [/mxbai-embed|snowflake-arctic-embed/i, "", "Represent this sentence for searching relevant passages: "],
];
const prefixFor = (model) => PREFIXES.find(([pattern]) => pattern.test(model))?.slice(1) ?? ["", ""];

// The address when it is on this computer, else an error that says why not.
export function localAddress(text) {
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new StoreError(`"${text}" is not an address like ${DEFAULT_MEANING.url}`);
  }
  if (url.protocol !== "http:" || !/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/.test(url.hostname) || url.username || url.password) {
    throw new StoreError("search by meaning only uses a model on this computer: an http address on 127.0.0.1, localhost or [::1].");
  }
  return url.href.replace(/\/+$/, "").replace(/\/embeddings$/, "");
}

export function meaningSettings(env = process.env) {
  if (/^(?:off|0|false|no)$/i.test(env.STASHPAD_MEANING ?? "")) return null;
  try {
    const { url, model } = JSON.parse(readFileSync(join(configDir(env), SETTINGS), "utf8"));
    return typeof model === "string" && model !== "" ? { url: localAddress(url), model } : null;
  } catch {
    return null;
  }
}

export function setMeaning(settings, env = process.env) {
  const path = join(configDir(env), SETTINGS);
  if (settings === null) {
    rmSync(path, { force: true });
    rmSync(join(configDir(env), "vectors"), { recursive: true, force: true });
    return;
  }
  mkdirSync(configDir(env), { recursive: true });
  writeAtomic(path, `${JSON.stringify({ url: localAddress(settings.url), model: settings.model }, null, 2)}\n`);
}

// node:http and not fetch: it follows no redirect and uses no proxy, so the text stays here.
function post(url, body, ms) {
  return new Promise((done, fail) => {
    const req = request(url, { method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
      const parts = [];
      let size = 0;
      res.on("data", (part) => {
        size += part.length;
        if (size > MAX_ANSWER) req.destroy(new Error("the answer is too large"));
        else parts.push(part);
      });
      res.on("error", fail);
      res.on("end", () => {
        clearTimeout(timer);
        const text = Buffer.concat(parts).toString("utf8");
        if (res.statusCode !== 200) return fail(new Error(`it answered ${res.statusCode}: ${text.replace(/\s+/g, " ").slice(0, 200)}`));
        try {
          done(JSON.parse(text));
        } catch {
          fail(new Error("its answer is not JSON"));
        }
      });
    });
    const timer = setTimeout(() => req.destroy(new Error("no answer in time")), Math.max(1, ms));
    req.on("error", (error) => {
      clearTimeout(timer);
      fail(new Error(error.code === "ECONNREFUSED" ? "nothing listens there; is the model server running?" : error.message));
    });
    req.end(JSON.stringify(body));
  });
}

async function embed(settings, texts, ms) {
  const answer = await post(`${settings.url}/embeddings`, { model: settings.model, input: texts }, ms);
  const rows = Array.isArray(answer?.data) ? [...answer.data].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0)).map((row) => row?.embedding) : [];
  const size = rows[0]?.length;
  if (rows.length !== texts.length || !rows.every((row) => Array.isArray(row) && row.length === size && size > 0 && row.every(Number.isFinite))) throw new Error("its answer does not hold one vector per text");
  return rows.map((row) => {
    const length = Math.hypot(...row) || 1;
    return Float32Array.from(row, (x) => x / length);
  });
}

// ---- the kept vectors ----

const real = (dir) => {
  try {
    return realpathSync(dir);
  } catch {
    return resolve(dir);
  }
};
const sha = (text) => createHash("sha256").update(text).digest("hex").slice(0, 32);
const loaded = new Map(); // file -> Map(text hash -> vector)

function vectorsOf(dir, settings, env) {
  const file = join(configDir(env), "vectors", `${sha(real(dir))}-${sha(settings.model).slice(0, 12)}.json`);
  if (loaded.has(file)) return { file, vectors: loaded.get(file) };
  const vectors = new Map();
  try {
    for (const [key, value] of Object.entries(JSON.parse(readFileSync(file, "utf8")))) {
      const bytes = Buffer.from(value, "base64");
      vectors.set(key, new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)));
    }
  } catch {
    vectors.clear(); // none yet, or damaged: they are made again
  }
  loaded.set(file, vectors);
  return { file, vectors };
}

// The kept vectors of one store, for whichever model: they go when the store is encrypted.
export function forgetVectors(dir, env = process.env) {
  const folder = join(configDir(env), "vectors");
  const mine = `${sha(real(dir))}-`;
  for (const name of existsSync(folder) ? readdirSync(folder) : []) if (name.startsWith(mine)) rmSync(join(folder, name), { force: true });
  loaded.clear();
}

function keep(file, vectors) {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  writeAtomic(file, JSON.stringify(Object.fromEntries([...vectors].map(([key, v]) => [key, Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64")]))), 0o600);
}

const textOf = (entry) => `${entry.id.replace(/-/g, " ")}. ${entry.body}`.slice(0, MAX_TEXT);

// Vectors for these memories, made where they are missing, until the time is up.
async function fill(dir, entries, settings, { env, until, onProgress = () => {} }) {
  const { file, vectors } = vectorsOf(dir, settings, env);
  const [before] = prefixFor(settings.model);
  const wanted = new Map(entries.map((entry) => [sha(textOf(entry)), entry]));
  const missing = [...wanted].filter(([key]) => !vectors.has(key));
  let made = 0;
  try {
    while (made < missing.length && Date.now() < until) {
      const part = missing.slice(made, made + BATCH);
      const got = await embed(settings, part.map(([, entry]) => before + textOf(entry)), until - Date.now());
      part.forEach(([key], i) => vectors.set(key, got[i]));
      made += part.length;
      onProgress(made, missing.length);
    }
  } finally {
    if (made > 0 && encryptionOf(dir) === null) {
      // Vectors of memories that are gone go too, but only when all current ones are at hand.
      if (made === missing.length) for (const key of vectors.keys()) if (!wanted.has(key)) vectors.delete(key);
      try {
        keep(file, vectors);
      } catch {
        // not kept: they are made again next time
      }
    }
  }
  return { of: (entry) => vectors.get(sha(textOf(entry))), made, missing: missing.length - made };
}

const currentOf = (dir, globalDir = null) => searchEntries(dir, "", { globalDir });

// Makes the vectors of a whole store ahead, for "stashpad meaning --on".
export async function buildMeaning(dir, settings, { env = process.env, onProgress } = {}) {
  if (!existsSync(dir)) return { memories: 0, made: 0 };
  const { searched } = currentOf(dir);
  const { made } = await fill(dir, searched, settings, { env, until: Date.now() + 30 * 60_000, onProgress });
  return { memories: searched.length, made };
}

export async function tryMeaning(settings) {
  const [vector] = await embed(settings, ["a short test"], 60_000);
  return vector.length;
}

// The memories closest in meaning to a query: { near: Map(id -> 0..1), missing } with 1 for the
// closest and 0 for an average one; null when this is switched off; { problem } when it did not work.
export async function meaningOf(dir, query, { globalDir = null, env = process.env, ms = SEARCH_MS } = {}) {
  const settings = meaningSettings(env);
  if (settings === null || !existsSync(dir) || String(query).trim() === "") return null;
  const until = Date.now() + ms;
  try {
    const { searched, globalIds } = currentOf(dir, globalDir);
    if (searched.length === 0) return null;
    const [, before] = prefixFor(settings.model);
    const [asked] = await embed(settings, [before + String(query).slice(0, MAX_TEXT)], ms);
    const own = await fill(dir, searched.filter((e) => !globalIds.has(e.id)), settings, { env, until });
    const wide = globalIds.size > 0 ? await fill(globalDir, searched.filter((e) => globalIds.has(e.id)), settings, { env, until }) : null;
    const rows = [];
    for (const entry of searched) {
      const vector = (globalIds.has(entry.id) ? wide : own).of(entry);
      if (vector?.length === asked.length) rows.push({ id: entry.id, like: vector.reduce((sum, x, i) => sum + x * asked[i], 0) });
    }
    rows.sort((a, b) => b.like - a.like || a.id.localeCompare(b.id));
    const mean = rows.reduce((sum, row) => sum + row.like, 0) / (rows.length || 1);
    const spread = rows.length > 0 ? rows[0].like - mean : 0;
    const near = new Map(rows.slice(0, TOP).map((row) => [row.id, spread > 0 ? Math.max(0, (row.like - mean) / spread) : rows.length === 1 ? 1 : 0]));
    return { near, missing: own.missing + (wide?.missing ?? 0) };
  } catch (error) {
    return { problem: error.message };
  }
}

// ---- in the ranking ----

// What the closest memory in meaning adds, as a share of the best word score. Measured in
// docs/decisions/vectors.md. When the best match by words holds every word asked for, the words have
// answered already and the meaning only reorders what is close to it.
export const MEANING_WEIGHT = 0.8;
const ANSWERED_WEIGHT = 0.35;
// There is always a closest memory, also when none is about the question. So only a few that share no
// word with it are added, and each is marked.
const MAX_WORDLESS = 4;

// Puts what is near in meaning into a word ranking. A hit without words has no terms.
export function blendMeaning(ranked, near, known, query) {
  const top = ranked[0]?.score ?? 1;
  const asked = [...new Set(tokenize(query).map(stem))].filter((term) => !isFunctionTerm(term));
  const held = new Set(ranked[0]?.terms.filter((t) => t.exact).map((t) => t.term));
  const weight = asked.length > 0 && asked.every((term) => held.has(term)) ? ANSWERED_WEIGHT : MEANING_WEIGHT;
  const hits = new Map(ranked.map((hit) => [hit.id, hit]));
  let wordless = 0;
  for (const [id, share] of near) {
    if (!known.has(id) || share <= 0) continue;
    if (!hits.has(id) && (wordless += 1) > MAX_WORDLESS) continue;
    const hit = hits.get(id) ?? { id, score: 0, matched: [], terms: [] };
    hits.set(id, { ...hit, score: hit.score + top * weight * share, meaning: share });
  }
  return [...hits.values()].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
