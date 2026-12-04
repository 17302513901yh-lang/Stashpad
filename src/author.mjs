// Who made a change, for a store that a team shares through git. Off by default: an audit line gets a
// "by" field only when the store asks for it (audit_author in the store marker, set with
// "stashpad sync-check --author on") or when STASHPAD_AUTHOR names the person. The name comes from
// STASHPAD_AUTHOR, else from "git config user.name". Only a name, never an e-mail address.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gitBinary, gitEnv } from "./git.mjs";

const MARKER = ".stashpad-store.json";
const MAX_NAME = 60;
const cache = new Map(); // store folder -> name from git, asked once per process

// One line of plain text, or null. An e-mail address is never kept.
export function cleanAuthor(value) {
  if (typeof value !== "string") return null;
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code < 0x20 || code === 0x7f || (code >= 0x200b && code <= 0x200f) || (code >= 0x202a && code <= 0x202e)) continue;
    out += ch;
  }
  // "Name <mail@host>" keeps the name; a bare address keeps the part before the @.
  const angle = out.indexOf("<");
  if (angle > 0) out = out.slice(0, angle);
  const at = out.indexOf("@");
  if (at > 0) out = out.slice(0, at);
  out = out.trim().slice(0, MAX_NAME).trim();
  return out === "" ? null : out;
}

export function authorSetting(dir) {
  try {
    const path = join(dir, MARKER);
    if (!existsSync(path)) return false;
    return JSON.parse(readFileSync(path, "utf8")).audit_author === true;
  } catch {
    return false;
  }
}

function gitUserName(dir, env) {
  if (env === process.env && cache.has(dir)) return cache.get(dir);
  let name = null;
  const git = gitBinary(env);
  if (git && existsSync(dir)) {
    try {
      name = cleanAuthor(execFileSync(git, ["config", "--get", "user.name"], {
        cwd: dir, timeout: 2000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: gitEnv(env), windowsHide: true,
      }));
    } catch {
      name = null;
    }
  }
  if (env === process.env) cache.set(dir, name);
  return name;
}

// The author's name for this store, or null when authors are off or no name is known.
export function authorName(dir, env = process.env) {
  const named = cleanAuthor(env.STASHPAD_AUTHOR);
  if (named) return named;
  if (!authorSetting(dir)) return null;
  return gitUserName(dir, env);
}

// Spread into an audit entry: { by: "<name>" } or nothing. Never throws.
export function auditAuthor(dir, env = process.env) {
  try {
    const name = authorName(dir, env);
    return name ? { by: name } : {};
  } catch {
    return {};
  }
}
