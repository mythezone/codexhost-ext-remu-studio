/**
 * Shared Persistent Agent Interactive Browser UI for CodexHost (`remu-studio`).
 *
 * Replaces CodexHost's built-in sidebar browser (both Tauri native child WebView and
 * Web streamed browser) with a persistent, cross-project Chrome CDP browser that humans
 * and AI Agents share live:
 *  - Suppresses Tauri's native child WebView cleanly by collapsing `[data-sidebar-browser-frame]`
 *    when replaced (triggers `TauriWebViewPresentation`'s ResizeObserver -> `visible: false`),
 *    while preserving a 1-click "原生 / Native" fallback toggle.
 *  - Also provides a 1-click Quick Browser docked drawer from the top Workspace Tab bar.
 *  - Streams binary JPEG frames over loopback WebSocket (`ws://127.0.0.1:<port>/ws/browser`)
 *    with automatic fallback to CodexHost authenticated RPC polling for remote/LAN/iPad clients.
 *  - Full interactive support for JS Dialogs (`alert`/`confirm`/`prompt`/`beforeunload`),
 *    File Chooser (`DOM.setFileInputFiles` + native OS picker), OAuth popups,
 *    persistent Cookies & Multi-Profile manager (`storageState.json` import/export),
 *    Downloads to `~/Downloads` with bottom shelf + "Send Path to Chat", and
 *    built-in MCP / CDP / CLI configuration & 1-click installer.
 */
import type {
  BrowserConsoleEntry,
  BrowserCookieItem,
  BrowserDownloadItem,
  BrowserInputEvent,
  BrowserMcpConfigSnippets,
  BrowserNetworkEntry,
  BrowserStatusSnapshot,
  BrowserTabInfo,
} from "../shared/browser-types.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import type { RemuStudioSettings } from "../shared/settings.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";
import { attachImeInputKeys } from "./ime-guard.js";

export interface BrowserBackendApi {
  invoke(method: string, params?: unknown): Promise<unknown>;
}

export interface AgentBrowserManagerOptions {
  readonly dom: DomBridge;
  readonly backend?: BrowserBackendApi;
  readonly onUpdateSettings?: (patch: Partial<RemuStudioSettings>) => void;
}

type DrawerKind = "cookies" | "downloads" | "mcp" | null;

interface SidebarPage {
  url?: string;
  tabId?: string;
  manual?: boolean;
}

const FRAME_HEADER_BYTES = 12;

function isLoopbackHost(): boolean {
  const host = (window.location.hostname || "").toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? Math.round(value) : value.toFixed(1)} ${units[idx]}`;
}

function modifiersFromEvent(e: MouseEvent | KeyboardEvent | WheelEvent): number {
  let mask = 0;
  if (e.altKey) mask |= 1;
  if (e.ctrlKey) mask |= 2;
  if (e.metaKey) mask |= 4;
  if (e.shiftKey) mask |= 8;
  return mask;
}

function mouseButtonFromNumber(btn: number): "left" | "middle" | "right" {
  if (btn === 1) return "middle";
  if (btn === 2) return "right";
  return "left";
}

function copyToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).then(
      () => true,
      () => fallbackCopy(text),
    );
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.append(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/**
 * Inserts a local file path into CodexHost's active chat composer so the user can
 * immediately reference a downloaded file in their prompt.
 */
function insertPathIntoActiveComposer(doc: Document, filePath: string): boolean {
  const safePath = /\s/u.test(filePath) ? `"${filePath}"` : filePath;
  const candidates = Array.from(
    doc.querySelectorAll<HTMLElement>(
      '[data-cx-region="conversation"] textarea, ' +
        '[data-cx-region="conversation"] [contenteditable="true"], ' +
        'textarea[placeholder], [role="textbox"][contenteditable="true"]',
    ),
  ).filter((el) => {
    if (el.closest(".remu-browser-shell, .remu-browser-mount, .remu-modal-host")) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 40 && rect.height > 16;
  });
  const target = candidates[0];
  if (!target) {
    void copyToClipboard(filePath);
    return false;
  }

  target.focus();
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? target.value.length;
    const prefix = start > 0 && !/\s$/u.test(target.value.slice(0, start)) ? " " : "";
    const insertion = `${prefix}${safePath} `;
    const nextValue = target.value.slice(0, start) + insertion + target.value.slice(end);
    const proto =
      target instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) {
      setter.call(target, nextValue);
    } else {
      target.value = nextValue;
    }
    const cursor = start + insertion.length;
    target.setSelectionRange(cursor, cursor);
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }

  if (target.isContentEditable) {
    try {
      const ok = doc.execCommand("insertText", false, `${safePath} `);
      if (ok) return true;
    } catch {
      // Fallback below.
    }
    target.textContent = `${target.textContent ?? ""}${target.textContent ? " " : ""}${safePath} `;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }

  return false;
}

/**
 * Shared singleton transport & state store communicating with the remu-studio backend.
 */
class AgentBrowserClient {
  status: BrowserStatusSnapshot | null = null;
  latestFrame: { seq: number; width: number; height: number; bitmap: ImageBitmap | HTMLImageElement } | null =
    null;
  starting = false;
  lastError = "";

  private ws: WebSocket | null = null;
  private wsConnected = false;
  private wsReconnectTimer: number | null = null;
  private pollTimer: number | null = null;
  private pollingFrame = false;
  private interactiveUntil = 0;
  private rpcInputPending = false;
  private readonly rpcInputs: Array<{ tabId: string; event: BrowserInputEvent }> = [];
  private tabCommands = Promise.resolve();
  private initialTabClaimed = false;
  private statusPollTimer: number | null = null;
  private lastPolledSeq = 0;
  private lastPolledRevision = -1;
  private lastActiveTabId: string | null = null;
  private activeViewCount = 0;
  private disposed = false;
  private lastConfigSig = "";
  private frameGeneration = 0;
  private decodingFrame = false;
  private pendingBinaryBuf: ArrayBuffer | null = null;
  private lastViewport: { width: number; height: number; dpr: number } | null = null;

  private readonly statusListeners = new Set<() => void>();
  private readonly frameListeners = new Set<() => void>();
  private readonly cursorListeners = new Set<(cursor: string) => void>();

  constructor(private readonly backend?: BrowserBackendApi) {}

  onStatus(listener: () => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onFrame(listener: () => void): () => void {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  }

  onCursor(listener: (cursor: string) => void): () => void {
    this.cursorListeners.add(listener);
    return () => this.cursorListeners.delete(listener);
  }

  retainView(): void {
    this.activeViewCount += 1;
    if (this.activeViewCount === 1) {
      this.ensureTransport();
    }
  }

  releaseView(): void {
    this.activeViewCount = Math.max(0, this.activeViewCount - 1);
    if (this.activeViewCount === 0) {
      this.stopTransport();
    }
  }

  syncSettings(settings: RemuStudioSettings): void {
    if (!this.backend) return;
    const sig = JSON.stringify([
      settings.browserDownloadDir,
      settings.browserConfirmDownloads,
      settings.browserProfile,
      settings.browserCdpPort,
      settings.browserExecutablePath,
    ]);
    if (sig === this.lastConfigSig) return;
    this.lastConfigSig = sig;
    void this.invoke<BrowserStatusSnapshot>("browser.updateConfig", {
      downloadDir: settings.browserDownloadDir || undefined,
      confirmDownloads: settings.browserConfirmDownloads,
      profileId: settings.browserProfile,
      cdpPort: settings.browserCdpPort,
      executablePath: settings.browserExecutablePath,
    })
      .then((next) => {
        if (next) this.applyStatus(next);
      })
      .catch(() => undefined);
  }

  async invoke<T>(method: string, params?: unknown): Promise<T | null> {
    if (!this.backend) return null;
    return (await this.backend.invoke(method, params)) as T;
  }

  async refreshStatus(): Promise<BrowserStatusSnapshot | null> {
    try {
      const next = await this.invoke<BrowserStatusSnapshot>("browser.status");
      if (next) {
        this.lastError = "";
        this.applyStatus(next);
      }
      return next;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitStatus();
      return null;
    }
  }

  private async ensureRunning(): Promise<BrowserStatusSnapshot | null> {
    this.starting = true;
    this.lastError = "";
    this.emitStatus();
    try {
      const next = await this.invoke<BrowserStatusSnapshot>("browser.ensure", {});
      if (next) {
        this.applyStatus(next);
        this.ensureTransport();
        if (this.lastViewport) {
          this.setViewport(this.lastViewport.width, this.lastViewport.height, this.lastViewport.dpr);
        }
      }
      return next;
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      return null;
    } finally {
      this.starting = false;
      this.emitStatus();
    }
  }

  private sendWs(wsMsg: Record<string, unknown>): boolean {
    if (this.ws && this.wsConnected && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(wsMsg));
        return true;
      } catch {
        // Fallback to RPC below.
      }
    }
    return false;
  }

  private sendWsOrRpc(wsMsg: Record<string, unknown>, rpcMethod: string, rpcParams?: unknown): void {
    if (this.sendWs(wsMsg)) return;
    if (rpcMethod !== "browser.viewport") this.requestInteractiveFrames();
    void this.invoke<BrowserStatusSnapshot>(rpcMethod, rpcParams)
      .then((res) => {
        if (res && typeof res === "object" && "tabs" in res) {
          this.applyStatus(res);
        }
      })
      .catch((err) => this.reportError(err));
  }

  sendInput(event: BrowserInputEvent): void {
    void this.tabCommands.then(() => this.dispatchInput(event));
  }

  private dispatchInput(event: BrowserInputEvent): void {
    if (this.disposed || !this.activeViewCount) return;
    const tabId = this.status?.activeTabId;
    if (!tabId) return;
    if (!this.rpcInputPending && this.sendWs({ type: "input", event, tabId })) return;
    this.requestInteractiveFrames();
    this.rpcInputs.push({ tabId, event });
    if (!this.rpcInputPending) void this.flushRpcInputs();
  }

  // One ordered request at a time. A burst of keystrokes must not exhaust the
  // Host's 32 concurrent extension calls or let key-up overtake key-down.
  private async flushRpcInputs(): Promise<void> {
    this.rpcInputPending = true;
    try {
      while (this.rpcInputs.length && !this.disposed) {
        const batch = this.rpcInputs.splice(0, 32);
        await this.invoke("browser.input", batch.length === 1 ? batch[0] : { batch });
      }
    } catch (err) {
      this.rpcInputs.length = 0;
      this.reportError(err);
    } finally {
      this.rpcInputPending = false;
    }
  }

  setViewport(width: number, height: number, dpr: number): void {
    const payload = { width, height, dpr };
    this.lastViewport = payload;
    this.sendWsOrRpc({ type: "viewport", ...payload }, "browser.viewport", payload);
  }

  private reportError(err: unknown): void {
    this.lastError = err instanceof Error ? err.message : String(err);
    this.emitStatus();
  }

  // Wait for Chrome's target id before processing a subsequent address submission.
  // Only changes of target are serialized. Frames and CDP input replies remain independent.
  private enqueueTab(action: (status: BrowserStatusSnapshot) => Promise<void> | void): void {
    this.tabCommands = this.tabCommands.then(async () => {
      if (this.disposed) return;
      this.lastError = "";
      const status = this.status?.running ? this.status : await this.ensureRunning();
      if (status?.running && !this.disposed) await action(status);
    }).catch((err) => this.reportError(err));
  }

  private async changeTab(method: "browser.selectTab" | "browser.closeTab", tabId: string): Promise<void> {
    const status = await this.invoke<BrowserStatusSnapshot>(method, { tabId });
    if (status) this.applyStatus(status);
    this.requestInteractiveFrames();
  }

  private async openTab(): Promise<string | undefined> {
    const tab = await this.invoke<BrowserTabInfo>("browser.openTab", { url: "about:blank" });
    if (!tab) return;
    await this.refreshStatus();
    this.requestInteractiveFrames();
    return tab.id;
  }

  showPage(page?: SidebarPage): void {
    this.enqueueTab(async (status) => {
      if (!page) return;
      if (page.tabId && status.tabs.some((tab) => tab.id === page.tabId)) {
        await this.changeTab("browser.selectTab", page.tabId);
        return;
      }
      const active = status.tabs.find((tab) => tab.id === status.activeTabId);
      // A new host tab can arrive before Chrome reports the first navigation.
      // Only the first request may claim the startup blank tab.
      const reuseBlank = !this.initialTabClaimed && active?.url === "about:blank" && !active.loading;
      this.initialTabClaimed = true;
      if (reuseBlank) {
        page.tabId = active.id;
      } else {
        page.tabId = await this.openTab();
      }
      if (page.tabId && page.url && !page.manual) this.navigateTo(page.tabId, page.url);
    });
  }

  private navigateTo(tabId: string | undefined, url: string): void {
    this.sendWsOrRpc({ type: "navigate", tabId, url }, "browser.navigate", { tabId, url });
  }

  navigate(url: string, tabId?: string): void {
    if (!url.trim()) return;
    this.enqueueTab((status) => this.navigateTo(tabId ?? status.activeTabId ?? undefined, url.trim()));
  }

  newTab(page?: SidebarPage): void {
    this.enqueueTab(async () => {
      const id = await this.openTab();
      if (page && id) page.tabId = id;
    });
  }

  activateTab(tabId: string, page?: SidebarPage): void {
    this.enqueueTab(async () => {
      await this.changeTab("browser.selectTab", tabId);
      if (page) page.tabId = tabId;
    });
  }

  closeTab(tabId: string, page?: SidebarPage): void {
    this.enqueueTab(async () => {
      await this.changeTab("browser.closeTab", tabId);
      if (page?.tabId === tabId) page.tabId = this.status?.activeTabId ?? undefined;
    });
  }

  history(action: "back" | "forward" | "reload"): void {
    this.enqueueTab((status) => {
      const tabId = status.activeTabId;
      if (tabId) this.sendWsOrRpc({ type: "history", action, tabId }, "browser.history", { action, tabId });
    });
  }

  private applyStatus(next: BrowserStatusSnapshot): void {
    if (this.disposed) return;
    if (next.activeTabId !== this.lastActiveTabId) {
      this.lastActiveTabId = next.activeTabId;
      this.lastPolledSeq = 0;
    }
    if (!next.running || this.status?.bridgeWsUrl !== next.bridgeWsUrl) {
      this.resetFrames();
    }
    this.status = next;
    this.emitStatus();
    if (this.activeViewCount > 0 && !this.wsConnected && next.bridgeWsUrl && isLoopbackHost()) {
      this.connectWebSocket(next.bridgeWsUrl);
    }
  }

  private emitStatus(): void {
    for (const cb of this.statusListeners) {
      try {
        cb();
      } catch {
        // Ignore listener errors.
      }
    }
  }

  private emitFrame(): void {
    for (const cb of this.frameListeners) {
      try {
        cb();
      } catch {
        // Ignore listener errors.
      }
    }
  }

  private ensureTransport(): void {
    if (this.disposed || this.activeViewCount === 0) return;
    if (this.status?.bridgeWsUrl && isLoopbackHost()) {
      this.connectWebSocket(this.status.bridgeWsUrl);
    } else {
      this.startRpcPolling();
    }
    if (this.statusPollTimer === null) {
      this.statusPollTimer = window.setInterval(() => {
        if (!this.wsConnected && this.activeViewCount > 0 && (!this.status?.running || this.lastPolledRevision < 0)) {
          void this.refreshStatus();
        }
      }, 2500);
    }
  }

  private connectWebSocket(url: string): void {
    if (this.disposed || this.ws) return;
    try {
      const ws = new WebSocket(url);
      ws.binaryType = "arraybuffer";
      this.ws = ws;

      ws.addEventListener("open", () => {
        if (this.ws !== ws) return;
        this.wsConnected = true;
        this.stopRpcPolling();
        if (this.lastViewport) {
          this.setViewport(this.lastViewport.width, this.lastViewport.height, this.lastViewport.dpr);
        }
      });

      ws.addEventListener("message", (event) => {
        if (this.ws !== ws) return;
        if (typeof event.data === "string") {
          try {
            const parsed = JSON.parse(event.data) as {
              type?: string;
              snapshot?: BrowserStatusSnapshot;
              status?: BrowserStatusSnapshot;
              cursor?: string;
              message?: string;
            };
            if (parsed.type === "error" && parsed.message) {
              this.reportError(parsed.message);
              return;
            }
            if (parsed.type === "cursor" && typeof parsed.cursor === "string") {
              for (const cb of this.cursorListeners) {
                try {
                  cb(parsed.cursor);
                } catch {
                  // Ignore listener errors.
                }
              }
              return;
            }
            const snap = parsed.snapshot ?? parsed.status;
            if ((parsed.type === "state" || parsed.type === "status") && snap) {
              this.applyStatus(snap);
            }
          } catch {
            // Ignore malformed JSON frames.
          }
          return;
        }
        if (event.data instanceof ArrayBuffer) {
          this.handleBinaryFrame(event.data);
        }
      });

      const handleDrop = (): void => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.wsConnected = false;
        if (this.activeViewCount > 0 && !this.disposed) {
          this.startRpcPolling();
          if (this.wsReconnectTimer === null) {
            this.wsReconnectTimer = window.setTimeout(() => {
              this.wsReconnectTimer = null;
              if (this.activeViewCount > 0 && this.status?.bridgeWsUrl && isLoopbackHost()) {
                this.connectWebSocket(this.status.bridgeWsUrl);
              }
            }, 2200);
          }
        }
      };

      ws.addEventListener("close", handleDrop);
      ws.addEventListener("error", handleDrop);
    } catch {
      this.ws = null;
      this.wsConnected = false;
      this.startRpcPolling();
    }
  }

  private handleBinaryFrame(buf: ArrayBuffer): void {
    if (buf.byteLength <= FRAME_HEADER_BYTES) return;
    if (this.decodingFrame) {
      // Keep only the newest pending frame so scrolling/tab switches never lose the final frame!
      this.pendingBinaryBuf = buf;
      return;
    }
    const view = new DataView(buf);
    const seq = view.getUint32(0, false);
    const width = view.getUint32(4, false);
    const height = view.getUint32(8, false);
    if (this.latestFrame && seq < this.latestFrame.seq) return;
    const jpegBlob = new Blob([new Uint8Array(buf, FRAME_HEADER_BYTES)], { type: "image/jpeg" });
    this.decodeBlobFrame(seq, width, height, jpegBlob);
  }

  private decodeBlobFrame(seq: number, width: number, height: number, blob: Blob): void {
    this.decodingFrame = true;
    const generation = this.frameGeneration;
    const done = (bitmap: ImageBitmap | HTMLImageElement | null): void => {
      this.decodingFrame = false;
      if (bitmap && generation === this.frameGeneration && !this.disposed) {
        const prev = this.latestFrame?.bitmap;
        this.latestFrame = { seq, width, height, bitmap };
        this.emitFrame();
        if (prev && "close" in prev && typeof prev.close === "function") {
          try {
            prev.close();
          } catch {
            // Ignore close errors.
          }
        }
      } else if (bitmap && "close" in bitmap) bitmap.close();
      if (this.pendingBinaryBuf && !this.disposed) {
        const nextBuf = this.pendingBinaryBuf;
        this.pendingBinaryBuf = null;
        this.handleBinaryFrame(nextBuf);
      }
    };

    if (typeof createImageBitmap === "function") {
      void createImageBitmap(blob).then(
        (bm) => done(bm),
        () => done(null),
      );
      return;
    }

    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      done(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      done(null);
    };
    img.src = url;
  }

  private resetFrames(): void {
    this.frameGeneration += 1;
    this.pendingBinaryBuf = null;
    const bitmap = this.latestFrame?.bitmap;
    if (bitmap && "close" in bitmap) bitmap.close();
    this.latestFrame = null;
    this.lastPolledSeq = 0;
    this.lastPolledRevision = -1;
  }

  private requestInteractiveFrames(): void {
    if (this.wsConnected) return;
    const now = performance.now();
    if (now >= this.interactiveUntil) {
      this.stopRpcPolling();
      this.startRpcPolling(12);
    }
    this.interactiveUntil = now + 850;
  }

  private startRpcPolling(delay = 0): void {
    if (this.disposed || this.pollTimer !== null || this.pollingFrame || !this.backend || this.wsConnected || !this.activeViewCount) return;
    this.pollTimer = window.setTimeout(() => {
      this.pollTimer = null;
      void this.pollFrame();
    }, delay);
  }

  private async pollFrame(): Promise<void> {
    this.pollingFrame = true;
    const generation = this.frameGeneration;
    const started = performance.now();
    try {
      if (!this.status?.running || this.decodingFrame || document.hidden) return;
      const frame = await this.invoke<{
        revision?: number;
        snapshot?: BrowserStatusSnapshot;
        tabId: string;
        seq: number;
        width: number;
        height: number;
        base64?: string;
      }>("browser.pollFrame", { afterSeq: this.lastPolledSeq, revision: this.lastPolledRevision });
      if (!frame || this.wsConnected || generation !== this.frameGeneration) return;
      if (frame.snapshot && frame.revision !== undefined) {
        this.applyStatus(frame.snapshot);
        this.lastPolledRevision = frame.revision;
      }
      if (!frame.base64 || frame.seq <= this.lastPolledSeq) return;
      if (frame.tabId !== this.status.activeTabId) {
        await this.refreshStatus();
        if (frame.tabId !== this.status.activeTabId || this.wsConnected) return;
      }
      this.lastPolledSeq = frame.seq;
      const bin = atob(frame.base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      this.decodeBlobFrame(frame.seq, frame.width, frame.height, new Blob([bytes], { type: "image/jpeg" }));
    } catch {
      this.lastPolledRevision = -1;
    } finally {
      this.pollingFrame = false;
      const interval = performance.now() < this.interactiveUntil ? 33 : 250;
      this.startRpcPolling(Math.max(8, interval - (performance.now() - started)));
    }
  }

  private stopRpcPolling(): void {
    if (this.pollTimer !== null) {
      window.clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private stopTransport(): void {
    this.stopRpcPolling();
    this.rpcInputs.length = 0;
    this.resetFrames();
    if (this.statusPollTimer !== null) {
      window.clearInterval(this.statusPollTimer);
      this.statusPollTimer = null;
    }
    if (this.wsReconnectTimer !== null) {
      window.clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore close errors.
      }
      this.ws = null;
      this.wsConnected = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.stopTransport();
    this.statusListeners.clear();
    this.frameListeners.clear();
    this.cursorListeners.clear();
  }
}

interface ViewCallbacks {
  readonly mode: "replaced" | "drawer";
  readonly onSwitchToNative?: () => void;
  readonly onCloseDrawer?: () => void;
  readonly onUpdateSettings?: (patch: Partial<RemuStudioSettings>) => void;
}

/**
 * Interactive Agent Browser surface (tabs, nav, canvas, dialogs, file chooser,
 * download shelf, and Cookies / Downloads / MCP slide-over drawers).
 */
class AgentBrowserView {
  readonly el: HTMLDivElement;

  private locale: StudioLocale = "zh-CN";
  private activeDrawer: DrawerKind = null;
  private dismissedDownloads = new Set<string>();
  private toastText = "";
  private toastTimer: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: number | null = null;
  private lastViewportSig = "";
  private viewportWidth = 960;
  private viewportHeight = 680;
  private addressFocused = false;
  private lastRenderedTabsSig = "";
  private lastRenderedModalSig = "";
  private lastRenderedShelfSig = "";
  private lastRenderedBannerSig = "";
  private lastRenderedStandbySig = "";
  private lastRenderedDrawerSig = "";
  private displayedError = "";
  private wasRunning = false;
  private composingText = false;
  private pointerDown = false;
  private pointerDownButton: "left" | "middle" | "right" = "left";
  private lastMouseMoveAt = 0;
  private wheelRaf: number | null = null;
  private pendingWheel: { x: number; y: number; deltaX: number; deltaY: number; modifiers: number } | null = null;
  private mcpInstallFeedback: { text: string; isError: boolean } | null = null;
  private readonly mcpInstalledTargets = new Set<string>();

  // Drawer cached data
  private cookies: BrowserCookieItem[] = [];
  private cookieFilter = "";
  private mcpSnippets: BrowserMcpConfigSnippets | null = null;
  private consoleLogs: BrowserConsoleEntry[] = [];
  private networkLogs: BrowserNetworkEntry[] = [];

  // Core DOM refs
  private readonly tabListEl: HTMLDivElement;
  private readonly profileChipEl: HTMLButtonElement;
  private readonly urlInputEl: HTMLInputElement;
  private readonly cookiesBtnEl: HTMLButtonElement;
  private readonly downloadsBtnEl: HTMLButtonElement;
  private readonly downloadsBadgeEl: HTMLSpanElement;
  private readonly mcpBtnEl: HTMLButtonElement;
  private readonly mcpDotEl: HTMLSpanElement;
  private readonly agentBannerEl: HTMLDivElement;
  private readonly stageEl: HTMLDivElement;
  private readonly canvasEl: HTMLCanvasElement;
  private readonly canvasCtx: CanvasRenderingContext2D | null;
  private readonly imeSinkEl: HTMLTextAreaElement;
  private readonly standbyEl: HTMLDivElement;
  private readonly modalLayerEl: HTMLDivElement;
  private readonly drawerLayerEl: HTMLDivElement;
  private readonly shelfEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;

  private readonly stopStatus: () => void;
  private readonly stopFrame: () => void;
  private readonly stopCursor: () => void;
  private readonly abort = new AbortController();

  constructor(
    private readonly client: AgentBrowserClient,
    private readonly callbacks: ViewCallbacks,
    locale: StudioLocale,
    private readonly page?: SidebarPage,
  ) {
    this.locale = locale;

    this.el = document.createElement("div");
    this.el.className = "remu-browser-shell";
    this.el.setAttribute("data-remu-browser-mode", callbacks.mode);

    // ─── Row 1: Chrome Tab Strip ───
    const tabBar = document.createElement("div");
    tabBar.className = "remu-ab-tabbar";

    this.tabListEl = document.createElement("div");
    this.tabListEl.className = "remu-ab-tabs";
    this.tabListEl.addEventListener(
      "wheel",
      (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          this.tabListEl.scrollLeft += e.deltaY;
          e.preventDefault();
        }
      },
      { passive: false, signal: this.abort.signal },
    );

    const newTabBtn = document.createElement("button");
    newTabBtn.type = "button";
    newTabBtn.className = "remu-ab-icon-btn remu-ab-newtab-btn";
    newTabBtn.title = tr(locale, "browserNewTab");
    newTabBtn.append(createUiIconSvg("plus", 13));
    newTabBtn.addEventListener("click", () => {
      if (this.page) this.page.manual = true;
      this.client.newTab(this.page);
      this.urlInputEl.value = "";
      this.urlInputEl.focus({ preventScroll: true });
    }, {
      signal: this.abort.signal,
    });

    const tabRight = document.createElement("div");
    tabRight.className = "remu-ab-tabbar-right";

    this.profileChipEl = document.createElement("button");
    this.profileChipEl.type = "button";
    this.profileChipEl.className = "remu-ab-profile-chip";
    this.profileChipEl.title = tr(locale, "browserCookiesTitle");
    this.profileChipEl.addEventListener("click", () => this.toggleDrawer("cookies"), {
      signal: this.abort.signal,
    });
    tabRight.append(this.profileChipEl);

    if (callbacks.mode === "replaced" && callbacks.onSwitchToNative) {
      const nativeBtn = document.createElement("button");
      nativeBtn.type = "button";
      nativeBtn.className = "remu-ab-pill-btn";
      nativeBtn.textContent = tr(locale, "browserUseNative");
      nativeBtn.title = tr(locale, "browserUseNativeTitle");
      nativeBtn.addEventListener("click", () => callbacks.onSwitchToNative?.(), {
        signal: this.abort.signal,
      });
      tabRight.append(nativeBtn);
    }

    if (callbacks.mode === "drawer" && callbacks.onCloseDrawer) {
      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "remu-ab-icon-btn";
      closeBtn.title = tr(locale, "floatingClose");
      closeBtn.append(createUiIconSvg("close", 13));
      closeBtn.addEventListener("click", () => callbacks.onCloseDrawer?.(), {
        signal: this.abort.signal,
      });
      tabRight.append(closeBtn);
    }

    tabBar.append(this.tabListEl, newTabBtn, tabRight);

    // ─── Row 2: Navigation + Address Bar + Tools ───
    const navBar = document.createElement("div");
    navBar.className = "remu-ab-toolbar";

    const backBtn = this.makeIconBtn("arrowLeft", tr(locale, "browserBack"), () => this.client.history("back"));
    const fwdBtn = this.makeIconBtn("arrowRight", tr(locale, "browserForward"), () =>
      this.client.history("forward"),
    );
    const reloadBtn = this.makeIconBtn("reload", tr(locale, "browserReload"), () =>
      this.client.history("reload"),
    );

    const urlForm = document.createElement("form");
    urlForm.className = "remu-ab-url-form";
    this.urlInputEl = document.createElement("input");
    this.urlInputEl.type = "text";
    this.urlInputEl.className = "remu-ab-url-input";
    this.urlInputEl.placeholder = tr(locale, "browserAddressPlaceholder");
    this.urlInputEl.spellcheck = false;
    this.urlInputEl.autocomplete = "off";
    this.urlInputEl.addEventListener(
      "focus",
      () => {
        this.addressFocused = true;
        this.urlInputEl.select();
      },
      { signal: this.abort.signal },
    );
    this.urlInputEl.addEventListener(
      "blur",
      () => {
        this.addressFocused = false;
      },
      { signal: this.abort.signal },
    );
    urlForm.addEventListener(
      "submit",
      (e) => {
        e.preventDefault();
        const val = this.urlInputEl.value.trim();
        if (val) {
          if (this.page) this.page.manual = true;
          this.client.navigate(val);
          this.urlInputEl.blur();
          this.imeSinkEl.focus({ preventScroll: true });
        }
      },
      { signal: this.abort.signal },
    );
    const detachAddressKeys = attachImeInputKeys(this.urlInputEl, {
      onCommit: () => urlForm.requestSubmit(),
      stopPropagation: true,
    });
    this.abort.signal.addEventListener("abort", detachAddressKeys, { once: true });
    urlForm.append(this.urlInputEl);

    const tools = document.createElement("div");
    tools.className = "remu-ab-tools";

    this.cookiesBtnEl = this.makeToolBtn("cookie", tr(locale, "browserCookiesTitle"), () =>
      this.toggleDrawer("cookies"),
    );

    this.downloadsBtnEl = this.makeToolBtn("download", tr(locale, "browserDownloadsTitle"), () =>
      this.toggleDrawer("downloads"),
    );
    this.downloadsBadgeEl = document.createElement("span");
    this.downloadsBadgeEl.className = "remu-ab-badge";
    this.downloadsBadgeEl.hidden = true;
    this.downloadsBtnEl.append(this.downloadsBadgeEl);

    this.mcpBtnEl = this.makeToolBtn("bot", tr(locale, "browserMcpTitle"), () =>
      this.toggleDrawer("mcp"),
    );
    this.mcpDotEl = document.createElement("span");
    this.mcpDotEl.className = "remu-ab-live-dot";
    this.mcpBtnEl.append(this.mcpDotEl);

    const popoutBtn = this.makeToolBtn("externalLink", tr(locale, "browserPopoutChromeTitle"), () => {
      void this.client.invoke<BrowserStatusSnapshot>("browser.popoutChrome").then(() => {
        this.flashToast(tr(this.locale, "browserPopoutChrome"));
      });
    });

    tools.append(this.cookiesBtnEl, this.downloadsBtnEl, this.mcpBtnEl, popoutBtn);
    navBar.append(backBtn, fwdBtn, reloadBtn, urlForm, tools);

    // ─── Live Agent Activity Banner ───
    this.agentBannerEl = document.createElement("div");
    this.agentBannerEl.className = "remu-ab-agent-banner";
    this.agentBannerEl.hidden = true;

    // ─── Viewport Stage ───
    this.stageEl = document.createElement("div");
    this.stageEl.className = "remu-ab-stage";

    this.canvasEl = document.createElement("canvas");
    this.canvasEl.className = "remu-ab-canvas";
    this.canvasCtx = this.canvasEl.getContext("2d", { alpha: false, desynchronized: true });

    // Hidden real <textarea> sink so macOS/Windows Chinese IME, Paste (Cmd/Ctrl+V),
    // and keyboard editing work 100% natively in both WKWebView and Chromium!
    this.imeSinkEl = document.createElement("textarea");
    this.imeSinkEl.className = "remu-ab-ime-sink";
    this.imeSinkEl.setAttribute("aria-hidden", "true");
    this.imeSinkEl.setAttribute("autocapitalize", "off");
    this.imeSinkEl.setAttribute("autocomplete", "off");
    this.imeSinkEl.setAttribute("autocorrect", "off");
    this.imeSinkEl.spellcheck = false;
    this.imeSinkEl.tabIndex = 0;

    this.standbyEl = document.createElement("div");
    this.standbyEl.className = "remu-ab-standby";

    this.modalLayerEl = document.createElement("div");
    this.modalLayerEl.className = "remu-ab-modal-layer";
    this.modalLayerEl.hidden = true;

    this.drawerLayerEl = document.createElement("div");
    this.drawerLayerEl.className = "remu-ab-drawer-layer";
    this.drawerLayerEl.hidden = true;

    this.toastEl = document.createElement("div");
    this.toastEl.className = "remu-ab-toast";
    this.toastEl.hidden = true;

    this.stageEl.append(
      this.canvasEl,
      this.imeSinkEl,
      this.agentBannerEl,
      this.standbyEl,
      this.modalLayerEl,
      this.drawerLayerEl,
      this.toastEl,
    );

    // ─── Bottom Download Shelf ───
    this.shelfEl = document.createElement("div");
    this.shelfEl.className = "remu-ab-shelf";
    this.shelfEl.hidden = true;

    this.el.append(tabBar, navBar, this.stageEl, this.shelfEl);

    this.bindCanvasEvents();
    this.observeResize();

    this.stopStatus = this.client.onStatus(() => this.renderStatus());
    this.stopFrame = this.client.onFrame(() => this.paintLatestFrame());
    this.stopCursor = this.client.onCursor((cursor) => {
      this.canvasEl.style.cursor = cursor || "default";
    });
    this.client.retainView();

    this.renderStatus();
    this.paintLatestFrame();

    // Auto-start persistent Chrome when mounted inside a sidebar browser or quick drawer!
    window.requestAnimationFrame(() => this.syncViewportSize());
    this.client.showPage(this.page);
  }

  setLocale(locale: StudioLocale): void {
    if (this.locale === locale) return;
    this.locale = locale;
    this.lastRenderedTabsSig = "";
    this.lastRenderedStandbySig = "";
    this.lastRenderedModalSig = "";
    this.lastRenderedShelfSig = "";
    this.lastRenderedDrawerSig = "";
    this.renderStatus();
  }

  private makeIconBtn(icon: Parameters<typeof createUiIconSvg>[0], title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-ab-icon-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.append(createUiIconSvg(icon, 14));
    btn.addEventListener("click", onClick, { signal: this.abort.signal });
    return btn;
  }

  private makeToolBtn(icon: Parameters<typeof createUiIconSvg>[0], title: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-ab-tool-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.append(createUiIconSvg(icon, 14));
    btn.addEventListener("click", onClick, { signal: this.abort.signal });
    return btn;
  }

  private flashToast(msg: string): void {
    this.toastText = msg;
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastText = "";
      this.toastEl.hidden = true;
      this.toastTimer = null;
    }, 2400);
  }

  private mapCanvasCoords(e: MouseEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvasEl.getBoundingClientRect();
    const frame = this.client.latestFrame;
    const logicalW = frame?.width || this.viewportWidth || Math.max(360, Math.round(rect.width || 960));
    const logicalH = frame?.height || this.viewportHeight || Math.max(280, Math.round(rect.height || 680));
    if (rect.width <= 0 || rect.height <= 0) {
      return { x: 0, y: 0 };
    }
    // Account for exact rendered bitmap bounds inside <canvas> (in case object-fit: contain
    // momentarily letterboxes during a live container drag-resize).
    const frameAspect = logicalW / logicalH;
    const boxAspect = rect.width / rect.height;
    let renderW = rect.width;
    let renderH = rect.height;
    let offX = 0;
    let offY = 0;
    if (Math.abs(frameAspect - boxAspect) > 0.004) {
      if (boxAspect > frameAspect) {
        renderH = rect.height;
        renderW = rect.height * frameAspect;
        offX = (rect.width - renderW) / 2;
      } else {
        renderW = rect.width;
        renderH = rect.width / frameAspect;
        offY = (rect.height - renderH) / 2;
      }
    }
    const normX = (e.clientX - rect.left - offX) / renderW;
    const normY = (e.clientY - rect.top - offY) / renderH;
    return {
      x: Math.max(0, Math.min(logicalW - 1, Math.round(normX * logicalW))),
      y: Math.max(0, Math.min(logicalH - 1, Math.round(normY * logicalH))),
    };
  }

  private bindCanvasEvents(): void {
    const sig = this.abort.signal;

    this.canvasEl.addEventListener(
      "mousedown",
      (e) => {
        if (!this.client.status?.running) return;
        e.preventDefault();
        e.stopPropagation();
        if (this.page) this.page.manual = true;
        if (this.addressFocused) this.urlInputEl.blur();
        this.imeSinkEl.focus({ preventScroll: true });
        this.pointerDown = true;
        this.pointerDownButton = mouseButtonFromNumber(e.button);
        const { x, y } = this.mapCanvasCoords(e);
        const modifiers = modifiersFromEvent(e);
        // Move cursor to exact target before pressing so Chrome updates hover & input focus reliably!
        this.client.sendInput({
          kind: "mouse",
          action: "move",
          x,
          y,
          button: "none",
          clickCount: 0,
          modifiers,
        });
        this.client.sendInput({
          kind: "mouse",
          action: "down",
          x,
          y,
          button: this.pointerDownButton,
          clickCount: Math.max(1, e.detail || 1),
          modifiers,
        });
      },
      { signal: sig },
    );

    window.addEventListener(
      "mouseup",
      (e) => {
        if (!this.pointerDown || !this.client.status?.running) {
          this.pointerDown = false;
          return;
        }
        this.pointerDown = false;
        const { x, y } = this.mapCanvasCoords(e);
        this.client.sendInput({
          kind: "mouse",
          action: "up",
          x,
          y,
          button: this.pointerDownButton,
          clickCount: Math.max(1, e.detail || 1),
          modifiers: modifiersFromEvent(e),
        });
      },
      { signal: sig },
    );

    this.canvasEl.addEventListener(
      "mousemove",
      (e) => {
        if (!this.client.status?.running) return;
        const now = performance.now();
        const interval = this.pointerDown ? 24 : 70;
        if (now - this.lastMouseMoveAt < interval) return;
        this.lastMouseMoveAt = now;
        const { x, y } = this.mapCanvasCoords(e);
        this.client.sendInput({
          kind: "mouse",
          action: "move",
          x,
          y,
          button: this.pointerDown ? this.pointerDownButton : "none",
          clickCount: 0,
          modifiers: modifiersFromEvent(e),
        });
      },
      { signal: sig },
    );

    this.canvasEl.addEventListener(
      "contextmenu",
      (e) => {
        e.preventDefault();
      },
      { signal: sig },
    );

    // Coalesce high-frequency trackpad wheel events into 1 smooth dispatch per animation frame.
    this.canvasEl.addEventListener(
      "wheel",
      (e) => {
        if (!this.client.status?.running) return;
        e.preventDefault();
        const { x, y } = this.mapCanvasCoords(e);
        const mod = modifiersFromEvent(e);
        if (this.pendingWheel) {
          this.pendingWheel.x = x;
          this.pendingWheel.y = y;
          this.pendingWheel.deltaX += e.deltaX;
          this.pendingWheel.deltaY += e.deltaY;
          this.pendingWheel.modifiers = mod;
        } else {
          this.pendingWheel = { x, y, deltaX: e.deltaX, deltaY: e.deltaY, modifiers: mod };
        }
        if (this.wheelRaf === null) {
          this.wheelRaf = window.requestAnimationFrame(() => {
            this.wheelRaf = null;
            const w = this.pendingWheel;
            this.pendingWheel = null;
            if (w && this.client.status?.running) {
              this.client.sendInput({
                kind: "wheel",
                x: w.x,
                y: w.y,
                deltaX: Math.round(w.deltaX),
                deltaY: Math.round(w.deltaY),
                modifiers: w.modifiers,
              });
            }
          });
        }
      },
      { passive: false, signal: sig },
    );

    // Bind keyboard, Chinese/Japanese IME, and clipboard paste to real <textarea> sink!
    this.imeSinkEl.addEventListener(
      "compositionstart",
      () => {
        this.composingText = true;
      },
      { signal: sig },
    );

    this.imeSinkEl.addEventListener(
      "compositionend",
      (e) => {
        this.composingText = false;
        const text = e.data || this.imeSinkEl.value;
        this.imeSinkEl.value = "";
        if (text && this.client.status?.running) {
          this.client.sendInput({ kind: "text", text });
        }
      },
      { signal: sig },
    );

    this.imeSinkEl.addEventListener(
      "keydown",
      (e) => {
        if (!this.client.status?.running) return;
        // Never intercept IME candidate selection keys (Enter/Space/Arrow during Pinyin composition).
        if (this.composingText || e.isComposing || e.key === "Process" || e.keyCode === 229) {
          e.stopPropagation();
          return;
        }
        // Let native paste event fire cleanly on Cmd/Ctrl+V so host clipboard flows directly into Chrome!
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "v") {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        const printable = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
        this.client.sendInput({
          kind: "key",
          action: "down",
          key: e.key,
          code: e.code,
          keyCode: e.keyCode,
          text: printable ? e.key : undefined,
          modifiers: modifiersFromEvent(e),
        });
      },
      { signal: sig },
    );

    this.imeSinkEl.addEventListener(
      "keyup",
      (e) => {
        if (!this.client.status?.running) return;
        if (this.composingText || e.isComposing || e.key === "Process" || e.keyCode === 229) {
          e.stopPropagation();
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        this.client.sendInput({
          kind: "key",
          action: "up",
          key: e.key,
          code: e.code,
          keyCode: e.keyCode,
          modifiers: modifiersFromEvent(e),
        });
      },
      { signal: sig },
    );

    // Fallback for OS Emoji picker / dictation / touch keyboards that bypass keydown.
    this.imeSinkEl.addEventListener(
      "input",
      () => {
        if (this.composingText) return;
        const val = this.imeSinkEl.value;
        this.imeSinkEl.value = "";
        if (val && this.client.status?.running) {
          this.client.sendInput({ kind: "text", text: val });
        }
      },
      { signal: sig },
    );

    this.imeSinkEl.addEventListener(
      "paste",
      (e) => {
        if (!this.client.status?.running) return;
        const text = e.clipboardData?.getData("text/plain");
        e.preventDefault();
        e.stopPropagation();
        this.imeSinkEl.value = "";
        if (text) {
          this.client.sendInput({ kind: "text", text });
        }
      },
      { signal: sig },
    );
  }

  private observeResize(): void {
    if (typeof ResizeObserver !== "function") return;
    this.resizeObserver = new ResizeObserver((entries) => {
      if (entries.some((entry) => entry.target === this.tabListEl)) this.revealActiveTab();
      if (!entries.some((entry) => entry.target === this.stageEl)) return;
      if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => {
        this.resizeTimer = null;
        this.syncViewportSize(false);
      }, 110);
    });
    this.resizeObserver.observe(this.stageEl);
    this.resizeObserver.observe(this.tabListEl);
  }

  private syncViewportSize(force = false): void {
    const rect = this.stageEl.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 120) return;
    const width = Math.max(320, Math.min(1920, Math.round(rect.width)));
    const height = Math.max(240, Math.min(1440, Math.round(rect.height)));
    const dpr = Math.min(1.5, Math.max(1, window.devicePixelRatio || 1));
    this.viewportWidth = width;
    this.viewportHeight = height;
    const sig = `${width}x${height}@${dpr}`;
    if (!force && sig === this.lastViewportSig && this.client.status?.running) return;
    if (this.client.status?.running) {
      this.lastViewportSig = sig;
    }
    this.client.setViewport(width, height, dpr);
  }

  private paintLatestFrame(): void {
    const frame = this.client.latestFrame;
    if (!frame) return;
    const ctx = this.canvasCtx ?? this.canvasEl.getContext("2d", { alpha: false });
    if (!ctx) return;
    const bmp = frame.bitmap;
    const w = "width" in bmp ? bmp.width : frame.width;
    const h = "height" in bmp ? bmp.height : frame.height;
    if (w <= 0 || h <= 0) return;
    if (this.canvasEl.width !== w || this.canvasEl.height !== h) {
      this.canvasEl.width = w;
      this.canvasEl.height = h;
    }
    ctx.drawImage(bmp, 0, 0, w, h);
  }

  private toggleDrawer(kind: Exclude<DrawerKind, null>): void {
    this.activeDrawer = this.activeDrawer === kind ? null : kind;
    this.lastRenderedDrawerSig = "";
    this.renderDrawer();
    if (this.activeDrawer === "cookies") {
      void this.loadCookies();
    } else if (this.activeDrawer === "mcp") {
      void this.loadMcpAndLogs();
    }
  }

  private async loadCookies(): Promise<void> {
    const res = await this.client
      .invoke<BrowserCookieItem[]>("browser.getCookies", {
        domain: this.cookieFilter.trim() || undefined,
      })
      .catch(() => null);
    if (Array.isArray(res)) {
      this.cookies = res;
      this.lastRenderedDrawerSig = "";
      this.renderDrawer();
    }
  }

  private async loadMcpAndLogs(): Promise<void> {
    const [mcp, logs] = await Promise.all([
      this.client.invoke<BrowserMcpConfigSnippets>("browser.mcpConfigs").catch(() => null),
      this.client
        .invoke<{ console?: BrowserConsoleEntry[]; network?: BrowserNetworkEntry[] }>("browser.logs")
        .catch(() => null),
    ]);
    if (mcp) this.mcpSnippets = mcp;
    if (logs) {
      this.consoleLogs = logs.console ?? [];
      this.networkLogs = logs.network ?? [];
    }
    this.lastRenderedDrawerSig = "";
    this.renderDrawer();
  }

  private renderStatus(): void {
    const st = this.client.status;
    const activeTab = st?.tabs.find((t) => t.id === st.activeTabId);

    // Ensure viewport syncs immediately whenever Chrome transitions from stopped -> running!
    const isNowRunning = Boolean(st?.running);
    if (isNowRunning && !this.wasRunning) {
      this.wasRunning = true;
      this.syncViewportSize(true);
    } else if (!isNowRunning) {
      this.wasRunning = false;
    }

    // Profile chip
    const profile = st?.activeProfile || "default";
    if (this.profileChipEl.textContent !== profile) this.profileChipEl.textContent = profile;
    if (isNowRunning && this.client.lastError && this.client.lastError !== this.displayedError) {
      this.flashToast(this.client.lastError);
    }
    this.displayedError = this.client.lastError;

    // Address bar (do not stomp user typing)
    if (!this.addressFocused && activeTab) {
      const displayUrl = activeTab.url === "about:blank" ? "" : activeTab.url;
      if (this.urlInputEl.value !== displayUrl) {
        this.urlInputEl.value = displayUrl;
      }
    }

    // Tool button active states & badges
    this.cookiesBtnEl.classList.toggle("is-active", this.activeDrawer === "cookies");
    this.downloadsBtnEl.classList.toggle("is-active", this.activeDrawer === "downloads");
    this.mcpBtnEl.classList.toggle("is-active", this.activeDrawer === "mcp");
    this.mcpDotEl.classList.toggle("is-live", Boolean(st?.running));

    const activeDownloads = (st?.downloads ?? []).filter(
      (d) => d.state === "in_progress" || d.state === "pending_confirm",
    );
    if (activeDownloads.length > 0) {
      this.downloadsBadgeEl.textContent = String(activeDownloads.length);
      this.downloadsBadgeEl.hidden = false;
    } else {
      this.downloadsBadgeEl.hidden = true;
    }

    this.renderTabs(st?.tabs ?? [], st?.activeTabId ?? null, st?.agentActivity?.tabId ?? null, Boolean(st?.agentActivity?.active));
    this.renderAgentBanner(st);
    this.renderStandby(st);
    this.renderModal(st);
    this.renderShelf(st);
    if (this.activeDrawer) {
      this.renderDrawer();
    }
  }

  private renderTabs(
    tabs: readonly BrowserTabInfo[],
    activeTabId: string | null,
    agentTabId: string | null,
    agentActive: boolean,
  ): void {
    const sig = JSON.stringify([tabs, activeTabId, agentTabId, agentActive]);
    if (sig === this.lastRenderedTabsSig) return;
    this.lastRenderedTabsSig = sig;

    this.tabListEl.replaceChildren();
    for (const tab of tabs) {
      const item = document.createElement("div");
      item.className = `remu-ab-tab${tab.id === activeTabId ? " is-active" : ""}${
        agentActive && tab.id === agentTabId ? " is-agent-active" : ""
      }`;
      item.title = tab.url || tab.title;
      item.addEventListener("click", () => {
        if (this.page) this.page.manual = true;
        this.client.activateTab(tab.id, this.page);
        this.imeSinkEl.focus({ preventScroll: true });
      });

      const icon = document.createElement("span");
      icon.className = "remu-ab-tab-icon";
      icon.append(
        createUiIconSvg(agentActive && tab.id === agentTabId ? "bot" : "globe", 12),
      );

      const label = document.createElement("span");
      label.className = "remu-ab-tab-title";
      label.textContent = tab.url === "about:blank" ? tr(this.locale, "browserNewTab") : tab.title || tab.url;

      item.append(icon, label);

      if (tab.isPopup) {
        const popBadge = document.createElement("span");
        popBadge.className = "remu-ab-tab-popup";
        popBadge.textContent = tr(this.locale, "browserPopup");
        item.append(popBadge);
      }

      if (tabs.length > 1) {
        const closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "remu-ab-tab-close";
        closeBtn.title = tr(this.locale, "browserCloseTab");
        closeBtn.append(createUiIconSvg("close", 10));
        closeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.client.closeTab(tab.id, this.page);
        });
        item.append(closeBtn);
      }

      this.tabListEl.append(item);
    }
    this.revealActiveTab();
  }

  private revealActiveTab(): void {
    const selected = this.tabListEl.querySelector<HTMLElement>(".is-active");
    if (selected && this.tabListEl.scrollWidth > this.tabListEl.clientWidth) {
      selected.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  private renderAgentBanner(st: BrowserStatusSnapshot | null): void {
    const act = st?.agentActivity;
    const sig = act?.active ? `${act.action ?? ""}:${act.source ?? ""}` : "";
    if (sig === this.lastRenderedBannerSig) return;
    this.lastRenderedBannerSig = sig;

    if (!act?.active) {
      this.agentBannerEl.hidden = true;
      return;
    }
    this.agentBannerEl.hidden = false;
    this.agentBannerEl.replaceChildren();
    const pulse = document.createElement("span");
    pulse.className = "remu-ab-agent-pulse";
    const text = document.createElement("span");
    const desc = act.action || act.source || "MCP";
    text.textContent = tr(this.locale, "browserAgentWorking", { action: desc });
    this.agentBannerEl.append(pulse, text);
  }

  private renderStandby(st: BrowserStatusSnapshot | null): void {
    const show = !st?.running;
    const sig = `${show}:${this.client.starting}:${this.client.lastError}:${this.locale}:${st?.cdpUrl ?? ""}`;
    if (sig === this.lastRenderedStandbySig) return;
    this.lastRenderedStandbySig = sig;

    this.standbyEl.hidden = !show;
    if (!show) return;

    this.standbyEl.replaceChildren();
    const card = document.createElement("div");
    card.className = "remu-ab-standby-card";

    const iconWrap = document.createElement("div");
    iconWrap.className = "remu-ab-standby-icon";
    iconWrap.append(createUiIconSvg("globe", 28));

    const title = document.createElement("h3");
    title.textContent = tr(this.locale, "browserTitle");

    const desc = document.createElement("p");
    desc.textContent = this.client.starting
      ? tr(this.locale, "browserStarting")
      : tr(this.locale, "browserNotRunningHint");

    card.append(iconWrap, title, desc);

    if (this.client.lastError) {
      const err = document.createElement("div");
      err.className = "remu-ab-error-box";
      err.textContent = this.client.lastError;
      card.append(err);
    }

    const startBtn = document.createElement("button");
    startBtn.type = "button";
    startBtn.className = "remu-ab-primary-btn";
    startBtn.disabled = this.client.starting;
    startBtn.textContent = this.client.starting
      ? tr(this.locale, "browserStarting")
      : tr(this.locale, "browserStartBtn");
    startBtn.addEventListener("click", () => {
      this.client.showPage(this.page);
    });
    card.append(startBtn);

    this.standbyEl.append(card);
  }

  private renderModal(st: BrowserStatusSnapshot | null): void {
    const dialog = st?.pendingDialog ?? null;
    const chooser = st?.pendingFileChooser ?? null;
    const sig = JSON.stringify([dialog, chooser, this.locale]);
    if (sig === this.lastRenderedModalSig) return;
    this.lastRenderedModalSig = sig;

    if (!dialog && !chooser) {
      this.modalLayerEl.hidden = true;
      this.modalLayerEl.replaceChildren();
      return;
    }

    this.modalLayerEl.hidden = false;
    this.modalLayerEl.replaceChildren();

    if (dialog) {
      const box = document.createElement("div");
      box.className = "remu-ab-modal";

      const badge = document.createElement("div");
      badge.className = "remu-ab-modal-title";
      const key =
        dialog.type === "alert"
          ? "browserDialogAlert"
          : dialog.type === "confirm"
            ? "browserDialogConfirm"
            : dialog.type === "prompt"
              ? "browserDialogPrompt"
              : "browserDialogBeforeunload";
      badge.textContent = tr(this.locale, key);

      const msg = document.createElement("div");
      msg.className = "remu-ab-modal-body";
      msg.textContent = dialog.message || dialog.url;

      box.append(badge, msg);

      let promptInput: HTMLInputElement | null = null;
      if (dialog.type === "prompt") {
        promptInput = document.createElement("input");
        promptInput.type = "text";
        promptInput.className = "remu-ab-input";
        promptInput.value = dialog.defaultPrompt ?? "";
        box.append(promptInput);
      }

      const footer = document.createElement("div");
      footer.className = "remu-ab-modal-actions";

      if (dialog.type !== "alert") {
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "remu-ab-btn";
        cancelBtn.textContent = tr(this.locale, "browserDialogCancel");
        cancelBtn.addEventListener("click", () => {
          void this.client.invoke("browser.handleDialog", { tabId: dialog.tabId, accept: false });
        });
        footer.append(cancelBtn);
      }

      const okBtn = document.createElement("button");
      okBtn.type = "button";
      okBtn.className = "remu-ab-primary-btn";
      okBtn.textContent = tr(this.locale, "browserDialogOk");
      okBtn.addEventListener("click", () => {
        void this.client.invoke("browser.handleDialog", {
          tabId: dialog.tabId,
          accept: true,
          promptText: promptInput?.value,
        });
      });
      footer.append(okBtn);
      box.append(footer);
      this.modalLayerEl.append(box);
      if (promptInput) promptInput.focus();
      return;
    }

    if (chooser) {
      const box = document.createElement("div");
      box.className = "remu-ab-modal";

      const title = document.createElement("div");
      title.className = "remu-ab-modal-title";
      title.textContent =
        chooser.mode === "selectMultiple"
          ? `${tr(this.locale, "browserFileChooserTitle")} · ${tr(this.locale, "browserFileChooserMultiple")}`
          : tr(this.locale, "browserFileChooserTitle");

      const pickBtn = document.createElement("button");
      pickBtn.type = "button";
      pickBtn.className = "remu-ab-primary-btn";
      pickBtn.textContent = tr(this.locale, "browserFileChooserPickBtn");
      pickBtn.addEventListener("click", () => {
        pickBtn.disabled = true;
        void this.client
          .invoke("browser.pickLocalFiles", {
            multiple: chooser.mode === "selectMultiple",
            applyToTab: true,
          })
          .finally(() => {
            pickBtn.disabled = false;
          });
      });

      const pathInput = document.createElement("input");
      pathInput.type = "text";
      pathInput.className = "remu-ab-input";
      pathInput.placeholder = tr(this.locale, "browserFileChooserPathPlaceholder");

      const footer = document.createElement("div");
      footer.className = "remu-ab-modal-actions";

      const cancelBtn = document.createElement("button");
      cancelBtn.type = "button";
      cancelBtn.className = "remu-ab-btn";
      cancelBtn.textContent = tr(this.locale, "browserDialogCancel");
      cancelBtn.addEventListener("click", () => {
        void this.client.invoke("browser.chooseFiles", { files: [] });
      });

      const attachBtn = document.createElement("button");
      attachBtn.type = "button";
      attachBtn.className = "remu-ab-btn";
      attachBtn.textContent = tr(this.locale, "browserFileChooserConfirm");
      attachBtn.addEventListener("click", () => {
        const files = pathInput.value
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        void this.client.invoke("browser.chooseFiles", { files });
      });

      footer.append(cancelBtn, attachBtn);
      box.append(title, pickBtn, pathInput, footer);
      this.modalLayerEl.append(box);
    }
  }

  private renderShelf(st: BrowserStatusSnapshot | null): void {
    const visible = (st?.downloads ?? []).filter(
      (d) =>
        !this.dismissedDownloads.has(d.guid) &&
        (d.state === "pending_confirm" ||
          d.state === "in_progress" ||
          (d.state === "completed" && Date.now() - (d.finishedAt ?? d.startedAt) < 15 * 60_000)),
    );
    const topItems = visible.slice(0, 3);
    const sig = JSON.stringify([topItems, this.locale]);
    if (sig === this.lastRenderedShelfSig) return;
    this.lastRenderedShelfSig = sig;

    if (topItems.length === 0) {
      this.shelfEl.hidden = true;
      this.shelfEl.replaceChildren();
      return;
    }

    this.shelfEl.hidden = false;
    this.shelfEl.replaceChildren();

    for (const item of topItems) {
      const card = document.createElement("div");
      card.className = `remu-ab-dl-chip is-${item.state}`;

      if (item.state === "pending_confirm") {
        const header = document.createElement("div");
        header.className = "remu-ab-dl-confirm-row";
        const lbl = document.createElement("strong");
        lbl.textContent = tr(this.locale, "browserDownloadConfirmPrompt");
        const dirNote = document.createElement("span");
        dirNote.className = "remu-ab-muted";
        dirNote.textContent = tr(this.locale, "browserDownloadSaveTo", {
          dir: st?.downloadDir ?? "~/Downloads",
        });
        header.append(lbl, dirNote);

        const controls = document.createElement("div");
        controls.className = "remu-ab-dl-confirm-controls";
        const nameInput = document.createElement("input");
        nameInput.type = "text";
        nameInput.className = "remu-ab-input remu-ab-input-sm";
        nameInput.value = item.suggestedFilename;

        const okBtn = document.createElement("button");
        okBtn.type = "button";
        okBtn.className = "remu-ab-primary-btn remu-ab-btn-sm";
        okBtn.textContent = tr(this.locale, "browserDownloadConfirmBtn");
        okBtn.addEventListener("click", () => {
          void this.client.invoke("browser.confirmDownload", {
            guid: item.guid,
            filename: nameInput.value.trim() || item.suggestedFilename,
          });
        });

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "remu-ab-btn remu-ab-btn-sm";
        cancelBtn.textContent = tr(this.locale, "browserDownloadCancelBtn");
        cancelBtn.addEventListener("click", () => {
          void this.client.invoke("browser.cancelDownload", { guid: item.guid });
        });

        controls.append(nameInput, okBtn, cancelBtn);
        card.append(header, controls);
      } else {
        const info = document.createElement("div");
        info.className = "remu-ab-dl-info";
        const name = document.createElement("span");
        name.className = "remu-ab-dl-name";
        name.textContent = item.suggestedFilename;
        name.title = item.savedPath || item.url;

        const meta = document.createElement("span");
        meta.className = "remu-ab-dl-meta";
        if (item.state === "in_progress") {
          const pct =
            item.totalBytes > 0
              ? ` (${Math.min(100, Math.round((item.receivedBytes / item.totalBytes) * 100))}%)`
              : "";
          meta.textContent = `${formatBytes(item.receivedBytes)}${pct}`;
        } else {
          meta.textContent = item.totalBytes > 0 ? formatBytes(item.totalBytes) : "OK";
        }
        info.append(name, meta);

        const actions = document.createElement("div");
        actions.className = "remu-ab-dl-actions";
        if (item.state === "in_progress") {
          const cancelBtn = document.createElement("button");
          cancelBtn.type = "button";
          cancelBtn.className = "remu-ab-btn remu-ab-btn-xs";
          cancelBtn.textContent = tr(this.locale, "browserDownloadCancelBtn");
          cancelBtn.addEventListener("click", () => {
            void this.client.invoke("browser.cancelDownload", { guid: item.guid });
          });
          actions.append(cancelBtn);
        } else if (item.state === "completed" && item.savedPath) {
          actions.append(
            this.makeTinyDlBtn(tr(this.locale, "browserDownloadReveal"), () => {
              void this.client.invoke("browser.revealDownload", { guid: item.guid });
            }),
            this.makeTinyDlBtn(tr(this.locale, "browserDownloadOpen"), () => {
              void this.client.invoke("browser.openDownload", { guid: item.guid });
            }),
            this.makeTinyDlBtn(tr(this.locale, "browserDownloadSendToChat"), () => {
              insertPathIntoActiveComposer(document, item.savedPath!);
              this.flashToast(tr(this.locale, "browserDownloadSentToast"));
            }),
          );
        }

        const dismissBtn = document.createElement("button");
        dismissBtn.type = "button";
        dismissBtn.className = "remu-ab-icon-btn";
        dismissBtn.append(createUiIconSvg("close", 11));
        dismissBtn.addEventListener("click", () => {
          this.dismissedDownloads.add(item.guid);
          this.lastRenderedShelfSig = "";
          this.renderShelf(this.client.status);
        });
        actions.append(dismissBtn);

        card.append(info, actions);
      }

      this.shelfEl.append(card);
    }
  }

  private makeTinyDlBtn(label: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-ab-btn remu-ab-btn-xs";
    btn.textContent = label;
    btn.addEventListener("click", onClick);
    return btn;
  }

  private renderDrawer(): void {
    const st = this.client.status;
    if (!this.activeDrawer) {
      this.drawerLayerEl.hidden = true;
      this.drawerLayerEl.replaceChildren();
      this.lastRenderedDrawerSig = "";
      return;
    }

    const sig = JSON.stringify([
      this.activeDrawer,
      this.locale,
      st?.activeProfile,
      st?.profiles,
      st?.downloadDir,
      st?.confirmDownloads,
      st?.downloads,
      st?.running,
      this.cookies.length,
      this.cookieFilter,
      this.mcpSnippets?.cdpUrl,
      this.mcpInstallFeedback?.text,
      this.mcpInstalledTargets.size,
      this.consoleLogs.length,
      this.networkLogs.length,
    ]);
    if (sig === this.lastRenderedDrawerSig) return;
    this.lastRenderedDrawerSig = sig;

    this.drawerLayerEl.hidden = false;
    this.drawerLayerEl.replaceChildren();

    const drawer = document.createElement("div");
    drawer.className = "remu-ab-drawer";

    const header = document.createElement("div");
    header.className = "remu-ab-drawer-header";
    const title = document.createElement("strong");
    title.textContent =
      this.activeDrawer === "cookies"
        ? tr(this.locale, "browserCookiesBtn")
        : this.activeDrawer === "downloads"
          ? tr(this.locale, "browserDownloadsBtn")
          : tr(this.locale, "browserMcpBtn");
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-ab-icon-btn";
    closeBtn.append(createUiIconSvg("close", 13));
    closeBtn.addEventListener("click", () => {
      this.activeDrawer = null;
      this.renderDrawer();
    });
    header.append(title, closeBtn);

    const body = document.createElement("div");
    body.className = "remu-ab-drawer-body";

    if (this.activeDrawer === "cookies") {
      this.buildCookiesDrawerBody(body, st);
    } else if (this.activeDrawer === "downloads") {
      this.buildDownloadsDrawerBody(body, st);
    } else if (this.activeDrawer === "mcp") {
      this.buildMcpDrawerBody(body, st);
    }

    drawer.append(header, body);
    this.drawerLayerEl.append(drawer);
  }

  private buildCookiesDrawerBody(body: HTMLDivElement, st: BrowserStatusSnapshot | null): void {
    // 1. Shared Profile switcher
    const profSec = document.createElement("div");
    profSec.className = "remu-ab-section";
    const profLabel = document.createElement("div");
    profLabel.className = "remu-ab-label";
    profLabel.textContent = tr(this.locale, "browserProfileLabel");

    const profRow = document.createElement("div");
    profRow.className = "remu-ab-row";
    const profSelect = document.createElement("select");
    profSelect.className = "remu-ab-select";
    for (const p of st?.profiles ?? [
      { id: st?.activeProfile ?? "default", name: st?.activeProfile ?? "default", dir: "", active: true },
    ]) {
      const opt = document.createElement("option");
      opt.value = p.id;
      opt.textContent = p.active ? `${p.name || p.id} ★` : p.name || p.id;
      opt.selected = p.id === (st?.activeProfile ?? "default");
      profSelect.append(opt);
    }
    profSelect.addEventListener("change", () => {
      const nextProfile = profSelect.value;
      this.callbacks.onUpdateSettings?.({ browserProfile: nextProfile });
      void this.client.invoke("browser.switchProfile", { profileId: nextProfile }).then(() => {
        void this.loadCookies();
      });
    });

    const newProfInput = document.createElement("input");
    newProfInput.type = "text";
    newProfInput.className = "remu-ab-input remu-ab-input-sm";
    newProfInput.placeholder = tr(this.locale, "browserProfileNewPlaceholder");

    const createProfBtn = document.createElement("button");
    createProfBtn.type = "button";
    createProfBtn.className = "remu-ab-btn remu-ab-btn-sm";
    createProfBtn.textContent = tr(this.locale, "browserProfileCreateBtn");
    createProfBtn.addEventListener("click", () => {
      const name = newProfInput.value.trim();
      if (!name) return;
      this.callbacks.onUpdateSettings?.({ browserProfile: name });
      void this.client.invoke("browser.switchProfile", { profileId: name }).then(() => {
        newProfInput.value = "";
        void this.loadCookies();
      });
    });

    profRow.append(profSelect);
    const newProfRow = document.createElement("div");
    newProfRow.className = "remu-ab-row";
    newProfRow.append(newProfInput, createProfBtn);
    profSec.append(profLabel, profRow, newProfRow);

    // 2. Filter & Import/Export controls
    const filterSec = document.createElement("div");
    filterSec.className = "remu-ab-section";
    const filterRow = document.createElement("div");
    filterRow.className = "remu-ab-row";

    const filterInput = document.createElement("input");
    filterInput.type = "text";
    filterInput.className = "remu-ab-input remu-ab-input-sm";
    filterInput.placeholder = tr(this.locale, "browserCookieFilterPlaceholder");
    filterInput.value = this.cookieFilter;
    filterInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        this.cookieFilter = filterInput.value;
        void this.loadCookies();
      }
    });

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "remu-ab-btn remu-ab-btn-sm";
    refreshBtn.append(createUiIconSvg("reload", 12));
    refreshBtn.addEventListener("click", () => {
      this.cookieFilter = filterInput.value;
      void this.loadCookies();
    });

    filterRow.append(filterInput, refreshBtn);

    const ioRow = document.createElement("div");
    ioRow.className = "remu-ab-row remu-ab-row-wrap";

    const countPill = document.createElement("span");
    countPill.className = "remu-ab-muted";
    countPill.textContent = tr(this.locale, "browserCookieCount", { count: this.cookies.length });

    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "remu-ab-btn remu-ab-btn-xs";
    exportBtn.textContent = tr(this.locale, "browserCookieExportBtn");
    exportBtn.addEventListener("click", () => {
      void this.client
        .invoke<{ state?: unknown }>("browser.exportStorageState")
        .then((res) => {
          const payload = res && typeof res === "object" && "state" in res ? res.state : res;
          if (!payload) return;
          const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `remu-browser-${st?.activeProfile ?? "default"}-storageState.json`;
          a.click();
          URL.revokeObjectURL(url);
        });
    });

    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.className = "remu-ab-btn remu-ab-btn-xs";
    importBtn.textContent = tr(this.locale, "browserCookieImportBtn");
    importBtn.addEventListener("click", () => {
      const inp = document.createElement("input");
      inp.type = "file";
      inp.accept = "application/json,.json";
      inp.addEventListener("change", async () => {
        const file = inp.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          const res = await this.client.invoke<{ imported?: number }>(
            "browser.importStorageState",
            parsed,
          );
          this.flashToast(
            tr(this.locale, "browserCookieImported", { count: res?.imported ?? 0 }),
          );
          void this.loadCookies();
        } catch (err) {
          this.flashToast(String(err));
        }
      });
      inp.click();
    });

    const clearDomainBtn = document.createElement("button");
    clearDomainBtn.type = "button";
    clearDomainBtn.className = "remu-ab-btn remu-ab-btn-xs remu-ab-btn-danger";
    clearDomainBtn.textContent = this.cookieFilter.trim()
      ? tr(this.locale, "browserCookieClearDomain")
      : tr(this.locale, "browserCookieClearAll");
    clearDomainBtn.addEventListener("click", () => {
      const domain = this.cookieFilter.trim() || undefined;
      void this.client
        .invoke("browser.deleteCookies", domain ? { domain } : { clearAll: true })
        .then(() => this.loadCookies());
    });

    ioRow.append(countPill, exportBtn, importBtn, clearDomainBtn);
    filterSec.append(filterRow, ioRow);

    // 3. Add Cookie mini-form
    const addDetails = document.createElement("details");
    addDetails.className = "remu-ab-details";
    const addSummary = document.createElement("summary");
    addSummary.textContent = tr(this.locale, "browserCookieAddTitle");
    const addForm = document.createElement("div");
    addForm.className = "remu-ab-add-cookie";
    const cName = document.createElement("input");
    cName.className = "remu-ab-input remu-ab-input-xs";
    cName.placeholder = "name";
    const cVal = document.createElement("input");
    cVal.className = "remu-ab-input remu-ab-input-xs";
    cVal.placeholder = "value";
    const cDomain = document.createElement("input");
    cDomain.className = "remu-ab-input remu-ab-input-xs";
    cDomain.placeholder = "domain (e.g. .github.com)";
    const cAddBtn = document.createElement("button");
    cAddBtn.type = "button";
    cAddBtn.className = "remu-ab-primary-btn remu-ab-btn-xs";
    cAddBtn.textContent = tr(this.locale, "save");
    cAddBtn.addEventListener("click", () => {
      if (!cName.value.trim() || !cDomain.value.trim()) return;
      void this.client
        .invoke("browser.setCookie", {
          name: cName.value.trim(),
          value: cVal.value,
          domain: cDomain.value.trim(),
          path: "/",
          secure: true,
        })
        .then(() => {
          cName.value = "";
          cVal.value = "";
          void this.loadCookies();
        });
    });
    addForm.append(cName, cVal, cDomain, cAddBtn);
    addDetails.append(addSummary, addForm);

    // 4. Cookie list
    const list = document.createElement("div");
    list.className = "remu-ab-list";
    if (this.cookies.length === 0) {
      const empty = document.createElement("div");
      empty.className = "remu-ab-empty";
      empty.textContent = tr(this.locale, "browserCookieEmpty");
      list.append(empty);
    } else {
      for (const c of this.cookies.slice(0, 120)) {
        const row = document.createElement("div");
        row.className = "remu-ab-list-row";
        const info = document.createElement("div");
        info.className = "remu-ab-list-info";
        const top = document.createElement("div");
        top.className = "remu-ab-list-title";
        top.textContent = `${c.name} · ${c.domain}${c.path}`;
        const val = document.createElement("div");
        val.className = "remu-ab-list-sub";
        const flags = [
          c.secure ? "Secure" : "",
          c.httpOnly ? "HttpOnly" : "",
          c.sameSite ? `SameSite=${c.sameSite}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        val.textContent = `${c.value.slice(0, 64)}${c.value.length > 64 ? "…" : ""}${flags ? `  [${flags}]` : ""}`;
        info.append(top, val);

        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "remu-ab-icon-btn";
        delBtn.append(createUiIconSvg("trash", 12));
        delBtn.addEventListener("click", () => {
          void this.client
            .invoke("browser.deleteCookies", {
              name: c.name,
              domain: c.domain,
              path: c.path,
            })
            .then(() => this.loadCookies());
        });

        row.append(info, delBtn);
        list.append(row);
      }
    }

    body.append(profSec, filterSec, addDetails, list);
  }

  private buildDownloadsDrawerBody(body: HTMLDivElement, st: BrowserStatusSnapshot | null): void {
    const cfgSec = document.createElement("div");
    cfgSec.className = "remu-ab-section";

    const dirLabel = document.createElement("div");
    dirLabel.className = "remu-ab-label";
    dirLabel.textContent = tr(this.locale, "browserDownloadDirLabel");

    const dirRow = document.createElement("div");
    dirRow.className = "remu-ab-row";
    const dirInput = document.createElement("input");
    dirInput.type = "text";
    dirInput.className = "remu-ab-input remu-ab-input-sm";
    dirInput.value = st?.downloadDir ?? "";
    dirInput.placeholder = tr(this.locale, "browserDownloadDirPlaceholder");

    const saveDirBtn = document.createElement("button");
    saveDirBtn.type = "button";
    saveDirBtn.className = "remu-ab-btn remu-ab-btn-sm";
    saveDirBtn.textContent = tr(this.locale, "browserDownloadSaveSettings");
    saveDirBtn.addEventListener("click", () => {
      const nextDir = dirInput.value.trim();
      this.callbacks.onUpdateSettings?.({ browserDownloadDir: nextDir });
      void this.client.invoke("browser.updateConfig", { downloadDir: nextDir }).then(() => {
        this.flashToast(tr(this.locale, "savedToast"));
      });
    });
    dirRow.append(dirInput, saveDirBtn);

    const confirmToggle = document.createElement("label");
    confirmToggle.className = "remu-ab-checkbox";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = Boolean(st?.confirmDownloads);
    cb.addEventListener("change", () => {
      this.callbacks.onUpdateSettings?.({ browserConfirmDownloads: cb.checked });
      void this.client.invoke("browser.updateConfig", { confirmDownloads: cb.checked });
    });
    const cbTxt = document.createElement("span");
    cbTxt.textContent = tr(this.locale, "browserDownloadConfirmToggle");
    confirmToggle.append(cb, cbTxt);

    cfgSec.append(dirLabel, dirRow, confirmToggle);

    const list = document.createElement("div");
    list.className = "remu-ab-list";
    const downloads = st?.downloads ?? [];
    if (downloads.length === 0) {
      const empty = document.createElement("div");
      empty.className = "remu-ab-empty";
      empty.textContent = tr(this.locale, "browserDownloadEmpty");
      list.append(empty);
    } else {
      for (const dl of downloads) {
        list.append(this.buildDownloadHistoryCard(dl));
      }
    }

    body.append(cfgSec, list);
  }

  private buildDownloadHistoryCard(dl: BrowserDownloadItem): HTMLDivElement {
    const row = document.createElement("div");
    row.className = `remu-ab-list-row is-dl-${dl.state}`;

    const info = document.createElement("div");
    info.className = "remu-ab-list-info";
    const title = document.createElement("div");
    title.className = "remu-ab-list-title";
    title.textContent = dl.suggestedFilename;
    const sub = document.createElement("div");
    sub.className = "remu-ab-list-sub";
    sub.textContent = `${dl.state} · ${formatBytes(dl.receivedBytes || dl.totalBytes)}${
      dl.savedPath ? ` · ${dl.savedPath}` : ""
    }`;
    info.append(title, sub);

    const acts = document.createElement("div");
    acts.className = "remu-ab-dl-actions";
    if (dl.state === "pending_confirm") {
      acts.append(
        this.makeTinyDlBtn(tr(this.locale, "browserDownloadConfirmBtn"), () => {
          void this.client.invoke("browser.confirmDownload", { guid: dl.guid });
        }),
        this.makeTinyDlBtn(tr(this.locale, "browserDownloadCancelBtn"), () => {
          void this.client.invoke("browser.cancelDownload", { guid: dl.guid });
        }),
      );
    } else if (dl.state === "completed" && dl.savedPath) {
      acts.append(
        this.makeTinyDlBtn(tr(this.locale, "browserDownloadReveal"), () => {
          void this.client.invoke("browser.revealDownload", { guid: dl.guid });
        }),
        this.makeTinyDlBtn(tr(this.locale, "browserDownloadOpen"), () => {
          void this.client.invoke("browser.openDownload", { guid: dl.guid });
        }),
        this.makeTinyDlBtn(tr(this.locale, "browserDownloadSendToChat"), () => {
          insertPathIntoActiveComposer(document, dl.savedPath!);
          this.flashToast(tr(this.locale, "browserDownloadSentToast"));
        }),
      );
    }

    row.append(info, acts);
    return row;
  }

  private buildMcpDrawerBody(body: HTMLDivElement, st: BrowserStatusSnapshot | null): void {
    // 1. Live Status + Restart
    const statusSec = document.createElement("div");
    statusSec.className = "remu-ab-section remu-ab-row";
    const badge = document.createElement("span");
    badge.className = `remu-ab-status-pill${st?.running ? " is-live" : ""}`;
    badge.textContent = st?.running
      ? `${tr(this.locale, "browserMcpStatusRunning")} · CDP :${st.cdpPort}`
      : tr(this.locale, "browserMcpStatusStandby");
    const restartBtn = document.createElement("button");
    restartBtn.type = "button";
    restartBtn.className = "remu-ab-btn remu-ab-btn-xs";
    restartBtn.textContent = tr(this.locale, "browserRestartBtn");
    restartBtn.addEventListener("click", () => {
      void this.client.invoke("browser.restart").then(() => this.loadMcpAndLogs());
    });
    statusSec.append(badge, restartBtn);

    // 2. 1-Click MCP Install buttons
    const installSec = document.createElement("div");
    installSec.className = "remu-ab-section";
    const installTitle = document.createElement("div");
    installTitle.className = "remu-ab-label";
    installTitle.textContent = tr(this.locale, "browserMcpOneClickTitle");
    const btnRow = document.createElement("div");
    btnRow.className = "remu-ab-mcp-grid";

    const harnesses: ReadonlyArray<{ id: "codex" | "claude" | "copilot"; label: string }> = [
      { id: "codex", label: tr(this.locale, "browserMcpInstallCodex") },
      { id: "claude", label: tr(this.locale, "browserMcpInstallClaude") },
      { id: "copilot", label: tr(this.locale, "browserMcpInstallCopilot") },
    ];
    for (const h of harnesses) {
      const btn = document.createElement("button");
      btn.type = "button";
      const installed = this.mcpInstalledTargets.has(h.id);
      btn.className = `remu-ab-primary-btn remu-ab-btn-sm${installed ? " is-installed" : ""}`;
      btn.textContent = installed ? `✓ ${h.label}` : h.label;
      btn.addEventListener("click", () => {
        btn.disabled = true;
        void this.client
          .invoke<{ filePath?: string; configPath?: string; ok?: boolean }>("browser.installMcp", {
            target: h.id,
          })
          .then((res) => {
            const writtenPath = res?.filePath || res?.configPath || "";
            if (writtenPath) {
              this.mcpInstalledTargets.add(h.id);
              const msg = tr(this.locale, "browserMcpInstalledToast", { path: writtenPath });
              this.mcpInstallFeedback = { text: `✓ ${msg}`, isError: false };
              this.flashToast(msg);
            } else {
              this.mcpInstallFeedback = {
                text: tr(this.locale, "editorBackendUnavailable"),
                isError: true,
              };
              this.flashToast(this.mcpInstallFeedback.text);
            }
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            this.mcpInstallFeedback = { text: msg, isError: true };
            this.flashToast(msg);
          })
          .finally(() => {
            btn.disabled = false;
            this.lastRenderedDrawerSig = "";
            this.renderDrawer();
          });
      });
      btnRow.append(btn);
    }
    installSec.append(installTitle, btnRow);

    if (this.mcpInstallFeedback) {
      const fb = document.createElement("div");
      fb.className = `remu-ab-install-feedback${this.mcpInstallFeedback.isError ? " is-error" : ""}`;
      fb.textContent = this.mcpInstallFeedback.text;
      installSec.append(fb);
    }

    // 3. Copyable Endpoints
    const epSec = document.createElement("div");
    epSec.className = "remu-ab-section";
    const epTitle = document.createElement("div");
    epTitle.className = "remu-ab-label";
    epTitle.textContent = tr(this.locale, "browserMcpEndpointsTitle");
    epSec.append(epTitle);

    const snippets = this.mcpSnippets;
    const rows: ReadonlyArray<{ label: string; value: string }> = [
      { label: "CDP Endpoint", value: snippets?.cdpUrl ?? st?.cdpUrl ?? "http://127.0.0.1:9333" },
      {
        label: "MCP HTTP (Streamable)",
        value: snippets?.mcpHttpUrl ?? st?.mcpUrl ?? "http://127.0.0.1:9334/mcp",
      },
      {
        label: "Agent CLI",
        value: snippets?.cliScript ? `node "${snippets.cliScript}" snapshot` : "",
      },
      {
        label: tr(this.locale, "browserMcpPlaywrightHint"),
        value: snippets?.playwrightMcpJson ?? "",
      },
      {
        label: tr(this.locale, "browserMcpDevtoolsHint"),
        value: snippets?.chromeDevtoolsMcpJson ?? "",
      },
    ].filter((r) => Boolean(r.value));

    for (const r of rows) {
      const box = document.createElement("div");
      box.className = "remu-ab-copy-row";
      const meta = document.createElement("div");
      meta.className = "remu-ab-copy-meta";
      const lbl = document.createElement("span");
      lbl.className = "remu-ab-copy-lbl";
      lbl.textContent = r.label;
      const code = document.createElement("code");
      code.textContent = r.value;
      meta.append(lbl, code);

      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "remu-ab-btn remu-ab-btn-xs";
      copyBtn.textContent = tr(this.locale, "browserMcpCopy");
      copyBtn.addEventListener("click", () => {
        void copyToClipboard(r.value).then(() => {
          this.flashToast(tr(this.locale, "browserMcpCopied"));
        });
      });

      box.append(meta, copyBtn);
      epSec.append(box);
    }

    // 4. Console & Network Logs Peek
    const logSec = document.createElement("div");
    logSec.className = "remu-ab-section";
    const logHead = document.createElement("div");
    logHead.className = "remu-ab-row";
    const logLbl = document.createElement("div");
    logLbl.className = "remu-ab-label";
    logLbl.textContent = tr(this.locale, "browserMcpLogsTab");
    const refreshLogsBtn = document.createElement("button");
    refreshLogsBtn.type = "button";
    refreshLogsBtn.className = "remu-ab-btn remu-ab-btn-xs";
    refreshLogsBtn.textContent = tr(this.locale, "browserMcpRefreshLogs");
    refreshLogsBtn.addEventListener("click", () => void this.loadMcpAndLogs());
    logHead.append(logLbl, refreshLogsBtn);

    const logList = document.createElement("div");
    logList.className = "remu-ab-log-list";
    if (this.consoleLogs.length === 0 && this.networkLogs.length === 0) {
      const empty = document.createElement("div");
      empty.className = "remu-ab-empty";
      empty.textContent = "—";
      logList.append(empty);
    }
    for (const c of this.consoleLogs.slice(-15).reverse()) {
      const item = document.createElement("div");
      item.className = `remu-ab-log-line is-${c.level}`;
      item.textContent = `[${c.level}] ${c.text}`;
      logList.append(item);
    }
    for (const n of this.networkLogs.slice(-15).reverse()) {
      const item = document.createElement("div");
      item.className = `remu-ab-log-line${n.failed || (n.status && n.status >= 400) ? " is-error" : ""}`;
      item.textContent = `${n.method} ${n.status ?? "..."} ${n.url}`;
      logList.append(item);
    }
    logSec.append(logHead, logList);

    body.append(statusSec, installSec, epSec, logSec);
  }

  dispose(): void {
    this.abort.abort();
    this.stopStatus();
    this.stopFrame();
    this.stopCursor();
    this.resizeObserver?.disconnect();
    if (this.resizeTimer !== null) window.clearTimeout(this.resizeTimer);
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    if (this.wheelRaf !== null) window.cancelAnimationFrame(this.wheelRaf);
    this.client.releaseView();
    this.el.remove();
  }
}

interface ReplacedSlotRecord {
  readonly root: HTMLElement;
  readonly mount: { container: HTMLElement; dispose(): void };
  view: AgentBrowserView | null;
  restorePill: HTMLButtonElement | null;
}

/**
 * Coordinates automatic replacement of CodexHost's native sidebar browser slots
 * AND a 1-click docked Quick Browser drawer.
 */
export class AgentBrowserManager {
  private readonly client: AgentBrowserClient;
  private readonly replacedSlots = new Map<HTMLElement, ReplacedSlotRecord>();
  // Dockkit keeps the section when Web unmounts a background BrowserBody.
  private readonly sidebarPages = new WeakMap<HTMLElement, SidebarPage>();
  private readonly preferNativeRoots = new WeakSet<HTMLElement>();

  private quickDrawerMount: { container: HTMLElement; dispose(): void } | null = null;
  private quickDrawerView: AgentBrowserView | null = null;
  private quickDrawerWidth = 540;
  private enabled = true;
  private locale: StudioLocale = "zh-CN";

  constructor(private readonly opts: AgentBrowserManagerOptions) {
    this.client = new AgentBrowserClient(opts.backend);
  }

  setConfig(settings: RemuStudioSettings, locale: StudioLocale): void {
    this.enabled = settings.enableAgentBrowser;
    this.locale = locale;
    this.client.syncSettings(settings);
    for (const rec of this.replacedSlots.values()) {
      rec.view?.setLocale(locale);
    }
    this.quickDrawerView?.setLocale(locale);
  }

  toggleQuickDrawer(initialUrl?: string): void {
    if (this.quickDrawerMount) {
      this.closeQuickDrawer();
      return;
    }
    this.openQuickDrawer(initialUrl);
  }

  openQuickDrawer(initialUrl?: string): void {
    if (this.quickDrawerMount) {
      if (initialUrl) this.client.navigate(initialUrl);
      return;
    }
    const mount = this.opts.dom.mount(document.body, "append");
    if (!mount) return;
    mount.container.className = "remu-browser-quick-overlay";
    mount.container.style.width = `${this.quickDrawerWidth}px`;

    // Left resize sash
    const sash = document.createElement("div");
    sash.className = "remu-browser-quick-sash";
    sash.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const startX = e.clientX;
      const startW = this.quickDrawerWidth;
      const onMove = (ev: PointerEvent): void => {
        const nextW = Math.max(360, Math.min(window.innerWidth - 180, startW + (startX - ev.clientX)));
        this.quickDrawerWidth = nextW;
        mount.container.style.width = `${nextW}px`;
      };
      const onUp = (): void => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });

    const view = new AgentBrowserView(
      this.client,
      {
        mode: "drawer",
        onCloseDrawer: () => this.closeQuickDrawer(),
        onUpdateSettings: this.opts.onUpdateSettings,
      },
      this.locale,
      initialUrl ? { url: initialUrl } : undefined,
    );
    mount.container.append(sash, view.el);
    this.quickDrawerMount = mount;
    this.quickDrawerView = view;
  }

  closeQuickDrawer(): void {
    this.quickDrawerView?.dispose();
    this.quickDrawerView = null;
    this.quickDrawerMount?.dispose();
    this.quickDrawerMount = null;
  }

  /**
   * Scans the DOM for CodexHost's native sidebar browser containers (`[data-sidebar-browser-frame]`)
   * and seamlessly takes them over when `enableAgentBrowser` is enabled.
   */
  sync(doc: Document): void {
    // Cleanup detached slots first
    for (const [root, rec] of this.replacedSlots) {
      if (!root.isConnected || !this.enabled || (rec.view && root.closest("[hidden], [inert]"))) {
        this.teardownSlot(root, rec);
      }
    }

    if (!this.enabled) return;

    const frames = Array.from(doc.querySelectorAll<HTMLElement>("[data-sidebar-browser-frame]"));
    for (const frame of frames) {
      if (frame.closest(".remu-browser-shell, .remu-browser-mount")) continue;
      const root = this.findNativeBrowserRoot(frame);
      if (!root || root.closest("[hidden], [inert]")) continue;

      const existing = this.replacedSlots.get(root);
      const preferNative = this.preferNativeRoots.has(root);

      if (preferNative) {
        if (existing?.view) {
          existing.view.dispose();
          existing.view = null;
        }
        safeUnmark(this.opts.dom, root, "browser-replaced");
        if (existing && !existing.restorePill) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "remu-ab-restore-pill";
          pill.textContent = tr(this.locale, "browserBackToAgent");
          pill.addEventListener("click", () => {
            this.preferNativeRoots.delete(root);
            this.sync(doc);
          });
          existing.mount.container.className = "remu-browser-mount is-restore-only";
          existing.mount.container.replaceChildren(pill);
          existing.restorePill = pill;
        }
        continue;
      }

      const nativeUrl = root.querySelector<HTMLInputElement>(":scope > form input")?.value.trim();
      const url = nativeUrl && /^https?:\/\//iu.test(nativeUrl) && !root.querySelector(":scope > [aria-busy] > section")
        ? nativeUrl
        : undefined;
      const slot = root.closest<HTMLElement>("[data-dockkit-content]") ?? root;
      const page = this.sidebarPages.get(slot) ?? { url };
      const changed = !page.manual && url && url !== page.url;
      if (changed) page.url = url;

      if (existing?.view) {
        existing.view.setLocale(this.locale);
        if (changed && page.tabId) this.client.navigate(url, page.tabId);
        continue;
      }

      const mount = existing?.mount ?? this.opts.dom.mount(root, "append");
      if (!mount) continue;
      this.sidebarPages.set(slot, page);
      safeMark(this.opts.dom, root, "browser-replaced");
      mount.container.className = "remu-browser-mount";
      mount.container.replaceChildren();

      const view = new AgentBrowserView(
        this.client,
        {
          mode: "replaced",
          onSwitchToNative: () => {
            this.preferNativeRoots.add(root);
            this.sync(doc);
          },
          onUpdateSettings: this.opts.onUpdateSettings,
        },
        this.locale,
        page,
      );
      mount.container.append(view.el);
      if (changed && page.tabId) this.client.navigate(url, page.tabId);

      this.replacedSlots.set(root, {
        root,
        mount,
        view,
        restorePill: null,
      });
    }
  }

  private findNativeBrowserRoot(frame: HTMLElement): HTMLElement | null {
    // Tauri marks the viewport, Web and Electron mark a nested canvas, iframe or webview.
    const root = frame.closest<HTMLElement>("[aria-busy]")?.parentElement;
    return root?.querySelector(":scope > form input") ? root : null;
  }

  private teardownSlot(root: HTMLElement, rec: ReplacedSlotRecord): void {
    rec.view?.dispose();
    this.preferNativeRoots.delete(root);
    rec.mount.dispose();
    safeUnmark(this.opts.dom, root, "browser-replaced");
    this.replacedSlots.delete(root);
  }

  dispose(): void {
    for (const [root, rec] of this.replacedSlots) {
      this.teardownSlot(root, rec);
    }
    this.closeQuickDrawer();
    this.client.dispose();
  }
}
