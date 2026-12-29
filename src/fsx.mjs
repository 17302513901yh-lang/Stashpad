// File writes that never leave a half-written file. A temp file is written and then renamed over
// the target. On Windows a rename fails for a moment when another process (a reader, a virus
// scanner, the search indexer) has the target open, so it is retried briefly.
import { appendFileSync, closeSync, existsSync, fstatSync, linkSync, openSync, readSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";

const RETRY = new Set(["EPERM", "EACCES", "EBUSY"]);
const pause = new Int32Array(new SharedArrayBuffer(4));

export function writeAtomic(path, content, mode = 0o666) {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, content, { flag: "wx", mode });
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(temp, path);
      return;
    } catch (error) {
      if (!RETRY.has(error.code) || attempt >= 20) {
        rmSync(temp, { force: true });
        throw error;
      }
      Atomics.wait(pause, 0, 0, 10 * (attempt + 1));
    }
  }
}

// A plain move (no new content), retried the same way.
export function moveFile(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      if (!RETRY.has(error.code) || attempt >= 20) throw error;
      Atomics.wait(pause, 0, 0, 10 * (attempt + 1));
    }
  }
}

// File systems without hard links (FAT, some network shares) answer a link with one of these.
const NO_LINKS = new Set(["EPERM", "ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EXDEV", "EACCES", "EMLINK"]);

// Creates a file that must not exist yet, in one step: the content is written to a temp file, and
// the temp file is then given the real name with a hard link, which fails when that name is taken.
// A crash in between leaves no half-written file under the real name, so the same save can simply
// be run again. Throws an error with code EEXIST when the file already exists.
export function writeNew(path, content) {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(temp, content, { flag: "wx" });
  try {
    try {
      linkSync(temp, path);
    } catch (error) {
      if (!NO_LINKS.has(error.code) || existsSync(path)) {
        if (existsSync(path)) throw Object.assign(new Error(`EEXIST: file already exists, ${path}`), { code: "EEXIST", path });
        throw error;
      }
      // No hard links here: a rename is the next best thing. Callers hold the store lock, and the
      // check just above saw that the name is free.
      renameSync(temp, path);
    }
  } finally {
    rmSync(temp, { force: true });
  }
}

// True when the file exists, is not empty and its last byte is not a newline: an append that was
// cut short (a crash, a full disk).
function endsMidLine(path) {
  let fd;
  try {
    fd = openSync(path, "r");
    const { size } = fstatSync(fd);
    if (size === 0) return false;
    const last = Buffer.alloc(1);
    readSync(fd, last, 0, 1, size - 1);
    return last[0] !== 0x0a;
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Adds one line to a log file (audit.jsonl and the like). When the last append was cut short, the
// new line starts on a line of its own, so only the cut line is lost, never the new one as well.
export function appendLine(path, line) {
  appendFileSync(path, `${endsMidLine(path) ? "\n" : ""}${line}\n`);
}
