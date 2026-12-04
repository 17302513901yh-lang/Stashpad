// Cursors for the list-like agent tools (and `stashpad timeline --cursor`). A cursor is opaque to the
// caller: it holds the offset of the next page and a short hash of the request it belongs to, so a
// cursor used with other arguments is refused instead of silently paging through something else.
// Results are computed per call (there is no index on disk), so a page is a slice of a fresh ranking:
// a store that changed between two calls can shift a page by the rows that changed.
import { createHash } from "node:crypto";
import { StoreError } from "./errors.mjs";

const MAX_OFFSET = 100000;

function requestKey(request) {
  const plain = Object.keys(request ?? {}).sort().map((key) => [key, request[key] ?? null]);
  return createHash("sha256").update(JSON.stringify(plain)).digest("hex").slice(0, 10);
}

export function encodeCursor(offset, request = {}) {
  return Buffer.from(JSON.stringify({ o: offset, k: requestKey(request) })).toString("base64url");
}

// The offset a cursor stands for; 0 without a cursor. A cursor that is damaged, or was made for
// another request, is an error the caller can act on.
export function decodeCursor(cursor, request = {}) {
  if (cursor === undefined || cursor === null || cursor === "") return 0;
  let data = null;
  try {
    data = JSON.parse(Buffer.from(String(cursor).slice(0, 200), "base64url").toString("utf8"));
  } catch {
    data = null;
  }
  if (!data || !Number.isInteger(data.o) || data.o < 0 || data.o > MAX_OFFSET || typeof data.k !== "string") {
    throw new StoreError("cursor is not valid. Use the next_cursor of the answer before, unchanged, or leave it out to start again.");
  }
  if (data.k !== requestKey(request)) {
    throw new StoreError("cursor belongs to a different request. Send the same arguments as before with it, or leave it out to start again.");
  }
  return data.o;
}
