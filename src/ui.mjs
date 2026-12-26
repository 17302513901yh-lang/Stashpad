// Local page for Stashpad: the review queue, search, decisions, solved problems, what needs attention,
// the timeline and the map of memories, in a browser (the data comes from ui-data.mjs).
// Safety: it listens on 127.0.0.1 only, answers only to localhost host names, and every API
// call needs a token that is made for each start and given only to the page it serves.
// The page shows stored text as text, never as HTML, and sends a strict Content-Security-Policy.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import {
  StoreError,
  acceptPending,
  listMemories,
  listPending,
  readAudit,
  confirmMemory,
  queueForget,
  readMemory,
  readPending,
  rejectPending,
} from "./store.mjs";
import { projectRoot, reanchor } from "./anchors.mjs";
import { parseMemory } from "./memory-format.mjs";
import { rankedSearch } from "./rank.mjs";
import { timeline } from "./timeline.mjs";
import { attention, memoriesOf, memoryMap, memoryPage, openHandoffs, overview, storePage } from "./ui-data.mjs";

const UI_DIR = fileURLToPath(new URL("./ui/", import.meta.url));
const ASSETS = {
  "/app.js": ["app.js", "application/javascript; charset=utf-8"],
  "/app.css": ["app.css", "text/css; charset=utf-8"],
};
const MAX_BODY_BYTES = 64 * 1024;
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

function send(res, status, type, body) {
  res.writeHead(status, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "Content-Security-Policy": CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
  });
  res.end(body);
}

function sendJson(res, status, value) {
  send(res, status, "application/json; charset=utf-8", JSON.stringify(value));
}

export function hostAllowed(req, port) {
  const host = req.headers.host;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

export function originAllowed(origin, port) {
  return origin === undefined || origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

// A request the page cannot have sent well: answered with its own status code, not 500.
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
// How much of a refused body is still read, and for how long, before the connection is cut.
const DRAIN_BYTES = 8 * 1024 * 1024;
const DRAIN_MS = 2000;
// After a refused body the connection is not reused. What is left of the body is read and dropped
// first: closing while the sender is still writing resets the connection, and on Windows the
// sender then never sees the answer. A sender that keeps going is cut off.
export function dropRestOfBody(req, res) {
  res.setHeader("Connection", "close");
  let dropped = 0;
  const cut = setTimeout(() => req.destroy(), DRAIN_MS);
  cut.unref();
  req.on("data", (chunk) => {
    dropped += chunk.length;
    if (dropped > DRAIN_BYTES) req.destroy();
  });
  req.once("close", () => clearTimeout(cut));
  req.resume();
}

const TOO_LARGE = () => new HttpError(413, `the request is too large (the limit is ${MAX_BODY_BYTES} bytes)`);

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (Number(req.headers["content-length"]) > MAX_BODY_BYTES) {
      reject(TOO_LARGE());
      return;
    }
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      if (tooLarge) return; // the rest is read and dropped, so the 413 answer can still be sent
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        reject(TOO_LARGE());
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("not an object");
        resolve(value);
      } catch {
        reject(new StoreError("the request must be a JSON object"));
      }
    });
    req.on("error", reject);
  });
}

function requireText(value, name) {
  if (typeof value !== "string" || value.trim() === "") throw new StoreError(`${name} is needed`);
  return value.trim();
}

function idFrom(url, prefix) {
  try {
    return decodeURIComponent(url.pathname.slice(prefix.length));
  } catch {
    throw new HttpError(400, "the id in the address is not valid percent-encoding");
  }
}

async function api(req, res, url, dir, cwd) {
  if (req.method === "GET") {
    if (url.pathname === "/api/pending") {
      const { rows, skipped } = listPending(dir);
      return sendJson(res, 200, { rows, skipped });
    }
    if (url.pathname.startsWith("/api/pending/")) {
      const row = readPending(dir, idFrom(url, "/api/pending/"));
      // What the reviewer compares it with: the memory it would replace, or the one it would end.
      const other = row.supersedes ?? row.target ?? null;
      let before = null;
      if (other !== null) {
        try {
          before = { id: other, text: parseMemory(readMemory(dir, other).text).body };
        } catch {
          before = null;
        }
      }
      return sendJson(res, 200, { ...row, before });
    }
    if (url.pathname === "/api/search") {
      const query = (url.searchParams.get("q") ?? "").trim();
      if (query === "") {
        const { rows } = listMemories(dir);
        return sendJson(res, 200, { mode: "list", results: rows });
      }
      const { total, results, fuzzy } = rankedSearch(dir, query, { limit: 30, cwd });
      return sendJson(res, 200, { mode: "search", total, results, fuzzy });
    }
    if (url.pathname === "/api/audit") {
      return sendJson(res, 200, { entries: readAudit(dir, 50) });
    }
    if (url.pathname === "/api/overview") return sendJson(res, 200, overview(dir, { cwd }));
    if (url.pathname === "/api/attention") return sendJson(res, 200, attention(dir, { cwd }));
    if (url.pathname === "/api/decisions") return sendJson(res, 200, memoriesOf(dir, "decisions"));
    if (url.pathname === "/api/solved") return sendJson(res, 200, memoriesOf(dir, "solved"));
    if (url.pathname === "/api/map") return sendJson(res, 200, memoryMap(dir));
    if (url.pathname === "/api/store") return sendJson(res, 200, storePage(dir));
    if (url.pathname === "/api/handoffs") return sendJson(res, 200, { rows: openHandoffs(dir) });
    if (url.pathname === "/api/timeline") return sendJson(res, 200, timeline(dir, { limit: 100 }));
    if (url.pathname.startsWith("/api/memory/")) return sendJson(res, 200, memoryPage(dir, idFrom(url, "/api/memory/"), { cwd }));
    return sendJson(res, 404, { error: "not found" });
  }

  if (req.method === "POST") {
    if (!String(req.headers["content-type"] ?? "").startsWith("application/json")) {
      return sendJson(res, 415, { error: "send the request as JSON" });
    }
    const body = await readJson(req);
    if (url.pathname === "/api/accept") {
      const id = requireText(body.id, "id");
      acceptPending(dir, id);
      const message = id.startsWith("forget-")
        ? `Ended: ${id.slice("forget-".length)}. It remains in the store with an end date.`
        : `Accepted: ${id}.`;
      return sendJson(res, 200, { message });
    }
    if (url.pathname === "/api/reject") {
      const id = requireText(body.id, "id");
      const reason = typeof body.reason === "string" && body.reason.trim() !== "" ? body.reason.trim() : null;
      rejectPending(dir, id, reason);
      return sendJson(res, 200, { message: `Rejected: ${id}. Saved in the audit log.` });
    }
    if (url.pathname === "/api/confirm") {
      const id = requireText(body.id, "id");
      const done = confirmMemory(dir, id);
      reanchor(dir, id, projectRoot(dir, cwd));
      return sendJson(res, 200, { message: done.changed ? `Confirmed: ${id} is still true today.` : `${id} was already confirmed today.` });
    }
    if (url.pathname === "/api/end") {
      // Asks for it to end; the request then waits in the review queue like any other.
      const id = requireText(body.id, "id");
      queueForget(dir, id, requireText(body.reason, "a reason"), "asked on the local page", "user");
      return sendJson(res, 200, { message: `Asked for ${id} to end. Accept the request under Waiting for review.` });
    }
  }
  return sendJson(res, 404, { error: "not found" });
}

async function handle(req, res, ctx) {
  const port = ctx.port();
  if (!hostAllowed(req, port)) return sendJson(res, 403, { error: "Open this page from localhost." });

  let url;
  try {
    url = new URL(req.url, "http://localhost");
  } catch {
    return sendJson(res, 400, { error: "the address cannot be read" });
  }
  if (req.method === "GET" && url.pathname === "/") {
    return send(res, 200, "text/html; charset=utf-8", ctx.page);
  }
  if (req.method === "GET" && ASSETS[url.pathname]) {
    const [file, type] = ASSETS[url.pathname];
    return send(res, 200, type, readFileSync(`${UI_DIR}${file}`, "utf8"));
  }
  if (!url.pathname.startsWith("/api/")) return sendJson(res, 404, { error: "not found" });

  if (req.headers["x-stashpad-token"] !== ctx.token) {
    return sendJson(res, 403, { error: "The page has expired. Reload it, or restart stashpad ui." });
  }
  if (!originAllowed(req.headers.origin, port)) return sendJson(res, 403, { error: "This origin is not allowed." });

  try {
    return await api(req, res, url, ctx.dir, ctx.cwd);
  } catch (error) {
    if (error instanceof StoreError) return sendJson(res, 400, { error: error.message });
    if (error instanceof HttpError) {
      // After a refused body the connection is not reused. What is left of the body is read and
      // dropped first: closing while the sender is still writing resets the connection, and on
      // Windows the sender then never sees the answer. A sender that keeps going is cut off.
      if (error.status === 413) dropRestOfBody(req, res);
      return sendJson(res, error.status, { error: error.message });
    }
    throw error;
  }
}

// Starts the page on 127.0.0.1. Port 0 picks any free port (used by the tests).
export function startUi({ dir, port = 4317, cwd = process.cwd() }) {
  const token = randomBytes(16).toString("hex");
  const page = readFileSync(`${UI_DIR}index.html`, "utf8").replace("__TOKEN__", token);
  const ctx = { dir, cwd, token, page, port: () => server.address().port };

  const server = createServer((req, res) => {
    handle(req, res, ctx).catch(() => sendJson(res, 500, { error: "Unexpected problem. Check the terminal." }));
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      resolve({
        url: `http://127.0.0.1:${actual}/`,
        port: actual,
        token,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}

// Opens the link in the default browser on Windows, macOS or Linux. Failure is ignored: the link is printed anyway.
export function openInBrowser(url) {
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["cmd", ["/c", "start", "", url]]
        : ["xdg-open", [url]];
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  child.unref();
}
