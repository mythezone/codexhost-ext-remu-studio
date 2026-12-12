/**
 * Built-in MCP Server (Streamable HTTP JSON-RPC 2.0), HTTP/CLI Bridge, Live WebSocket
 * Screencast Streamer, and 1-click Harness MCP Config Installer for reMU Agent Browser.
 *
 * Also materializes two zero-dependency helper scripts in `~/.codexhost/remu-browser/`:
 * - `remu-browser-mcp.mjs`: Stdio MCP bridge for clients expecting stdio MCP commands.
 * - `remu-browser-cli.mjs`: Low-token Agent CLI (`snapshot`, `goto`, `click @e1`, `cookies`, `downloads`).
 * - `runtime.json`: Live CDP endpoint, MCP URL, auth token, active profile, and Downloads path.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Duplex } from "node:stream";
import type {
  BrowserInputEvent,
  BrowserMcpConfigSnippets,
} from "../shared/browser-types.js";
import type { CdpBrowserManager, ScreencastFramePacket } from "./cdp-browser.js";
import { upgradeWebSocket, type LiteWebSocket } from "./ws-lite.js";

const DEFAULT_BRIDGE_PORT = 9334;
const MCP_PROTOCOL_VERSION = "2025-03-26";

interface McpToolDef {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: readonly McpToolDef[] = [
  {
    name: "browser_status",
    description:
      "Get shared reMU Agent Browser status: CDP endpoint, active profile, open tabs, pending JS dialogs, and recent downloads in Downloads folder.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "browser_tabs",
    description: "List, open, switch, or close tabs in the shared persistent Chrome browser.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "new", "select", "close"], default: "list" },
        url: { type: "string", description: "URL to open when action='new'" },
        tabId: { type: "string", description: "Target tabId for select/close" },
      },
    },
  },
  {
    name: "browser_navigate",
    description: "Navigate a tab to a URL or perform back/forward/reload navigation.",
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "HTTP(S) URL or search query (when action='goto')" },
        action: { type: "string", enum: ["goto", "back", "forward", "reload"], default: "goto" },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_snapshot",
    description:
      "Capture a compact Accessibility Tree snapshot of the current page with deterministic [@e1] element refs for browser_click / browser_fill.",
    inputSchema: {
      type: "object",
      properties: {
        tabId: { type: "string" },
        maxNodes: { type: "number", description: "Max nodes (default 260)" },
      },
    },
  },
  {
    name: "browser_click",
    description: "Click an interactive element by @eN ref (from browser_snapshot), CSS selector, or x/y coordinates.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string", description: "Element ref like @e5 or e5" },
        selector: { type: "string" },
        x: { type: "number" },
        y: { type: "number" },
        doubleClick: { type: "boolean" },
        button: { type: "string", enum: ["left", "right"] },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_fill",
    description: "Focus and set value on an input/textarea/contenteditable by @eN ref or CSS selector.",
    inputSchema: {
      type: "object",
      required: ["value"],
      properties: {
        ref: { type: "string" },
        selector: { type: "string" },
        value: { type: "string" },
        submit: { type: "boolean", description: "Press Enter after filling" },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_type",
    description: "Type raw text into the currently focused element in the page.",
    inputSchema: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string" },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_press_key",
    description: "Press a keyboard key (e.g. Enter, Tab, Escape, Backspace, ArrowDown, Space).",
    inputSchema: {
      type: "object",
      required: ["key"],
      properties: {
        key: { type: "string" },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_hover",
    description: "Move mouse cursor over an element by @eN ref, CSS selector, or coordinates.",
    inputSchema: {
      type: "object",
      properties: {
        ref: { type: "string" },
        selector: { type: "string" },
        x: { type: "number" },
        y: { type: "number" },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_scroll",
    description: "Scroll the active page by deltaX / deltaY pixels.",
    inputSchema: {
      type: "object",
      properties: {
        deltaX: { type: "number", default: 0 },
        deltaY: { type: "number", default: 600 },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_screenshot",
    description: "Take a PNG screenshot of the active page (or full page).",
    inputSchema: {
      type: "object",
      properties: {
        fullPage: { type: "boolean", default: false },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_evaluate",
    description: "Evaluate a JavaScript expression in the page context and return the JSON result.",
    inputSchema: {
      type: "object",
      required: ["expression"],
      properties: {
        expression: { type: "string" },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_wait_for",
    description: "Wait for text, CSS selector, or a fixed duration in milliseconds.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        selector: { type: "string" },
        ms: { type: "number" },
        timeoutMs: { type: "number", default: 15000 },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_handle_dialog",
    description: "Accept or dismiss a pending JavaScript alert/confirm/prompt/beforeunload dialog.",
    inputSchema: {
      type: "object",
      required: ["accept"],
      properties: {
        accept: { type: "boolean" },
        promptText: { type: "string" },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_console",
    description: "Read recent browser console logs and uncaught exceptions from the tab.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", default: 50 },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_network",
    description: "Read recent network requests, HTTP status codes, and failures from the tab.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", default: 50 },
        tabId: { type: "string" },
      },
    },
  },
  {
    name: "browser_cookies",
    description:
      "Inspect, set, delete, export (Playwright storageState), or import cross-project persistent browser cookies.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "set", "delete", "export", "import"], default: "list" },
        domain: { type: "string" },
        name: { type: "string" },
        value: { type: "string" },
        path: { type: "string" },
        stateJson: { type: "string", description: "Playwright storageState JSON or Cookie array JSON when action='import'" },
      },
    },
  },
  {
    name: "browser_downloads",
    description:
      "List recent downloads (including exact absolute paths saved in Downloads), confirm a pending download, or cancel one.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "confirm", "cancel"], default: "list" },
        guid: { type: "string" },
        filename: { type: "string" },
      },
    },
  },
];

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1")
    );
  } catch {
    return false;
  }
}

export function buildMcpConfigSnippets(info: {
  cdpUrl: string | null;
  mcpUrl: string | null;
  mcpStdioScript: string | null;
  cliScript: string | null;
}): BrowserMcpConfigSnippets {
  const cdp = info.cdpUrl || "http://127.0.0.1:9333";
  const mcpHttp = info.mcpUrl || "http://127.0.0.1:9334/mcp";
  const stdio = info.mcpStdioScript || path.join(os.homedir(), ".codexhost", "remu-browser", "remu-browser-mcp.mjs");
  const cli = info.cliScript || path.join(os.homedir(), ".codexhost", "remu-browser", "remu-browser-cli.mjs");

  const codexToml = [
    "[mcp_servers.remu_browser]",
    `url = ${JSON.stringify(mcpHttp)}`,
    "",
    "# Or via stdio bridge (auto-discovers port from runtime.json):",
    "# [mcp_servers.remu_browser]",
    `# command = "node"`,
    `# args = [${JSON.stringify(stdio)}]`,
  ].join("\n");

  const claudeJson = JSON.stringify(
    {
      mcpServers: {
        "remu-browser": {
          command: "node",
          args: [stdio],
        },
      },
    },
    null,
    2,
  );

  const playwrightMcpJson = JSON.stringify(
    {
      mcpServers: {
        playwright: {
          command: "npx",
          args: ["-y", "@playwright/mcp@latest", "--cdp-endpoint", cdp],
        },
      },
    },
    null,
    2,
  );

  const chromeDevtoolsMcpJson = JSON.stringify(
    {
      mcpServers: {
        "chrome-devtools": {
          command: "npx",
          args: ["-y", "chrome-devtools-mcp@latest", "--browserUrl", cdp],
        },
      },
    },
    null,
    2,
  );

  const cliQuickRef = [
    `node ${JSON.stringify(cli)} status`,
    `node ${JSON.stringify(cli)} goto https://github.com`,
    `node ${JSON.stringify(cli)} snapshot`,
    `node ${JSON.stringify(cli)} click @e5`,
    `node ${JSON.stringify(cli)} fill @e3 "hello" --submit`,
    `node ${JSON.stringify(cli)} cookies github.com`,
    `node ${JSON.stringify(cli)} downloads`,
  ].join("\n");

  return {
    cdpUrl: info.cdpUrl,
    mcpHttpUrl: info.mcpUrl,
    mcpStdioScript: stdio,
    cliScript: cli,
    codexToml,
    claudeJson,
    playwrightMcpJson,
    chromeDevtoolsMcpJson,
    cliQuickRef,
  };
}

/**
 * Idempotently install or update `remu_browser` MCP server config for Codex (`~/.codex/config.toml`),
 * Claude Code (`~/.claude.json`), or Copilot CLI (`~/.copilot/mcp-config.json`), backing up existing files first.
 */
export async function installHarnessMcpConfig(
  target: "codex" | "claude" | "copilot",
  stdioScriptPath: string,
  mcpHttpUrl: string,
): Promise<{ readonly target: string; readonly filePath: string; readonly backupPath?: string }> {
  const home = os.homedir();

  if (target === "codex") {
    const filePath = path.join(home, ".codex", "config.toml");
    await mkdir(path.dirname(filePath), { recursive: true });
    let content = "";
    let backupPath: string | undefined;
    if (existsSync(filePath)) {
      backupPath = `${filePath}.remu-bak`;
      await copyFile(filePath, backupPath);
      content = await readFile(filePath, "utf8");
    }
    const block = [
      "[mcp_servers.remu_browser]",
      'command = "node"',
      `args = [${JSON.stringify(stdioScriptPath)}]`,
      `# Streamable HTTP also available at: ${mcpHttpUrl}`,
    ].join("\n");

    const sectionRe = /\[mcp_servers\.remu_browser\][\s\S]*?(?=\n\[|\s*$)/u;
    const next = sectionRe.test(content)
      ? content.replace(sectionRe, block)
      : `${content.trimEnd()}${content.trim() ? "\n\n" : ""}${block}\n`;
    await writeFile(filePath, next, "utf8");
    return { target, filePath, ...(backupPath ? { backupPath } : {}) };
  }

  const filePath =
    target === "claude"
      ? path.join(home, ".claude.json")
      : path.join(home, ".copilot", "mcp-config.json");
  await mkdir(path.dirname(filePath), { recursive: true });
  let parsed: Record<string, unknown> = {};
  let backupPath: string | undefined;
  if (existsSync(filePath)) {
    backupPath = `${filePath}.remu-bak`;
    await copyFile(filePath, backupPath);
    try {
      const raw = JSON.parse(await readFile(filePath, "utf8"));
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        parsed = raw as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
  }
  const existingServers =
    parsed.mcpServers && typeof parsed.mcpServers === "object" && !Array.isArray(parsed.mcpServers)
      ? { ...(parsed.mcpServers as Record<string, unknown>) }
      : {};
  existingServers["remu-browser"] = {
    command: "node",
    args: [stdioScriptPath],
  };
  parsed.mcpServers = existingServers;
  await writeFile(filePath, `${JSON.stringify(parsed, null, 2)}\n`, "utf8");
  return { target, filePath, ...(backupPath ? { backupPath } : {}) };
}

function buildStdioMcpScript(runtimeJsonPath: string): string {
  return `#!/usr/bin/env node
// Auto-generated by reMU Studio UI — Stdio MCP bridge for reMU Agent Browser.
import { readFileSync } from "node:fs";
import readline from "node:readline";

const RUNTIME_FILE = ${JSON.stringify(runtimeJsonPath)};

function loadRuntime() {
  return JSON.parse(readFileSync(RUNTIME_FILE, "utf8"));
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  try {
    const rt = loadRuntime();
    const res = await fetch(rt.mcpUrl, {
      method: "POST",
      headers: { "content-type": "application/json", "x-remu-source": "mcp" },
      body: JSON.stringify(req),
    });
    if (res.status === 204 || req.id === undefined) return;
    const body = await res.text();
    if (body.trim()) process.stdout.write(body.trim() + "\\n");
  } catch (err) {
    if (req.id !== undefined) {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32000, message: "reMU Agent Browser unavailable: " + (err?.message || String(err)) },
      }) + "\\n");
    }
  }
});
`;
}

function buildAgentCliScript(runtimeJsonPath: string): string {
  return `#!/usr/bin/env node
// Auto-generated by reMU Studio UI — Low-token Agent CLI for reMU Agent Browser.
import { readFileSync, writeFileSync } from "node:fs";

const RUNTIME_FILE = ${JSON.stringify(runtimeJsonPath)};
const rt = JSON.parse(readFileSync(RUNTIME_FILE, "utf8"));
const [cmd, ...args] = process.argv.slice(2);

async function callTool(name, params = {}) {
  const res = await fetch(rt.mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", "x-remu-source": "cli" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: params } }),
  });
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
  return data.result;
}

function printResult(result) {
  for (const c of result?.content ?? []) {
    if (c.type === "text") console.log(c.text);
  }
}

try {
  if (!cmd || cmd === "help" || cmd === "--help") {
    console.log([
      "Usage: remu-browser-cli.mjs <command> [args]",
      "  status                       Show CDP endpoint, profile, tabs & downloads",
      "  tabs [new <url>|select <id>|close <id>]",
      "  goto <url> | back | forward | reload",
      "  snapshot                     Accessibility tree with @e1 refs",
      "  click <@ref|selector> [--dbl]",
      "  fill <@ref|selector> <value> [--submit]",
      "  type <text> | press <key> | scroll <deltaY>",
      "  eval <jsExpression>",
      "  screenshot [output.png] [--full]",
      "  dialog accept|dismiss [promptText]",
      "  cookies [domain] | downloads | console | network",
    ].join("\\n"));
  } else if (cmd === "status") {
    printResult(await callTool("browser_status"));
  } else if (cmd === "tabs") {
    const sub = args[0] || "list";
    if (sub === "new") printResult(await callTool("browser_tabs", { action: "new", url: args[1] || "about:blank" }));
    else if (sub === "select" || sub === "close") printResult(await callTool("browser_tabs", { action: sub, tabId: args[1] }));
    else printResult(await callTool("browser_tabs", { action: "list" }));
  } else if (cmd === "goto") {
    printResult(await callTool("browser_navigate", { action: "goto", url: args[0] || "about:blank" }));
  } else if (cmd === "back" || cmd === "forward" || cmd === "reload") {
    printResult(await callTool("browser_navigate", { action: cmd }));
  } else if (cmd === "snapshot") {
    printResult(await callTool("browser_snapshot"));
  } else if (cmd === "click") {
    const target = args[0] || "";
    const dbl = args.includes("--dbl");
    const key = target.startsWith("@") || /^e\\d+$/u.test(target) ? { ref: target } : { selector: target };
    printResult(await callTool("browser_click", { ...key, doubleClick: dbl }));
  } else if (cmd === "fill") {
    const target = args[0] || "";
    const submit = args.includes("--submit");
    const val = args.slice(1).filter((a) => a !== "--submit").join(" ");
    const key = target.startsWith("@") || /^e\\d+$/u.test(target) ? { ref: target } : { selector: target };
    printResult(await callTool("browser_fill", { ...key, value: val, submit }));
  } else if (cmd === "type") {
    printResult(await callTool("browser_type", { text: args.join(" ") }));
  } else if (cmd === "press") {
    printResult(await callTool("browser_press_key", { key: args[0] || "Enter" }));
  } else if (cmd === "scroll") {
    printResult(await callTool("browser_scroll", { deltaY: Number(args[0] || 600) }));
  } else if (cmd === "eval") {
    printResult(await callTool("browser_evaluate", { expression: args.join(" ") }));
  } else if (cmd === "screenshot") {
    const fullPage = args.includes("--full");
    const outFile = args.find((a) => !a.startsWith("--"));
    const res = await callTool("browser_screenshot", { fullPage });
    const img = (res?.content ?? []).find((c) => c.type === "image");
    if (outFile && img?.data) {
      writeFileSync(outFile, Buffer.from(img.data, "base64"));
      console.log("Saved screenshot to " + outFile);
    } else {
      printResult(res);
    }
  } else if (cmd === "dialog") {
    const accept = args[0] !== "dismiss";
    const promptText = args.slice(1).join(" ") || undefined;
    printResult(await callTool("browser_handle_dialog", { accept, ...(promptText ? { promptText } : {}) }));
  } else if (cmd === "cookies") {
    printResult(await callTool("browser_cookies", { action: "list", domain: args[0] }));
  } else if (cmd === "downloads") {
    printResult(await callTool("browser_downloads", { action: "list" }));
  } else if (cmd === "console") {
    printResult(await callTool("browser_console"));
  } else if (cmd === "network") {
    printResult(await callTool("browser_network"));
  } else {
    throw new Error("Unknown command: " + cmd);
  }
} catch (err) {
  console.error("Error:", err?.message || String(err));
  process.exit(1);
}
`;
}

export class AgentBrowserBridgeServer {
  private server: http.Server | null = null;
  private port: number | null = null;
  private readonly token = randomBytes(16).toString("hex");
  private readonly viewers = new Set<LiteWebSocket>();
  private startPromise: Promise<void> | null = null;
  private readonly runtimeFile: string;
  private readonly stdioScriptPath: string;
  private readonly cliScriptPath: string;

  constructor(
    private readonly browser: CdpBrowserManager,
    private readonly baseDir: string,
  ) {
    this.runtimeFile = path.join(baseDir, "runtime.json");
    this.stdioScriptPath = path.join(baseDir, "remu-browser-mcp.mjs");
    this.cliScriptPath = path.join(baseDir, "remu-browser-cli.mjs");

    let stateTimer: ReturnType<typeof setTimeout> | null = null;
    this.browser.on("stateChanged", () => {
      if (stateTimer) return;
      stateTimer = setTimeout(() => {
        stateTimer = null;
        void this.broadcastStateToViewers();
      }, 35);
      stateTimer.unref();
    });
    this.browser.on("started", () => {
      void this.writeRuntimeMetadata();
    });
    this.browser.on("frame", (packet: ScreencastFramePacket) => {
      this.broadcastFrameToViewers(packet);
    });
    this.browser.on("cursor", (cursor: string) => {
      if (this.viewers.size === 0) return;
      const msg = JSON.stringify({ type: "cursor", cursor });
      for (const ws of this.viewers) {
        if (ws.readyState === 1) ws.send(msg);
      }
    });
  }

  getOrigin(): string | null {
    return this.port ? `http://127.0.0.1:${this.port}` : null;
  }

  getMcpUrl(): string | null {
    return this.port ? `http://127.0.0.1:${this.port}/mcp` : null;
  }

  getWsUrl(): string | null {
    return this.port ? `ws://127.0.0.1:${this.port}/ws/browser?token=${this.token}` : null;
  }

  getToken(): string {
    return this.token;
  }

  getStdioScriptPath(): string {
    return this.stdioScriptPath;
  }

  getCliScriptPath(): string {
    return this.cliScriptPath;
  }

  async ensureStarted(): Promise<void> {
    if (this.server && this.port) return;
    if (this.startPromise) return this.startPromise;

    this.startPromise = (async () => {
      await mkdir(this.baseDir, { recursive: true });
      const server = http.createServer((req, res) => {
        void this.handleHttp(req, res);
      });
      server.on("upgrade", (req, socket, head) => {
        this.handleUpgrade(req, socket, head);
      });

      const listenOn = (candidatePort: number): Promise<number> =>
        new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(candidatePort, "127.0.0.1", () => {
            server.removeListener("error", reject);
            const addr = server.address();
            if (!addr || typeof addr !== "object") {
              reject(new Error("Failed to bind Agent Browser bridge server"));
              return;
            }
            resolve(addr.port);
          });
        });

      let boundPort: number;
      try {
        boundPort = await listenOn(DEFAULT_BRIDGE_PORT);
      } catch {
        boundPort = await listenOn(0);
      }

      this.server = server;
      this.port = boundPort;

      this.browser.setBridgeInfo({
        origin: this.getOrigin(),
        wsUrl: this.getWsUrl(),
        token: this.token,
        mcpUrl: this.getMcpUrl(),
        mcpStdioScript: this.stdioScriptPath,
        cliScript: this.cliScriptPath,
      });

      await this.writeHelperScripts();
      await this.writeRuntimeMetadata();
    })();

    this.startPromise.catch(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private async writeHelperScripts(): Promise<void> {
    await mkdir(this.baseDir, { recursive: true });
    await writeFile(this.stdioScriptPath, buildStdioMcpScript(this.runtimeFile), "utf8");
    await writeFile(this.cliScriptPath, buildAgentCliScript(this.runtimeFile), "utf8");
    if (process.platform !== "win32") {
      await chmod(this.stdioScriptPath, 0o755).catch(() => undefined);
      await chmod(this.cliScriptPath, 0o755).catch(() => undefined);
    }
  }

  async writeRuntimeMetadata(): Promise<void> {
    if (!this.port) return;
    await mkdir(this.baseDir, { recursive: true }).catch(() => undefined);
    const payload = {
      schema: "remu-agent-browser/v1",
      cdpPort: this.browser.getCdpPort(),
      cdpUrl: this.browser.getCdpUrl(),
      cdpWsUrl: this.browser.getCdpWsUrl(),
      bridgePort: this.port,
      bridgeOrigin: this.getOrigin(),
      mcpUrl: this.getMcpUrl(),
      mcpStdioScript: this.stdioScriptPath,
      cliScript: this.cliScriptPath,
      profileDir: this.browser.getActiveProfileDir(),
      downloadDir: this.browser.getDownloadDir(),
      pid: process.pid,
      updatedAt: Date.now(),
    };
    await writeFile(this.runtimeFile, `${JSON.stringify(payload, null, 2)}\n`, "utf8").catch(() => undefined);
  }

  getSnippets(): BrowserMcpConfigSnippets {
    return buildMcpConfigSnippets({
      cdpUrl: this.browser.getCdpUrl(),
      mcpUrl: this.getMcpUrl(),
      mcpStdioScript: this.stdioScriptPath,
      cliScript: this.cliScriptPath,
    });
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (url.pathname !== "/ws/browser" || url.searchParams.get("token") !== this.token) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    const ws = upgradeWebSocket(req, socket, head);
    if (!ws) return;

    this.viewers.add(ws);
    this.browser.setViewerCount(1);

    ws.on("message", (raw: string | Buffer, binary: boolean) => {
      if (binary) return;
      void this.onViewerMessage(ws, String(raw));
    });
    ws.on("close", () => {
      if (this.viewers.delete(ws)) {
        this.browser.setViewerCount(-1);
      }
    });
    ws.on("error", () => {
      if (this.viewers.delete(ws)) {
        this.browser.setViewerCount(-1);
      }
    });

    // Push current status & latest cached frame immediately on connect!
    void this.browser.getStatus().then((snapshot) => {
      if (ws.readyState === 1) {
        ws.send(JSON.stringify({ type: "state", snapshot }));
      }
      const latest = this.browser.getActiveTab()?.latestFrame;
      if (latest && ws.readyState === 1) {
        ws.send(this.packBinaryFrame(latest));
      }
    });
  }

  private packBinaryFrame(packet: ScreencastFramePacket): Buffer {
    const header = Buffer.allocUnsafe(12);
    header.writeUInt32BE(packet.seq >>> 0, 0);
    header.writeUInt32BE(packet.width >>> 0, 4);
    header.writeUInt32BE(packet.height >>> 0, 8);
    return Buffer.concat([header, packet.jpeg]);
  }

  private broadcastFrameToViewers(packet: ScreencastFramePacket): void {
    if (this.viewers.size === 0) return;
    const bin = this.packBinaryFrame(packet);
    for (const ws of this.viewers) {
      if (ws.readyState === 1) ws.send(bin);
    }
  }

  private async broadcastStateToViewers(): Promise<void> {
    if (this.viewers.size === 0) return;
    const snapshot = await this.browser.getStatus();
    const text = JSON.stringify({ type: "state", snapshot });
    for (const ws of this.viewers) {
      if (ws.readyState === 1) ws.send(text);
    }
  }

  private async onViewerMessage(ws: LiteWebSocket, raw: string): Promise<void> {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(msg.type ?? "");
    const tabId = typeof msg.tabId === "string" ? msg.tabId : undefined;
    try {
      if (type === "viewport") {
        await this.browser.setViewport(
          tabId,
          Number(msg.width ?? 1000),
          Number(msg.height ?? 720),
          Number(msg.dpr ?? 2),
        );
      } else if (type === "input" && msg.event && typeof msg.event === "object") {
        await this.browser.dispatchInput(tabId, msg.event as BrowserInputEvent);
      } else if (type === "navigate" && typeof msg.url === "string") {
        await this.browser.navigate(tabId, msg.url);
      } else if (
        type === "history" &&
        (msg.action === "back" || msg.action === "forward" || msg.action === "reload")
      ) {
        await this.browser.historyAction(tabId, msg.action);
      } else if (type === "selectTab" && typeof msg.tabId === "string") {
        await this.browser.selectTab(msg.tabId);
      } else if (type === "openTab") {
        await this.browser.openTab(typeof msg.url === "string" ? msg.url : "about:blank");
      } else if (type === "closeTab" && typeof msg.tabId === "string") {
        await this.browser.closeTab(msg.tabId);
      }
    } catch (err) {
      if (ws.readyState === 1) {
        const message = err instanceof Error ? err.message : String(err);
        ws.send(JSON.stringify({ type: "error", message }));
      }
    }
  }

  private setCors(req: IncomingMessage, res: ServerResponse): void {
    const origin = req.headers.origin;
    if (isLoopbackOrigin(origin) && origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Remu-Token, X-Remu-Source, Mcp-Session-Id");
    }
  }

  private async readJson(req: IncomingMessage, maxBytes = 8 * 1024 * 1024): Promise<unknown> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) throw new Error("Request body too large");
      chunks.push(buf);
    }
    const text = Buffer.concat(chunks, total).toString("utf8").trim();
    return text ? JSON.parse(text) : {};
  }

  private async handleHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.setCors(req, res);
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    const url = new URL(req.url || "/", "http://127.0.0.1");

    // 1. Standard Streamable HTTP MCP Endpoint (`/mcp`)
    if (url.pathname === "/mcp") {
      if (req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            name: "remu-agent-browser",
            protocolVersion: MCP_PROTOCOL_VERSION,
            cdpUrl: this.browser.getCdpUrl(),
            tools: MCP_TOOLS.map((t) => t.name),
          }),
        );
        return;
      }
      if (req.method === "DELETE") {
        res.writeHead(204).end();
        return;
      }
      if (req.method === "POST") {
        const sourceHeader = String(req.headers["x-remu-source"] ?? "mcp");
        const source: "mcp" | "cli" | "http" =
          sourceHeader === "cli" ? "cli" : sourceHeader === "http" ? "http" : "mcp";
        try {
          const body = (await this.readJson(req)) as Record<string, unknown>;
          const response = await this.handleMcpRpc(body, source);
          if (response === null) {
            res.writeHead(204).end();
            return;
          }
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify(response));
        } catch (err) {
          res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: null,
              error: { code: -32700, message: err instanceof Error ? err.message : String(err) },
            }),
          );
        }
        return;
      }
    }

    // 2. Simple Health / Runtime Info Endpoint (`/api/browser/status`)
    if (req.method === "GET" && url.pathname === "/api/browser/status") {
      const snap = await this.browser.getStatus();
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ ...snap, bridgeToken: undefined }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Not found" }));
  }

  /** Handle a single MCP JSON-RPC 2.0 request (also unit-testable directly!). */
  async handleMcpRpc(
    req: Record<string, unknown>,
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<Record<string, unknown> | null> {
    const id = req.id;
    const method = typeof req.method === "string" ? req.method : "";
    const params = (req.params && typeof req.params === "object" ? req.params : {}) as Record<string, unknown>;

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return null;
    }

    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion:
            typeof params.protocolVersion === "string" ? params.protocolVersion : MCP_PROTOCOL_VERSION,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "remu-agent-browser", version: "0.4.0" },
        },
      };
    }

    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: MCP_TOOLS },
      };
    }

    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name : "";
      const args = (params.arguments && typeof params.arguments === "object"
        ? params.arguments
        : {}) as Record<string, unknown>;
      try {
        const result = await this.executeMcpTool(toolName, args, source);
        return { jsonrpc: "2.0", id, result };
      } catch (err) {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
          },
        };
      }
    }

    if (id === undefined) return null;
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  }

  private async executeMcpTool(
    name: string,
    args: Record<string, unknown>,
    source: "mcp" | "cli" | "http",
  ): Promise<{ content: Array<Record<string, unknown>> }> {
    const tabId = typeof args.tabId === "string" ? args.tabId : undefined;
    const textReply = (text: string) => ({ content: [{ type: "text", text }] });

    switch (name) {
      case "browser_status": {
        const st = await this.browser.getStatus();
        return textReply(
          JSON.stringify(
            {
              running: st.running,
              activeProfile: st.activeProfile,
              cdpUrl: st.cdpUrl,
              mcpUrl: st.mcpUrl,
              downloadDir: st.downloadDir,
              activeTabId: st.activeTabId,
              tabs: st.tabs.map((t) => ({ id: t.id, title: t.title, url: t.url, isPopup: t.isPopup })),
              pendingDialog: st.pendingDialog,
              recentDownloads: st.downloads.slice(0, 10),
            },
            null,
            2,
          ),
        );
      }

      case "browser_tabs": {
        const action = String(args.action ?? "list");
        this.browser.markAgentAction(tabId, `tabs:${action}`, source);
        if (action === "new") {
          const tab = await this.browser.openTab(typeof args.url === "string" ? args.url : "about:blank");
          return textReply(JSON.stringify(tab, null, 2));
        }
        if (action === "select" && tabId) {
          const st = await this.browser.selectTab(tabId);
          return textReply(`Active tab: ${st.activeTabId}`);
        }
        if (action === "close" && tabId) {
          const st = await this.browser.closeTab(tabId);
          return textReply(`Closed tab ${tabId}. Remaining tabs: ${st.tabs.length}`);
        }
        await this.browser.ensureRunning();
        const st = await this.browser.getStatus();
        return textReply(
          st.tabs
            .map(
              (t) =>
                `${t.id === st.activeTabId ? "* " : "  "}[${t.id}] ${t.title || "(untitled)"} — ${t.url}${t.isPopup ? " [popup]" : ""}`,
            )
            .join("\n") || "(no open tabs)",
        );
      }

      case "browser_navigate": {
        const action = String(args.action ?? "goto");
        if (action === "back" || action === "forward" || action === "reload") {
          this.browser.markAgentAction(tabId, action, source);
          await this.browser.historyAction(tabId, action);
          const snap = await this.browser.getPageSnapshot(tabId);
          return textReply(`Performed ${action}. URL: ${snap.url}\nTitle: ${snap.title}`);
        }
        const url = String(args.url ?? "");
        if (!url) throw new Error("url is required for browser_navigate");
        this.browser.markAgentAction(tabId, `goto ${url.slice(0, 48)}`, source);
        await this.browser.navigate(tabId, url);
        await new Promise((r) => setTimeout(r, 450));
        const st = await this.browser.getStatus();
        const active = st.tabs.find((t) => t.id === (tabId || st.activeTabId));
        return textReply(`Navigated to ${active?.url ?? url}\nTitle: ${active?.title ?? ""}`);
      }

      case "browser_snapshot": {
        this.browser.markAgentAction(tabId, "snapshot", source);
        const snap = await this.browser.getPageSnapshot(
          tabId,
          typeof args.maxNodes === "number" ? args.maxNodes : 260,
        );
        const header = [
          `Tab: ${snap.tabId}`,
          `Title: ${snap.title}`,
          `URL: ${snap.url}`,
          ...(snap.pendingDialog
            ? [`PENDING DIALOG (${snap.pendingDialog.type}): ${snap.pendingDialog.message}`]
            : []),
          "",
          snap.text,
        ].join("\n");
        return textReply(header);
      }

      case "browser_click": {
        const pt = await this.browser.agentClick(
          tabId,
          {
            ref: typeof args.ref === "string" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            x: typeof args.x === "number" ? args.x : undefined,
            y: typeof args.y === "number" ? args.y : undefined,
            doubleClick: args.doubleClick === true,
            button: args.button === "right" ? "right" : "left",
          },
          source,
        );
        return textReply(`Clicked at (${pt.x}, ${pt.y})`);
      }

      case "browser_fill": {
        await this.browser.agentFill(
          tabId,
          {
            ref: typeof args.ref === "string" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
          },
          String(args.value ?? ""),
          args.submit === true,
          source,
        );
        return textReply(`Filled value (${String(args.value ?? "").length} chars)`);
      }

      case "browser_type": {
        await this.browser.agentType(tabId, String(args.text ?? ""), source);
        return textReply("Typed text.");
      }

      case "browser_press_key": {
        await this.browser.agentPressKey(tabId, String(args.key ?? "Enter"), source);
        return textReply(`Pressed ${String(args.key ?? "Enter")}`);
      }

      case "browser_hover": {
        const pt = await this.browser.agentHover(
          tabId,
          {
            ref: typeof args.ref === "string" ? args.ref : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            x: typeof args.x === "number" ? args.x : undefined,
            y: typeof args.y === "number" ? args.y : undefined,
          },
          source,
        );
        return textReply(`Hovered at (${pt.x}, ${pt.y})`);
      }

      case "browser_scroll": {
        await this.browser.agentScroll(
          tabId,
          typeof args.deltaX === "number" ? args.deltaX : 0,
          typeof args.deltaY === "number" ? args.deltaY : 600,
          source,
        );
        return textReply("Scrolled page.");
      }

      case "browser_screenshot": {
        const shot = await this.browser.agentScreenshot(tabId, args.fullPage === true, source);
        return {
          content: [
            { type: "text", text: `Screenshot (${shot.width}x${shot.height})` },
            { type: "image", data: shot.base64, mimeType: shot.mimeType },
          ],
        };
      }

      case "browser_evaluate": {
        const value = await this.browser.agentEvaluate(tabId, String(args.expression ?? ""), source);
        return textReply(typeof value === "string" ? value : JSON.stringify(value, null, 2));
      }

      case "browser_wait_for": {
        const res = await this.browser.agentWaitFor(
          tabId,
          {
            text: typeof args.text === "string" ? args.text : undefined,
            selector: typeof args.selector === "string" ? args.selector : undefined,
            ms: typeof args.ms === "number" ? args.ms : undefined,
            timeoutMs: typeof args.timeoutMs === "number" ? args.timeoutMs : undefined,
          },
          source,
        );
        return textReply(res.matched ? "Condition matched." : "Timed out waiting.");
      }

      case "browser_handle_dialog": {
        this.browser.markAgentAction(tabId, `dialog:${args.accept ? "accept" : "dismiss"}`, source);
        await this.browser.handleDialog(
          tabId,
          args.accept !== false,
          typeof args.promptText === "string" ? args.promptText : undefined,
        );
        return textReply(`Dialog ${args.accept !== false ? "accepted" : "dismissed"}.`);
      }

      case "browser_console": {
        const logs = this.browser.getConsoleLogs(tabId, typeof args.limit === "number" ? args.limit : 50);
        return textReply(
          logs.map((l) => `[${l.level.toUpperCase()}] ${l.text}`).join("\n") || "(no console logs)",
        );
      }

      case "browser_network": {
        const logs = this.browser.getNetworkLogs(tabId, typeof args.limit === "number" ? args.limit : 50);
        return textReply(
          logs
            .map(
              (n) =>
                `${n.method} ${n.status ?? (n.failed ? "ERR" : "...")} ${n.resourceType ?? ""} ${n.url}${n.errorText ? ` (${n.errorText})` : ""}`,
            )
            .join("\n") || "(no network requests)",
        );
      }

      case "browser_cookies": {
        const action = String(args.action ?? "list");
        if (action === "set") {
          await this.browser.setCookie({
            name: String(args.name ?? ""),
            value: String(args.value ?? ""),
            domain: typeof args.domain === "string" ? args.domain : undefined,
            path: typeof args.path === "string" ? args.path : "/",
          });
          return textReply(`Set cookie ${String(args.name ?? "")}`);
        }
        if (action === "delete") {
          const count = await this.browser.deleteCookies({
            name: typeof args.name === "string" ? args.name : undefined,
            domain: typeof args.domain === "string" ? args.domain : undefined,
            path: typeof args.path === "string" ? args.path : undefined,
          });
          return textReply(`Deleted ${count} cookie(s).`);
        }
        if (action === "export") {
          const exported = await this.browser.exportStorageState(true);
          return textReply(
            `Exported ${exported.state.cookies.length} cookies & ${exported.state.origins.length} origins to ${exported.savedFile ?? "(memory)"}`,
          );
        }
        if (action === "import") {
          const parsed = JSON.parse(String(args.stateJson ?? "{}"));
          const res = await this.browser.importStorageState(parsed);
          return textReply(`Imported ${res.importedCookies} cookies into persistent browser.`);
        }
        const cookies = await this.browser.getCookies(typeof args.domain === "string" ? args.domain : undefined);
        return textReply(
          cookies
            .slice(0, 120)
            .map((c) => `${c.domain}${c.path}  ${c.name}=${c.value.slice(0, 40)}${c.httpOnly ? " [HttpOnly]" : ""}${c.secure ? " [Secure]" : ""}`)
            .join("\n") || "(no matching cookies)",
        );
      }

      case "browser_downloads": {
        const action = String(args.action ?? "list");
        const guid = typeof args.guid === "string" ? args.guid : "";
        if (action === "confirm" && guid) {
          const item = await this.browser.confirmDownload(
            guid,
            typeof args.filename === "string" ? args.filename : undefined,
          );
          return textReply(JSON.stringify(item, null, 2));
        }
        if (action === "cancel" && guid) {
          await this.browser.cancelDownload(guid);
          return textReply(`Canceled download ${guid}`);
        }
        const st = await this.browser.getStatus();
        return textReply(
          JSON.stringify(
            {
              downloadDir: st.downloadDir,
              downloads: st.downloads.slice(0, 20),
            },
            null,
            2,
          ),
        );
      }

      default:
        throw new Error(`Unknown browser tool: ${name}`);
    }
  }

  async stop(): Promise<void> {
    for (const ws of this.viewers) {
      ws.close(1001, "Server stopping");
    }
    this.viewers.clear();
    const srv = this.server;
    this.server = null;
    this.port = null;
    this.startPromise = null;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      setTimeout(resolve, 300).unref();
    });
  }
}
