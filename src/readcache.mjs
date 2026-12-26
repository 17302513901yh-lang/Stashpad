// Memories already read by this process. The MCP server and the review page answer many calls from
// one process; without this every call read, checked and split every file in the store again.
//
// It lives in memory only. Nothing is written to disk, so there is no second copy of a memory to
// protect, to sync or to go stale, and the Markdown files stay the one source. A new process starts
// empty. An encrypted store is never kept here: its text is opened for one call and then let go.
//
// A file is read again when its size, modification time, change time or inode differs. A file that
// changed less than SETTLE_MS before it was read is read again next time as well: file times are
// coarse on some systems (2 seconds on FAT), so a second write right after the first can leave the
// same times (git treats its index the same way).
import { lstatSync } from "node:fs";

export const SETTLE_MS = 2500;
const MAX_STORES = 4;
const MAX_CHARS = 256 * 1024 * 1024;
const stores = new Map(); // folder -> { files, state }; files: Map(file name -> { size, mtime, ctime, ino, settled, value })

export function clearReadCache() {
  stores.clear();
}

// One pass over a store's files. read(name) returns what to keep for a file (any object; it is shared
// between calls, so it must not be changed). Call done() at the end: files not asked for in this
// pass are forgotten. done() returns an object that stays the same for as long as no file changes, so
// what is worked out from the whole store can be kept with it; null when the store is not kept.
export function readPass(dir) {
  const last = stores.get(dir);
  const before = last?.files ?? new Map();
  const after = new Map();
  let chars = 0;
  let changed = false;
  return {
    // info: the lstat of the file, taken before it is read.
    get(name, info, read) {
      const known = before.get(name);
      if (known && known.settled && known.size === info.size && known.mtime === info.mtimeMs && known.ctime === info.ctimeMs && known.ino === info.ino) {
        after.set(name, known);
        chars += known.size;
        return known.value;
      }
      changed = true;
      const settled = Date.now() - Math.max(info.mtimeMs, info.ctimeMs) > SETTLE_MS;
      const value = read();
      after.set(name, { size: info.size, mtime: info.mtimeMs, ctime: info.ctimeMs, ino: info.ino, settled, value });
      chars += info.size;
      return value;
    },
    done() {
      stores.delete(dir);
      if (chars > MAX_CHARS) return null; // too large to keep: every call reads the files, as before
      const state = last && !changed && before.size === after.size ? last.state : {};
      stores.set(dir, { files: after, state });
      while (stores.size > MAX_STORES) stores.delete(stores.keys().next().value);
      return state;
    },
  };
}

export function statOf(path) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}
