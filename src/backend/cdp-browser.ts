/**
 * Persistent Chrome/Edge CDP Browser Manager for reMU Studio UI:
 * - Single shared cross-project persistent Chrome profile (`~/.codexhost/remu-browser/profiles/<name>`)
 *   with loopback CDP port (`127.0.0.1:<cdpPort>`) exposed for `@playwright/mcp`, `chrome-devtools-mcp`,
 *   `agent-browser`, Playwright/Puppeteer, and our built-in MCP Server & CLI.
 * - Zero external runtime dependencies (talks raw CDP over `ws-lite.ts`).
 * - Complete support for JS dialogs (`alert`/`confirm`/`prompt`/`beforeunload`), OAuth popups
 *   (real `window.opener` preserved), file chooser (`DOM.setFileInputFiles`), downloads (defaulting
 *   to `~/Downloads` with optional confirm & Finder reveal), live Console/Network buffers,
 *   multi-profile switching, visual Cookies & Playwright `storageState.json` import/export,
 *   and Accessibility-Tree `@eN` semantic snapshots for Agent interaction.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type {
  BrowserAgentActivity,
  BrowserConsoleEntry,
  BrowserCookieItem,
  BrowserDialogInfo,
  BrowserDialogType,
  BrowserDownloadItem,
  BrowserFileChooserInfo,
  BrowserInputEvent,
  BrowserNetworkEntry,
  BrowserPageSnapshot,
  BrowserProfileInfo,
  BrowserSnapshotNode,
  BrowserStatusSnapshot,
  BrowserStorageState,
  BrowserTabInfo,
} from "../shared/browser-types.js";
import { connectWebSocket, type LiteWebSocket } from "./ws-lite.js";

const execFileAsync = promisify(execFile);

const DEFAULT_CDP_PORT = 9333;
const MAX_CONSOLE_ENTRIES = 200;
const MAX_NETWORK_ENTRIES = 200;
const MAX_DOWNLOAD_ENTRIES = 120;
const DEFAULT_VIEWPORT = { width: 1080, height: 780, deviceScaleFactor: 2 };

export interface CdpBrowserConfig {
  readonly baseDir: string;
  readonly downloadDir?: string;
  readonly confirmDownloads?: boolean;
  readonly profile?: string;
  readonly cdpPort?: number;
  readonly executablePath?: string;
}

export interface ScreencastFramePacket {
  readonly tabId: string;
  readonly seq: number;
  readonly width: number;
  readonly height: number;
  readonly jpeg: Buffer;
}

interface InternalTab {
  readonly targetId: string;
  sessionId: string;
  mainFrameId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  isPopup: boolean;
  openerTargetId?: string;
  agentControlled: boolean;
  agentLastAction?: string;
  agentLastActionAt?: number;
  pendingDialog: BrowserDialogInfo | null;
  pendingFileChooser: BrowserFileChooserInfo | null;
  consoleLogs: BrowserConsoleEntry[];
  networkLogs: BrowserNetworkEntry[];
  snapshotRefs: Map<string, number>; // ref ("e1") -> backendDOMNodeId
  screencastActive: boolean;
  viewport: { width: number; height: number; deviceScaleFactor: number };
  latestFrame: ScreencastFramePacket | null;
  capturing?: Promise<void>;
  frameSeq: number;
}

interface InternalDownload {
  guid: string;
  tabId?: string;
  url: string;
  suggestedFilename: string;
  savedPath?: string;
  downloadDir: string;
  state: BrowserDownloadItem["state"];
  chromeCompleted: boolean;
  userConfirmed: boolean;
  receivedBytes: number;
  totalBytes: number;
  startedAt: number;
  finishedAt?: number;
  error?: string;
}

interface PendingCdpCall {
  resolve: (value: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function getDefaultDownloadsDir(): string {
  const home = os.homedir();
  const preferred = path.join(home, "Downloads");
  if (existsSync(preferred)) return preferred;
  return preferred;
}

export function sanitizeProfileId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "")
    .slice(0, 48);
  return cleaned || "default";
}

export function sanitizeDownloadFilename(raw: string): string {
  const base = path.basename(raw.replace(/\\/gu, "/")).replace(/[\x00-\x1f<>:"/\\|?*]+/gu, "_").trim();
  if (!base || base === "." || base === "..") return "download";
  return base.slice(0, 180);
}

async function allocateUniquePath(dir: string, filename: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  const clean = sanitizeDownloadFilename(filename);
  const ext = path.extname(clean);
  const stem = ext ? clean.slice(0, -ext.length) : clean;
  for (let i = 0; i < 1000; i += 1) {
    const candidateName = i === 0 ? clean : `${stem} (${i})${ext}`;
    const full = path.join(dir, candidateName);
    if (!existsSync(full)) return full;
  }
  return path.join(dir, `${stem}-${Date.now()}${ext}`);
}

export function findChromeExecutable(configured?: string): string | null {
  const candidates: string[] = [];
  if (configured?.trim()) candidates.push(configured.trim());
  if (process.env.CODEXHOST_BROWSER_EXECUTABLE?.trim()) {
    candidates.push(process.env.CODEXHOST_BROWSER_EXECUTABLE.trim());
  }

  if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Arc.app/Contents/MacOS/Arc",
    );
  } else if (process.platform === "win32") {
    const pf = process.env["ProgramFiles"] || "C:\\Program Files";
    const pf86 = process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)";
    const local = process.env["LOCALAPPDATA"] || "";
    candidates.push(
      path.join(pf, "Google\\Chrome\\Application\\chrome.exe"),
      path.join(pf86, "Google\\Chrome\\Application\\chrome.exe"),
      local ? path.join(local, "Google\\Chrome\\Application\\chrome.exe") : "",
      path.join(pf, "Microsoft\\Edge\\Application\\msedge.exe"),
      path.join(pf86, "Microsoft\\Edge\\Application\\msedge.exe"),
      path.join(pf, "BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
    );
  } else {
    candidates.push(
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/usr/bin/microsoft-edge",
      "/snap/bin/chromium",
    );
  }

  for (const c of candidates) {
    if (c && existsSync(c)) return c;
  }
  return null;
}

async function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve(false));
    srv.once("listening", () => {
      srv.close(() => resolve(true));
    });
    srv.listen(port, "127.0.0.1");
  });
}

async function findFreePort(preferred: number): Promise<number> {
  if (preferred >= 1024 && preferred <= 65535 && (await isPortFree(preferred))) {
    return preferred;
  }
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr !== "object") {
        srv.close();
        reject(new Error("Could not allocate local CDP port"));
        return;
      }
      const p = addr.port;
      srv.close(() => resolve(p));
    });
  });
}

function fetchJson(url: string, timeoutMs = 1500): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => {
        try {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve(JSON.parse(text) as Record<string, unknown>);
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on("timeout", () => {
      req.destroy(new Error("HTTP timeout"));
    });
    req.on("error", reject);
  });
}

function normalizeAddressUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "about:blank";
  if (/^(?:https?|about|chrome|file):/iu.test(trimmed)) return trimmed;
  if (/^(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/|$)/iu.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/|$)/iu.test(trimmed) && !/\s/u.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`;
}

const INTERACTIVE_ROLES = new Set([
  "button",
  "link",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "option",
  "checkbox",
  "radio",
  "switch",
  "tab",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "slider",
  "spinbutton",
  "treeitem",
]);

const STRUCTURAL_ROLES = new Set([
  "heading",
  "dialog",
  "alertdialog",
  "alert",
  "navigation",
  "main",
  "form",
  "status",
  "img",
]);

interface RawAxNode {
  nodeId: string;
  ignored?: boolean;
  role?: { value?: string };
  name?: { value?: string };
  value?: { value?: string };
  properties?: Array<{ name: string; value?: { value?: unknown } }>;
  childIds?: string[];
  backendDOMNodeId?: number;
}

export function formatAccessibilitySnapshot(
  rawNodes: readonly RawAxNode[],
  maxNodes = 260,
): { readonly text: string; readonly nodes: BrowserSnapshotNode[]; readonly refMap: Map<string, number> } {
  const byId = new Map<string, RawAxNode>();
  for (const n of rawNodes) byId.set(n.nodeId, n);
  const root = rawNodes[0];
  if (!root) return { text: "(empty page)", nodes: [], refMap: new Map() };

  const outNodes: BrowserSnapshotNode[] = [];
  const refMap = new Map<string, number>();
  let refSeq = 0;

  const visit = (id: string, depth: number): void => {
    if (outNodes.length >= maxNodes) return;
    const node = byId.get(id);
    if (!node) return;

    const role = String(node.role?.value ?? "").toLowerCase();
    const name = String(node.name?.value ?? "").replace(/\s+/gu, " ").trim().slice(0, 140);
    const val = node.value?.value !== undefined ? String(node.value.value).replace(/\s+/gu, " ").trim().slice(0, 100) : undefined;

    let checked: boolean | undefined;
    let disabled: boolean | undefined;
    let focused: boolean | undefined;
    let level: number | undefined;
    for (const p of node.properties ?? []) {
      if (p.name === "checked" && (p.value?.value === true || p.value?.value === "true")) checked = true;
      if (p.name === "disabled" && p.value?.value === true) disabled = true;
      if (p.name === "focused" && p.value?.value === true) focused = true;
      if (p.name === "level" && typeof p.value?.value === "number") level = p.value.value;
    }

    const isInteractive = !node.ignored && INTERACTIVE_ROLES.has(role);
    const isStructural = !node.ignored && STRUCTURAL_ROLES.has(role) && Boolean(name);
    const isStaticText = !node.ignored && role === "statictext" && name.length >= 2 && depth <= 10;

    let nextDepth = depth;
    if (isInteractive || isStructural) {
      let ref = "";
      if (isInteractive && typeof node.backendDOMNodeId === "number") {
        refSeq += 1;
        ref = `e${refSeq}`;
        refMap.set(ref, node.backendDOMNodeId);
      }
      outNodes.push({
        ref,
        role,
        name,
        ...(val ? { value: val } : {}),
        ...(checked ? { checked } : {}),
        ...(disabled ? { disabled } : {}),
        ...(focused ? { focused } : {}),
        ...(level ? { level } : {}),
        depth: Math.min(depth, 8),
        backendDOMNodeId: node.backendDOMNodeId,
      });
      nextDepth = depth + 1;
    } else if (isStaticText && outNodes.length < maxNodes - 20) {
      // Avoid duplicating text already captured as parent button/link/heading name.
      const prev = outNodes[outNodes.length - 1];
      if (!prev || prev.name !== name) {
        outNodes.push({
          ref: "",
          role: "text",
          name,
          depth: Math.min(depth, 8),
        });
      }
    }

    for (const cid of node.childIds ?? []) {
      visit(cid, nextDepth);
    }
  };

  visit(root.nodeId, 0);

  const lines = outNodes.map((n) => {
    const indent = "  ".repeat(n.depth);
    const refPart = n.ref ? `[@${n.ref}] ` : "";
    const rolePart = n.role === "heading" && n.level ? `h${n.level}` : n.role;
    const namePart = n.name ? ` "${n.name}"` : "";
    const attrs: string[] = [];
    if (n.value) attrs.push(`value="${n.value}"`);
    if (n.checked) attrs.push("checked");
    if (n.disabled) attrs.push("disabled");
    if (n.focused) attrs.push("focused");
    const attrPart = attrs.length > 0 ? ` (${attrs.join(", ")})` : "";
    return `${indent}- ${refPart}${rolePart}${namePart}${attrPart}`;
  });

  return {
    text: lines.join("\n") || "(no visible interactive elements)",
    nodes: outNodes,
    refMap,
  };
}

export class CdpBrowserManager extends EventEmitter {
  private readonly baseDir: string;
  private readonly profilesDir: string;
  private downloadDir: string;
  private confirmDownloads: boolean;
  private activeProfile: string;
  private preferredCdpPort: number;
  private configuredExecutable: string;

  private proc: ChildProcess | null = null;
  private ws: LiteWebSocket | null = null;
  private cdpPort: number | null = null;
  private cdpWsUrl: string | null = null;
  private executablePath: string | undefined;
  private ordinaryUserAgent: string | undefined;
  private launching = false;
  private launchPromise: Promise<void> | null = null;
  private lastError: string | undefined;
  private disposed = false;

  private cdpCallId = 0;
  private readonly pendingCalls = new Map<number, PendingCdpCall>();
  private readonly tabs = new Map<string, InternalTab>(); // targetId -> tab
  private readonly attaching = new Map<string, Promise<InternalTab | null>>();
  private readonly sessionToTarget = new Map<string, string>(); // sessionId -> targetId
  private readonly downloads = new Map<string, InternalDownload>();
  private activeTabId: string | null = null;
  private viewerCount = 0;
  private pollViewerTimer: ReturnType<typeof setTimeout> | null = null;
  private globalFrameSeq = 0;
  private desiredViewport: { width: number; height: number; deviceScaleFactor: number } = {
    ...DEFAULT_VIEWPORT,
  };
  private agentActivity: BrowserAgentActivity | null = null;
  private agentActivityTimer: ReturnType<typeof setTimeout> | null = null;

  private bridgeInfo: {
    origin: string | null;
    wsUrl: string | null;
    token: string | null;
    mcpUrl: string | null;
    mcpStdioScript: string | null;
    cliScript: string | null;
  } = {
    origin: null,
    wsUrl: null,
    token: null,
    mcpUrl: null,
    mcpStdioScript: null,
    cliScript: null,
  };

  constructor(config: CdpBrowserConfig) {
    super();
    this.baseDir = config.baseDir;
    this.profilesDir = path.join(config.baseDir, "profiles");
    this.downloadDir = config.downloadDir?.trim() || getDefaultDownloadsDir();
    this.confirmDownloads = Boolean(config.confirmDownloads);
    this.activeProfile = sanitizeProfileId(config.profile || "default");
    this.preferredCdpPort =
      typeof config.cdpPort === "number" && config.cdpPort >= 1024 && config.cdpPort <= 65535
        ? config.cdpPort
        : DEFAULT_CDP_PORT;
    this.configuredExecutable = config.executablePath?.trim() || "";
  }

  setBridgeInfo(info: Partial<typeof this.bridgeInfo>): void {
    this.bridgeInfo = { ...this.bridgeInfo, ...info };
  }

  getActiveProfileDir(): string {
    return path.join(this.profilesDir, this.activeProfile);
  }

  getDownloadDir(): string {
    return this.downloadDir;
  }

  getCdpPort(): number | null {
    return this.cdpPort;
  }

  getCdpUrl(): string | null {
    return this.cdpPort ? `http://127.0.0.1:${this.cdpPort}` : null;
  }

  getCdpWsUrl(): string | null {
    return this.cdpWsUrl;
  }

  isRunning(): boolean {
    return Boolean(this.ws && this.ws.readyState === 1);
  }

  async updateConfig(patch: {
    downloadDir?: string;
    confirmDownloads?: boolean;
    cdpPort?: number;
    executablePath?: string;
  }): Promise<BrowserStatusSnapshot> {
    if (typeof patch.downloadDir === "string") {
      this.downloadDir = patch.downloadDir.trim() || getDefaultDownloadsDir();
      await mkdir(this.downloadDir, { recursive: true }).catch(() => undefined);
      if (this.isRunning()) {
        await this.applyDownloadBehavior().catch(() => undefined);
      }
    }
    if (typeof patch.confirmDownloads === "boolean") {
      this.confirmDownloads = patch.confirmDownloads;
    }
    if (typeof patch.cdpPort === "number" && patch.cdpPort >= 1024 && patch.cdpPort <= 65535) {
      this.preferredCdpPort = patch.cdpPort;
    }
    if (typeof patch.executablePath === "string") {
      this.configuredExecutable = patch.executablePath.trim();
    }
    this.broadcastState();
    return this.getStatus();
  }

  async listProfiles(): Promise<BrowserProfileInfo[]> {
    await mkdir(this.profilesDir, { recursive: true });
    const entries = await readdir(this.profilesDir, { withFileTypes: true }).catch(() => []);
    const ids = new Set<string>(["default", this.activeProfile]);
    for (const ent of entries) {
      if (ent.isDirectory() && !ent.name.startsWith(".")) {
        ids.add(ent.name);
      }
    }
    return [...ids].sort().map((id) => ({
      id,
      name: id === "default" ? "Default (Shared)" : id,
      dir: path.join(this.profilesDir, id),
      active: id === this.activeProfile,
    }));
  }

  async createProfile(name: string): Promise<BrowserProfileInfo> {
    const id = sanitizeProfileId(name);
    const dir = path.join(this.profilesDir, id);
    await mkdir(dir, { recursive: true });
    this.broadcastState();
    return { id, name: id === "default" ? "Default (Shared)" : id, dir, active: id === this.activeProfile };
  }

  async switchProfile(profileId: string): Promise<BrowserStatusSnapshot> {
    const nextId = sanitizeProfileId(profileId);
    if (nextId === this.activeProfile && this.isRunning()) {
      return this.getStatus();
    }
    const wasRunning = this.isRunning();
    await this.stopBrowser();
    this.activeProfile = nextId;
    await mkdir(this.getActiveProfileDir(), { recursive: true });
    if (wasRunning) {
      await this.ensureRunning();
    }
    this.broadcastState();
    return this.getStatus();
  }

  async getStatus(): Promise<BrowserStatusSnapshot> {
    const profiles = await this.listProfiles();
    const tabs: BrowserTabInfo[] = [...this.tabs.values()].map((t) => ({
      id: t.targetId,
      targetId: t.targetId,
      url: t.url,
      title: t.title,
      loading: t.loading,
      canGoBack: t.canGoBack,
      canGoForward: t.canGoForward,
      isPopup: t.isPopup,
      ...(t.openerTargetId ? { openerTabId: t.openerTargetId } : {}),
      agentControlled: t.agentControlled,
      ...(t.agentLastAction ? { agentLastAction: t.agentLastAction } : {}),
      ...(t.agentLastActionAt ? { agentLastActionAt: t.agentLastActionAt } : {}),
    }));
    const active = (this.activeTabId ? this.tabs.get(this.activeTabId) : undefined) ?? [...this.tabs.values()][0];
    const pendingDialog =
      active?.pendingDialog ??
      [...this.tabs.values()].find((t) => t.pendingDialog !== null)?.pendingDialog ??
      null;
    const pendingFileChooser =
      active?.pendingFileChooser ??
      [...this.tabs.values()].find((t) => t.pendingFileChooser !== null)?.pendingFileChooser ??
      null;
    const downloads: BrowserDownloadItem[] = [...this.downloads.values()]
      .sort((a, b) => b.startedAt - a.startedAt)
      .slice(0, MAX_DOWNLOAD_ENTRIES)
      .map((d) => ({
        guid: d.guid,
        ...(d.tabId ? { tabId: d.tabId } : {}),
        url: d.url,
        suggestedFilename: d.suggestedFilename,
        ...(d.savedPath ? { savedPath: d.savedPath } : {}),
        downloadDir: d.downloadDir,
        state: d.state,
        receivedBytes: d.receivedBytes,
        totalBytes: d.totalBytes,
        startedAt: d.startedAt,
        ...(d.finishedAt ? { finishedAt: d.finishedAt } : {}),
        ...(d.error ? { error: d.error } : {}),
      }));

    return {
      running: this.isRunning(),
      launching: this.launching,
      ...(this.lastError ? { error: this.lastError } : {}),
      ...(this.executablePath ? { executablePath: this.executablePath } : {}),
      activeProfile: this.activeProfile,
      profiles,
      cdpPort: this.cdpPort,
      cdpUrl: this.getCdpUrl(),
      cdpWsUrl: this.cdpWsUrl,
      bridgeOrigin: this.bridgeInfo.origin,
      bridgeWsUrl: this.bridgeInfo.wsUrl,
      bridgeToken: this.bridgeInfo.token,
      mcpUrl: this.bridgeInfo.mcpUrl,
      mcpStdioScript: this.bridgeInfo.mcpStdioScript,
      cliScript: this.bridgeInfo.cliScript,
      downloadDir: this.downloadDir,
      confirmDownloads: this.confirmDownloads,
      tabs,
      activeTabId: active?.targetId ?? null,
      pendingDialog,
      pendingFileChooser,
      downloads,
      agentActivity: this.agentActivity,
    };
  }

  /** Launch or attach to the persistent shared Chrome instance. */
  async ensureRunning(opts?: { initialUrl?: string; headed?: boolean }): Promise<BrowserStatusSnapshot> {
    if (this.disposed) throw new Error("Browser manager has been disposed.");
    if (this.isRunning()) {
      if (opts?.initialUrl && this.tabs.size === 0) {
        await this.openTab(opts.initialUrl);
      }
      return this.getStatus();
    }
    if (this.launchPromise) {
      await this.launchPromise;
      return this.getStatus();
    }

    this.launching = true;
    this.lastError = undefined;
    this.broadcastState();

    this.launchPromise = this.launchInternal(opts?.headed === true, opts?.initialUrl).finally(() => {
      this.launching = false;
      this.launchPromise = null;
      this.broadcastState();
    });

    await this.launchPromise;
    return this.getStatus();
  }

  private async launchInternal(headed: boolean, initialUrl?: string): Promise<void> {
    const profileDir = this.getActiveProfileDir();
    await mkdir(profileDir, { recursive: true });
    await mkdir(this.downloadDir, { recursive: true });

    // Try reattaching if a Chrome instance we own on preferredCdpPort is already responding!
    let wsUrl: string | null = null;
    let port: number = this.preferredCdpPort;
    if (!headed) {
      try {
        const ver = await fetchJson(`http://127.0.0.1:${port}/json/version`, 500);
        if (typeof ver.webSocketDebuggerUrl === "string" && ver.webSocketDebuggerUrl.startsWith("ws://")) {
          wsUrl = ver.webSocketDebuggerUrl;
        }
      } catch {
        // Not running yet — launch fresh.
      }
    }

    if (!wsUrl) {
      const exe = findChromeExecutable(this.configuredExecutable);
      if (!exe) {
        this.lastError =
          "No Chrome/Edge/Brave/Chromium binary found. Install Chrome or set browserExecutablePath.";
        throw new Error(this.lastError);
      }
      this.executablePath = exe;
      port = await findFreePort(this.preferredCdpPort);

      const args = [
        ...(headed ? [] : ["--headless=new", "--force-device-scale-factor=2"]),
        ...(process.platform === "darwin" ? ["--use-mock-keychain"] : []),
        `--remote-debugging-port=${port}`,
        "--remote-debugging-address=127.0.0.1",
        "--remote-allow-origins=*",
        `--user-data-dir=${profileDir}`,
        "--disable-blink-features=AutomationControlled",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-component-update",
        "--disable-background-networking",
        "--simulate-outdated-no-au=Tue, 31 Dec 2099 23:59:59 GMT",
        "--disable-infobars",
        "--disable-sync",
        "--disable-default-apps",
        "--disable-domain-reliability",
        "--no-pings",
        "--no-service-autorun",
        "--metrics-recording-only",
        "--hide-crash-restore-bubble",
        "--disable-features=Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider,CalculateNativeWinOcclusion,ChromeWhatsNewUI,ChromeLabs,IPH_DemoMode",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--window-size=1280,900",
        "about:blank",
      ];

      const child = spawn(exe, args, {
        stdio: ["ignore", "ignore", "pipe"],
        detached: false,
        env: {
          ...process.env,
          GOOGLE_API_KEY: "no",
          GOOGLE_DEFAULT_CLIENT_ID: "no",
          GOOGLE_DEFAULT_CLIENT_SECRET: "no",
        },
      });
      this.proc = child;

      let stderrTail = "";
      child.stderr?.on("data", (buf: Buffer) => {
        stderrTail = (stderrTail + buf.toString("utf8")).slice(-1200);
      });
      child.on("exit", () => {
        if (this.proc === child) {
          this.proc = null;
          this.handleDisconnect();
        }
      });

      // Wait for Chrome CDP `/json/version` to come up (up to 12 seconds).
      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) {
        if (!this.proc || child.exitCode !== null) {
          this.lastError = `Chrome exited prematurely (${child.exitCode ?? "?"}): ${stderrTail.trim().slice(0, 220)}`;
          throw new Error(this.lastError);
        }
        try {
          const ver = await fetchJson(`http://127.0.0.1:${port}/json/version`, 500);
          if (typeof ver.webSocketDebuggerUrl === "string") {
            wsUrl = ver.webSocketDebuggerUrl;
            const rawUa = typeof ver["User-Agent"] === "string" ? ver["User-Agent"] : "";
            if (rawUa) this.ordinaryUserAgent = rawUa.replace("HeadlessChrome/", "Chrome/");
            break;
          }
        } catch {
          await new Promise((r) => setTimeout(r, 140));
        }
      }
      if (!wsUrl) {
        this.lastError = "Timed out waiting for Chrome CDP endpoint to start.";
        await this.stopBrowser();
        throw new Error(this.lastError);
      }
    }

    const ws = await connectWebSocket(wsUrl, 8000);
    this.ws = ws;
    this.cdpPort = port;
    this.cdpWsUrl = wsUrl;
    this.lastError = undefined;

    ws.on("message", (raw: string | Buffer, binary: boolean) => {
      if (binary) return;
      this.onCdpMessage(String(raw));
    });
    ws.on("close", () => {
      if (this.ws === ws) this.handleDisconnect();
    });
    ws.on("error", () => {
      if (this.ws === ws) this.handleDisconnect();
    });

    // Enable browser-wide download events + target discovery so ALL tabs (including OAuth popups
    // and tabs created by external Playwright MCP / chrome-devtools-mcp agents!) are visible!
    await this.applyDownloadBehavior();
    await this.sendCdp("Target.setDiscoverTargets", { discover: true });

    const { targetInfos } = (await this.sendCdp("Target.getTargets")) as {
      targetInfos?: Array<Record<string, unknown>>;
    };
    const pages = (targetInfos ?? []).filter((t) => t.type === "page");
    for (const info of pages) {
      await this.attachTarget(info);
    }
    if (this.tabs.size === 0) {
      await this.openTab(initialUrl || "about:blank");
    } else if (initialUrl) {
      const first = [...this.tabs.values()][0];
      if (first && (first.url === "about:blank" || first.url === "chrome://newtab/")) {
        await this.navigate(first.targetId, initialUrl);
      }
    }

    this.emit("started");
    this.broadcastState();
  }

  /** Relaunch the active persistent profile in a visible OS Chrome window so the user can interact natively too. */
  async popoutVisibleChrome(): Promise<BrowserStatusSnapshot> {
    const activeUrl = this.getActiveTab()?.url;
    await this.stopBrowser();
    return await this.ensureRunning({ headed: true, initialUrl: activeUrl && activeUrl !== "about:blank" ? activeUrl : undefined });
  }

  private async applyDownloadBehavior(): Promise<void> {
    await mkdir(this.downloadDir, { recursive: true });
    await this.sendCdp("Browser.setDownloadBehavior", {
      behavior: "allowAndName",
      downloadPath: this.downloadDir,
      eventsEnabled: true,
    });
  }

  private handleDisconnect(): void {
    const ws = this.ws;
    this.ws = null;
    this.cdpWsUrl = null;
    if (ws && ws.readyState < 2) {
      ws.close();
    }
    for (const [, pending] of this.pendingCalls) {
      clearTimeout(pending.timer);
      pending.reject(new Error("CDP connection closed"));
    }
    this.pendingCalls.clear();
    this.attaching.clear();
    if (this.pollViewerTimer) clearTimeout(this.pollViewerTimer);
    this.pollViewerTimer = null;
    this.tabs.clear();
    this.sessionToTarget.clear();
    this.activeTabId = null;
    this.broadcastState();
  }

  private sendCdp(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
    timeoutMs = 20_000,
  ): Promise<Record<string, unknown>> {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) {
      return Promise.reject(new Error("Browser CDP is not connected"));
    }
    const id = ++this.cdpCallId;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCalls.delete(id);
        reject(new Error(`CDP timeout on ${method}`));
      }, timeoutMs);
      timer.unref();
      this.pendingCalls.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify(payload));
    });
  }

  /** Zero-overhead fire-and-forget CDP send for high-frequency screencast acks, mouseMove & wheel. */
  private fireCdp(method: string, params: Record<string, unknown> = {}, sessionId?: string): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== 1) return;
    const id = ++this.cdpCallId;
    const payload: Record<string, unknown> = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore transient socket drop.
    }
  }

  private onCdpMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof msg.id === "number") {
      const pending = this.pendingCalls.get(msg.id);
      if (!pending) return;
      this.pendingCalls.delete(msg.id);
      clearTimeout(pending.timer);
      if (msg.error && typeof msg.error === "object") {
        const errObj = msg.error as Record<string, unknown>;
        pending.reject(new Error(String(errObj.message ?? "CDP error")));
      } else {
        pending.resolve((msg.result as Record<string, unknown>) ?? {});
      }
      return;
    }

    const method = typeof msg.method === "string" ? msg.method : "";
    const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;
    const sessionId = typeof msg.sessionId === "string" ? msg.sessionId : undefined;

    void this.handleCdpEvent(method, params, sessionId);
  }

  private async handleCdpEvent(
    method: string,
    params: Record<string, unknown>,
    sessionId?: string,
  ): Promise<void> {
    // ── Browser-level Target Discovery & Downloads ──
    if (method === "Target.targetCreated") {
      const info = params.targetInfo as Record<string, unknown> | undefined;
      if (info && info.type === "page") {
        await this.attachTarget(info);
        this.broadcastState();
      }
      return;
    }

    if (method === "Target.targetInfoChanged") {
      const info = params.targetInfo as Record<string, unknown> | undefined;
      const targetId = typeof info?.targetId === "string" ? info.targetId : "";
      const tab = this.tabs.get(targetId);
      if (tab && info) {
        const url = typeof info.url === "string" && info.url ? info.url : tab.url;
        const title = typeof info.title === "string" ? info.title : tab.title;
        if (tab.url !== url || tab.title !== title) {
          tab.url = url;
          tab.title = title;
          this.broadcastState();
        }
      }
      return;
    }

    if (method === "Target.targetDestroyed") {
      const targetId = typeof params.targetId === "string" ? params.targetId : "";
      await this.removeTab(targetId);
      return;
    }

    if (method === "Browser.downloadWillBegin") {
      const guid = typeof params.guid === "string" ? params.guid : "";
      if (!guid) return;
      const url = typeof params.url === "string" ? params.url : "";
      const suggested = sanitizeDownloadFilename(
        typeof params.suggestedFilename === "string" && params.suggestedFilename
          ? params.suggestedFilename
          : path.basename(url.split("?")[0] || "download") || "download",
      );
      const item: InternalDownload = {
        guid,
        tabId: this.activeTabId ?? undefined,
        url,
        suggestedFilename: suggested,
        downloadDir: this.downloadDir,
        state: this.confirmDownloads ? "pending_confirm" : "in_progress",
        chromeCompleted: false,
        userConfirmed: !this.confirmDownloads,
        receivedBytes: 0,
        totalBytes: 0,
        startedAt: Date.now(),
      };
      this.downloads.set(guid, item);
      this.broadcastState();
      return;
    }

    if (method === "Browser.downloadProgress") {
      const guid = typeof params.guid === "string" ? params.guid : "";
      const item = this.downloads.get(guid);
      if (!item) return;
      if (typeof params.receivedBytes === "number") item.receivedBytes = params.receivedBytes;
      if (typeof params.totalBytes === "number") item.totalBytes = params.totalBytes;
      const st = String(params.state ?? "");
      if (st === "canceled") {
        item.state = "canceled";
        item.finishedAt = Date.now();
        await unlink(path.join(item.downloadDir, guid)).catch(() => undefined);
      } else if (st === "completed") {
        item.chromeCompleted = true;
        if (item.userConfirmed) {
          await this.finalizeDownloadFile(item);
        }
      }
      this.broadcastState();
      return;
    }

    // ── Session-level Page Events ──
    if (!sessionId) return;
    const targetId = this.sessionToTarget.get(sessionId);
    if (!targetId) return;
    const tab = this.tabs.get(targetId);
    if (!tab) return;

    if (method === "Page.screencastFrame") {
      const b64 = typeof params.data === "string" ? params.data : "";
      const ackId = typeof params.sessionId === "number" ? params.sessionId : 0;
      const meta = (params.metadata && typeof params.metadata === "object"
        ? params.metadata
        : {}) as Record<string, unknown>;
      this.fireCdp("Page.screencastFrameAck", { sessionId: ackId }, sessionId);
      if (!b64 || !tab.screencastActive || tab.targetId !== this.activeTabId) return;
      const jpeg = Buffer.from(b64, "base64");
      const width =
        typeof meta.deviceWidth === "number" && meta.deviceWidth > 0
          ? Math.round(meta.deviceWidth)
          : tab.viewport.width;
      const height =
        typeof meta.deviceHeight === "number" && meta.deviceHeight > 0
          ? Math.round(meta.deviceHeight)
          : tab.viewport.height;
      this.globalFrameSeq += 1;
      tab.frameSeq = this.globalFrameSeq;
      const packet: ScreencastFramePacket = {
        tabId: tab.targetId,
        seq: this.globalFrameSeq,
        width,
        height,
        jpeg,
      };
      tab.latestFrame = packet;
      this.emit("frame", packet);
      return;
    }

    if (method === "Runtime.bindingCalled") {
      if (params.name === "__remuCursor" && tab.targetId === this.activeTabId) {
        const cursor = typeof params.payload === "string" && params.payload.length <= 32 ? params.payload : "default";
        this.emit("cursor", cursor);
      }
      return;
    }

    if (method === "Page.frameStartedLoading" || method === "Page.frameStoppedLoading") {
      if (params.frameId !== tab.mainFrameId) return;
      const loading = method === "Page.frameStartedLoading";
      if (tab.loading !== loading) {
        tab.loading = loading;
        this.broadcastState();
      }
      return;
    }

    if (method === "Page.frameNavigated" || method === "Page.navigatedWithinDocument") {
      const frame = params.frame as Record<string, unknown> | undefined;
      if (method === "Page.navigatedWithinDocument") {
        if (params.frameId !== tab.mainFrameId || typeof params.url !== "string") return;
        tab.url = params.url;
      } else if (frame && !frame.parentId && typeof frame.id === "string" && typeof frame.url === "string") {
        tab.mainFrameId = frame.id;
        tab.url = frame.url;
        tab.snapshotRefs.clear();
        tab.latestFrame = null;
      } else {
        return;
      }
      await this.refreshTabNavState(tab);
      this.broadcastState();
      return;
    }

    if (method === "Page.javascriptDialogOpening") {
      const rawType = String(params.type ?? "alert");
      const dialogType: BrowserDialogType =
        rawType === "confirm" || rawType === "prompt" || rawType === "beforeunload"
          ? rawType
          : "alert";
      tab.pendingDialog = {
        id: `dlg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        tabId: tab.targetId,
        type: dialogType,
        message: typeof params.message === "string" ? params.message : "",
        defaultPrompt: typeof params.defaultPrompt === "string" ? params.defaultPrompt : "",
        url: typeof params.url === "string" ? params.url : tab.url,
        openedAt: Date.now(),
      };
      this.broadcastState();
      return;
    }

    if (method === "Page.javascriptDialogClosed") {
      tab.pendingDialog = null;
      this.broadcastState();
      return;
    }

    if (method === "Page.fileChooserOpened") {
      tab.pendingFileChooser = {
        id: `fc-${Date.now().toString(36)}`,
        tabId: tab.targetId,
        mode: params.mode === "selectMultiple" ? "selectMultiple" : "selectSingle",
        frameId: typeof params.frameId === "string" ? params.frameId : undefined,
        backendNodeId: typeof params.backendNodeId === "number" ? params.backendNodeId : undefined,
        openedAt: Date.now(),
      };
      this.broadcastState();
      return;
    }

    if (method === "Runtime.consoleAPICalled") {
      const rawType = String(params.type ?? "log");
      const level: BrowserConsoleEntry["level"] =
        rawType === "warning" || rawType === "warn"
          ? "warn"
          : rawType === "error" || rawType === "assert"
            ? "error"
            : rawType === "info"
              ? "info"
              : rawType === "debug"
                ? "debug"
                : "log";
      const args = Array.isArray(params.args) ? (params.args as Array<Record<string, unknown>>) : [];
      const text = args
        .map((a) =>
          typeof a.value === "string"
            ? a.value
            : a.value !== undefined
              ? JSON.stringify(a.value)
              : typeof a.description === "string"
                ? a.description
                : String(a.type ?? ""),
        )
        .join(" ")
        .slice(0, 600);
      tab.consoleLogs.push({ level, text, timestamp: Date.now() });
      if (tab.consoleLogs.length > MAX_CONSOLE_ENTRIES) tab.consoleLogs.shift();
      return;
    }

    if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails as Record<string, unknown> | undefined;
      const ex = details?.exception as Record<string, unknown> | undefined;
      const text = String(ex?.description ?? details?.text ?? "Uncaught exception").slice(0, 600);
      tab.consoleLogs.push({
        level: "error",
        text,
        url: typeof details?.url === "string" ? details.url : undefined,
        line: typeof details?.lineNumber === "number" ? details.lineNumber : undefined,
        timestamp: Date.now(),
      });
      if (tab.consoleLogs.length > MAX_CONSOLE_ENTRIES) tab.consoleLogs.shift();
      return;
    }

    if (method === "Network.requestWillBeSent") {
      const req = params.request as Record<string, unknown> | undefined;
      const requestId = typeof params.requestId === "string" ? params.requestId : "";
      if (!requestId || !req) return;
      tab.networkLogs.push({
        requestId,
        url: String(req.url ?? "").slice(0, 500),
        method: String(req.method ?? "GET"),
        resourceType: typeof params.type === "string" ? params.type : undefined,
        timestamp: Date.now(),
      });
      if (tab.networkLogs.length > MAX_NETWORK_ENTRIES) tab.networkLogs.shift();
      return;
    }

    if (method === "Network.responseReceived") {
      const requestId = typeof params.requestId === "string" ? params.requestId : "";
      const resp = params.response as Record<string, unknown> | undefined;
      const entry = tab.networkLogs.find((n) => n.requestId === requestId);
      if (entry && resp) {
        (entry as { status?: number }).status =
          typeof resp.status === "number" ? resp.status : undefined;
        (entry as { mimeType?: string }).mimeType =
          typeof resp.mimeType === "string" ? resp.mimeType : undefined;
      }
      return;
    }

    if (method === "Network.loadingFailed") {
      const requestId = typeof params.requestId === "string" ? params.requestId : "";
      const entry = tab.networkLogs.find((n) => n.requestId === requestId);
      const errText = typeof params.errorText === "string" ? params.errorText : "Failed";
      // Chromium cancels document navigation with net::ERR_ABORTED when handing a 200 attachment off to download.
      const isDownloadHandoff = entry?.status === 200 && errText === "net::ERR_ABORTED";
      if (entry && !isDownloadHandoff) {
        (entry as { failed?: boolean }).failed = true;
        (entry as { errorText?: string }).errorText = errText;
      }
    }
  }

  private async finalizeDownloadFile(item: InternalDownload): Promise<void> {
    if (item.state === "completed" || item.state === "canceled") return;
    const rawGuidPath = path.join(item.downloadDir, item.guid);
    try {
      const finalPath = await allocateUniquePath(item.downloadDir, item.suggestedFilename);
      if (existsSync(rawGuidPath)) {
        await rename(rawGuidPath, finalPath);
        item.savedPath = finalPath;
        item.suggestedFilename = path.basename(finalPath);
        const st = await stat(finalPath).catch(() => null);
        if (st) {
          item.receivedBytes = st.size;
          if (!item.totalBytes) item.totalBytes = st.size;
        }
      } else {
        // Fallback if Chrome already wrote directly to suggested filename
        const directPath = path.join(item.downloadDir, item.suggestedFilename);
        if (existsSync(directPath)) item.savedPath = directPath;
      }
      item.state = "completed";
      item.finishedAt = Date.now();
    } catch (err) {
      item.state = "canceled";
      item.error = err instanceof Error ? err.message : String(err);
      item.finishedAt = Date.now();
    }
  }

  async confirmDownload(guid: string, customFilename?: string): Promise<BrowserDownloadItem | null> {
    const item = this.downloads.get(guid);
    if (!item) return null;
    if (customFilename?.trim()) {
      item.suggestedFilename = sanitizeDownloadFilename(customFilename.trim());
    }
    item.userConfirmed = true;
    if (item.chromeCompleted) {
      await this.finalizeDownloadFile(item);
    } else if (item.state === "pending_confirm") {
      item.state = "in_progress";
    }
    this.broadcastState();
    return (await this.getStatus()).downloads.find((d) => d.guid === guid) ?? null;
  }

  async cancelDownload(guid: string): Promise<void> {
    const item = this.downloads.get(guid);
    if (!item) return;
    await this.sendCdp("Browser.cancelDownload", { guid }).catch(() => undefined);
    await unlink(path.join(item.downloadDir, guid)).catch(() => undefined);
    item.state = "canceled";
    item.finishedAt = Date.now();
    this.broadcastState();
  }

  async revealDownload(guid: string): Promise<void> {
    const item = this.downloads.get(guid);
    const targetPath = item?.savedPath || item?.downloadDir || this.downloadDir;
    if (!existsSync(targetPath)) {
      throw new Error(`File not found: ${targetPath}`);
    }
    if (process.platform === "darwin") {
      await execFileAsync("open", item?.savedPath ? ["-R", targetPath] : [targetPath]);
    } else if (process.platform === "win32") {
      await execFileAsync("explorer.exe", item?.savedPath ? [`/select,${targetPath}`] : [targetPath]);
    } else {
      await execFileAsync("xdg-open", [item?.savedPath ? path.dirname(targetPath) : targetPath]);
    }
  }

  async openDownload(guid: string): Promise<void> {
    const item = this.downloads.get(guid);
    if (!item?.savedPath || !existsSync(item.savedPath)) {
      throw new Error("Downloaded file is not available.");
    }
    if (process.platform === "darwin") {
      await execFileAsync("open", [item.savedPath]);
    } else if (process.platform === "win32") {
      await execFileAsync("cmd.exe", ["/c", "start", "", item.savedPath]);
    } else {
      await execFileAsync("xdg-open", [item.savedPath]);
    }
  }

  private async attachTarget(info: Record<string, unknown>): Promise<InternalTab | null> {
    const targetId = typeof info.targetId === "string" ? info.targetId : "";
    if (!targetId) return null;
    const attaching = this.attaching.get(targetId);
    if (attaching) return attaching;
    const existing = this.tabs.get(targetId);
    if (existing) return existing;
    const pending: Promise<InternalTab | null> = this.attachPage(
      targetId, info, () => this.attaching.get(targetId) === pending,
    );
    this.attaching.set(targetId, pending);
    try {
      return await pending;
    } finally {
      if (this.attaching.get(targetId) === pending) this.attaching.delete(targetId);
    }
  }

  private async attachPage(
    targetId: string, info: Record<string, unknown>, stillPresent: () => boolean,
  ): Promise<InternalTab | null> {
    try {
      const attached = await this.sendCdp("Target.attachToTarget", {
        targetId,
        flatten: true,
      });
      const sessionId = typeof attached.sessionId === "string" ? attached.sessionId : "";
      if (!sessionId || !stillPresent()) return null;

      const openerTargetId = typeof info.openerId === "string" && info.openerId ? info.openerId : undefined;
      const tab: InternalTab = {
        targetId,
        sessionId,
        mainFrameId: targetId,
        url: typeof info.url === "string" ? info.url : "about:blank",
        title: typeof info.title === "string" ? info.title : "",
        loading: false,
        canGoBack: false,
        canGoForward: false,
        isPopup: Boolean(openerTargetId),
        openerTargetId,
        agentControlled: false,
        pendingDialog: null,
        pendingFileChooser: null,
        consoleLogs: [],
        networkLogs: [],
        snapshotRefs: new Map(),
        screencastActive: false,
        viewport: { ...this.desiredViewport },
        latestFrame: null,
        frameSeq: 0,
      };
      this.tabs.set(targetId, tab);
      this.sessionToTarget.set(sessionId, targetId);
      if (!this.activeTabId || tab.openerTargetId === this.activeTabId) {
        this.activeTabId = targetId;
      }
      this.broadcastState();

      // Enable required domains, stealth ordinary UA, cursor sync & blinking caret bridge on every page!
      const cursorCaretBridgeScript = `(() => {
        if (window.__remuUiBridgeInstalled) return;
        window.__remuUiBridgeInstalled = true;
        let lastCursor = "";
        let lastProbeAt = 0;
        const isTextEditable = (el) => {
          if (!el || el.nodeType !== 1) return false;
          if (el.isContentEditable) return true;
          if (el.tagName === "TEXTAREA") return true;
          if (el.tagName === "INPUT") {
            const t = (el.type || "text").toLowerCase();
            return !["button","submit","reset","checkbox","radio","file","range","color","hidden"].includes(t);
          }
          return false;
        };
        const resolveCursor = (el) => {
          if (!el || el.nodeType !== 1) return "default";
          const cs = getComputedStyle(el).cursor;
          if (cs && cs !== "auto") return cs;
          if (isTextEditable(el)) return "text";
          if (el.closest && el.closest("a[href], button, [role='button'], summary, select, label")) return "pointer";
          return "default";
        };
        document.addEventListener("mousemove", (e) => {
          const now = performance.now();
          if (now - lastProbeAt < 50) return;
          lastProbeAt = now;
          const next = resolveCursor(e.target);
          if (next !== lastCursor) {
            lastCursor = next;
            try { window.__remuCursor?.(next); } catch {}
          }
        }, { passive: true, capture: true });
        let caretTimer = null;
        let tickEl = null;
        let flip = false;
        const stopCaretTick = () => {
          if (caretTimer !== null) { clearInterval(caretTimer); caretTimer = null; }
          if (tickEl) { tickEl.remove(); tickEl = null; }
        };
        const startCaretTick = () => {
          if (caretTimer !== null) return;
          tickEl = document.createElement("div");
          tickEl.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;pointer-events:none;z-index:2147483647;opacity:0.02;background:#888;";
          (document.documentElement || document.body)?.appendChild(tickEl);
          caretTimer = setInterval(() => {
            if (!isTextEditable(document.activeElement)) { stopCaretTick(); return; }
            flip = !flip;
            if (tickEl) tickEl.style.opacity = flip ? "0.02" : "0.01";
          }, 530);
        };
        document.addEventListener("focusin", (e) => {
          if (isTextEditable(e.target)) startCaretTick();
          else stopCaretTick();
        }, { passive: true, capture: true });
        document.addEventListener("focusout", () => {
          setTimeout(() => { if (!isTextEditable(document.activeElement)) stopCaretTick(); }, 40);
        }, { passive: true, capture: true });
      })();`;

      // Chrome can defer session replies while a JavaScript dialog is open.
      // Send setup in order and let the tab and dialog controls become usable immediately.
      this.fireCdp("Page.enable", {}, sessionId);
      this.fireCdp("Runtime.enable", {}, sessionId);
      this.fireCdp("Network.enable", {}, sessionId);
      this.fireCdp("DOM.enable", {}, sessionId);
      this.fireCdp("Page.setInterceptFileChooserDialog", { enabled: true }, sessionId);
      this.fireCdp("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      this.fireCdp("Runtime.addBinding", { name: "__remuCursor" }, sessionId);
      this.fireCdp("Page.addScriptToEvaluateOnNewDocument", { source: cursorCaretBridgeScript }, sessionId);
      if (this.ordinaryUserAgent) {
        this.fireCdp("Emulation.setUserAgentOverride", { userAgent: this.ordinaryUserAgent }, sessionId);
      }
      this.fireCdp("Runtime.evaluate", { expression: cursorCaretBridgeScript }, sessionId);
      void this.applyViewport(tab);
      if (this.activeTabId === targetId) void this.ensureScreencastForActiveTab();
      void this.refreshTabNavState(tab).then(() => {
        if (this.tabs.get(targetId) === tab) this.broadcastState();
      });
      return tab;
    } catch {
      return null;
    }
  }

  private async refreshTabNavState(tab: InternalTab): Promise<void> {
    const url = tab.url;
    try {
      const hist = await this.sendCdp("Page.getNavigationHistory", {}, tab.sessionId);
      if (tab.url !== url) return;
      const currentIndex = typeof hist.currentIndex === "number" ? hist.currentIndex : 0;
      const entries = Array.isArray(hist.entries) ? (hist.entries as Array<Record<string, unknown>>) : [];
      const cur = entries[currentIndex];
      if (cur) {
        if (typeof cur.url === "string" && cur.url) tab.url = cur.url;
        if (typeof cur.title === "string" && cur.title) tab.title = cur.title;
      }
      const firstNonBlank = entries.findIndex((e) => e.url !== "about:blank");
      tab.canGoBack = firstNonBlank >= 0 && currentIndex > firstNonBlank;
      tab.canGoForward = currentIndex < entries.length - 1;
    } catch {
      // Ignore transient navigation races.
    }
  }

  private async applyViewport(tab: InternalTab): Promise<void> {
    // Use deviceScaleFactor: 0 (native DPR from --force-device-scale-factor=2 or real OS window)
    // so Chromium renders crisp Retina pixels WITHOUT synthetic DPR emulation shifting
    // Input.dispatchMouseEvent coordinates by (x / dpr, y / dpr)!
    await this.sendCdp(
      "Emulation.setDeviceMetricsOverride",
      {
        width: tab.viewport.width,
        height: tab.viewport.height,
        deviceScaleFactor: 0,
        mobile: false,
        screenWidth: tab.viewport.width,
        screenHeight: tab.viewport.height,
      },
      tab.sessionId,
      2000,
    ).catch(() => undefined);
  }

  getActiveTab(preferredTabId?: string): InternalTab | undefined {
    if (preferredTabId) {
      return this.tabs.get(preferredTabId);
    }
    if (this.activeTabId && this.tabs.has(this.activeTabId)) {
      return this.tabs.get(this.activeTabId);
    }
    const first = [...this.tabs.values()][0];
    if (first) this.activeTabId = first.targetId;
    return first;
  }

  setViewerCount(delta: number): void {
    this.viewerCount = Math.max(0, this.viewerCount + delta);
    if (this.isRunning()) {
      void this.ensureScreencastForActiveTab();
    }
  }

  async ensureScreencastForActiveTab(): Promise<void> {
    const active = this.getActiveTab();
    await Promise.all([...this.tabs.values()].map(async (tab) => {
      const want = (this.viewerCount > 0 || this.pollViewerTimer !== null) && tab === active;
      if (want && !tab.screencastActive) {
        const previousSeq = tab.frameSeq;
        tab.screencastActive = true;
        await this.sendCdp(
          "Page.startScreencast",
          {
            format: "jpeg",
            quality: 70,
            maxWidth: Math.min(1800, Math.round(tab.viewport.width * tab.viewport.deviceScaleFactor)),
            maxHeight: Math.min(1800, Math.round(tab.viewport.height * tab.viewport.deviceScaleFactor)),
            everyNthFrame: 1,
          },
          tab.sessionId,
        ).catch(() => {
          tab.screencastActive = false;
        });
        // An idle page may not repaint immediately after switching tabs.
        if (tab.screencastActive && tab.frameSeq === previousSeq) {
          setTimeout(() => {
            if (tab.screencastActive && tab.targetId === this.activeTabId && tab.frameSeq === previousSeq) {
              void this.captureFrame(tab);
            }
          }, 160).unref();
        }
      } else if (!want && tab.screencastActive) {
        tab.screencastActive = false;
        this.fireCdp("Page.stopScreencast", {}, tab.sessionId);
      }
    }));
  }

  private async captureFrame(tab: InternalTab): Promise<void> {
    if (tab.capturing) return tab.capturing;
    tab.capturing = this.captureTabFrame(tab);
    try {
      await tab.capturing;
    } finally {
      tab.capturing = undefined;
    }
  }

  private async captureTabFrame(tab: InternalTab): Promise<void> {
    const { frameSeq, url, viewport } = tab;
    try {
      const res = await this.sendCdp(
        "Page.captureScreenshot",
        { format: "jpeg", quality: 76 },
        tab.sessionId,
        5000,
      );
      if (tab.frameSeq !== frameSeq || tab.url !== url || tab.viewport !== viewport || this.tabs.get(tab.targetId) !== tab) return;
      const data = typeof res.data === "string" ? res.data : "";
      if (!data) return;
      this.globalFrameSeq += 1;
      tab.frameSeq = this.globalFrameSeq;
      const packet: ScreencastFramePacket = {
        tabId: tab.targetId,
        seq: this.globalFrameSeq,
        width: tab.viewport.width,
        height: tab.viewport.height,
        jpeg: Buffer.from(data, "base64"),
      };
      tab.latestFrame = packet;
      if (tab.targetId === this.activeTabId) this.emit("frame", packet);
    } catch {
      // Screencast frames will follow shortly.
    }
  }

  async setViewport(tabId: string | undefined, width: number, height: number, dpr = 1.5): Promise<void> {
    const w = Math.max(280, Math.min(2560, Math.round(width)));
    const h = Math.max(200, Math.min(2000, Math.round(height)));
    const scale = Math.max(1, Math.min(2, Number.isFinite(dpr) ? dpr : 1.5));
    this.desiredViewport = { width: w, height: h, deviceScaleFactor: scale };
    if (!this.isRunning()) return;
    const tab = this.getActiveTab(tabId);
    if (!tab) return;
    const changed =
      tab.viewport.width !== w ||
      tab.viewport.height !== h ||
      tab.viewport.deviceScaleFactor !== scale;
    if (!changed) return;
    tab.viewport = { width: w, height: h, deviceScaleFactor: scale };
    tab.latestFrame = null;
    await this.applyViewport(tab);
    if (tab.screencastActive) {
      tab.screencastActive = false;
      this.fireCdp("Page.stopScreencast", {}, tab.sessionId);
    }
    void this.ensureScreencastForActiveTab();
  }

  async pollFrame(
    tabId?: string,
    afterSeq = 0,
  ): Promise<{ tabId: string; seq: number; width: number; height: number; base64?: string } | null> {
    if (!this.isRunning()) return null;
    const tab = this.getActiveTab(tabId);
    if (!tab) return null;
    if (tab.targetId === this.activeTabId) {
      if (this.pollViewerTimer) {
        this.pollViewerTimer.refresh();
      } else {
        this.pollViewerTimer = setTimeout(() => {
          this.pollViewerTimer = null;
          void this.ensureScreencastForActiveTab();
        }, 2000);
        this.pollViewerTimer.unref();
      }
      // The viewer polls again shortly. Do not hold a poll open on a previous
      // tab's compositor or a page blocked by a JavaScript dialog.
      if (!tab.screencastActive) void this.ensureScreencastForActiveTab();
    } else {
      await this.captureFrame(tab);
    }
    if (tab.latestFrame && tab.latestFrame.seq > afterSeq) {
      return {
        tabId: tab.targetId,
        seq: tab.latestFrame.seq,
        width: tab.latestFrame.width,
        height: tab.latestFrame.height,
        base64: tab.latestFrame.jpeg.toString("base64"),
      };
    }
    return null;
  }

  // ── Tab & Navigation Controls ──

  async openTab(url = "about:blank"): Promise<BrowserTabInfo> {
    await this.ensureRunning();
    const normalized = normalizeAddressUrl(url);
    const created = await this.sendCdp("Target.createTarget", { url: "about:blank" });
    const targetId = typeof created.targetId === "string" ? created.targetId : "";
    if (!targetId) throw new Error("Chrome failed to create new tab.");
    const tab = await this.attachTarget({ targetId, url: "about:blank", title: "" });
    if (!tab) throw new Error("Failed to attach to newly created Chrome tab.");
    await this.activateTab(tab);
    const status = normalized === "about:blank"
      ? await this.getStatus()
      : await this.navigate(targetId, normalized);
    const opened = status.tabs.find((t) => t.id === targetId);
    if (!opened) throw new Error("Tab closed during navigation.");
    return opened;
  }

  async selectTab(tabId: string): Promise<BrowserStatusSnapshot> {
    await this.ensureRunning();
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error(`Tab not found: ${tabId}`);
    await this.activateTab(tab);
    return this.getStatus();
  }

  private async activateTab(tab: InternalTab): Promise<void> {
    this.activeTabId = tab.targetId;
    this.broadcastState();
    await this.sendCdp("Target.activateTarget", { targetId: tab.targetId }, undefined, 2000).catch(() => undefined);
    if (this.activeTabId !== tab.targetId) return;
    // Keep every tab's viewport matched to the viewer's actual container size!
    if (
      tab.viewport.width !== this.desiredViewport.width ||
      tab.viewport.height !== this.desiredViewport.height ||
      tab.viewport.deviceScaleFactor !== this.desiredViewport.deviceScaleFactor
    ) {
      tab.viewport = { ...this.desiredViewport };
      tab.latestFrame = null;
      await this.applyViewport(tab);
      if (tab.screencastActive) {
        tab.screencastActive = false;
        this.fireCdp("Page.stopScreencast", {}, tab.sessionId);
      }
    }
    void this.ensureScreencastForActiveTab();
  }

  async closeTab(tabId: string): Promise<BrowserStatusSnapshot> {
    if (!this.isRunning()) return this.getStatus();
    const tab = this.tabs.get(tabId);
    if (!tab) return this.getStatus();
    if (this.tabs.size <= 1) {
      // Always keep at least one blank tab open so Chrome doesn't kill the browser process.
      await this.navigate(tab.targetId, "about:blank");
      return this.getStatus();
    }
    const result = await this.sendCdp("Target.closeTarget", { targetId: tab.targetId });
    if (result.success !== false) await this.removeTab(tabId);
    return this.getStatus();
  }

  private async removeTab(tabId: string): Promise<void> {
    this.attaching.delete(tabId);
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    this.tabs.delete(tabId);
    this.sessionToTarget.delete(tab.sessionId);
    if (this.activeTabId === tabId) {
      const next = (tab.openerTargetId ? this.tabs.get(tab.openerTargetId) : undefined)
        ?? [...this.tabs.values()].at(-1);
      if (next) {
        await this.activateTab(next);
        return;
      }
      this.activeTabId = null;
    }
    this.broadcastState();
  }

  async navigate(tabId: string | undefined, rawUrl: string): Promise<BrowserStatusSnapshot> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) {
      if (tabId) throw new Error(`Tab not found: ${tabId}`);
      await this.openTab(rawUrl);
      return this.getStatus();
    }
    const url = normalizeAddressUrl(rawUrl);
    tab.loading = true;
    tab.url = url;
    this.broadcastState();
    try {
      const result = await this.sendCdp("Page.navigate", { url }, tab.sessionId);
      if (typeof result.errorText === "string" && result.errorText && result.errorText !== "net::ERR_ABORTED") {
        throw new Error(result.errorText);
      }
      if (tab.url === url && (!result.loaderId || result.isDownload || result.errorText)) {
        tab.loading = false;
        await this.refreshTabNavState(tab);
        this.broadcastState();
      }
    } catch (err) {
      if (tab.url === url) {
        tab.loading = false;
        await this.refreshTabNavState(tab);
        this.broadcastState();
      }
      throw err;
    }
    return this.getStatus();
  }

  async historyAction(tabId: string | undefined, action: "back" | "forward" | "reload"): Promise<void> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) return;
    if (action === "reload") {
      await this.sendCdp("Page.reload", {}, tab.sessionId);
      return;
    }
    const hist = await this.sendCdp("Page.getNavigationHistory", {}, tab.sessionId);
    const currentIndex = typeof hist.currentIndex === "number" ? hist.currentIndex : 0;
    const entries = Array.isArray(hist.entries) ? (hist.entries as Array<Record<string, unknown>>) : [];
    const targetIdx = action === "back" ? currentIndex - 1 : currentIndex + 1;
    const entry = entries[targetIdx];
    if (entry && typeof entry.id === "number") {
      await this.sendCdp("Page.navigateToHistoryEntry", { entryId: entry.id }, tab.sessionId);
    }
  }

  // ── Human Input Forwarding ──

  async dispatchInput(tabId: string | undefined, event: BrowserInputEvent): Promise<void> {
    if (!this.isRunning()) return;
    const tab = this.getActiveTab(tabId);
    if (!tab) return;

    if (event.kind === "mouse") {
      const type =
        event.action === "down"
          ? "mousePressed"
          : event.action === "up"
            ? "mouseReleased"
            : "mouseMoved";
      const payload = {
        type,
        x: event.x,
        y: event.y,
        button: event.button,
        buttons: event.action === "up" || event.button === "none" ? 0
          : event.button === "left" ? 1 : event.button === "right" ? 2 : 4,
        clickCount: event.clickCount,
        modifiers: event.modifiers,
      };
      if (type === "mouseMoved") {
        this.fireCdp("Input.dispatchMouseEvent", payload, tab.sessionId);
        return;
      }
      await this.sendCdp("Input.dispatchMouseEvent", payload, tab.sessionId).catch(() => undefined);
      return;
    }

    if (event.kind === "wheel") {
      this.fireCdp(
        "Input.dispatchMouseEvent",
        {
          type: "mouseWheel",
          x: event.x,
          y: event.y,
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          modifiers: event.modifiers,
        },
        tab.sessionId,
      );
      return;
    }

    if (event.kind === "key") {
      const text = event.action === "down"
        ? event.text ?? (event.key === "Enter" && !(event.modifiers & 7) ? "\r" : undefined)
        : undefined;
      const type = event.action === "down" ? (text ? "keyDown" : "rawKeyDown") : "keyUp";
      // Map macOS / cross-platform editing shortcuts so Cmd+A / Cmd+Z / Cmd+X / Cmd+C work inside web inputs!
      const commands: string[] = [];
      if (event.action === "down" && (event.modifiers & 4 || event.modifiers & 2)) {
        const lower = event.key.toLowerCase();
        if (lower === "a") commands.push("selectAll");
        else if (lower === "z") commands.push(event.modifiers & 8 ? "redo" : "undo");
        else if (lower === "y") commands.push("redo");
        else if (lower === "x") commands.push("cut");
        else if (lower === "c") commands.push("copy");
      }
      await this.sendCdp(
        "Input.dispatchKeyEvent",
        {
          type,
          key: event.key,
          code: event.code,
          windowsVirtualKeyCode: event.keyCode,
          nativeVirtualKeyCode: event.keyCode,
          modifiers: event.modifiers,
          ...(text ? { text, unmodifiedText: text } : {}),
          ...(commands.length > 0 ? { commands } : {}),
        },
        tab.sessionId,
      ).catch(() => undefined);
      return;
    }

    if (event.kind === "text" && event.text) {
      await this.sendCdp("Input.insertText", { text: event.text }, tab.sessionId).catch(() => undefined);
    }
  }

  // ── Dialog & File Chooser Handling ──

  async handleDialog(tabId: string | undefined, accept: boolean, promptText?: string): Promise<void> {
    await this.ensureRunning();
    const tab = tabId
      ? this.tabs.get(tabId)
      : [...this.tabs.values()].find((t) => t.pendingDialog !== null);
    if (!tab?.pendingDialog) return;
    await this.sendCdp(
      "Page.handleJavaScriptDialog",
      {
        accept,
        ...(promptText !== undefined ? { promptText } : {}),
      },
      tab.sessionId,
    );
    tab.pendingDialog = null;
    this.broadcastState();
  }

  async chooseFiles(tabId: string | undefined, files: readonly string[]): Promise<void> {
    await this.ensureRunning();
    const tab =
      (tabId ? this.tabs.get(tabId) : undefined) ??
      [...this.tabs.values()].find((t) => t.pendingFileChooser !== null) ??
      this.getActiveTab();
    if (!tab?.pendingFileChooser) return;
    const fc = tab.pendingFileChooser;
    if (files.length > 0 && typeof fc.backendNodeId === "number") {
      await this.sendCdp(
        "DOM.setFileInputFiles",
        { files: [...files], backendNodeId: fc.backendNodeId },
        tab.sessionId,
      );
    }
    tab.pendingFileChooser = null;
    this.broadcastState();
  }

  async pickLocalFilesNative(multiple: boolean): Promise<string[]> {
    if (process.platform === "darwin") {
      const script = multiple
        ? 'set chosen to choose file with multiple selections allowed\nset out to ""\nrepeat with f in chosen\nset out to out & (POSIX path of f) & linefeed\nend repeat\nreturn out'
        : 'return POSIX path of (choose file)';
      try {
        const { stdout } = await execFileAsync("osascript", ["-e", script]);
        return stdout
          .split(/\r?\n/u)
          .map((s) => s.trim())
          .filter(Boolean);
      } catch {
        return [];
      }
    }
    if (process.platform === "win32") {
      const ps = [
        "Add-Type -AssemblyName System.Windows.Forms;",
        "$d = New-Object System.Windows.Forms.OpenFileDialog;",
        multiple ? "$d.Multiselect = $true;" : "",
        "if ($d.ShowDialog() -eq 'OK') { $d.FileNames -join \"`n\" }",
      ].join(" ");
      try {
        const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-Command", ps]);
        return stdout
          .split(/\r?\n/u)
          .map((s) => s.trim())
          .filter(Boolean);
      } catch {
        return [];
      }
    }
    return [];
  }

  // ── Cross-Project Cookies & Playwright StorageState ──

  async getCookies(domainFilter?: string): Promise<BrowserCookieItem[]> {
    await this.ensureRunning();
    const res = await this.sendCdp("Storage.getCookies", {});
    const raw = Array.isArray(res.cookies) ? (res.cookies as Array<Record<string, unknown>>) : [];
    const q = domainFilter?.trim().toLowerCase() ?? "";
    const out: BrowserCookieItem[] = [];
    for (const c of raw) {
      const domain = String(c.domain ?? "");
      const name = String(c.name ?? "");
      if (q && !domain.toLowerCase().includes(q) && !name.toLowerCase().includes(q)) continue;
      const ss = c.sameSite === "Strict" || c.sameSite === "Lax" || c.sameSite === "None" ? c.sameSite : undefined;
      out.push({
        name,
        value: String(c.value ?? ""),
        domain,
        path: String(c.path ?? "/"),
        expires: typeof c.expires === "number" ? c.expires : -1,
        size: typeof c.size === "number" ? c.size : undefined,
        httpOnly: Boolean(c.httpOnly),
        secure: Boolean(c.secure),
        session: Boolean(c.session),
        ...(ss ? { sameSite: ss } : {}),
      });
    }
    return out.sort((a, b) => a.domain.localeCompare(b.domain) || a.name.localeCompare(b.name));
  }

  async setCookie(cookie: {
    name: string;
    value: string;
    domain?: string;
    url?: string;
    path?: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: "Strict" | "Lax" | "None";
  }): Promise<void> {
    await this.ensureRunning();
    const payload: Record<string, unknown> = {
      name: cookie.name,
      value: cookie.value,
      path: cookie.path || "/",
      ...(cookie.domain ? { domain: cookie.domain } : {}),
      ...(cookie.url ? { url: cookie.url } : {}),
      ...(typeof cookie.expires === "number" && cookie.expires > 0 ? { expires: cookie.expires } : {}),
      ...(cookie.httpOnly !== undefined ? { httpOnly: cookie.httpOnly } : {}),
      ...(cookie.secure !== undefined ? { secure: cookie.secure } : {}),
      ...(cookie.sameSite ? { sameSite: cookie.sameSite } : {}),
    };
    await this.sendCdp("Storage.setCookies", { cookies: [payload] });
  }

  async deleteCookies(spec: { name?: string; domain?: string; path?: string; clearAll?: boolean }): Promise<number> {
    await this.ensureRunning();
    if (spec.clearAll) {
      const all = await this.getCookies();
      await this.sendCdp("Storage.clearCookies", {});
      return all.length;
    }
    const tab = this.getActiveTab();
    if (!tab) return 0;
    if (spec.name && spec.domain) {
      await this.sendCdp(
        "Network.deleteCookies",
        { name: spec.name, domain: spec.domain, ...(spec.path ? { path: spec.path } : {}) },
        tab.sessionId,
      );
      return 1;
    }
    if (spec.domain) {
      const matches = await this.getCookies(spec.domain);
      const exactDomain = spec.domain.toLowerCase().replace(/^\./u, "");
      const targets = matches.filter((c) => {
        const d = c.domain.toLowerCase().replace(/^\./u, "");
        return d === exactDomain || d.endsWith(`.${exactDomain}`);
      });
      for (const c of targets) {
        await this.sendCdp(
          "Network.deleteCookies",
          { name: c.name, domain: c.domain, path: c.path },
          tab.sessionId,
        ).catch(() => undefined);
      }
      return targets.length;
    }
    return 0;
  }

  async exportStorageState(saveToDisk = true): Promise<{ state: BrowserStorageState; savedFile?: string }> {
    const cookies = await this.getCookies();
    const origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }> = [];
    const seenOrigins = new Set<string>();

    for (const tab of this.tabs.values()) {
      if (!/^https?:/iu.test(tab.url)) continue;
      try {
        const origin = new URL(tab.url).origin;
        if (seenOrigins.has(origin)) continue;
        seenOrigins.add(origin);
        const evalRes = await this.sendCdp(
          "Runtime.evaluate",
          {
            expression:
              "JSON.stringify(Object.keys(window.localStorage).map(k => ({ name: k, value: String(window.localStorage.getItem(k) ?? '') })))",
            returnByValue: true,
          },
          tab.sessionId,
        );
        const resultObj = evalRes.result as Record<string, unknown> | undefined;
        if (typeof resultObj?.value === "string") {
          const ls = JSON.parse(resultObj.value) as Array<{ name: string; value: string }>;
          origins.push({ origin, localStorage: ls });
        }
      } catch {
        // Ignore cross-origin/restricted storage errors.
      }
    }

    const state: BrowserStorageState = {
      cookies: cookies.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        expires: c.expires,
        httpOnly: c.httpOnly,
        secure: c.secure,
        ...(c.sameSite ? { sameSite: c.sameSite } : {}),
      })),
      origins,
    };

    let savedFile: string | undefined;
    if (saveToDisk) {
      await mkdir(this.baseDir, { recursive: true });
      savedFile = path.join(this.baseDir, `storage-state-${this.activeProfile}.json`);
      await writeFile(savedFile, JSON.stringify(state, null, 2), "utf8");
    }
    return { state, ...(savedFile ? { savedFile } : {}) };
  }

  async importStorageState(raw: unknown): Promise<{ importedCookies: number }> {
    await this.ensureRunning();
    let rawCookies: Array<Record<string, unknown>> = [];
    if (Array.isArray(raw)) {
      rawCookies = raw.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
    } else if (raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).cookies)) {
      rawCookies = ((raw as Record<string, unknown>).cookies as unknown[]).filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === "object"),
      );
    }
    const clean = rawCookies
      .filter((c) => typeof c.name === "string" && typeof c.domain === "string")
      .map((c) => ({
        name: String(c.name),
        value: String(c.value ?? ""),
        domain: String(c.domain),
        path: typeof c.path === "string" ? c.path : "/",
        ...(typeof c.expires === "number" && c.expires > 0 ? { expires: c.expires } : {}),
        ...(typeof c.expirationDate === "number" && c.expirationDate > 0
          ? { expires: c.expirationDate }
          : {}),
        httpOnly: Boolean(c.httpOnly),
        secure: Boolean(c.secure),
        ...(c.sameSite === "Strict" || c.sameSite === "Lax" || c.sameSite === "None"
          ? { sameSite: c.sameSite }
          : {}),
      }));
    if (clean.length > 0) {
      await this.sendCdp("Storage.setCookies", { cookies: clean });
    }
    return { importedCookies: clean.length };
  }

  // ── Semantic Agent Interaction API (Used by Built-In MCP Server, HTTP & CLI) ──

  markAgentAction(tabId: string | undefined, action: string, source: "mcp" | "cli" | "http"): void {
    const tab = this.getActiveTab(tabId);
    const now = Date.now();
    if (tab) {
      tab.agentControlled = true;
      tab.agentLastAction = action;
      tab.agentLastActionAt = now;
    }
    this.agentActivity = {
      active: true,
      tabId: tab?.targetId,
      action,
      source,
      updatedAt: now,
    };
    if (this.agentActivityTimer) clearTimeout(this.agentActivityTimer);
    this.agentActivityTimer = setTimeout(() => {
      if (this.agentActivity) {
        this.agentActivity = { ...this.agentActivity, active: false };
      }
      for (const t of this.tabs.values()) t.agentControlled = false;
      this.broadcastState();
    }, 3000);
    this.agentActivityTimer.unref();
    this.broadcastState();
  }

  async getPageSnapshot(tabId?: string, maxNodes = 260): Promise<BrowserPageSnapshot> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open browser tab.");
    await this.refreshTabNavState(tab);

    const ax = await this.sendCdp("Accessibility.getFullAXTree", {}, tab.sessionId);
    const rawNodes = Array.isArray(ax.nodes) ? (ax.nodes as RawAxNode[]) : [];
    const formatted = formatAccessibilitySnapshot(rawNodes, maxNodes);
    tab.snapshotRefs = formatted.refMap;

    const recentDownloads = (await this.getStatus()).downloads.slice(0, 5);
    return {
      tabId: tab.targetId,
      url: tab.url,
      title: tab.title,
      text: formatted.text,
      nodeCount: formatted.nodes.length,
      pendingDialog: tab.pendingDialog,
      recentDownloads,
    };
  }

  private async resolveElementCenter(
    tab: InternalTab,
    target: { ref?: string; selector?: string; x?: number; y?: number },
  ): Promise<{ x: number; y: number; objectId?: string }> {
    if (typeof target.x === "number" && typeof target.y === "number") {
      return { x: target.x, y: target.y };
    }
    let backendNodeId: number | undefined;
    if (target.ref) {
      const key = target.ref.replace(/^@/u, "").trim();
      backendNodeId = tab.snapshotRefs.get(key);
      if (backendNodeId === undefined) {
        // Refresh snapshot once if ref table was empty
        await this.getPageSnapshot(tab.targetId);
        backendNodeId = tab.snapshotRefs.get(key);
      }
      if (backendNodeId === undefined) {
        throw new Error(`Unknown element ref "${target.ref}". Run browser_snapshot first.`);
      }
    } else if (target.selector) {
      const docRes = await this.sendCdp("DOM.getDocument", { depth: 0 }, tab.sessionId);
      const rootNode = docRes.root as Record<string, unknown> | undefined;
      const rootId = typeof rootNode?.nodeId === "number" ? rootNode.nodeId : 0;
      const qRes = await this.sendCdp(
        "DOM.querySelector",
        { nodeId: rootId, selector: target.selector },
        tab.sessionId,
      );
      const nodeId = typeof qRes.nodeId === "number" ? qRes.nodeId : 0;
      if (!nodeId) throw new Error(`Element not found for selector: ${target.selector}`);
      const desc = await this.sendCdp("DOM.describeNode", { nodeId }, tab.sessionId);
      const nodeObj = desc.node as Record<string, unknown> | undefined;
      backendNodeId = typeof nodeObj?.backendNodeId === "number" ? nodeObj.backendNodeId : undefined;
    }

    if (backendNodeId === undefined) {
      throw new Error("Provide ref (e.g. @e5), selector, or x/y coordinates.");
    }

    await this.sendCdp("DOM.scrollIntoViewIfNeeded", { backendNodeId }, tab.sessionId).catch(() => undefined);
    const resolved = await this.sendCdp("DOM.resolveNode", { backendNodeId }, tab.sessionId);
    const obj = resolved.object as Record<string, unknown> | undefined;
    const objectId = typeof obj?.objectId === "string" ? obj.objectId : undefined;

    try {
      const box = await this.sendCdp("DOM.getBoxModel", { backendNodeId }, tab.sessionId);
      const model = box.model as Record<string, unknown> | undefined;
      const content = Array.isArray(model?.content) ? (model.content as number[]) : null;
      if (content && content.length >= 8) {
        const cx = (content[0]! + content[2]! + content[4]! + content[6]!) / 4;
        const cy = (content[1]! + content[3]! + content[5]! + content[7]!) / 4;
        return { x: Math.round(cx), y: Math.round(cy), objectId };
      }
    } catch {
      // Fallback to getBoundingClientRect via Runtime.callFunctionOn
    }

    if (objectId) {
      const rectRes = await this.sendCdp(
        "Runtime.callFunctionOn",
        {
          objectId,
          functionDeclaration:
            "function() { this.scrollIntoView({ block: 'center', inline: 'center' }); const r = this.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; }",
          returnByValue: true,
        },
        tab.sessionId,
      );
      const val = (rectRes.result as Record<string, unknown> | undefined)?.value as
        | { x?: number; y?: number }
        | undefined;
      if (typeof val?.x === "number" && typeof val?.y === "number") {
        return { x: val.x, y: val.y, objectId };
      }
    }
    throw new Error("Could not compute visible coordinates for target element.");
  }

  private async flashHighlightAt(tab: InternalTab, x: number, y: number): Promise<void> {
    const expr = `(() => {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:${x - 14}px;top:${y - 14}px;width:28px;height:28px;border-radius:50%;border:2.5px solid #22d3ee;background:rgba(34,211,238,0.18);pointer-events:none;z-index:2147483647;transition:transform 420ms ease,opacity 420ms ease;';
      document.documentElement.appendChild(d);
      requestAnimationFrame(() => { d.style.transform = 'scale(1.65)'; d.style.opacity = '0'; });
      setTimeout(() => d.remove(), 460);
    })()`;
    await this.sendCdp("Runtime.evaluate", { expression: expr }, tab.sessionId).catch(() => undefined);
  }

  async agentClick(
    tabId: string | undefined,
    target: { ref?: string; selector?: string; x?: number; y?: number; doubleClick?: boolean; button?: "left" | "right" },
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<{ x: number; y: number }> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    const label = target.ref || target.selector || `${target.x},${target.y}`;
    this.markAgentAction(tab.targetId, `click ${label}`, source);
    const pt = await this.resolveElementCenter(tab, target);
    await this.flashHighlightAt(tab, pt.x, pt.y);
    const btn = target.button ?? "left";
    const clicks = target.doubleClick ? 2 : 1;
    await this.dispatchInput(tab.targetId, { kind: "mouse", action: "move", x: pt.x, y: pt.y, button: "none", clickCount: 0, modifiers: 0 });
    for (let i = 1; i <= clicks; i += 1) {
      await this.dispatchInput(tab.targetId, { kind: "mouse", action: "down", x: pt.x, y: pt.y, button: btn, clickCount: i, modifiers: 0 });
      await this.dispatchInput(tab.targetId, { kind: "mouse", action: "up", x: pt.x, y: pt.y, button: btn, clickCount: i, modifiers: 0 });
    }
    return { x: pt.x, y: pt.y };
  }

  async agentHover(
    tabId: string | undefined,
    target: { ref?: string; selector?: string; x?: number; y?: number },
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<{ x: number; y: number }> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, `hover ${target.ref || target.selector || ""}`, source);
    const pt = await this.resolveElementCenter(tab, target);
    await this.dispatchInput(tab.targetId, { kind: "mouse", action: "move", x: pt.x, y: pt.y, button: "none", clickCount: 0, modifiers: 0 });
    return { x: pt.x, y: pt.y };
  }

  async agentFill(
    tabId: string | undefined,
    target: { ref?: string; selector?: string },
    value: string,
    submit = false,
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<void> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, `fill ${target.ref || target.selector || ""}`, source);
    const pt = await this.resolveElementCenter(tab, target);
    await this.flashHighlightAt(tab, pt.x, pt.y);
    if (pt.objectId) {
      await this.sendCdp(
        "Runtime.callFunctionOn",
        {
          objectId: pt.objectId,
          arguments: [{ value }],
          functionDeclaration: `function(val) {
            this.focus();
            if ('value' in this) {
              const proto = Object.getPrototypeOf(this);
              const desc = Object.getOwnPropertyDescriptor(proto, 'value') || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
              if (desc && desc.set) desc.set.call(this, val);
              else this.value = val;
              this.dispatchEvent(new Event('input', { bubbles: true }));
              this.dispatchEvent(new Event('change', { bubbles: true }));
            } else if (this.isContentEditable) {
              this.textContent = val;
              this.dispatchEvent(new Event('input', { bubbles: true }));
            }
          }`,
        },
        tab.sessionId,
      );
    } else {
      await this.agentClick(tab.targetId, pt, source);
      await this.dispatchInput(tab.targetId, { kind: "text", text: value });
    }
    if (submit) {
      await this.agentPressKey(tab.targetId, "Enter", source);
    }
  }

  async agentType(tabId: string | undefined, text: string, source: "mcp" | "cli" | "http" = "mcp"): Promise<void> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, `type "${text.slice(0, 24)}"`, source);
    await this.dispatchInput(tab.targetId, { kind: "text", text });
  }

  async agentPressKey(tabId: string | undefined, key: string, source: "mcp" | "cli" | "http" = "mcp"): Promise<void> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, `press ${key}`, source);
    const keyMap: Record<string, { code: string; keyCode: number; text?: string }> = {
      Enter: { code: "Enter", keyCode: 13, text: "\r" },
      Tab: { code: "Tab", keyCode: 9 },
      Escape: { code: "Escape", keyCode: 27 },
      Backspace: { code: "Backspace", keyCode: 8 },
      Delete: { code: "Delete", keyCode: 46 },
      ArrowUp: { code: "ArrowUp", keyCode: 38 },
      ArrowDown: { code: "ArrowDown", keyCode: 40 },
      ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
      ArrowRight: { code: "ArrowRight", keyCode: 39 },
      Space: { code: "Space", keyCode: 32, text: " " },
    };
    const info = keyMap[key] ?? {
      code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
      keyCode: key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0,
      text: key.length === 1 ? key : undefined,
    };
    await this.dispatchInput(tab.targetId, {
      kind: "key",
      action: "down",
      key: key === "Space" ? " " : key,
      code: info.code,
      keyCode: info.keyCode,
      modifiers: 0,
      text: info.text,
    });
    await this.dispatchInput(tab.targetId, {
      kind: "key",
      action: "up",
      key: key === "Space" ? " " : key,
      code: info.code,
      keyCode: info.keyCode,
      modifiers: 0,
    });
  }

  async agentScroll(
    tabId: string | undefined,
    deltaX: number,
    deltaY: number,
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<void> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, `scroll (${deltaX}, ${deltaY})`, source);
    await this.dispatchInput(tab.targetId, {
      kind: "wheel",
      x: Math.round(tab.viewport.width / 2),
      y: Math.round(tab.viewport.height / 2),
      deltaX,
      deltaY,
      modifiers: 0,
    });
  }

  async agentEvaluate(
    tabId: string | undefined,
    expression: string,
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<unknown> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, "evaluate JS", source);
    const res = await this.sendCdp(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true },
      tab.sessionId,
    );
    if (res.exceptionDetails) {
      const ex = (res.exceptionDetails as Record<string, unknown>).exception as Record<string, unknown> | undefined;
      throw new Error(String(ex?.description ?? "Evaluation error"));
    }
    const resultObj = res.result as Record<string, unknown> | undefined;
    return resultObj?.value ?? resultObj?.description ?? null;
  }

  async agentScreenshot(
    tabId?: string,
    fullPage = false,
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<{ base64: string; mimeType: "image/png"; width: number; height: number }> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, "screenshot", source);
    const res = await this.sendCdp(
      "Page.captureScreenshot",
      { format: "png", captureBeyondViewport: fullPage },
      tab.sessionId,
    );
    return {
      base64: String(res.data ?? ""),
      mimeType: "image/png",
      width: tab.viewport.width,
      height: tab.viewport.height,
    };
  }

  async agentWaitFor(
    tabId: string | undefined,
    opts: { text?: string; selector?: string; ms?: number; timeoutMs?: number },
    source: "mcp" | "cli" | "http" = "mcp",
  ): Promise<{ matched: boolean }> {
    await this.ensureRunning();
    const tab = this.getActiveTab(tabId);
    if (!tab) throw new Error("No open tab.");
    this.markAgentAction(tab.targetId, `wait ${opts.text || opts.selector || `${opts.ms ?? 1000}ms`}`, source);
    if (typeof opts.ms === "number" && opts.ms > 0 && !opts.text && !opts.selector) {
      await new Promise((r) => setTimeout(r, Math.min(opts.ms!, 30_000)));
      return { matched: true };
    }
    const deadline = Date.now() + Math.min(opts.timeoutMs ?? 15_000, 30_000);
    while (Date.now() < deadline) {
      const checkExpr = opts.selector
        ? `Boolean(document.querySelector(${JSON.stringify(opts.selector)}))`
        : opts.text
          ? `Boolean(document.body && document.body.innerText.includes(${JSON.stringify(opts.text)}))`
          : "document.readyState === 'complete'";
      const ok = await this.agentEvaluate(tab.targetId, checkExpr, source).catch(() => false);
      if (ok === true) return { matched: true };
      await new Promise((r) => setTimeout(r, 250));
    }
    return { matched: false };
  }

  getConsoleLogs(tabId?: string, limit = 80): BrowserConsoleEntry[] {
    const tab = this.getActiveTab(tabId);
    if (!tab) return [];
    return tab.consoleLogs.slice(-limit);
  }

  getNetworkLogs(tabId?: string, limit = 80): BrowserNetworkEntry[] {
    const tab = this.getActiveTab(tabId);
    if (!tab) return [];
    return tab.networkLogs.slice(-limit);
  }

  private broadcastState(): void {
    this.emit("stateChanged");
  }

  async stopBrowser(): Promise<void> {
    if (this.agentActivityTimer) {
      clearTimeout(this.agentActivityTimer);
      this.agentActivityTimer = null;
    }
    const child = this.proc;
    let sentGracefulClose = false;
    if (this.ws && this.ws.readyState === 1) {
      try {
        await this.sendCdp("Browser.close", {}, undefined, 2500);
        sentGracefulClose = true;
      } catch {
        // Fallback to signal below.
      }
    }
    // Wait for Chrome to exit cleanly after Browser.close so its Network Service flushes
    // SQLite Cookies & LocalStorage cleanly to disk before any SIGTERM/SIGKILL fallback!
    if (child && child.exitCode === null && sentGracefulClose) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 2500);
        t.unref();
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    this.proc = null;
    this.handleDisconnect();
    if (child && child.exitCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore.
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // Ignore.
          }
          resolve();
        }, 1500);
        t.unref();
        child.once("exit", () => {
          clearTimeout(t);
          resolve();
        });
      });
    }
    this.cdpPort = null;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    await this.stopBrowser();
  }
}
