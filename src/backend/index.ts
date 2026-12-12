/**
 * Single-instance CodexHost Node backend (`backend/index.mjs`) for reMU Studio UI.
 * Provides:
 * 1) Safe, atomic local text file read/write (`file.readText`, `file.writeText`) with optimistic
 *    concurrency conflict detection, plus a lazy authenticated loopback HTTP helper for large
 *    text files (> 1.35 MB up to 12 MB) so edits never trip the 2 MiB JSON-IPC frame limit.
 * 2) Local binary file read (`file.readBinary`) for absolute-path PDF previews that lack a
 *    CodexHost session download scope.
 */
import { randomBytes } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { BrowserInputEvent } from "../shared/browser-types.js";
import { CdpBrowserManager } from "./cdp-browser.js";
import {
  FileOpError,
  MAX_RPC_TEXT_BYTES,
  MAX_TEXT_FILE_BYTES,
  readLocalTextFile,
  resolveLocalFilePath,
  writeLocalTextFile,
  type TextFileEncoding,
} from "./file-ops.js";
import {
  LocalDirPickerManager,
  createWorkspaceDir,
  createWorkspaceTextFile,
  deleteWorkspaceEntry,
  listLocalSubdirectories,
  listWorkspaceDir,
  readWorkspaceImagePreview,
  renameWorkspaceEntry,
  revealWorkspacePath,
  searchWorkspaceFiles,
  searchWorkspaceText,
  validateLocalDir,
} from "./workspace-fs.js";
import { AgentBrowserBridgeServer, installHarnessMcpConfig } from "./mcp-bridge.js";
import { getCopilotQuota } from "./copilot-quota.js";

interface BackendContext {
  readonly extensionId: string;
  readonly extensionDir: string;
  readonly dataDir: string;
  readonly activity?: { read(): Promise<{
    epoch: string;
    revision: number;
    sessions: { threadId: string; state: string; harness?: { id: string } }[];
    notifications: { threadId: string; kind: string; revision: number; key: string }[];
  }> };
  handle(method: string, handler: (params: unknown) => Promise<unknown> | unknown): void;
}

const MAX_BINARY_FILE_BYTES = 64 * 1024 * 1024;
const MAX_RPC_BINARY_BYTES = 1_000_000;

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

async function resolveLocalBinaryPath(rawPath: string, cwd?: string): Promise<string> {
  const candidate = resolveLocalFilePath(rawPath, cwd);
  const attempts = [candidate];
  const nfc = candidate.normalize("NFC");
  const nfd = candidate.normalize("NFD");
  if (nfc !== candidate) attempts.push(nfc);
  if (nfd !== candidate && nfd !== nfc) attempts.push(nfd);

  let real: string | undefined;
  let lastErr: unknown;
  for (const p of attempts) {
    try {
      real = await realpath(p);
      break;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") throw err;
    }
  }
  if (!real) {
    const code = (lastErr as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new FileOpError("NOT_FOUND", `File not found: ${candidate}`);
    }
    throw lastErr instanceof Error ? lastErr : new FileOpError("STAT_FAILED", String(lastErr));
  }
  const info = await stat(real);
  if (!info.isFile()) {
    throw new FileOpError("NOT_A_FILE", "Target path is not a regular file.");
  }
  if (info.size > MAX_BINARY_FILE_BYTES) {
    throw new FileOpError("TOO_LARGE", `File exceeds ${Math.round(MAX_BINARY_FILE_BYTES / 1024 / 1024)} MB limit.`);
  }
  return real;
}

class LocalFileHttpServer {
  private server: http.Server | null = null;
  private port: number | null = null;
  private readonly token = randomBytes(16).toString("hex");
  private startPromise: Promise<{ origin: string; token: string }> | null = null;

  async ensureStarted(): Promise<{ origin: string; token: string }> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = (async () => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });

      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          if (!addr || typeof addr !== "object") {
            reject(new Error("Failed to bind local file HTTP helper"));
            return;
          }
          this.server = server;
          this.port = addr.port;
          resolve();
        });
      });

      return { origin: `http://127.0.0.1:${this.port}`, token: this.token };
    })();

    this.startPromise.catch(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private setCors(req: IncomingMessage, res: ServerResponse): void {
    const origin = req.headers.origin;
    if (isLoopbackOrigin(origin) && origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Remu-Token");
    }
  }

  private async readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        throw new FileOpError("BODY_TOO_LARGE", "Request body exceeds size limit.");
      }
      chunks.push(buf);
    }
    const text = Buffer.concat(chunks, total).toString("utf8");
    return text ? JSON.parse(text) : {};
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.setCors(req, res);
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    const url = new URL(req.url || "/", "http://127.0.0.1");

    if (
      req.method === "POST" &&
      (url.pathname === "/api/file/read" ||
        url.pathname === "/api/file/write" ||
        url.pathname === "/api/file/read-binary")
    ) {
      if (req.headers["x-remu-token"] !== this.token) {
        res.writeHead(403, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Forbidden" }));
        return;
      }
      try {
        const body = (await this.readJsonBody(req, MAX_TEXT_FILE_BYTES + 256 * 1024)) as Record<
          string,
          unknown
        >;
        if (url.pathname === "/api/file/read") {
          const result = await readLocalTextFile(
            String(body.path ?? ""),
            typeof body.cwd === "string" ? body.cwd : undefined,
          );
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify(result));
          return;
        }
        if (url.pathname === "/api/file/read-binary") {
          const real = await resolveLocalBinaryPath(
            String(body.path ?? ""),
            typeof body.cwd === "string" ? body.cwd : undefined,
          );
          const bytes = await readFile(real);
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": bytes.byteLength,
            "Cache-Control": "no-store",
          });
          res.end(bytes);
          return;
        }
        const encoding: TextFileEncoding | undefined =
          body.encoding === "utf-8" || body.encoding === "utf-16le" || body.encoding === "utf-16be"
            ? body.encoding
            : undefined;
        const result = await writeLocalTextFile({
          path: String(body.path ?? ""),
          cwd: typeof body.cwd === "string" ? body.cwd : undefined,
          content: String(body.content ?? ""),
          expectedSha256: typeof body.expectedSha256 === "string" ? body.expectedSha256 : undefined,
          expectedMtimeMs: typeof body.expectedMtimeMs === "number" ? body.expectedMtimeMs : undefined,
          force: body.force === true,
          preserveBom: body.preserveBom === true,
          ...(encoding ? { encoding } : {}),
        });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(result));
      } catch (err) {
        const code = err instanceof FileOpError ? err.code : "INTERNAL_ERROR";
        const message = err instanceof Error ? err.message : String(err);
        res
          .writeHead(code === "NOT_FOUND" ? 404 : 400, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify({ code, error: message }));
      }
      return;
    }

    res.writeHead(404).end();
  }

  async stop(): Promise<void> {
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

export async function activate(ctx: BackendContext): Promise<() => Promise<void>> {
  const httpServer = new LocalFileHttpServer();
  const dirPicker = new LocalDirPickerManager();
  const browserBaseDir = path.join(os.homedir(), ".codexhost", "remu-browser");
  const browserManager = new CdpBrowserManager({ baseDir: browserBaseDir });
  const browserBridge = new AgentBrowserBridgeServer(browserManager, browserBaseDir);
  // Start the lightweight MCP/HTTP/WS bridge eagerly so Agents can connect on-demand at any time
  // without spawning Chrome until the user or an Agent actually triggers a browser action!
  void browserBridge.ensureStarted().catch((err) => {
    console.error("[remu-studio] failed to start Agent Browser MCP bridge:", err);
  });

  ctx.handle("tabs.activity", async () => {
    const snapshot = await ctx.activity?.read();
    if (!snapshot) return null;
    return {
      epoch: snapshot.epoch,
      revision: snapshot.revision,
      sessions: snapshot.sessions.map(({ threadId, state, harness }) => ({
        threadId, state, ...(harness ? { harnessId: harness.id } : {}),
      })),
      completions: snapshot.notifications
        .filter(({ kind }) => kind === "completed" || kind === "failed")
        .map(({ threadId, revision, key }) => ({ threadId, revision, key })),
    };
  });

  ctx.handle("file.readText", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const filePath = typeof p.path === "string" ? p.path : "";
    const cwd = typeof p.cwd === "string" ? p.cwd : undefined;
    const result = await readLocalTextFile(filePath, cwd, MAX_TEXT_FILE_BYTES);
    if (Buffer.byteLength(result.content, "utf8") > MAX_RPC_TEXT_BYTES) {
      const info = await httpServer.ensureStarted();
      return {
        useHttp: true,
        httpOrigin: info.origin,
        token: info.token,
        absolutePath: result.absolutePath,
        size: result.size,
      };
    }
    return result;
  });

  ctx.handle("file.readBinary", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const filePath = typeof p.path === "string" ? p.path : "";
    const cwd = typeof p.cwd === "string" ? p.cwd : undefined;
    const real = await resolveLocalBinaryPath(filePath, cwd);
    const info = await stat(real);
    if (info.size > MAX_RPC_BINARY_BYTES) {
      const httpInfo = await httpServer.ensureStarted();
      return {
        useHttp: true,
        httpOrigin: httpInfo.origin,
        token: httpInfo.token,
        absolutePath: real,
        size: info.size,
      };
    }
    const bytes = await readFile(real);
    return {
      absolutePath: real,
      size: bytes.byteLength,
      base64: bytes.toString("base64"),
    };
  });

  ctx.handle("file.writeText", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const encoding: TextFileEncoding | undefined =
      p.encoding === "utf-8" || p.encoding === "utf-16le" || p.encoding === "utf-16be"
        ? p.encoding
        : undefined;
    return await writeLocalTextFile({
      path: typeof p.path === "string" ? p.path : "",
      cwd: typeof p.cwd === "string" ? p.cwd : undefined,
      content: typeof p.content === "string" ? p.content : "",
      expectedSha256: typeof p.expectedSha256 === "string" ? p.expectedSha256 : undefined,
      expectedMtimeMs: typeof p.expectedMtimeMs === "number" ? p.expectedMtimeMs : undefined,
      force: p.force === true,
      preserveBom: p.preserveBom === true,
      ...(encoding ? { encoding } : {}),
    });
  });

  ctx.handle("file.httpInfo", async () => {
    return await httpServer.ensureStarted();
  });

  // ── Built-in Workspace IDE File System RPC Handlers ──

  ctx.handle("fs.listDir", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await listWorkspaceDir(
      String(p.root ?? ""),
      typeof p.dir === "string" ? p.dir : "",
    );
  });

  ctx.handle("fs.createFile", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await createWorkspaceTextFile(
      String(p.root ?? ""),
      String(p.relativePath ?? ""),
      typeof p.content === "string" ? p.content : "",
    );
  });

  ctx.handle("fs.createDir", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await createWorkspaceDir(
      String(p.root ?? ""),
      String(p.relativePath ?? ""),
    );
  });

  ctx.handle("fs.rename", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await renameWorkspaceEntry(
      String(p.root ?? ""),
      String(p.fromPath ?? ""),
      String(p.toPath ?? ""),
    );
  });

  ctx.handle("fs.delete", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await deleteWorkspaceEntry(
      String(p.root ?? ""),
      String(p.targetPath ?? ""),
    );
  });

  ctx.handle("fs.searchFiles", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await searchWorkspaceFiles(
      String(p.root ?? ""),
      typeof p.query === "string" ? p.query : "",
      typeof p.limit === "number" ? p.limit : 60,
    );
  });

  ctx.handle("fs.searchText", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await searchWorkspaceText(
      String(p.root ?? ""),
      typeof p.query === "string" ? p.query : "",
      {
        caseSensitive: p.caseSensitive === true,
        limit: typeof p.limit === "number" ? p.limit : 80,
      },
    );
  });

  ctx.handle("fs.readImage", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await readWorkspaceImagePreview(
      String(p.root ?? ""),
      String(p.relativePath ?? ""),
    );
  });

  ctx.handle("fs.reveal", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await revealWorkspacePath(String(p.path ?? ""));
    return { ok: true };
  });

  ctx.handle("fs.validateDir", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    try {
      const validated = await validateLocalDir(String(p.path ?? ""));
      return { ok: true, ...validated };
    } catch (err) {
      return {
        ok: false,
        code: err instanceof FileOpError ? err.code : "INVALID_DIR",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ctx.handle("fs.listLocalDirs", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    try {
      return await listLocalSubdirectories(
        typeof p.dir === "string" ? p.dir : undefined,
        p.includeHidden === true,
      );
    } catch (err) {
      return {
        ok: false,
        code: err instanceof FileOpError ? err.code : "LIST_ERROR",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ctx.handle("fs.pickLocalDirStart", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return dirPicker.start(
      typeof p.prompt === "string" ? p.prompt : undefined,
      typeof p.defaultPath === "string" ? p.defaultPath : undefined,
    );
  });

  ctx.handle("fs.pickLocalDirPoll", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return dirPicker.poll(String(p.jobId ?? ""));
  });

  ctx.handle("fs.pickLocalDirCancel", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    dirPicker.cancel(String(p.jobId ?? ""));
    return { ok: true };
  });

  // ── Live GitHub Copilot Quota RPC Handler ──

  ctx.handle("quota.copilot", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await getCopilotQuota(p.refresh === true);
  });

  // ── Shared Cross-Project Agent Browser RPC Handlers ──

  ctx.handle("browser.status", async () => {
    await browserBridge.ensureStarted();
    return await browserManager.getStatus();
  });

  ctx.handle("browser.ensure", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserBridge.ensureStarted();
    if (
      typeof p.downloadDir === "string" ||
      typeof p.confirmDownloads === "boolean" ||
      typeof p.cdpPort === "number" ||
      typeof p.executablePath === "string"
    ) {
      await browserManager.updateConfig({
        downloadDir: typeof p.downloadDir === "string" ? p.downloadDir : undefined,
        confirmDownloads: typeof p.confirmDownloads === "boolean" ? p.confirmDownloads : undefined,
        cdpPort: typeof p.cdpPort === "number" ? p.cdpPort : undefined,
        executablePath: typeof p.executablePath === "string" ? p.executablePath : undefined,
      });
    }
    if (typeof p.profile === "string" && p.profile.trim()) {
      await browserManager.switchProfile(p.profile);
    }
    return await browserManager.ensureRunning({
      initialUrl: typeof p.initialUrl === "string" ? p.initialUrl : undefined,
      headed: p.headed === true,
    });
  });

  ctx.handle("browser.updateConfig", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserBridge.ensureStarted();
    let res = await browserManager.updateConfig({
      downloadDir: typeof p.downloadDir === "string" ? p.downloadDir : undefined,
      confirmDownloads: typeof p.confirmDownloads === "boolean" ? p.confirmDownloads : undefined,
      cdpPort: typeof p.cdpPort === "number" ? p.cdpPort : undefined,
      executablePath: typeof p.executablePath === "string" ? p.executablePath : undefined,
    });
    if (typeof p.profileId === "string" && p.profileId.trim() && p.profileId.trim() !== res.activeProfile) {
      res = await browserManager.switchProfile(p.profileId);
    }
    await browserBridge.writeRuntimeMetadata();
    return res;
  });

  ctx.handle("browser.openTab", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserBridge.ensureStarted();
    return await browserManager.openTab(typeof p.url === "string" ? p.url : "about:blank");
  });

  ctx.handle("browser.selectTab", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await browserManager.selectTab(String(p.tabId ?? ""));
  });

  ctx.handle("browser.closeTab", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await browserManager.closeTab(String(p.tabId ?? ""));
  });

  // A slow response or beforeunload prompt can outlive the Host's 10s RPC budget.
  // The viewer keeps receiving navigation and dialog changes via pollFrame.
  async function navigationStatus(navigation: ReturnType<CdpBrowserManager["getStatus"]>) {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        navigation,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve(browserManager.getStatus()), 6000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  ctx.handle("browser.navigate", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserBridge.ensureStarted();
    return navigationStatus(browserManager.navigate(
      typeof p.tabId === "string" ? p.tabId : undefined,
      String(p.url ?? ""),
    ));
  });

  ctx.handle("browser.history", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const action = p.action === "back" || p.action === "forward" ? p.action : "reload";
    return navigationStatus(browserManager.historyAction(typeof p.tabId === "string" ? p.tabId : undefined, action)
      .then(() => browserManager.getStatus()));
  });

  ctx.handle("browser.viewport", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserManager.setViewport(
      typeof p.tabId === "string" ? p.tabId : undefined,
      Number(p.width ?? 1000),
      Number(p.height ?? 720),
      Number(p.dpr ?? 2),
    );
    return { ok: true };
  });

  ctx.handle("browser.input", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const inputs = Array.isArray(p.batch) ? p.batch : [p];
    for (const input of inputs) {
      if (!input?.event || typeof input.event !== "object") continue;
      // Dispatch in wire order. A JS dialog can defer the CDP reply until the user responds.
      void browserManager.dispatchInput(
        typeof input.tabId === "string" ? input.tabId : undefined,
        input.event as BrowserInputEvent,
      ).catch(() => undefined);
    }
    return { ok: true };
  });

  let browserRevision = 0;
  browserManager.on("stateChanged", () => { browserRevision += 1; });
  ctx.handle("browser.pollFrame", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const frame = await browserManager.pollFrame(
      typeof p.tabId === "string" ? p.tabId : undefined,
      typeof p.afterSeq === "number" ? p.afterSeq : 0,
    );
    // Deliver tab changes and JS dialogs even when the page has stopped painting.
    const revision = browserRevision;
    if (typeof p.revision !== "number" || p.revision === revision) return frame;
    return { ...frame, revision, snapshot: await browserManager.getStatus() };
  });

  ctx.handle("browser.handleDialog", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserManager.handleDialog(
      typeof p.tabId === "string" ? p.tabId : undefined,
      p.accept !== false,
      typeof p.promptText === "string" ? p.promptText : undefined,
    );
    return await browserManager.getStatus();
  });

  ctx.handle("browser.chooseFiles", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const files = Array.isArray(p.files)
      ? p.files.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
    await browserManager.chooseFiles(typeof p.tabId === "string" ? p.tabId : undefined, files);
    return await browserManager.getStatus();
  });

  ctx.handle("browser.pickLocalFiles", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const files = await browserManager.pickLocalFilesNative(p.multiple === true);
    if (p.applyToTab === true) {
      await browserManager.chooseFiles(typeof p.tabId === "string" ? p.tabId : undefined, files);
    }
    return { files };
  });

  ctx.handle("browser.getCookies", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await browserManager.getCookies(typeof p.domain === "string" ? p.domain : undefined);
  });

  ctx.handle("browser.setCookie", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserManager.setCookie({
      name: String(p.name ?? ""),
      value: String(p.value ?? ""),
      domain: typeof p.domain === "string" ? p.domain : undefined,
      url: typeof p.url === "string" ? p.url : undefined,
      path: typeof p.path === "string" ? p.path : "/",
      expires: typeof p.expires === "number" ? p.expires : undefined,
      httpOnly: typeof p.httpOnly === "boolean" ? p.httpOnly : undefined,
      secure: typeof p.secure === "boolean" ? p.secure : undefined,
      sameSite:
        p.sameSite === "Strict" || p.sameSite === "Lax" || p.sameSite === "None"
          ? p.sameSite
          : undefined,
    });
    return { ok: true };
  });

  ctx.handle("browser.deleteCookies", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const deleted = await browserManager.deleteCookies({
      name: typeof p.name === "string" ? p.name : undefined,
      domain: typeof p.domain === "string" ? p.domain : undefined,
      path: typeof p.path === "string" ? p.path : undefined,
      clearAll: p.clearAll === true,
    });
    return { deleted };
  });

  ctx.handle("browser.exportStorageState", async () => {
    return await browserManager.exportStorageState(true);
  });

  ctx.handle("browser.importStorageState", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await browserManager.importStorageState(p.state ?? p);
  });

  ctx.handle("browser.confirmDownload", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await browserManager.confirmDownload(
      String(p.guid ?? ""),
      typeof p.filename === "string" ? p.filename : undefined,
    );
  });

  ctx.handle("browser.cancelDownload", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserManager.cancelDownload(String(p.guid ?? ""));
    return await browserManager.getStatus();
  });

  ctx.handle("browser.revealDownload", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserManager.revealDownload(String(p.guid ?? ""));
    return { ok: true };
  });

  ctx.handle("browser.openDownload", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    await browserManager.openDownload(String(p.guid ?? ""));
    return { ok: true };
  });

  ctx.handle("browser.profiles", async () => {
    return await browserManager.listProfiles();
  });

  ctx.handle("browser.createProfile", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    return await browserManager.createProfile(String(p.name ?? ""));
  });

  ctx.handle("browser.switchProfile", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const st = await browserManager.switchProfile(String(p.profileId ?? "default"));
    await browserBridge.writeRuntimeMetadata();
    return st;
  });

  ctx.handle("browser.logs", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const tabId = typeof p.tabId === "string" ? p.tabId : undefined;
    return {
      console: browserManager.getConsoleLogs(tabId, 80),
      network: browserManager.getNetworkLogs(tabId, 80),
    };
  });

  ctx.handle("browser.mcpConfigs", async () => {
    await browserBridge.ensureStarted();
    return browserBridge.getSnippets();
  });

  ctx.handle("browser.installMcp", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const target = p.target === "claude" || p.target === "copilot" ? p.target : "codex";
    await browserBridge.ensureStarted();
    const installed = await installHarnessMcpConfig(
      target,
      browserBridge.getStdioScriptPath(),
      browserBridge.getMcpUrl() || "http://127.0.0.1:9334/mcp",
    );
    return { ...installed, configPath: installed.filePath, ok: true };
  });

  ctx.handle("browser.popoutChrome", async () => {
    await browserBridge.ensureStarted();
    return await browserManager.popoutVisibleChrome();
  });

  ctx.handle("browser.stop", async () => {
    await browserManager.stopBrowser();
    return await browserManager.getStatus();
  });

  ctx.handle("browser.restart", async () => {
    await browserBridge.ensureStarted();
    await browserManager.stopBrowser();
    return await browserManager.ensureRunning();
  });

  return async () => {
    dirPicker.dispose();
    await browserBridge.stop();
    await browserManager.dispose();
    await httpServer.stop();
  };
}
