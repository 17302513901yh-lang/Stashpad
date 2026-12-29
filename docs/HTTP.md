# The agent tools over HTTP

Most agent apps start Stashpad themselves and talk to it over standard input and output (`stashpad mcp`). Some
cannot start a program and want an address instead. For those:

```bash
stashpad mcp --http              # http://127.0.0.1:4318/mcp
stashpad mcp --http --port 0     # let the system pick a free port
```

The command prints the address and a token and keeps running until Ctrl+C. It is the same server with the same
tools; only the transport differs. What an agent writes still waits for a person.

Client settings look like this (the exact keys differ per client):

```json
{
  "mcpServers": {
    "stashpad": {
      "url": "http://127.0.0.1:4318/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

The token is new on every start. To keep a client's settings the same between starts, set your own before you
start the server: `STASHPAD_MCP_TOKEN` (at least 24 characters, no spaces). Do not put it in a file you commit.

## What it speaks

MCP streamable HTTP, the plain part: `POST /mcp` with one JSON-RPC message and `Content-Type: application/json`; the
answer is one JSON body. A notification gets `202 Accepted` with no body. There is no event stream, because this
server never sends a message on its own: `GET /mcp` answers `405`, which the protocol allows. There are no sessions to
open or close.

Both generations of MCP work on the same address:

- **2026-07-28.** Every request names its version and the client's capabilities in `params._meta`, and repeats the
  version, the method and the name of the tool in the headers `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name`.
  Headers that do not say the same as the body get `400` with error `-32020`, a version this server does not have gets
  `400` with `-32022` and the versions it does have, and an unknown method gets `404`.
- **2025-11-25 and earlier.** `initialize` works as before, and a batch of up to 50 messages is still taken. Because each
  request stands alone, send the version you negotiated in the `MCP-Protocol-Version` header: from `2025-06-18` on the
  tools answer with `structuredContent` and list their `outputSchema`; without the header the answers are the plain
  text ones.

## Security model

The same guards as the review page (`stashpad ui`):

- **Only this computer.** The server listens on `127.0.0.1`, never on another network interface. It cannot be
  reached from another machine, and there is no option to change that.
- **Host check.** The `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`. A web page that points its own
  domain at 127.0.0.1 (DNS rebinding) is refused with `403`.
- **Origin check.** A browser sends an `Origin` header; any origin other than the server's own address gets `403`.
  Programs that send no `Origin` are fine.
- **Token.** Every request needs `Authorization: Bearer <token>`; without it the answer is `401`, whatever the method
  or path. The comparison takes the same time for a right and a wrong token.
- **Size and type.** A body is at most 256 KB and must be JSON (`413`, `415`, `400` otherwise).

What this does not protect against: any program that runs as you and can read the token (from your client's
settings file, or from the terminal) can call the tools, exactly as it could start `stashpad mcp` itself. Traffic on
127.0.0.1 is not encrypted; it never leaves the computer. If you do not need an address, use the stdio server: it
opens no port at all.
