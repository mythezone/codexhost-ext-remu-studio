/**
 * Draggable, resizable, pinnable, closable Floating Conversation Window manager.
 * - Sub-threads open here when not already expanded into a Tab; ANY Tab can also be popped out
 *   into a floating window from its right-click context menu.
 * - Header supports Pin (`置顶`): locks the window in the top-most z-index tier across ALL
 *   CodexHost conversations, split panes, plugin pages, and unpinned floating windows, protected
 *   from auto-eviction and freely draggable anywhere.
 * - Also supports Cross-App Always-on-Top (`跨应用置顶`) via the Web Document Picture-in-Picture
 *   API (`window.documentPictureInPicture`) in Chromium browsers so the live conversation floats
 *   above EVERY desktop application (VS Code, Terminal, Keynote, etc.).
 */
import { createIconTileElement, type CustomIconStyle } from "../shared/icons.js";
import { createHarnessIconElement, createUiIconSvg } from "../shared/ui-icons.js";
import type { ThemeId } from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import {
  beginGlobalDragLock,
  endGlobalDragLock,
  safeMark,
  safeUnmark,
  type DomBridge,
} from "./dom-marks.js";
import type { SessionLiveStatus } from "./sidebar-index.js";

const PANE_QUERY_PARAM = "cxRemuPane";
const MAX_FLOATING_WINDOWS = 4;

interface DocumentPictureInPictureApi {
  requestWindow(options?: { width?: number; height?: number }): Promise<Window>;
}

function getDocumentPiP(): DocumentPictureInPictureApi | null {
  const pip = (window as unknown as { documentPictureInPicture?: DocumentPictureInPictureApi })
    .documentPictureInPicture;
  return pip && typeof pip.requestWindow === "function" ? pip : null;
}

export interface FloatingSubthreadMeta {
  readonly sessionId: string;
  readonly title: string;
  readonly status: SessionLiveStatus;
  readonly customIcon?: CustomIconStyle;
  readonly harnessId?: string;
  readonly harnessIconUrl?: string;
  readonly harnessIconSvg?: string;
  readonly isSubthread?: boolean;
  readonly pinned?: boolean;
}

export interface FloatingWindowCallbacks {
  onOpenInMain(sessionId: string): void;
  onSplitRight(sessionId: string): void;
}

interface FloatingWindowRecord {
  readonly paneId: string;
  readonly sessionId: string;
  readonly root: HTMLElement;
  readonly body: HTMLElement;
  readonly iframe: HTMLIFrameElement;
  readonly veil: HTMLElement;
  readonly titleEl: HTMLElement;
  readonly tagEl: HTMLElement;
  readonly statusDot: HTMLElement;
  readonly iconSlot: HTMLElement;
  readonly pinBtn: HTMLButtonElement;
  readonly pipBtn: HTMLButtonElement | null;
  ready: boolean;
  minimized: boolean;
  pinned: boolean;
  pipWindow: Window | null;
  left: number;
  top: number;
  width: number;
  height: number;
  lastFocusedAt: number;
}

export class FloatingSubthreadManager {
  private hostMount: { container: HTMLElement; dispose(): void } | null = null;
  private readonly windows = new Map<string, FloatingWindowRecord>();
  private readonly abort = new AbortController();
  private topZ = 9300;
  private pinnedTopZ = 10200;
  private seq = 0;
  private theme: ThemeId = "editorial-studio";
  private isDark = false;
  private locale: StudioLocale = "zh-CN";

  constructor(
    private readonly dom: DomBridge,
    private readonly callbacks: FloatingWindowCallbacks,
  ) {
    window.addEventListener(
      "message",
      (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        const data = event.data as Record<string, unknown> | null;
        if (!data || typeof data.type !== "string" || typeof data.paneId !== "string") return;
        const rec = this.findByPaneId(data.paneId);
        if (!rec) return;

        if (data.type === "remu:pane-ready") {
          rec.ready = true;
          rec.iframe.removeAttribute("data-loading");
          rec.veil.hidden = true;
          this.postTheme(rec);
        } else if (data.type === "remu:pane-focus") {
          this.bringToFront(rec);
        }
      },
      { signal: this.abort.signal },
    );

    window.addEventListener(
      "resize",
      () => {
        for (const rec of this.windows.values()) {
          this.clampBounds(rec);
          this.applyBounds(rec);
        }
      },
      { signal: this.abort.signal },
    );
  }

  private findByPaneId(paneId: string): FloatingWindowRecord | undefined {
    for (const rec of this.windows.values()) {
      if (rec.paneId === paneId) return rec;
    }
    return undefined;
  }

  has(sessionId: string): boolean {
    const rec = this.windows.get(sessionId);
    return Boolean(rec && (rec.root.isConnected || rec.pipWindow));
  }

  syncContext(theme: ThemeId, isDark: boolean, locale: StudioLocale): void {
    const changed = this.theme !== theme || this.isDark !== isDark;
    this.theme = theme;
    this.isDark = isDark;
    this.locale = locale;
    if (changed) {
      for (const rec of this.windows.values()) {
        if (rec.ready) this.postTheme(rec);
      }
    }
  }

  syncMeta(sessionId: string, meta: FloatingSubthreadMeta): void {
    const rec = this.windows.get(sessionId);
    if (!rec) return;
    rec.titleEl.textContent = meta.title || tr(this.locale, "untitledThread");
    rec.statusDot.className = `remu-status-dot ${meta.status ? `is-${meta.status}` : "is-idle"}`;
    this.renderIconSlot(rec.iconSlot, meta);
  }

  open(meta: FloatingSubthreadMeta): void {
    const existing = this.windows.get(meta.sessionId);
    if (existing && (existing.root.isConnected || existing.pipWindow)) {
      if (existing.pipWindow && !existing.pipWindow.closed) {
        existing.pipWindow.focus();
        return;
      }
      if (existing.minimized) {
        existing.minimized = false;
        existing.root.classList.remove("is-minimized");
      }
      if (meta.pinned === true && !existing.pinned) {
        this.setPinned(existing, true);
      }
      this.syncMeta(meta.sessionId, meta);
      this.bringToFront(existing);
      existing.root.classList.remove("is-pulsing");
      void existing.root.offsetWidth;
      existing.root.classList.add("is-pulsing");
      return;
    }

    // Cap concurrent floating windows to stay lightweight on memory (skip pinned windows first!).
    if (this.windows.size >= MAX_FLOATING_WINDOWS) {
      let victim: FloatingWindowRecord | undefined;
      for (const rec of this.windows.values()) {
        if (rec.pinned || rec.pipWindow) continue;
        if (!victim || rec.lastFocusedAt < victim.lastFocusedAt) victim = rec;
      }
      if (!victim) {
        for (const rec of this.windows.values()) {
          if (!victim || rec.lastFocusedAt < victim.lastFocusedAt) victim = rec;
        }
      }
      if (victim) this.close(victim.sessionId);
    }

    this.ensureHostMount();
    if (!this.hostMount) return;

    const paneId = `float-${++this.seq}`;
    const offset = (this.windows.size % 4) * 28;
    const width = Math.min(580, Math.max(380, Math.round(window.innerWidth * 0.42)));
    const height = Math.min(680, Math.max(420, Math.round(window.innerHeight * 0.72)));
    const left = Math.max(24, window.innerWidth - width - 36 - offset);
    const top = Math.max(54, Math.round((window.innerHeight - height) * 0.42) + offset);

    const root = document.createElement("section");
    root.className = "remu-float-window";
    root.dataset.remuFloatSession = meta.sessionId;
    root.dataset.remuFloatPane = paneId;

    // Header bar (drag handle + pin/PiP/split/tab/min/close controls)
    const header = document.createElement("header");
    header.className = "remu-float-header";

    const iconSlot = document.createElement("span");
    iconSlot.className = "remu-float-icon";
    this.renderIconSlot(iconSlot, meta);

    const statusDot = document.createElement("span");
    statusDot.className = `remu-status-dot ${meta.status ? `is-${meta.status}` : "is-idle"}`;

    const titleWrap = document.createElement("div");
    titleWrap.className = "remu-float-title-wrap";

    const tagEl = document.createElement("span");
    tagEl.className = "remu-float-tag";
    tagEl.textContent = tr(
      this.locale,
      meta.isSubthread === false ? "floatingThreadTag" : "floatingSubthreadTag",
    );

    const titleEl = document.createElement("span");
    titleEl.className = "remu-float-title";
    titleEl.textContent = meta.title || tr(this.locale, "untitledThread");

    titleWrap.append(tagEl, titleEl);

    const actions = document.createElement("div");
    actions.className = "remu-float-actions";

    // Pin button (always-on-top across all CodexHost views, pages, plugins, & dialogs)
    const pinBtn = this.makeIconBtn(
      tr(this.locale, "floatingPin"),
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9.7 2.3l4 4-1.4 1.4-1.1-.4-2.5 2.5.4 1.8-1.1 1.1-2.4-2.4-3.2 3.2-.7-.7 3.2-3.2-2.4-2.4 1.1-1.1 1.8.4 2.5-2.5-.4-1.1 1.4-1.4z"/></svg>',
      () => this.setPinned(rec, !rec.pinned),
    );
    pinBtn.classList.add("remu-float-pin-btn");
    pinBtn.dataset.remuFloatPin = "1";
    pinBtn.setAttribute("aria-pressed", "false");

    // Optional Cross-App Desktop Always-on-Top (Document Picture-in-Picture) button
    let pipBtn: HTMLButtonElement | null = null;
    if (getDocumentPiP()) {
      pipBtn = this.makeIconBtn(
        tr(this.locale, "floatingDesktopPip"),
        '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.8" y="2.5" width="12.4" height="11" rx="2"/><rect x="7.8" y="7.2" width="4.8" height="4.2" rx="1" fill="currentColor" fill-opacity="0.22"/></svg>',
        () => void this.popIntoDesktopPiP(rec),
      );
      pipBtn.dataset.remuFloatPip = "1";
    }

    const splitBtn = this.makeIconBtn(
      tr(this.locale, "floatingOpenInSplit"),
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="1.5" y="2.5" width="13" height="11" rx="2"/><line x1="8" y1="2.5" x2="8" y2="13.5"/></svg>',
      () => {
        this.callbacks.onSplitRight(meta.sessionId);
        this.close(meta.sessionId);
      },
    );

    const mainBtn = this.makeIconBtn(
      tr(this.locale, "floatingOpenInMain"),
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 3.5H3.5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-3"/><path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5"/></svg>',
      () => {
        this.callbacks.onOpenInMain(meta.sessionId);
        this.close(meta.sessionId);
      },
    );

    const minBtn = this.makeIconBtn(
      tr(this.locale, "floatingMinimize"),
      '<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><line x1="3.5" y1="8.5" x2="12.5" y2="8.5"/></svg>',
      () => {
        rec.minimized = !rec.minimized;
        root.classList.toggle("is-minimized", rec.minimized);
      },
    );

    const closeBtn = this.makeIconBtn(
      tr(this.locale, "floatingClose"),
      '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>',
      () => this.close(meta.sessionId),
    );
    closeBtn.classList.add("remu-float-close-btn");

    actions.append(pinBtn, ...(pipBtn ? [pipBtn] : []), splitBtn, mainBtn, minBtn, closeBtn);
    header.append(iconSlot, statusDot, titleWrap, actions);

    // Body with chromeless iframe
    const body = document.createElement("div");
    body.className = "remu-float-body";

    const iframe = document.createElement("iframe");
    iframe.className = "remu-pane-iframe";
    iframe.dataset.loading = "1";
    iframe.setAttribute("title", meta.title || paneId);
    const url = new URL("./", document.baseURI);
    url.search = "";
    url.hash = "";
    url.searchParams.set("session", meta.sessionId);
    url.searchParams.set(PANE_QUERY_PARAM, paneId);
    iframe.src = url.href;

    const veil = document.createElement("div");
    veil.className = "remu-pane-loading-veil";
    veil.innerHTML = `<span class="remu-pane-loading-dot"></span><span>Loading…</span>`;

    iframe.addEventListener("load", () => {
      window.setTimeout(() => {
        iframe.removeAttribute("data-loading");
        veil.hidden = true;
      }, 320);
    });

    body.append(iframe, veil);

    // Bottom-right resize handle
    const resizeHandle = document.createElement("div");
    resizeHandle.className = "remu-float-resize-se";
    resizeHandle.title = tr(this.locale, "floatingResizeHint");

    root.append(header, body, resizeHandle);

    const rec: FloatingWindowRecord = {
      paneId,
      sessionId: meta.sessionId,
      root,
      body,
      iframe,
      veil,
      titleEl,
      tagEl,
      statusDot,
      iconSlot,
      pinBtn,
      pipBtn,
      ready: false,
      minimized: false,
      pinned: false,
      pipWindow: null,
      left,
      top,
      width,
      height,
      lastFocusedAt: Date.now(),
    };

    root.addEventListener("pointerdown", () => this.bringToFront(rec));
    this.wireDrag(header, rec);
    this.wireResize(resizeHandle, rec);

    this.clampBounds(rec);
    this.applyBounds(rec);
    this.bringToFront(rec);

    this.hostMount.container.append(root);
    this.windows.set(meta.sessionId, rec);

    if (meta.pinned) {
      this.setPinned(rec, true);
    }
  }

  private setPinned(rec: FloatingWindowRecord, pinned: boolean): void {
    rec.pinned = pinned;
    rec.root.classList.toggle("is-pinned", pinned);
    rec.root.dataset.remuFloatPinned = pinned ? "true" : "false";
    rec.pinBtn.classList.toggle("is-active", pinned);
    rec.pinBtn.setAttribute("aria-pressed", String(pinned));
    rec.pinBtn.title = tr(this.locale, pinned ? "floatingUnpin" : "floatingPin");
    rec.tagEl.textContent = pinned
      ? tr(this.locale, "floatingPinnedBadge")
      : tr(this.locale, "floatingSubthreadTag");
    this.bringToFront(rec);
  }

  /**
   * Pop a floating conversation into a true OS-level Always-on-Top window via the Web
   * Document Picture-in-Picture API so it floats above ALL desktop apps (VS Code, Terminal, etc.).
   */
  private async popIntoDesktopPiP(rec: FloatingWindowRecord): Promise<void> {
    const pip = getDocumentPiP();
    if (!pip) return;
    if (rec.pipWindow && !rec.pipWindow.closed) {
      rec.pipWindow.focus();
      return;
    }

    try {
      const pipWin = await pip.requestWindow({
        width: Math.min(620, Math.max(380, Math.round(rec.width))),
        height: Math.min(720, Math.max(440, Math.round(rec.height))),
      });
      rec.pipWindow = pipWin;
      rec.root.hidden = true;

      const doc = pipWin.document;
      doc.title = `${rec.titleEl.textContent || "CodexHost"} · reMU`;
      const bg = this.isDark ? "#15171b" : "#faf8f4";
      const fg = this.isDark ? "#eceef2" : "#22201d";
      const border = this.isDark ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)";

      const style = doc.createElement("style");
      style.textContent = `
        html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; display: flex; flex-direction: column; background: ${bg}; color: ${fg}; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        .pip-bar { flex: none; height: 34px; display: flex; align-items: center; gap: 8px; padding: 0 10px; border-bottom: 1px solid ${border}; font-size: 12px; font-weight: 600; user-select: none; }
        .pip-pill { font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; background: #c85a32; color: #fff; }
        .pip-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pip-btn { border: 1px solid ${border}; background: transparent; color: inherit; border-radius: 6px; padding: 2px 8px; font-size: 11px; cursor: pointer; }
        .pip-btn:hover { background: rgba(200, 90, 50, 0.14); border-color: #c85a32; }
        .pip-frame { flex: 1; width: 100%; height: 100%; border: none; display: block; background: transparent; }
      `;
      doc.head.append(style);

      const bar = doc.createElement("div");
      bar.className = "pip-bar";
      const pill = doc.createElement("span");
      pill.className = "pip-pill";
      pill.textContent = tr(this.locale, "floatingPinnedBadge");
      const title = doc.createElement("span");
      title.className = "pip-title";
      title.textContent = rec.titleEl.textContent || "";
      const dockBackBtn = doc.createElement("button");
      dockBackBtn.type = "button";
      dockBackBtn.className = "pip-btn";
      dockBackBtn.textContent = tr(this.locale, "floatingDockBack");
      dockBackBtn.addEventListener("click", () => {
        pipWin.close();
      });
      bar.append(pill, title, dockBackBtn);

      const pipIframe = doc.createElement("iframe");
      pipIframe.className = "pip-frame";
      pipIframe.src = rec.iframe.src;
      doc.body.append(bar, pipIframe);

      pipWin.addEventListener(
        "pagehide",
        () => {
          rec.pipWindow = null;
          if (rec.root.isConnected) {
            rec.root.hidden = false;
            this.bringToFront(rec);
          }
        },
        { once: true },
      );
    } catch {
      // Fallback: keep pinned in-app floating window if browser blocks PiP.
      this.setPinned(rec, true);
    }
  }

  private renderIconSlot(slot: HTMLElement, meta: FloatingSubthreadMeta): void {
    slot.replaceChildren();
    if (meta.customIcon) {
      slot.append(createIconTileElement(meta.customIcon, { size: 18, shape: "circle", isDark: this.isDark }));
      return;
    }
    if (meta.harnessIconSvg || meta.harnessIconUrl || meta.harnessId) {
      slot.append(
        createHarnessIconElement({
          harnessId: meta.harnessId,
          capturedSvg: meta.harnessIconSvg,
          iconUrl: meta.harnessIconUrl,
          size: 14,
          className: "remu-tab-harness-badge",
        }),
      );
      return;
    }
    const dot = document.createElement("span");
    dot.className = "remu-float-fallback-icon";
    dot.append(createUiIconSvg("branch", 12));
    slot.append(dot);
  }

  private wireDrag(handle: HTMLElement, rec: FloatingWindowRecord): void {
    handle.addEventListener("pointerdown", (event: PointerEvent) => {
      if (event.button !== 0 || (event.target as Element)?.closest("button")) return;
      event.preventDefault();
      this.bringToFront(rec);
      beginGlobalDragLock(this.dom);
      safeMark(this.dom, rec.root, "float-dragging");

      const startX = event.clientX;
      const startY = event.clientY;
      const origLeft = rec.left;
      const origTop = rec.top;

      try {
        handle.setPointerCapture(event.pointerId);
      } catch {
        // Optional.
      }

      const onMove = (ev: PointerEvent): void => {
        rec.left = origLeft + (ev.clientX - startX);
        rec.top = origTop + (ev.clientY - startY);
        this.clampBounds(rec);
        this.applyBounds(rec);
      };

      const onEnd = (): void => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        safeUnmark(this.dom, rec.root, "float-dragging");
        endGlobalDragLock(this.dom);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });

    handle.addEventListener("dblclick", (event: MouseEvent) => {
      if ((event.target as Element)?.closest("button")) return;
      rec.minimized = !rec.minimized;
      rec.root.classList.toggle("is-minimized", rec.minimized);
    });
  }

  private wireResize(handle: HTMLElement, rec: FloatingWindowRecord): void {
    handle.addEventListener("pointerdown", (event: PointerEvent) => {
      if (event.button !== 0 || rec.minimized) return;
      event.preventDefault();
      event.stopPropagation();
      this.bringToFront(rec);
      beginGlobalDragLock(this.dom);
      safeMark(this.dom, rec.root, "float-dragging");

      const startX = event.clientX;
      const startY = event.clientY;
      const origW = rec.width;
      const origH = rec.height;

      const onMove = (ev: PointerEvent): void => {
        rec.width = Math.max(360, Math.min(window.innerWidth - 32, origW + (ev.clientX - startX)));
        rec.height = Math.max(300, Math.min(window.innerHeight - 48, origH + (ev.clientY - startY)));
        this.clampBounds(rec);
        this.applyBounds(rec);
      };

      const onEnd = (): void => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        safeUnmark(this.dom, rec.root, "float-dragging");
        endGlobalDragLock(this.dom);
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onEnd);
      window.addEventListener("pointercancel", onEnd);
    });
  }

  private clampBounds(rec: FloatingWindowRecord): void {
    const maxW = Math.max(360, window.innerWidth - 24);
    const maxH = Math.max(300, window.innerHeight - 40);
    rec.width = Math.min(rec.width, maxW);
    rec.height = Math.min(rec.height, maxH);
    const minVisible = 120;
    rec.left = Math.max(-rec.width + minVisible, Math.min(window.innerWidth - minVisible, rec.left));
    rec.top = Math.max(8, Math.min(window.innerHeight - 44, rec.top));
  }

  private applyBounds(rec: FloatingWindowRecord): void {
    rec.root.style.left = `${Math.round(rec.left)}px`;
    rec.root.style.top = `${Math.round(rec.top)}px`;
    rec.root.style.width = `${Math.round(rec.width)}px`;
    rec.root.style.height = `${Math.round(rec.height)}px`;
  }

  private bringToFront(rec: FloatingWindowRecord): void {
    rec.lastFocusedAt = Date.now();
    if (rec.pinned) {
      this.pinnedTopZ += 1;
      rec.root.style.zIndex = String(this.pinnedTopZ);
    } else {
      this.topZ += 1;
      rec.root.style.zIndex = String(this.topZ);
    }
  }

  private postTheme(rec: FloatingWindowRecord): void {
    try {
      rec.iframe.contentWindow?.postMessage(
        { type: "remu:pane-theme", paneId: rec.paneId, theme: this.theme, isDark: this.isDark },
        window.location.origin,
      );
    } catch {
      // Ignore cross-origin errors.
    }
  }

  private makeIconBtn(title: string, svg: string, onClick: () => void): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-float-action-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.innerHTML = svg;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onClick();
    });
    return btn;
  }

  private ensureHostMount(): void {
    if (this.hostMount && this.hostMount.container.isConnected) return;
    this.hostMount?.dispose();
    this.hostMount = this.dom.mount(document.body, "append");
    if (this.hostMount) {
      this.hostMount.container.className = "remu-float-layer";
    }
  }

  close(sessionId: string): void {
    const rec = this.windows.get(sessionId);
    if (!rec) return;
    if (rec.pipWindow && !rec.pipWindow.closed) {
      try {
        rec.pipWindow.close();
      } catch {
        // Ignore.
      }
    }
    rec.root.remove();
    this.windows.delete(sessionId);
  }

  dispose(): void {
    this.abort.abort();
    for (const rec of this.windows.values()) {
      if (rec.pipWindow && !rec.pipWindow.closed) {
        try {
          rec.pipWindow.close();
        } catch {
          // Ignore.
        }
      }
      rec.root.remove();
    }
    this.windows.clear();
    this.hostMount?.dispose();
    this.hostMount = null;
  }
}
