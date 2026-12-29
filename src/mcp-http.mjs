// The agent tools over HTTP, for clients that cannot start a program: "stashpad mcp --http".
// It is the same server as the stdio one (every message goes through answerMessage); only the
// transport differs. MCP streamable HTTP, the plain part of it: one endpoint, POST /mcp, one JSON-RPC
// message (or a batch) in, one JSON answer out. No event stream: the server never sends a message on
// its own, so GET /mcp answers 405, which the protocol allows.
//
// Security model, the same guards as the review page (ui.mjs):
//   - listens on 127.0.0.1 only, never on another interface;
//   - the Host header must be 127.0.0.1:<port> or localhost:<port> (stops DNS rebinding);
//   - an Origin header, when a browser sends one, must be that same local address;
//   - every request needs "Authorization: Bearer <token>". The token is made new for each start, or
//     taken from STASHPAD_MCP_TOKEN (at least 24 characters) so a client's settings can stay the same;
//   - a request body is at most 256 KB and must be JSON.
// Any program of the same user that knows the token can call the tools, exactly like the stdio
// server; what an agent writes still waits for a person.
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { createServer } from "node:http";
import { StoreError } from "./errors.mjs";
import { answerMessage } from "./mcp.mjs";
import { MODERN_VERSIONS, PROTOCOL_VERSIONS, headerProblem, isModern, modernProblem, unsupported } from "./mcp-protocol.mjs";
import { dropRestOfBody, hostAllowed, originAllowed } from "./ui.mjs";

export const MCP_HTTP_PORT = 4318;
export const MCP_PATH = "/mcp";
export const MAX_MCP_BODY_BYTES = 256 * 1024;
export const MIN_TOKEN_CHARS = 24;
const MAX_BATCH = 50;

function send(res, status, value, headers = {}) {
  const body = value === null ? "" : JSON.stringify(value);
  res.writeHead(status, {
    ...(value === null ? {} : { "Content-Type": "application/json; charset=utf-8" }),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  res.end(body);
}

const rpcError = (code, message) => ({ jsonrpc: "2.0", id: null, error: { code, message } });

// Compared as hashes of equal length, in constant time.
function sameToken(given, expected) {
  const a = createHash("sha256").update(String(given)).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function bearer(req) {
  const header = req.headers.authorization;
  if (typeof header !== "string" || header.length > 600) return null;
  const space = header.indexOf(" ");
  if (space === -1 || header.slice(0, space).toLowerCase() !== "bearer") return null;
  return header.slice(space + 1).trim();
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_MCP_BODY_BYTES) {
        // Stop keeping it; the caller answers 413, drops the rest and closes the connection.
        req.removeAllListeners("data");
        reject(new StoreError("the request is too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function handle(req, res, ctx) {
  const port = ctx.port();
  if (!hostAllowed(req, port)) return send(res, 403, rpcError(-32000, "use this server from localhost"));
  if (!originAllowed(req.headers.origin, port)) return send(res, 403, rpcError(-32000, "this origin is not allowed"));
  const url = new URL(req.url, "http://localhost");
  if (url.pathname !== MCP_PATH) return send(res, 404, rpcError(-32000, `not found; the endpoint is ${MCP_PATH}`));
  const token = bearer(req);
  if (token === null || !sameToken(token, ctx.token)) {
    return send(res, 401, rpcError(-32000, "missing or wrong bearer token"), { "WWW-Authenticate": 'Bearer realm="stashpad"' });
  }
  if (req.method !== "POST") return send(res, 405, rpcError(-32000, "use POST; this server has no event stream"), { Allow: "POST" });
  if (!String(req.headers["content-type"] ?? "").toLowerCase().startsWith("application/json")) {
    return send(res, 415, rpcError(-32700, "send the request as application/json"));
  }
  let raw;
  try {
    raw = await readBody(req);
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    dropRestOfBody(req, res);
    return send(res, 413, rpcError(-32600, error.message), { Connection: "close" });
  }
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return send(res, 400, rpcError(-32700, "parse error"));
  }
  // Each request stands alone (no session), so the protocol version the client negotiated comes
  // from its MCP-Protocol-Version header, as the HTTP transport asks. Without a known version the
  // answers are the plain ones: no outputSchema and no structuredContent.
  const asked = req.headers["mcp-protocol-version"];
  if (isModern(message)) return sendModern(req, res, message, ctx);
  if (typeof asked === "string" && /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked > PROTOCOL_VERSIONS[0]) {
    // The header of a modern client on a request without the _meta that goes with it.
    const error = MODERN_VERSIONS.includes(asked) ? { code: -32602, message: "params._meta with the protocol version and the client capabilities is missing." } : unsupported(asked);
    return send(res, 400, { jsonrpc: "2.0", id: message?.id ?? null, error });
  }
  const context = { dir: ctx.dir, globalDir: ctx.globalDir, ...(PROTOCOL_VERSIONS.includes(asked) ? { protocolVersion: asked } : {}) };
  if (Array.isArray(message)) {
    if (message.length === 0 || message.length > MAX_BATCH) return send(res, 400, rpcError(-32600, `a batch holds 1 to ${MAX_BATCH} messages`));
    if (message.some(isModern)) return send(res, 400, rpcError(-32600, "send one request at a time; MCP 2026-07-28 has no batches"));
    const replies = [];
    for (const m of message) {
      const one = await answerMessage(m, context);
      if (one !== null) replies.push(one);
    }
    return replies.length === 0 ? send(res, 202, null) : send(res, 200, replies);
  }
  const reply = await answerMessage(message, context);
  // A notification has no answer: 202 Accepted with no body.
  return reply === null ? send(res, 202, null) : send(res, 200, reply);
}

// One modern request (MCP 2026-07-28): its headers must say the same as its body, and the status of
// the answer says what kind of problem there is.
async function sendModern(req, res, message, ctx) {
  const problem = headerProblem(req.headers, message) ?? modernProblem(message);
  if (problem) return send(res, 400, { jsonrpc: "2.0", id: message.id ?? null, error: problem });
  const reply = await answerMessage(message, { dir: ctx.dir, globalDir: ctx.globalDir });
  if (reply === null) return send(res, 202, null);
  return send(res, reply.error?.code === -32601 ? 404 : 200, reply);
}

// The token for this run: from the environment when it is long enough, else a new random one.
export function mcpToken(env = process.env) {
  const given = env.STASHPAD_MCP_TOKEN;
  if (given === undefined || given === "") return { token: randomBytes(24).toString("hex"), from: "random" };
  if (typeof given !== "string" || given.length < MIN_TOKEN_CHARS || /\s/.test(given)) {
    throw new StoreError(`STASHPAD_MCP_TOKEN must be at least ${MIN_TOKEN_CHARS} characters with no spaces. Unset it to get a random token for each start.`);
  }
  return { token: given, from: "STASHPAD_MCP_TOKEN" };
}

// Starts the server on 127.0.0.1. Port 0 picks any free port (used by the tests).
export function startMcpHttp({ dir, port = MCP_HTTP_PORT, env = process.env, globalDir = null }) {
  const { token, from } = mcpToken(env);
  const ctx = { dir, globalDir, token, port: () => server.address().port };
  const server = createServer((req, res) => {
    handle(req, res, ctx).catch(() => {
      if (!res.headersSent) send(res, 500, rpcError(-32603, "unexpected problem; check the terminal"));
      else res.end();
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      resolve({
        url: `http://127.0.0.1:${actual}${MCP_PATH}`,
        port: actual,
        token,
        token_from: from,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}
