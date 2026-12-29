// The agent apps "stashpad connect" knows: where each keeps its MCP servers, how one entry looks,
// and which store fits. "store" says what the app starts a server with:
//   "cwd"     a terminal agent: the server starts in the project, so it finds the project's store
//   "project" an editor with a settings file per project: the entry goes there and names the store
//   "global"  an app without a project: it gets the global store
// Checked against each app's own documentation in December 2026. A new app is one entry here.
import { existsSync } from "node:fs";
import { join } from "node:path";

const withEnv = (entry, env, key = "env") => (env ? { ...entry, [key]: env } : entry);
const plain = (run, env) => withEnv({ command: run.command, args: run.args }, env);
const typed = (run, env) => withEnv({ type: "stdio", command: run.command, args: run.args }, env);
const listed = (run, env) => withEnv({ type: "local", command: [run.command, ...run.args], enabled: true }, env, "environment");

// The first of these files that exists, or else the first one.
const firstOf = (paths) => paths.find((path) => existsSync(path)) ?? paths[0];

// The folders an app's settings can be under on this kind of computer.
export function places({ home, env = process.env, platform = process.platform }) {
  const xdg = env.XDG_CONFIG_HOME || join(home, ".config");
  const support = platform === "win32" ? env.APPDATA || join(home, "AppData", "Roaming") : platform === "darwin" ? join(home, "Library", "Application Support") : xdg;
  return { home, env, platform, xdg, support };
}

export const APPS = [
  { id: "claude-code", name: "Claude Code", store: "cwd", format: "command", found: (p) => [p.env.CLAUDE_CONFIG_DIR || join(p.home, ".claude"), join(p.home, ".claude.json")] },
  { id: "codex", name: "Codex", store: "cwd", format: "toml", home: (p) => p.env.CODEX_HOME || join(p.home, ".codex"), file: "config.toml" },
  { id: "gemini", name: "Gemini CLI", store: "cwd", home: (p) => join(p.home, ".gemini"), file: "settings.json", found: (p) => [join(p.home, ".gemini", "settings.json"), join(p.home, ".gemini", "installation_id")] },
  { id: "copilot", name: "GitHub Copilot CLI", store: "cwd", home: (p) => p.env.COPILOT_HOME || join(p.home, ".copilot"), file: "mcp-config.json", entry: (run, env) => ({ type: "local", ...plain(run, env), tools: ["*"] }) },
  // OpenCode 1.x keeps servers right under "mcp"; its next version has "mcp.servers".
  { id: "opencode", name: "OpenCode", store: "cwd", home: (p) => join(p.xdg, "opencode"), file: ["opencode.json", "opencode.jsonc"], at: (doc) => (isObject(doc.mcp?.servers) ? ["mcp", "servers"] : ["mcp"]), entry: listed },
  { id: "kilo", name: "Kilo Code", store: "cwd", home: (p) => join(p.xdg, "kilo"), file: ["kilo.json", "kilo.jsonc"], at: ["mcp"], entry: listed },
  { id: "qwen", name: "Qwen Code", store: "cwd", home: (p) => join(p.home, ".qwen"), file: "settings.json" },
  { id: "kimi", name: "Kimi Code", store: "cwd", home: (p) => p.env.KIMI_CODE_HOME || join(p.home, ".kimi-code"), file: "mcp.json", entry: (run, env) => ({ transport: "stdio", ...plain(run, env) }) },
  { id: "grok", name: "Grok Build", store: "cwd", format: "toml", home: (p) => p.env.GROK_HOME || join(p.home, ".grok"), file: "config.toml" },
  { id: "droid", name: "Factory Droid", store: "cwd", home: (p) => join(p.home, ".factory"), file: "mcp.json", entry: typed },
  { id: "amp", name: "Amp", store: "cwd", home: (p) => join(p.home, ".config", "amp"), file: ["settings.json", "settings.jsonc"], at: ["amp.mcpServers"] },
  { id: "crush", name: "Crush", store: "cwd", home: (p) => join(p.xdg, "crush"), file: "crush.json", at: ["mcp"], entry: typed },
  { id: "cline", name: "Cline", store: "cwd", home: (p) => p.env.CLINE_DIR || join(p.home, ".cline"), file: join("data", "settings", "cline_mcp_settings.json") },
  { id: "goose", name: "Goose", store: "cwd", format: "yaml", home: (p) => (p.platform === "win32" ? join(p.support, "Block", "goose", "config") : join(p.home, ".config", "goose")), file: "config.yaml", at: ["extensions"], entry: (run, env) => ({ name: "stashpad", type: "stdio", cmd: run.command, args: run.args, envs: env ?? {}, enabled: true, timeout: 300 }) },
  { id: "hermes", name: "Hermes Agent", store: "global", format: "yaml", home: (p) => p.env.HERMES_HOME || join(p.home, ".hermes"), file: "config.yaml", at: ["mcp_servers"] },
  { id: "cursor", name: "Cursor", store: "project", home: (p) => join(p.home, ".cursor"), file: "mcp.json", project: join(".cursor", "mcp.json") },
  { id: "vscode", name: "VS Code", store: "project", home: (p) => join(p.support, "Code", "User"), file: "mcp.json", project: join(".vscode", "mcp.json"), at: ["servers"], entry: typed },
  { id: "kiro", name: "Kiro", store: "project", home: (p) => join(p.home, ".kiro"), file: join("settings", "mcp.json"), project: join(".kiro", "settings", "mcp.json") },
  { id: "windsurf", name: "Windsurf", store: "global", home: (p) => join(p.home, ".codeium", "windsurf"), file: "mcp_config.json" },
  { id: "antigravity", name: "Antigravity", store: "global", home: (p) => join(p.home, ".gemini", "config"), file: "mcp_config.json" },
  { id: "zed", name: "Zed", store: "global", home: (p) => join(p.support, p.platform === "linux" ? "zed" : "Zed"), file: "settings.json", at: ["context_servers"] },
  { id: "claude-desktop", name: "Claude Desktop", store: "global", home: (p) => join(p.support, "Claude"), file: "claude_desktop_config.json" },
  { id: "lmstudio", name: "LM Studio", store: "global", home: (p) => join(p.home, ".lmstudio"), file: "mcp.json" },
  { id: "openclaw", name: "OpenClaw", store: "global", home: (p) => join(p.home, ".openclaw"), file: "openclaw.json", at: ["mcp", "servers"] },
].map((app) => ({ format: "json", at: ["mcpServers"], entry: plain, ...app }));

export function isObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Is this app on the computer? Judged by its settings folder; nothing is started.
export function isInstalled(app, where) {
  return (app.found ? app.found(where) : [app.home(where)]).some((path) => existsSync(path));
}

export function userFile(app, where) {
  return firstOf([app.file].flat().map((name) => join(app.home(where), name)));
}
