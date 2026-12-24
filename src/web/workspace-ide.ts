/**
 * Built-in Open-Source Workspace IDE (`remu-studio`) powered by offline CodeMirror 6.
 *
 * Replaces CodexHost's read-only File Workspace (`[data-files-state="tree"][data-files-root]`)
 * for local workspaces (keeping remote sessions native, plus a 1-click "原生 / Native" fallback):
 *  - Direct creation of text documents & folders (root or any subfolder, with 1-click Quick Docs)
 *  - Full lazy file explorer with filter, rename, delete, reveal, and send-path-to-chat
 *  - Workspace-wide full-text search with click-to-jump line navigation
 *  - Multi-tab offline CodeMirror 6 editor (15+ languages, code folding, multi-cursor,
 *    Find & Replace, Light/Dark theme sync, atomic ⌘/Ctrl+S save & conflict guard)
 *  - Inline Markdown, image and PDF previews
 */
import type {
  IdeCursorPosition,
  IdeEditorHandle,
  IdeEditorMountOptions,
} from "../ide/codemirror-runtime.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import { readPreviewBytes, readPreviewText, type DocumentPreviewEnhancer } from "./document-enhancer.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";

export interface IdeBackendApi {
  invoke(method: string, params?: unknown): Promise<unknown>;
}

export interface WorkspaceIdeManagerOptions {
  readonly dom: DomBridge;
  readonly backend?: IdeBackendApi;
  readonly pdfViewer?: Pick<DocumentPreviewEnhancer, "createPdfViewer">;
  readonly getExtraDirs?: (primaryRoot: string) => string[];
  readonly onOpenProjectDirs?: (primaryRoot: string) => void;
  readonly onRemoveExtraDir?: (primaryRoot: string, dirPath: string) => void;
}

interface WorkspaceDirEntry {
  readonly name: string;
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly isDir: boolean;
  readonly size: number;
  readonly mtimeMs: number;
  readonly ext: string;
  readonly isNoise: boolean;
}

interface WorkspaceSearchMatch {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly line: number;
  readonly col: number;
  readonly preview: string;
}

interface ReadTextPayload {
  readonly absolutePath: string;
  readonly relativePath?: string;
  readonly content: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly sha256: string;
  readonly eol: "LF" | "CRLF";
  readonly hasBom: boolean;
  readonly encoding?: "utf-8" | "utf-16le" | "utf-16be";
}

interface CodeMirrorModule {
  detectLanguageLabel(filename: string): string;
  mountCodeMirrorEditor(opts: IdeEditorMountOptions): IdeEditorHandle;
}

interface OpenIdeTab {
  readonly kind: "text" | "image" | "pdf";
  ownerRoot: string;
  relativePath: string;
  absolutePath: string;
  name: string;
  content: string;
  savedContent: string;
  sha256?: string;
  mtimeMs?: number;
  eol: "LF" | "CRLF";
  hasBom: boolean;
  encoding: "utf-8" | "utf-16le" | "utf-16be";
  dirty: boolean;
  saving: boolean;
  conflict: boolean;
  mdPreview: boolean;
  imageDataUrl?: string;
  imageSize?: number;
  previewFile?: File;
  cursor: IdeCursorPosition;
}

type PromptAction =
  | { kind: "new-file"; ownerRoot: string; parentDir: string }
  | { kind: "new-folder"; ownerRoot: string; parentDir: string }
  | {
      kind: "rename";
      ownerRoot: string;
      fromRelPath: string;
      fromAbsPath: string;
      currentName: string;
    };

interface MultiRootDirEntry extends WorkspaceDirEntry {
  readonly ownerRoot: string;
}

interface MultiRootSearchMatch extends WorkspaceSearchMatch {
  readonly ownerRoot: string;
}

function makeDirCacheKey(root: string, relDir: string): string {
  return `${root}\0${relDir}`;
}

function splitDirCacheKey(key: string): { root: string; relDir: string } {
  const idx = key.indexOf("\0");
  if (idx < 0) return { root: key, relDir: "" };
  return { root: key.slice(0, idx), relDir: key.slice(idx + 1) };
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "svg", "ico"]);
const MARKDOWN_EXTS = new Set(["md", "mdx", "markdown"]);

let cachedCmModulePromise: Promise<CodeMirrorModule | null> | null = null;

function resolveIdeRuntimeUrl(): string {
  try {
    return new URL("../ide/codemirror.mjs", import.meta.url).href;
  } catch {
    return "ide/codemirror.mjs";
  }
}

function loadCodeMirrorRuntime(): Promise<CodeMirrorModule | null> {
  if (!cachedCmModulePromise) {
    const url = resolveIdeRuntimeUrl();
    cachedCmModulePromise = import(/* @vite-ignore */ url)
      .then((m) => m as unknown as CodeMirrorModule)
      .catch((err) => {
        console.warn("[remu-studio] failed to load offline CodeMirror 6 runtime:", err);
        return null;
      });
  }
  return cachedCmModulePromise;
}

function getExt(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx > 0 ? name.slice(idx + 1).toLowerCase() : "";
}

function baseName(p: string): string {
  const clean = p.replace(/[\\/]+$/u, "");
  const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function dirNamePosix(rel: string): string {
  const idx = rel.lastIndexOf("/");
  return idx >= 0 ? rel.slice(0, idx) : "";
}

function extBadgeColor(ext: string): string {
  switch (ext) {
    case "ts":
    case "tsx":
      return "#3b82f6";
    case "js":
    case "jsx":
    case "mjs":
      return "#eab308";
    case "py":
      return "#22c55e";
    case "rs":
      return "#f97316";
    case "md":
    case "mdx":
    case "txt":
      return "#06b6d4";
    case "json":
    case "yaml":
    case "yml":
    case "toml":
      return "#a855f7";
    case "css":
    case "scss":
    case "html":
      return "#ec4899";
    case "go":
      return "#0ea5e9";
    default:
      return "#94a3b8";
  }
}

export function insertFilePathsToChat(doc: Document, filePaths: readonly string[]): boolean {
  const formatted = filePaths
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => (/\s/u.test(p) ? `"${p}"` : p))
    .join(" ");
  if (!formatted) return false;
  const candidates = Array.from(
    doc.querySelectorAll<HTMLElement>(
      '[data-cx-region="conversation"] textarea, ' +
        '[data-cx-region="conversation"] [contenteditable="true"], ' +
        'textarea[placeholder], [role="textbox"][contenteditable="true"]',
    ),
  ).filter((el) => {
    if (el.closest(".remu-ide-shell, .remu-browser-shell, .remu-modal-host")) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 40 && rect.height > 16;
  });
  const target = candidates[0];
  if (!target) {
    void navigator.clipboard?.writeText(formatted).catch(() => undefined);
    return false;
  }
  target.focus();
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement) {
    const start = target.selectionStart ?? target.value.length;
    const end = target.selectionEnd ?? target.value.length;
    const prefix = start > 0 && !/\s$/u.test(target.value.slice(0, start)) ? " " : "";
    const insertion = `${prefix}${formatted} `;
    const nextValue = target.value.slice(0, start) + insertion + target.value.slice(end);
    const proto =
      target instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(target, nextValue);
    else target.value = nextValue;
    const cursor = start + insertion.length;
    target.setSelectionRange(cursor, cursor);
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  if (target.isContentEditable) {
    try {
      if (doc.execCommand("insertText", false, `${formatted} `)) return true;
    } catch {
      // Fallback below.
    }
    target.textContent = `${target.textContent ?? ""}${target.textContent ? " " : ""}${formatted} `;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  return false;
}

function insertFilePathToChat(doc: Document, filePath: string): boolean {
  return insertFilePathsToChat(doc, [filePath]);
}

/**
 * Lightweight, safe (zero raw HTML injection) Markdown renderer for the IDE's Markdown Preview toggle.
 */
function renderSafeMarkdownPreview(
  container: HTMLElement,
  md: string,
  openLink: (href: string) => void,
): void {
  container.replaceChildren();
  const lines = md.split(/\r?\n/u);
  let inCode = false;
  let codeLines: string[] = [];
  let listEl: HTMLUListElement | null = null;

  const flushList = (): void => {
    listEl = null;
  };

  const appendInline = (parent: HTMLElement, text: string): void => {
    const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|!?\[[^\]]+\]\([^)]+\))/gu);
    for (const part of parts) {
      if (!part) continue;
      const link = /^\[([^\]]+)\]\((.+)\)$/u.exec(part);
      const href = link?.[2].trim().replace(/^<(.+)>$/u, "$1");
      if (link && href && !/^(?:[~#/\\?]|[a-z][\w+.-]*:)/iu.test(href)) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "remu-ide-file-link";
        button.textContent = link[1];
        button.title = href;
        button.addEventListener("click", () => openLink(href));
        parent.append(button);
      } else if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
        const code = document.createElement("code");
        code.textContent = part.slice(1, -1);
        parent.append(code);
      } else if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
        const strong = document.createElement("strong");
        strong.textContent = part.slice(2, -2);
        parent.append(strong);
      } else {
        parent.append(document.createTextNode(part));
      }
    }
  };

  for (const line of lines) {
    if (line.trimStart().startsWith("```")) {
      flushList();
      if (!inCode) {
        inCode = true;
        codeLines = [];
      } else {
        inCode = false;
        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = codeLines.join("\n");
        pre.append(code);
        container.append(pre);
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/u);
    if (heading) {
      flushList();
      const level = Math.min(4, heading[1].length);
      const h = document.createElement(`h${level}`);
      appendInline(h, heading[2]);
      container.append(h);
      continue;
    }
    const bullet = line.match(/^\s*[-*+]\s+(.*)$/u);
    if (bullet) {
      if (!listEl) {
        listEl = document.createElement("ul");
        container.append(listEl);
      }
      const li = document.createElement("li");
      appendInline(li, bullet[1]);
      listEl.append(li);
      continue;
    }
    if (!line.trim()) {
      flushList();
      continue;
    }
    flushList();
    const p = document.createElement("p");
    appendInline(p, line);
    container.append(p);
  }
}

class WorkspaceIdeView {
  readonly el: HTMLDivElement;

  private rootPath: string;
  private extraDirs: string[];
  private isDark: boolean;
  private locale: StudioLocale;
  private sidebarOpen = true;
  private sidebarWidth = 216;
  private sidebarTab: "files" | "search" = "files";
  private wordWrap = true;

  private readonly expandedDirs = new Set<string>();
  private readonly dirCache = new Map<string, WorkspaceDirEntry[]>();
  private selectedRoot: string;
  private selectedDir = "";
  private filterQuery = "";
  private filteredFiles: MultiRootDirEntry[] | null = null;
  private searchQuery = "";
  private searchCaseSensitive = false;
  private searchMatches: MultiRootSearchMatch[] = [];
  private searchingText = false;

  private promptAction: PromptAction | null = null;
  private promptError = "";

  private readonly tabs: OpenIdeTab[] = [];
  private activeAbsPath: string | null = null;
  private cmModule: CodeMirrorModule | null = null;
  private cmLoading = false;
  private editorHandle: IdeEditorHandle | null = null;
  private editorBoundAbsPath: string | null = null;
  private fallbackTextarea: HTMLTextAreaElement | null = null;

  private toastTimer: number | null = null;
  private contextMenuEl: HTMLDivElement | null = null;
  private readonly abort = new AbortController();

  // Persistent DOM elements
  private readonly rootLabelEl: HTMLSpanElement;
  private readonly manageDirsBtn: HTMLButtonElement | null = null;
  private readonly sidebarEl: HTMLDivElement;
  private readonly sashEl: HTMLDivElement;
  private readonly sidebarBodyEl: HTMLDivElement;
  private readonly promptHostEl: HTMLDivElement;
  private readonly tabsBarEl: HTMLDivElement;
  private readonly fileBarEl: HTMLDivElement;
  private readonly conflictBarEl: HTMLDivElement;
  private readonly editorStageEl: HTMLDivElement;
  private readonly cmHostEl: HTMLDivElement;
  private readonly previewHostEl: HTMLDivElement;
  private previewingPdf?: File;
  private pdfAbort?: AbortController;
  private imageUrl?: string;
  private readonly welcomeHostEl: HTMLDivElement;
  private readonly statusBarEl: HTMLDivElement;
  private readonly toastEl: HTMLDivElement;
  private readonly filesTabBtn: HTMLButtonElement;
  private readonly searchTabBtn: HTMLButtonElement;

  constructor(
    private readonly backend: IdeBackendApi | undefined,
    rootPath: string,
    extraDirs: readonly string[],
    isDark: boolean,
    locale: StudioLocale,
    private readonly onSwitchToNative: () => void,
    private readonly pdfViewer: WorkspaceIdeManagerOptions["pdfViewer"],
    private readonly onOpenProjectDirs?: (primaryRoot: string) => void,
    private readonly onRemoveExtraDir?: (primaryRoot: string, dirPath: string) => void,
  ) {
    this.rootPath = rootPath;
    this.extraDirs = [...extraDirs];
    this.selectedRoot = rootPath;
    this.isDark = isDark;
    this.locale = locale;

    for (const r of this.allRoots) {
      this.expandedDirs.add(makeDirCacheKey(r, ""));
    }

    this.el = document.createElement("div");
    this.el.className = "remu-ide-shell";

    // ─── Top IDE Header ───
    const header = document.createElement("div");
    header.className = "remu-ide-header";

    const toggleSidebarBtn = this.makeIconBtn("sidebar", tr(locale, "ideToggleSidebar"), () => {
      this.sidebarOpen = !this.sidebarOpen;
      this.syncSidebarVisibility();
    });

    this.rootLabelEl = document.createElement("span");
    this.rootLabelEl.className = `remu-ide-root-label${this.onOpenProjectDirs ? " is-clickable" : ""}`;
    if (this.onOpenProjectDirs) {
      this.rootLabelEl.addEventListener(
        "click",
        () => this.onOpenProjectDirs?.(this.rootPath),
        { signal: this.abort.signal },
      );
    }

    const headerActions = document.createElement("div");
    headerActions.className = "remu-ide-header-actions";

    const newFileBtn = this.makeIconBtn("filePlus", tr(locale, "ideNewFile"), () => {
      this.openPrompt({
        kind: "new-file",
        ownerRoot: this.selectedRoot,
        parentDir: this.selectedDir,
      });
    });
    newFileBtn.classList.add("is-accent");

    const newFolderBtn = this.makeIconBtn("folderPlus", tr(locale, "ideNewFolder"), () => {
      this.openPrompt({
        kind: "new-folder",
        ownerRoot: this.selectedRoot,
        parentDir: this.selectedDir,
      });
    });

    if (this.onOpenProjectDirs) {
      const dirsBtn = document.createElement("button");
      dirsBtn.type = "button";
      dirsBtn.className = "remu-ide-pill-btn remu-ide-dirs-btn";
      dirsBtn.title = tr(locale, "ideAddDirBtn");
      dirsBtn.addEventListener(
        "click",
        () => this.onOpenProjectDirs?.(this.rootPath),
        { signal: this.abort.signal },
      );
      this.manageDirsBtn = dirsBtn;
      headerActions.append(dirsBtn);
    }

    const searchBtn = this.makeIconBtn("search", tr(locale, "ideSearchTab"), () => {
      this.sidebarOpen = true;
      this.sidebarTab = "search";
      this.syncSidebarVisibility();
      this.renderSidebar();
    });

    const refreshBtn = this.makeIconBtn("reload", tr(locale, "ideRefresh"), () => {
      void this.refreshAllDirs();
    });

    const nativeBtn = document.createElement("button");
    nativeBtn.type = "button";
    nativeBtn.className = "remu-ide-pill-btn";
    nativeBtn.textContent = tr(locale, "ideUseNative");
    nativeBtn.title = tr(locale, "ideUseNativeTitle");
    nativeBtn.addEventListener("click", () => this.onSwitchToNative(), {
      signal: this.abort.signal,
    });

    headerActions.prepend(newFileBtn, newFolderBtn);
    headerActions.append(searchBtn, refreshBtn, nativeBtn);
    header.append(toggleSidebarBtn, this.rootLabelEl, headerActions);
    this.updateRootHeaderChrome();

    // ─── Body: Left Explorer/Search + Sash + Right Multi-Tab Editor ───
    const body = document.createElement("div");
    body.className = "remu-ide-body";

    this.sidebarEl = document.createElement("div");
    this.sidebarEl.className = "remu-ide-sidebar";
    this.sidebarEl.style.width = `${this.sidebarWidth}px`;

    const sideTabs = document.createElement("div");
    sideTabs.className = "remu-ide-side-tabs";
    this.filesTabBtn = document.createElement("button");
    this.filesTabBtn.type = "button";
    this.filesTabBtn.className = "remu-ide-side-tab is-active";
    this.filesTabBtn.textContent = tr(locale, "ideFilesTab");
    this.filesTabBtn.addEventListener("click", () => {
      this.sidebarTab = "files";
      this.renderSidebar();
    });
    this.searchTabBtn = document.createElement("button");
    this.searchTabBtn.type = "button";
    this.searchTabBtn.className = "remu-ide-side-tab";
    this.searchTabBtn.textContent = tr(locale, "ideSearchTab");
    this.searchTabBtn.addEventListener("click", () => {
      this.sidebarTab = "search";
      this.renderSidebar();
    });
    sideTabs.append(this.filesTabBtn, this.searchTabBtn);

    this.promptHostEl = document.createElement("div");
    this.promptHostEl.className = "remu-ide-prompt-host";
    this.promptHostEl.hidden = true;

    this.sidebarBodyEl = document.createElement("div");
    this.sidebarBodyEl.className = "remu-ide-sidebar-body";

    this.sidebarEl.append(sideTabs, this.promptHostEl, this.sidebarBodyEl);

    // Resizable sash between Explorer & Editor
    this.sashEl = document.createElement("div");
    this.sashEl.className = "remu-ide-sash";
    this.sashEl.addEventListener(
      "pointerdown",
      (e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startW = this.sidebarWidth;
        const onMove = (ev: PointerEvent): void => {
          const maxW = Math.max(220, Math.round(this.el.clientWidth * 0.55));
          this.sidebarWidth = Math.max(140, Math.min(maxW, startW + (ev.clientX - startX)));
          this.sidebarEl.style.width = `${this.sidebarWidth}px`;
        };
        const onUp = (): void => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      },
      { signal: this.abort.signal },
    );

    // Right Main Editor Column
    const mainCol = document.createElement("div");
    mainCol.className = "remu-ide-main";

    this.tabsBarEl = document.createElement("div");
    this.tabsBarEl.className = "remu-ide-tabs";

    this.fileBarEl = document.createElement("div");
    this.fileBarEl.className = "remu-ide-filebar";
    this.fileBarEl.hidden = true;

    this.conflictBarEl = document.createElement("div");
    this.conflictBarEl.className = "remu-ide-conflict";
    this.conflictBarEl.hidden = true;

    this.editorStageEl = document.createElement("div");
    this.editorStageEl.className = "remu-ide-stage";

    this.cmHostEl = document.createElement("div");
    this.cmHostEl.className = "remu-ide-cm-host";
    this.cmHostEl.hidden = true;

    this.previewHostEl = document.createElement("div");
    this.previewHostEl.className = "remu-ide-preview-host";
    this.previewHostEl.hidden = true;

    this.welcomeHostEl = document.createElement("div");
    this.welcomeHostEl.className = "remu-ide-welcome";

    this.toastEl = document.createElement("div");
    this.toastEl.className = "remu-ide-toast";
    this.toastEl.hidden = true;

    this.editorStageEl.append(
      this.cmHostEl,
      this.previewHostEl,
      this.welcomeHostEl,
      this.toastEl,
    );

    this.statusBarEl = document.createElement("div");
    this.statusBarEl.className = "remu-ide-statusbar";

    mainCol.append(
      this.tabsBarEl,
      this.fileBarEl,
      this.conflictBarEl,
      this.editorStageEl,
      this.statusBarEl,
    );

    body.append(this.sidebarEl, this.sashEl, mainCol);
    this.el.append(header, body);

    // Close context menu on any outside click
    window.addEventListener(
      "pointerdown",
      (e) => {
        if (this.contextMenuEl && !this.contextMenuEl.contains(e.target as Node)) {
          this.closeContextMenu();
        }
      },
      { signal: this.abort.signal },
    );

    // Preload offline CodeMirror 6 module in background
    void this.ensureCodeMirrorLoaded();
    void Promise.all(this.allRoots.map((r) => this.loadDir(r, "")));
    this.renderAll();
  }

  private get allRoots(): string[] {
    return [this.rootPath, ...this.extraDirs];
  }

  private updateRootHeaderChrome(): void {
    const extraCount = this.extraDirs.length;
    this.rootLabelEl.textContent =
      extraCount > 0 ? `${baseName(this.rootPath)} (+${extraCount})` : baseName(this.rootPath);
    this.rootLabelEl.title = this.allRoots.join("\n");
    if (this.manageDirsBtn) {
      this.manageDirsBtn.replaceChildren(createUiIconSvg("folderOpen", 12));
      const lbl = document.createElement("span");
      lbl.textContent = extraCount > 0 ? `+${extraCount}` : this.locale === "zh-CN" ? "+目录" : "+Dir";
      this.manageDirsBtn.append(lbl);
      this.manageDirsBtn.title =
        extraCount > 0
          ? tr(this.locale, "projectDirsBadgeTitle", { count: extraCount })
          : tr(this.locale, "ideAddDirBtn");
      this.manageDirsBtn.classList.toggle("has-extra-dirs", extraCount > 0);
    }
  }

  setContext(
    rootPath: string,
    extraDirs: readonly string[],
    isDark: boolean,
    locale: StudioLocale,
  ): void {
    const rootChanged = rootPath !== this.rootPath;
    const extrasChanged = extraDirs.join("\0") !== this.extraDirs.join("\0");
    const themeChanged = isDark !== this.isDark;
    const localeChanged = locale !== this.locale;

    this.isDark = isDark;
    this.locale = locale;

    if (themeChanged) {
      this.editorHandle?.setTheme(isDark);
    }

    if (rootChanged) {
      this.rootPath = rootPath;
      this.extraDirs = [...extraDirs];
      this.selectedRoot = rootPath;
      this.selectedDir = "";
      this.dirCache.clear();
      this.expandedDirs.clear();
      for (const r of this.allRoots) {
        this.expandedDirs.add(makeDirCacheKey(r, ""));
      }
      this.filterQuery = "";
      this.filteredFiles = null;
      this.searchMatches = [];
      this.updateRootHeaderChrome();
      void Promise.all(this.allRoots.map((r) => this.loadDir(r, "")));
    } else if (extrasChanged) {
      const prevSet = new Set(this.extraDirs);
      this.extraDirs = [...extraDirs];
      const nextAll = new Set(this.allRoots);
      if (!nextAll.has(this.selectedRoot)) {
        this.selectedRoot = this.rootPath;
        this.selectedDir = "";
      }
      for (const r of this.extraDirs) {
        if (!prevSet.has(r)) {
          const key = makeDirCacheKey(r, "");
          this.expandedDirs.add(key);
          void this.loadDir(r, "");
        }
      }
      this.updateRootHeaderChrome();
    }

    if (rootChanged || extrasChanged || localeChanged) {
      this.filesTabBtn.textContent = tr(locale, "ideFilesTab");
      this.searchTabBtn.textContent = tr(locale, "ideSearchTab");
      this.updateRootHeaderChrome();
      this.renderAll();
    }
  }

  private async ensureCodeMirrorLoaded(): Promise<void> {
    if (this.cmModule || this.cmLoading) return;
    this.cmLoading = true;
    const mod = await loadCodeMirrorRuntime();
    this.cmLoading = false;
    if (this.abort.signal.aborted) return;
    if (mod) {
      this.cmModule = mod;
      if (this.activeAbsPath) {
        this.editorBoundAbsPath = null;
        this.renderEditorSurface();
      }
    }
  }

  private async invoke<T>(method: string, params?: unknown): Promise<T> {
    if (!this.backend) throw new Error(tr(this.locale, "editorBackendUnavailable"));
    return (await this.backend.invoke(method, params)) as T;
  }

  private makeIconBtn(
    icon: Parameters<typeof createUiIconSvg>[0],
    title: string,
    onClick: () => void,
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-ide-icon-btn";
    btn.title = title;
    btn.setAttribute("aria-label", title);
    btn.append(createUiIconSvg(icon, 14));
    btn.addEventListener("click", onClick, { signal: this.abort.signal });
    return btn;
  }

  private flashToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.hidden = false;
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.hidden = true;
      this.toastTimer = null;
    }, 2400);
  }

  private syncSidebarVisibility(): void {
    this.sidebarEl.hidden = !this.sidebarOpen;
    this.sashEl.hidden = !this.sidebarOpen;
  }

  private async loadDir(ownerRoot: string, relDir: string): Promise<void> {
    try {
      const res = await this.invoke<{ entries: WorkspaceDirEntry[] }>("fs.listDir", {
        root: ownerRoot,
        dir: relDir,
      });
      if (this.abort.signal.aborted) return;
      this.dirCache.set(makeDirCacheKey(ownerRoot, relDir), res.entries ?? []);
      this.renderSidebar();
      if (!this.activeAbsPath) this.renderWelcome();
    } catch (err) {
      this.flashToast(err instanceof Error ? err.message : String(err));
    }
  }

  private async refreshAllDirs(): Promise<void> {
    const liveRoots = new Set(this.allRoots);
    const keys = Array.from(this.expandedDirs).filter((k) => liveRoots.has(splitDirCacheKey(k).root));
    await Promise.all(
      keys.map((k) => {
        const { root, relDir } = splitDirCacheKey(k);
        return this.loadDir(root, relDir);
      }),
    );
  }

  private openPrompt(action: PromptAction): void {
    this.sidebarOpen = true;
    this.sidebarTab = "files";
    this.syncSidebarVisibility();
    this.promptAction = action;
    this.promptError = "";
    this.renderPrompt();
  }

  private closePrompt(): void {
    this.promptAction = null;
    this.promptError = "";
    this.promptHostEl.hidden = true;
    this.promptHostEl.replaceChildren();
  }

  private renderPrompt(): void {
    const action = this.promptAction;
    if (!action) {
      this.promptHostEl.hidden = true;
      this.promptHostEl.replaceChildren();
      return;
    }

    this.promptHostEl.hidden = false;
    this.promptHostEl.replaceChildren();

    const box = document.createElement("div");
    box.className = "remu-ide-prompt-box";

    const label = document.createElement("div");
    label.className = "remu-ide-prompt-label";
    const rootPrefix =
      this.allRoots.length > 1 ? `${baseName(action.ownerRoot)}/` : "";
    if (action.kind === "new-file") {
      const targetCtx = `${rootPrefix}${action.parentDir ? `${action.parentDir}/` : ""}`;
      label.textContent = targetCtx
        ? `${tr(this.locale, "ideNewFile")} (${targetCtx})`
        : tr(this.locale, "ideNewFile");
    } else if (action.kind === "new-folder") {
      const targetCtx = `${rootPrefix}${action.parentDir ? `${action.parentDir}/` : ""}`;
      label.textContent = targetCtx
        ? `${tr(this.locale, "ideNewFolder")} (${targetCtx})`
        : tr(this.locale, "ideNewFolder");
    } else {
      label.textContent = `${tr(this.locale, "ideRenameAction")}: ${action.currentName}`;
    }

    const row = document.createElement("div");
    row.className = "remu-ide-prompt-row";

    const input = document.createElement("input");
    input.type = "text";
    input.className = "remu-ide-input";
    input.placeholder =
      action.kind === "new-file"
        ? tr(this.locale, "ideNewFilePlaceholder")
        : action.kind === "new-folder"
          ? tr(this.locale, "ideNewFolderPlaceholder")
          : tr(this.locale, "ideRenamePlaceholder");
    input.value = action.kind === "rename" ? action.currentName : "";

    let composing = false;
    input.addEventListener("compositionstart", () => {
      composing = true;
    });
    input.addEventListener("compositionend", () => {
      composing = false;
    });

    const submit = async (): Promise<void> => {
      const val = input.value.trim();
      if (!val) return;
      try {
        if (action.kind === "new-file") {
          const rel = action.parentDir ? `${action.parentDir}/${val}` : val;
          const created = await this.invoke<ReadTextPayload & { relativePath: string }>(
            "fs.createFile",
            { root: action.ownerRoot, relativePath: rel, content: "" },
          );
          this.closePrompt();
          this.expandedDirs.add(makeDirCacheKey(action.ownerRoot, dirNamePosix(created.relativePath)));
          await this.refreshAllDirs();
          this.openCreatedTab(created, action.ownerRoot);
          this.flashToast(tr(this.locale, "ideCreatedToast", { path: created.relativePath }));
        } else if (action.kind === "new-folder") {
          const rel = action.parentDir ? `${action.parentDir}/${val}` : val;
          const created = await this.invoke<{ relativePath: string }>("fs.createDir", {
            root: action.ownerRoot,
            relativePath: rel,
          });
          this.closePrompt();
          this.expandedDirs.add(makeDirCacheKey(action.ownerRoot, created.relativePath));
          this.selectedRoot = action.ownerRoot;
          this.selectedDir = created.relativePath;
          await this.refreshAllDirs();
        } else {
          const parent = dirNamePosix(action.fromRelPath);
          const toRel = parent ? `${parent}/${val}` : val;
          const res = await this.invoke<{ toPath: string; relativePath: string }>("fs.rename", {
            root: action.ownerRoot,
            fromPath: action.fromRelPath,
            toPath: toRel,
          });
          this.closePrompt();
          // Update any open tab matching renamed path
          const tab = this.tabs.find((t) => t.absolutePath === action.fromAbsPath);
          if (tab) {
            tab.relativePath = res.relativePath;
            tab.absolutePath = res.toPath;
            tab.name = baseName(res.relativePath);
            if (this.activeAbsPath === action.fromAbsPath) {
              this.activeAbsPath = res.toPath;
              this.editorBoundAbsPath = res.toPath;
              this.editorHandle?.setLanguage(tab.name);
            }
          }
          await this.refreshAllDirs();
          this.renderTabs();
          this.renderFileBar();
          this.flashToast(tr(this.locale, "ideRenamedToast", { path: res.relativePath }));
        }
      } catch (err) {
        this.promptError = err instanceof Error ? err.message : String(err);
        this.renderPrompt();
      }
    };

    input.addEventListener("keydown", (e) => {
      if (composing || e.isComposing || e.key === "Process" || e.keyCode === 229) return;
      if (e.key === "Enter") {
        e.preventDefault();
        void submit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        this.closePrompt();
      }
    });

    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "remu-ide-btn is-primary";
    okBtn.append(createUiIconSvg("check", 12));
    okBtn.addEventListener("click", () => void submit());

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "remu-ide-btn";
    cancelBtn.append(createUiIconSvg("close", 12));
    cancelBtn.addEventListener("click", () => this.closePrompt());

    row.append(input, okBtn, cancelBtn);
    box.append(label, row);

    if (this.promptError) {
      const errEl = document.createElement("div");
      errEl.className = "remu-ide-prompt-err";
      errEl.textContent = this.promptError;
      box.append(errEl);
    }

    this.promptHostEl.append(box);
    window.requestAnimationFrame(() => {
      input.focus();
      input.select();
    });
  }

  private async quickCreateNamedFile(basePrefix: string, ext: string, initialContent = ""): Promise<void> {
    const ownerRoot = this.selectedRoot;
    const rootEntries = this.dirCache.get(makeDirCacheKey(ownerRoot, this.selectedDir)) ?? [];
    const existing = new Set(rootEntries.map((e) => e.name.toLowerCase()));
    let candidate = `${basePrefix}.${ext}`;
    for (let i = 1; i <= 99 && existing.has(candidate.toLowerCase()); i += 1) {
      candidate = `${basePrefix}-${i}.${ext}`;
    }
    const rel = this.selectedDir ? `${this.selectedDir}/${candidate}` : candidate;
    try {
      const created = await this.invoke<ReadTextPayload & { relativePath: string }>(
        "fs.createFile",
        { root: ownerRoot, relativePath: rel, content: initialContent },
      );
      this.expandedDirs.add(makeDirCacheKey(ownerRoot, dirNamePosix(created.relativePath)));
      await this.refreshAllDirs();
      this.openCreatedTab(created, ownerRoot);
      this.flashToast(tr(this.locale, "ideCreatedToast", { path: created.relativePath }));
    } catch (err) {
      this.flashToast(err instanceof Error ? err.message : String(err));
    }
  }

  private openCreatedTab(
    created: ReadTextPayload & { relativePath: string },
    ownerRoot: string,
  ): void {
    const tab: OpenIdeTab = {
      kind: "text",
      ownerRoot,
      relativePath: created.relativePath,
      absolutePath: created.absolutePath,
      name: baseName(created.relativePath),
      content: created.content,
      savedContent: created.content,
      sha256: created.sha256,
      mtimeMs: created.mtimeMs,
      eol: created.eol,
      hasBom: created.hasBom,
      encoding: created.encoding ?? "utf-8",
      dirty: false,
      saving: false,
      conflict: false,
      mdPreview: false,
      cursor: { line: 1, col: 1, selChars: 0, totalLines: 1 },
    };
    this.tabs.push(tab);
    this.activeAbsPath = tab.absolutePath;
    this.renderAll();
    window.requestAnimationFrame(() => this.editorHandle?.focus());
  }

  async openFile(
    entry: { ownerRoot: string; relativePath: string; absolutePath: string; name?: string },
    line?: number,
    col?: number,
  ): Promise<void> {
    const existing = this.tabs.find((t) => t.absolutePath === entry.absolutePath);
    if (existing) {
      this.activeAbsPath = existing.absolutePath;
      this.renderAll();
      if (line && existing.kind === "text") {
        window.requestAnimationFrame(() => this.editorHandle?.goToLine(line, col ?? 1));
      }
      return;
    }

    const name = entry.name || baseName(entry.relativePath);
    const ext = getExt(name);

    if (!this.backend) {
      this.flashToast(tr(this.locale, "editorBackendUnavailable"));
      return;
    }
    if (ext === "pdf" || IMAGE_EXTS.has(ext)) {
      try {
        const image = ext === "pdf" ? undefined : await this.invoke<
          | { dataUrl: string; size: number }
          | { absolutePath: string; size: number; mtimeMs: number; mime: string }
        >("fs.readImage", { root: entry.ownerRoot, relativePath: entry.relativePath });
        let previewFile: File | undefined;
        if (!image || !("dataUrl" in image)) {
          const bytes = await readPreviewBytes(
            this.backend,
            image?.absolutePath ?? entry.absolutePath,
            this.abort.signal,
            image,
          );
          previewFile = new File([bytes], name, { type: image?.mime ?? "application/pdf" });
        }
        if (this.abort.signal.aborted) return;
        this.tabs.push({
          kind: image ? "image" : "pdf",
          previewFile,
          imageDataUrl: image && "dataUrl" in image ? image.dataUrl : undefined,
          imageSize: image?.size,
          ownerRoot: entry.ownerRoot,
          relativePath: entry.relativePath,
          absolutePath: entry.absolutePath,
          name,
          content: "",
          savedContent: "",
          eol: "LF",
          hasBom: false,
          encoding: "utf-8",
          dirty: false,
          saving: false,
          conflict: false,
          mdPreview: false,
          cursor: { line: 1, col: 1, selChars: 0, totalLines: 1 },
        });
        this.activeAbsPath = entry.absolutePath;
        this.renderAll();
      } catch (err) {
        this.flashToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    try {
      const read = await readPreviewText(this.backend, entry.absolutePath, entry.ownerRoot, this.abort.signal);
      const tab: OpenIdeTab = {
        kind: "text",
        ownerRoot: entry.ownerRoot,
        relativePath: entry.relativePath,
        absolutePath: read.absolutePath,
        name,
        content: read.content,
        savedContent: read.content,
        sha256: read.sha256,
        mtimeMs: read.mtimeMs,
        eol: read.eol,
        hasBom: read.hasBom,
        encoding: read.encoding ?? "utf-8",
        dirty: false,
        saving: false,
        conflict: false,
        mdPreview: false,
        cursor: { line: 1, col: 1, selChars: 0, totalLines: read.content.split("\n").length },
      };
      this.tabs.push(tab);
      this.activeAbsPath = tab.absolutePath;
      this.renderAll();
      if (line) {
        window.requestAnimationFrame(() => this.editorHandle?.goToLine(line, col ?? 1));
      }
    } catch (err) {
      this.flashToast(err instanceof Error ? err.message : String(err));
    }
  }

  private getActiveTab(): OpenIdeTab | null {
    if (!this.activeAbsPath) return null;
    return this.tabs.find((t) => t.absolutePath === this.activeAbsPath) ?? null;
  }

  private closeTab(absPath: string): void {
    const idx = this.tabs.findIndex((t) => t.absolutePath === absPath);
    if (idx < 0) return;
    const tab = this.tabs[idx];
    if (tab.dirty) {
      const ok = window.confirm(tr(this.locale, "ideUnsavedCloseConfirm", { name: tab.name }));
      if (!ok) return;
    }
    this.tabs.splice(idx, 1);
    if (this.activeAbsPath === absPath) {
      this.activeAbsPath = this.tabs[Math.min(idx, this.tabs.length - 1)]?.absolutePath ?? null;
      this.editorBoundAbsPath = null;
    }
    this.renderAll();
  }

  private async saveActiveTab(force = false): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || tab.kind !== "text" || tab.saving) return;
    const content = tab.content;
    tab.saving = true;
    this.renderFileBar();
    this.renderStatusBar();
    try {
      const res = await this.invoke<{
        ok: boolean;
        conflict?: boolean;
        sha256?: string;
        mtimeMs?: number;
      }>("file.writeText", {
        path: tab.absolutePath,
        cwd: tab.ownerRoot,
        content,
        expectedSha256: tab.sha256,
        expectedMtimeMs: tab.mtimeMs,
        force,
        preserveBom: tab.hasBom,
        encoding: tab.encoding,
      });
      if (res.ok) {
        tab.savedContent = content;
        tab.dirty = tab.content !== content;
        tab.conflict = false;
        if (res.sha256) tab.sha256 = res.sha256;
        if (typeof res.mtimeMs === "number") tab.mtimeMs = res.mtimeMs;
        if (!tab.dirty) this.flashToast(tr(this.locale, "editorSavedOk"));
      } else if (res.conflict) {
        tab.conflict = true;
      }
    } catch (err) {
      this.flashToast(`${tr(this.locale, "editorSaveFailed")}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      tab.saving = false;
      this.renderTabs();
      this.renderFileBar();
      this.renderConflictBar();
      this.renderStatusBar();
    }
  }

  private async reloadActiveTabFromDisk(): Promise<void> {
    const tab = this.getActiveTab();
    if (!tab || tab.kind !== "text") return;
    try {
      if (!this.backend) throw new Error(tr(this.locale, "editorBackendUnavailable"));
      const read = await readPreviewText(this.backend, tab.absolutePath, tab.ownerRoot, this.abort.signal);
      tab.content = read.content;
      tab.savedContent = read.content;
      tab.sha256 = read.sha256;
      tab.mtimeMs = read.mtimeMs;
      tab.dirty = false;
      tab.conflict = false;
      this.editorHandle?.setValue(read.content);
      if (this.fallbackTextarea) this.fallbackTextarea.value = read.content;
      this.flashToast(tr(this.locale, "editorReloadedDisk"));
      this.renderTabs();
      this.renderFileBar();
      this.renderConflictBar();
      this.renderStatusBar();
    } catch (err) {
      this.flashToast(err instanceof Error ? err.message : String(err));
    }
  }

  private async deleteEntry(ownerRoot: string, entry: WorkspaceDirEntry): Promise<void> {
    const ok = window.confirm(
      tr(this.locale, "ideDeleteConfirm", { path: entry.relativePath }),
    );
    if (!ok) return;
    try {
      await this.invoke("fs.delete", { root: ownerRoot, targetPath: entry.relativePath });
      // Close any open tabs inside deleted path
      for (let i = this.tabs.length - 1; i >= 0; i -= 1) {
        const t = this.tabs[i];
        if (
          t.ownerRoot === ownerRoot &&
          (t.relativePath === entry.relativePath || t.relativePath.startsWith(`${entry.relativePath}/`))
        ) {
          this.tabs.splice(i, 1);
          if (this.activeAbsPath === t.absolutePath) {
            this.activeAbsPath = this.tabs[0]?.absolutePath ?? null;
            this.editorBoundAbsPath = null;
          }
        }
      }
      await this.refreshAllDirs();
      this.renderAll();
      this.flashToast(tr(this.locale, "ideDeletedToast", { path: entry.relativePath }));
    } catch (err) {
      this.flashToast(err instanceof Error ? err.message : String(err));
    }
  }

  private closeContextMenu(): void {
    this.contextMenuEl?.remove();
    this.contextMenuEl = null;
  }

  private openEntryContextMenu(e: MouseEvent, ownerRoot: string, entry: WorkspaceDirEntry): void {
    e.preventDefault();
    e.stopPropagation();
    this.closeContextMenu();

    const menu = document.createElement("div");
    menu.className = "remu-ide-ctx-menu";
    menu.style.left = `${Math.min(window.innerWidth - 190, e.clientX)}px`;
    menu.style.top = `${Math.min(window.innerHeight - 210, e.clientY)}px`;

    const addItem = (label: string, run: () => void, danger = false): void => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-ide-ctx-item${danger ? " is-danger" : ""}`;
      btn.textContent = label;
      btn.addEventListener("click", () => {
        this.closeContextMenu();
        run();
      });
      menu.append(btn);
    };

    const targetDir = entry.isDir ? entry.relativePath : dirNamePosix(entry.relativePath);
    addItem(tr(this.locale, "ideNewFileHere"), () => {
      this.openPrompt({ kind: "new-file", ownerRoot, parentDir: targetDir });
    });
    addItem(tr(this.locale, "ideNewFolderHere"), () => {
      this.openPrompt({ kind: "new-folder", ownerRoot, parentDir: targetDir });
    });
    addItem(tr(this.locale, "ideRenameAction"), () => {
      this.openPrompt({
        kind: "rename",
        ownerRoot,
        fromRelPath: entry.relativePath,
        fromAbsPath: entry.absolutePath,
        currentName: entry.name,
      });
    });
    addItem(tr(this.locale, "ideSendToChat"), () => {
      insertFilePathToChat(document, entry.absolutePath);
      this.flashToast(tr(this.locale, "browserDownloadSentToast"));
    });
    addItem(tr(this.locale, "ideRevealInFinder"), () => {
      void this.invoke("fs.reveal", { path: entry.absolutePath }).catch(() => undefined);
    });
    addItem(tr(this.locale, "ideDeleteAction"), () => void this.deleteEntry(ownerRoot, entry), true);

    document.body.append(menu);
    this.contextMenuEl = menu;
  }

  private renderAll(): void {
    this.syncSidebarVisibility();
    this.renderSidebar();
    this.renderTabs();
    this.renderFileBar();
    this.renderConflictBar();
    this.renderEditorSurface();
    this.renderStatusBar();
  }

  private renderSidebar(): void {
    this.filesTabBtn.classList.toggle("is-active", this.sidebarTab === "files");
    this.searchTabBtn.classList.toggle("is-active", this.sidebarTab === "search");
    this.sidebarBodyEl.replaceChildren();

    if (this.sidebarTab === "files") {
      // Quick filter input
      const filterWrap = document.createElement("div");
      filterWrap.className = "remu-ide-filter-wrap";
      const filterInp = document.createElement("input");
      filterInp.type = "text";
      filterInp.className = "remu-ide-input";
      filterInp.placeholder = tr(this.locale, "ideFilterFilesPlaceholder");
      filterInp.value = this.filterQuery;
      let timer: number | null = null;
      filterInp.addEventListener("input", () => {
        this.filterQuery = filterInp.value;
        if (timer !== null) window.clearTimeout(timer);
        if (!this.filterQuery.trim()) {
          this.filteredFiles = null;
          this.renderFileTreeOnly(treeHost);
          return;
        }
        timer = window.setTimeout(() => {
          const q = this.filterQuery.trim();
          const roots = this.allRoots;
          const perRootLimit = Math.max(15, Math.ceil(60 / roots.length));
          void Promise.all(
            roots.map((r) =>
              this.invoke<WorkspaceDirEntry[]>("fs.searchFiles", {
                root: r,
                query: q,
                limit: perRootLimit,
              })
                .then((list) => list.map((item) => ({ ...item, ownerRoot: r })))
                .catch(() => [] as MultiRootDirEntry[]),
            ),
          ).then((chunks) => {
            this.filteredFiles = chunks.flat().slice(0, 80);
            this.renderFileTreeOnly(treeHost);
          });
        }, 160);
      });
      filterWrap.append(filterInp);

      const treeHost = document.createElement("div");
      treeHost.className = "remu-ide-tree";
      this.renderFileTreeOnly(treeHost);

      this.sidebarBodyEl.append(filterWrap, treeHost);
      return;
    }

    // Search Tab
    const searchWrap = document.createElement("div");
    searchWrap.className = "remu-ide-search-wrap";

    const searchInput = document.createElement("input");
    searchInput.type = "text";
    searchInput.className = "remu-ide-input";
    searchInput.placeholder = tr(this.locale, "ideSearchTextPlaceholder");
    searchInput.value = this.searchQuery;

    const runSearch = async (): Promise<void> => {
      const q = searchInput.value.trim();
      this.searchQuery = q;
      if (!q) {
        this.searchMatches = [];
        this.renderSidebar();
        return;
      }
      this.searchingText = true;
      this.renderSidebar();
      try {
        const roots = this.allRoots;
        const perRootLimit = Math.max(20, Math.ceil(90 / roots.length));
        const chunks = await Promise.all(
          roots.map((r) =>
            this.invoke<WorkspaceSearchMatch[]>("fs.searchText", {
              root: r,
              query: q,
              caseSensitive: this.searchCaseSensitive,
              limit: perRootLimit,
            })
              .then((list) => list.map((m) => ({ ...m, ownerRoot: r })))
              .catch(() => [] as MultiRootSearchMatch[]),
          ),
        );
        this.searchMatches = chunks.flat().slice(0, 120);
      } catch (err) {
        this.flashToast(err instanceof Error ? err.message : String(err));
      } finally {
        this.searchingText = false;
        this.renderSidebar();
      }
    };

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        void runSearch();
      }
    });

    const caseBtn = document.createElement("button");
    caseBtn.type = "button";
    caseBtn.className = `remu-ide-btn${this.searchCaseSensitive ? " is-primary" : ""}`;
    caseBtn.textContent = "Aa";
    caseBtn.title = tr(this.locale, "editorMatchCase");
    caseBtn.addEventListener("click", () => {
      this.searchCaseSensitive = !this.searchCaseSensitive;
      void runSearch();
    });

    searchWrap.append(searchInput, caseBtn);

    const resultsHost = document.createElement("div");
    resultsHost.className = "remu-ide-search-results";

    if (this.searchingText) {
      const note = document.createElement("div");
      note.className = "remu-ide-muted";
      note.textContent = "…";
      resultsHost.append(note);
    } else if (!this.searchQuery) {
      const note = document.createElement("div");
      note.className = "remu-ide-muted";
      note.textContent = tr(this.locale, "ideSearchEmpty");
      resultsHost.append(note);
    } else if (this.searchMatches.length === 0) {
      const note = document.createElement("div");
      note.className = "remu-ide-muted";
      note.textContent = tr(this.locale, "ideSearchNoMatches");
      resultsHost.append(note);
    } else {
      const multiRoot = this.allRoots.length > 1;
      for (const m of this.searchMatches) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "remu-ide-search-hit";
        const head = document.createElement("div");
        head.className = "remu-ide-hit-path";
        head.textContent = multiRoot
          ? `${baseName(m.ownerRoot)}/${m.relativePath}:${m.line}`
          : `${m.relativePath}:${m.line}`;
        const prev = document.createElement("div");
        prev.className = "remu-ide-hit-preview";
        prev.textContent = m.preview;
        row.append(head, prev);
        row.addEventListener("click", () => {
          void this.openFile(
            { ownerRoot: m.ownerRoot, relativePath: m.relativePath, absolutePath: m.absolutePath },
            m.line,
            m.col,
          );
        });
        resultsHost.append(row);
      }
    }

    this.sidebarBodyEl.append(searchWrap, resultsHost);
  }

  private renderFileTreeOnly(host: HTMLDivElement): void {
    host.replaceChildren();
    const roots = this.allRoots;
    const multiRoot = roots.length > 1;

    if (this.filteredFiles !== null) {
      if (this.filteredFiles.length === 0) {
        const empty = document.createElement("div");
        empty.className = "remu-ide-muted";
        empty.textContent = tr(this.locale, "noMatchingItems");
        host.append(empty);
        return;
      }
      for (const entry of this.filteredFiles) {
        host.append(this.buildTreeRow(entry.ownerRoot, entry, 0, true, multiRoot));
      }
      return;
    }

    const renderLevel = (ownerRoot: string, relDir: string, depth: number): void => {
      const entries = this.dirCache.get(makeDirCacheKey(ownerRoot, relDir));
      if (!entries) return;
      if (entries.length === 0 && (depth > 0 || multiRoot)) {
        const empty = document.createElement("div");
        empty.className = "remu-ide-empty-dir";
        empty.style.paddingLeft = `${14 + depth * 13}px`;
        empty.textContent = tr(this.locale, "ideEmptyDir");
        host.append(empty);
        return;
      }
      for (const entry of entries) {
        host.append(this.buildTreeRow(ownerRoot, entry, depth, false, false));
        if (entry.isDir && this.expandedDirs.has(makeDirCacheKey(ownerRoot, entry.relativePath))) {
          renderLevel(ownerRoot, entry.relativePath, depth + 1);
        }
      }
    };

    if (!multiRoot) {
      renderLevel(this.rootPath, "", 0);
      return;
    }

    // Multi-Root Explorer: render collapsible section headers for Primary + each Extra Folder!
    for (let i = 0; i < roots.length; i += 1) {
      const r = roots[i];
      const isPrimary = i === 0;
      const rootKey = makeDirCacheKey(r, "");
      const expanded = this.expandedDirs.has(rootKey);
      const isSelected = this.selectedRoot === r && this.selectedDir === "";

      const headerRow = document.createElement("div");
      headerRow.className = `remu-ide-root-header${isPrimary ? " is-primary" : ""}${
        isSelected ? " is-selected-dir" : ""
      }`;
      headerRow.title = r;

      const chev = document.createElement("span");
      chev.className = "remu-ide-chev";
      chev.append(createUiIconSvg(expanded ? "chevronDown" : "chevronRight", 11));

      const fIcon = document.createElement("span");
      fIcon.className = "remu-ide-entry-icon is-folder";
      fIcon.append(createUiIconSvg(expanded ? "folderOpen" : "folder", 13));

      const rName = document.createElement("span");
      rName.className = "remu-ide-root-name";
      rName.textContent = baseName(r);

      headerRow.append(chev, fIcon, rName);

      if (isPrimary) {
        const tag = document.createElement("span");
        tag.className = "remu-ide-root-primary-tag";
        tag.textContent = tr(this.locale, "projectDirsPrimaryBadge");
        headerRow.append(tag);
      }

      const acts = document.createElement("div");
      acts.className = "remu-ide-row-actions";

      const addFileBtn = document.createElement("button");
      addFileBtn.type = "button";
      addFileBtn.className = "remu-ide-mini-btn";
      addFileBtn.title = tr(this.locale, "ideNewFileHere");
      addFileBtn.append(createUiIconSvg("filePlus", 11));
      addFileBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectedRoot = r;
        this.selectedDir = "";
        this.expandedDirs.add(rootKey);
        this.openPrompt({ kind: "new-file", ownerRoot: r, parentDir: "" });
      });
      acts.append(addFileBtn);

      const addFolderBtn = document.createElement("button");
      addFolderBtn.type = "button";
      addFolderBtn.className = "remu-ide-mini-btn";
      addFolderBtn.title = tr(this.locale, "ideNewFolderHere");
      addFolderBtn.append(createUiIconSvg("folderPlus", 11));
      addFolderBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectedRoot = r;
        this.selectedDir = "";
        this.expandedDirs.add(rootKey);
        this.openPrompt({ kind: "new-folder", ownerRoot: r, parentDir: "" });
      });
      acts.append(addFolderBtn);

      if (!isPrimary && this.onRemoveExtraDir) {
        const rmBtn = document.createElement("button");
        rmBtn.type = "button";
        rmBtn.className = "remu-ide-mini-btn";
        rmBtn.title = tr(this.locale, "projectDirsRemove");
        rmBtn.append(createUiIconSvg("close", 11));
        rmBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.onRemoveExtraDir?.(this.rootPath, r);
        });
        acts.append(rmBtn);
      }

      headerRow.append(acts);
      headerRow.addEventListener("click", () => {
        this.selectedRoot = r;
        this.selectedDir = "";
        if (this.expandedDirs.has(rootKey)) {
          this.expandedDirs.delete(rootKey);
          this.renderSidebar();
        } else {
          this.expandedDirs.add(rootKey);
          if (!this.dirCache.has(rootKey)) {
            void this.loadDir(r, "");
          } else {
            this.renderSidebar();
          }
        }
      });

      host.append(headerRow);
      if (expanded) {
        renderLevel(r, "", 1);
      }
    }
  }

  private buildTreeRow(
    ownerRoot: string,
    entry: WorkspaceDirEntry,
    depth: number,
    showRelPath: boolean,
    prefixRootName: boolean,
  ): HTMLDivElement {
    const row = document.createElement("div");
    const isActive = !entry.isDir && this.activeAbsPath === entry.absolutePath;
    const isSelectedDir =
      entry.isDir && this.selectedRoot === ownerRoot && this.selectedDir === entry.relativePath;
    const entryDirKey = makeDirCacheKey(ownerRoot, entry.relativePath);
    row.className = `remu-ide-tree-row${isActive ? " is-active" : ""}${
      isSelectedDir ? " is-selected-dir" : ""
    }${entry.isNoise ? " is-noise" : ""}`;
    row.style.paddingLeft = `${8 + depth * 13}px`;
    row.title = entry.absolutePath;

    if (entry.isDir) {
      const expanded = this.expandedDirs.has(entryDirKey);
      const chev = document.createElement("span");
      chev.className = "remu-ide-chev";
      chev.append(createUiIconSvg(expanded ? "chevronDown" : "chevronRight", 11));
      const folderIcon = document.createElement("span");
      folderIcon.className = "remu-ide-entry-icon is-folder";
      folderIcon.append(createUiIconSvg(expanded ? "folderOpen" : "folder", 13));
      row.append(chev, folderIcon);
    } else {
      const dot = document.createElement("span");
      dot.className = "remu-ide-ext-dot";
      dot.style.background = extBadgeColor(entry.ext);
      row.append(dot);
    }

    const nameEl = document.createElement("span");
    nameEl.className = "remu-ide-entry-name";
    nameEl.textContent = showRelPath
      ? prefixRootName
        ? `${baseName(ownerRoot)}/${entry.relativePath}`
        : entry.relativePath
      : entry.name;
    row.append(nameEl);

    // Compact hover actions
    const hoverActs = document.createElement("div");
    hoverActs.className = "remu-ide-row-actions";
    if (entry.isDir) {
      const addBtn = document.createElement("button");
      addBtn.type = "button";
      addBtn.className = "remu-ide-mini-btn";
      addBtn.title = tr(this.locale, "ideNewFileHere");
      addBtn.append(createUiIconSvg("filePlus", 11));
      addBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.selectedRoot = ownerRoot;
        this.selectedDir = entry.relativePath;
        this.expandedDirs.add(entryDirKey);
        this.openPrompt({ kind: "new-file", ownerRoot, parentDir: entry.relativePath });
      });
      hoverActs.append(addBtn);
    }
    const renBtn = document.createElement("button");
    renBtn.type = "button";
    renBtn.className = "remu-ide-mini-btn";
    renBtn.title = tr(this.locale, "ideRenameAction");
    renBtn.append(createUiIconSvg("edit", 11));
    renBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.openPrompt({
        kind: "rename",
        ownerRoot,
        fromRelPath: entry.relativePath,
        fromAbsPath: entry.absolutePath,
        currentName: entry.name,
      });
    });
    hoverActs.append(renBtn);
    row.append(hoverActs);

    row.addEventListener("click", () => {
      if (entry.isDir) {
        this.selectedRoot = ownerRoot;
        this.selectedDir = entry.relativePath;
        if (this.expandedDirs.has(entryDirKey)) {
          this.expandedDirs.delete(entryDirKey);
          this.renderSidebar();
        } else {
          this.expandedDirs.add(entryDirKey);
          if (!this.dirCache.has(entryDirKey)) {
            void this.loadDir(ownerRoot, entry.relativePath);
          } else {
            this.renderSidebar();
          }
        }
      } else {
        this.selectedRoot = ownerRoot;
        this.selectedDir = dirNamePosix(entry.relativePath);
        void this.openFile({ ...entry, ownerRoot });
      }
    });

    row.addEventListener("contextmenu", (e) => this.openEntryContextMenu(e, ownerRoot, entry));
    return row;
  }

  private renderTabs(): void {
    this.tabsBarEl.replaceChildren();
    if (this.tabs.length === 0) {
      this.tabsBarEl.hidden = true;
      return;
    }
    this.tabsBarEl.hidden = false;
    const multiRoot = this.allRoots.length > 1;
    const nameCounts = new Map<string, number>();
    for (const t of this.tabs) {
      nameCounts.set(t.name, (nameCounts.get(t.name) ?? 0) + 1);
    }

    for (const tab of this.tabs) {
      const item = document.createElement("div");
      item.className = `remu-ide-tab${tab.absolutePath === this.activeAbsPath ? " is-active" : ""}`;
      item.title = multiRoot
        ? `${baseName(tab.ownerRoot)}/${tab.relativePath}\n${tab.absolutePath}`
        : tab.relativePath;

      const dot = document.createElement("span");
      dot.className = "remu-ide-ext-dot";
      dot.style.background = extBadgeColor(getExt(tab.name));

      const lbl = document.createElement("span");
      lbl.className = "remu-ide-tab-name";
      lbl.textContent =
        multiRoot && (nameCounts.get(tab.name) ?? 0) > 1
          ? `${tab.name} · ${baseName(tab.ownerRoot)}`
          : tab.name;

      item.append(dot, lbl);

      if (tab.dirty) {
        const dirtyDot = document.createElement("span");
        dirtyDot.className = "remu-ide-dirty-dot";
        dirtyDot.textContent = "●";
        item.append(dirtyDot);
      }

      const closeBtn = document.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "remu-ide-tab-close";
      closeBtn.append(createUiIconSvg("close", 10));
      closeBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        this.closeTab(tab.absolutePath);
      });
      item.append(closeBtn);

      item.addEventListener("click", () => {
        if (this.activeAbsPath !== tab.absolutePath) {
          this.activeAbsPath = tab.absolutePath;
          this.renderAll();
        }
      });
      item.addEventListener("auxclick", (e) => {
        if (e.button === 1) {
          e.preventDefault();
          this.closeTab(tab.absolutePath);
        }
      });

      this.tabsBarEl.append(item);
    }
  }

  private renderFileBar(): void {
    const tab = this.getActiveTab();
    if (!tab) {
      this.fileBarEl.hidden = true;
      this.fileBarEl.replaceChildren();
      return;
    }
    this.fileBarEl.hidden = false;
    this.fileBarEl.replaceChildren();

    const crumb = document.createElement("span");
    crumb.className = "remu-ide-crumb";
    crumb.textContent =
      this.allRoots.length > 1
        ? `${baseName(tab.ownerRoot)}/${tab.relativePath}`
        : tab.relativePath;
    crumb.title = tab.absolutePath;

    const actions = document.createElement("div");
    actions.className = "remu-ide-filebar-actions";

    if (tab.kind === "text") {
      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = `remu-ide-btn${tab.dirty ? " is-primary" : ""}`;
      saveBtn.disabled = tab.saving || !tab.dirty;
      saveBtn.append(createUiIconSvg("save", 12));
      const saveTxt = document.createElement("span");
      saveTxt.textContent = tab.saving
        ? tr(this.locale, "editorSaving")
        : tr(this.locale, "editorSaveBtn");
      saveBtn.append(saveTxt);
      saveBtn.addEventListener("click", () => void this.saveActiveTab(false));

      const findBtn = document.createElement("button");
      findBtn.type = "button";
      findBtn.className = "remu-ide-btn";
      findBtn.title = tr(this.locale, "editorFindReplace");
      findBtn.append(createUiIconSvg("search", 12));
      findBtn.addEventListener("click", () => this.editorHandle?.openSearch());

      const wrapBtn = document.createElement("button");
      wrapBtn.type = "button";
      wrapBtn.className = `remu-ide-btn${this.wordWrap ? " is-active" : ""}`;
      wrapBtn.textContent = tr(this.locale, "editorWrapBtn");
      wrapBtn.addEventListener("click", () => {
        this.wordWrap = !this.wordWrap;
        this.editorHandle?.setWordWrap(this.wordWrap);
        this.renderFileBar();
      });

      actions.append(saveBtn, findBtn, wrapBtn);

      if (MARKDOWN_EXTS.has(getExt(tab.name))) {
        const mdBtn = document.createElement("button");
        mdBtn.type = "button";
        mdBtn.className = `remu-ide-btn${tab.mdPreview ? " is-active" : ""}`;
        mdBtn.title = tr(this.locale, "ideMdPreview");
        mdBtn.append(createUiIconSvg("eye", 12));
        mdBtn.addEventListener("click", () => {
          tab.mdPreview = !tab.mdPreview;
          this.renderFileBar();
          this.renderEditorSurface();
        });
        actions.append(mdBtn);
      }
    }

    const sendBtn = document.createElement("button");
    sendBtn.type = "button";
    sendBtn.className = "remu-ide-btn";
    sendBtn.textContent = tr(this.locale, "ideSendToChat");
    sendBtn.addEventListener("click", () => {
      insertFilePathToChat(document, tab.absolutePath);
      this.flashToast(tr(this.locale, "browserDownloadSentToast"));
    });

    actions.append(sendBtn);
    this.fileBarEl.append(crumb, actions);
  }

  private renderConflictBar(): void {
    const tab = this.getActiveTab();
    if (!tab?.conflict) {
      this.conflictBarEl.hidden = true;
      this.conflictBarEl.replaceChildren();
      return;
    }
    this.conflictBarEl.hidden = false;
    this.conflictBarEl.replaceChildren();

    const msg = document.createElement("span");
    msg.textContent = tr(this.locale, "editorConflictMsg");

    const reloadBtn = document.createElement("button");
    reloadBtn.type = "button";
    reloadBtn.className = "remu-ide-btn";
    reloadBtn.textContent = tr(this.locale, "editorReloadDisk");
    reloadBtn.addEventListener("click", () => void this.reloadActiveTabFromDisk());

    const forceBtn = document.createElement("button");
    forceBtn.type = "button";
    forceBtn.className = "remu-ide-btn is-danger";
    forceBtn.textContent = tr(this.locale, "editorForceSave");
    forceBtn.addEventListener("click", () => void this.saveActiveTab(true));

    this.conflictBarEl.append(msg, reloadBtn, forceBtn);
  }

  private renderWelcome(): void {
    this.welcomeHostEl.replaceChildren();

    const card = document.createElement("div");
    card.className = "remu-ide-welcome-card";

    const title = document.createElement("h3");
    title.textContent = tr(this.locale, "ideWelcomeTitle");

    const desc = document.createElement("p");
    desc.textContent = tr(this.locale, "ideWelcomeDesc");

    const btns = document.createElement("div");
    btns.className = "remu-ide-welcome-btns";

    const newDocBtn = document.createElement("button");
    newDocBtn.type = "button";
    newDocBtn.className = "remu-ide-btn is-primary";
    newDocBtn.append(createUiIconSvg("filePlus", 13));
    const newDocTxt = document.createElement("span");
    newDocTxt.textContent = tr(this.locale, "ideNewFile");
    newDocBtn.append(newDocTxt);
    newDocBtn.addEventListener("click", () => {
      this.openPrompt({
        kind: "new-file",
        ownerRoot: this.selectedRoot,
        parentDir: this.selectedDir,
      });
    });

    const quickMdBtn = document.createElement("button");
    quickMdBtn.type = "button";
    quickMdBtn.className = "remu-ide-btn";
    quickMdBtn.textContent = tr(this.locale, "ideCreateQuickMd");
    quickMdBtn.addEventListener("click", () => {
      void this.quickCreateNamedFile("notes", "md", "# Notes\n\n");
    });

    const quickTxtBtn = document.createElement("button");
    quickTxtBtn.type = "button";
    quickTxtBtn.className = "remu-ide-btn";
    quickTxtBtn.textContent = tr(this.locale, "ideCreateQuickTxt");
    quickTxtBtn.addEventListener("click", () => {
      void this.quickCreateNamedFile("untitled", "txt", "");
    });

    btns.append(newDocBtn, quickMdBtn, quickTxtBtn);
    if (this.onOpenProjectDirs) {
      const addDirWelcomeBtn = document.createElement("button");
      addDirWelcomeBtn.type = "button";
      addDirWelcomeBtn.className = "remu-ide-btn";
      addDirWelcomeBtn.append(createUiIconSvg("folderPlus", 12));
      const t = document.createElement("span");
      t.textContent = tr(this.locale, "projectDirsAddBtn");
      addDirWelcomeBtn.append(t);
      addDirWelcomeBtn.addEventListener("click", () => this.onOpenProjectDirs?.(this.rootPath));
      btns.append(addDirWelcomeBtn);
    }
    card.append(title, desc, btns);

    // Quick-open root text files
    const rootFiles = (this.dirCache.get(makeDirCacheKey(this.rootPath, "")) ?? [])
      .filter((e) => !e.isDir)
      .slice(0, 8);
    if (rootFiles.length > 0) {
      const quickList = document.createElement("div");
      quickList.className = "remu-ide-quick-files";
      for (const f of rootFiles) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "remu-ide-quick-file";
        const dot = document.createElement("span");
        dot.className = "remu-ide-ext-dot";
        dot.style.background = extBadgeColor(f.ext);
        const nm = document.createElement("span");
        nm.textContent = f.name;
        chip.append(dot, nm);
        chip.addEventListener("click", () => void this.openFile({ ...f, ownerRoot: this.rootPath }));
        quickList.append(chip);
      }
      card.append(quickList);
    }

    this.welcomeHostEl.append(card);
  }

  private async renderPdf(file: File, path: string): Promise<void> {
    const controller = this.pdfAbort = new AbortController();
    const viewer = await this.pdfViewer?.createPdfViewer(file, path, controller.signal).catch(() => null);
    if (controller.signal.aborted || this.previewingPdf !== file) return;
    if (viewer) {
      this.previewHostEl.replaceChildren(viewer);
      return;
    }
    // When the engine is disabled or unavailable, keep the file accessible without editing it.
    const download = document.createElement("button");
    download.type = "button";
    download.className = "remu-ide-btn";
    download.textContent = tr(this.locale, "editorDownloadBtn");
    download.addEventListener("click", () => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = file.name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    this.previewHostEl.replaceChildren(download);
  }

  private renderEditorSurface(): void {
    const tab = this.getActiveTab();
    if (this.imageUrl) {
      URL.revokeObjectURL(this.imageUrl);
      this.imageUrl = undefined;
    }
    if (this.previewingPdf && this.previewingPdf !== tab?.previewFile) {
      this.pdfAbort?.abort();
      this.previewingPdf = undefined;
      this.previewHostEl.replaceChildren();
    }
    if (!tab) {
      this.cmHostEl.hidden = true;
      this.previewHostEl.hidden = true;
      this.welcomeHostEl.hidden = false;
      this.renderWelcome();
      return;
    }

    this.welcomeHostEl.hidden = true;

    if (tab.kind === "pdf" && tab.previewFile) {
      if (this.previewingPdf === tab.previewFile) return;
      this.previewingPdf = tab.previewFile;
      this.cmHostEl.hidden = true;
      this.previewHostEl.hidden = false;
      this.previewHostEl.className = "remu-ide-preview-host";
      this.previewHostEl.textContent = tr(this.locale, "pdfLoadingEmbed");
      void this.renderPdf(tab.previewFile, tab.absolutePath);
      return;
    }

    if (tab.kind === "image") {
      this.cmHostEl.hidden = true;
      this.previewHostEl.hidden = false;
      this.previewHostEl.className = "remu-ide-preview-host is-image";
      this.previewHostEl.replaceChildren();
      const img = document.createElement("img");
      if (tab.previewFile) this.imageUrl = URL.createObjectURL(tab.previewFile);
      img.src = this.imageUrl ?? tab.imageDataUrl ?? "";
      img.alt = tab.name;
      this.previewHostEl.append(img);
      return;
    }

    if (tab.mdPreview) {
      this.cmHostEl.hidden = true;
      this.previewHostEl.hidden = false;
      this.previewHostEl.className = "remu-ide-preview-host is-markdown";
      renderSafeMarkdownPreview(this.previewHostEl, tab.content, async (href) => {
        try {
          const target = await this.invoke<{ absolutePath: string; relativePath: string }>("fs.resolveLink", {
            root: tab.ownerRoot, documentPath: tab.relativePath, href,
          });
          if (!this.abort.signal.aborted && this.getActiveTab() === tab) {
            await this.openFile({ ownerRoot: tab.ownerRoot, ...target });
          }
        } catch {
          this.flashToast(tr(this.locale, "ideLinkFailed", { path: href }));
        }
      });
      return;
    }

    this.previewHostEl.hidden = true;
    this.cmHostEl.hidden = false;

    // Mount or switch CodeMirror 6 view cleanly
    if (this.cmModule) {
      if (this.fallbackTextarea) {
        this.fallbackTextarea.remove();
        this.fallbackTextarea = null;
      }
      if (!this.editorHandle) {
        this.cmHostEl.replaceChildren();
        this.editorHandle = this.cmModule.mountCodeMirrorEditor({
          parent: this.cmHostEl,
          doc: tab.content,
          filename: tab.name,
          isDark: this.isDark,
          wordWrap: this.wordWrap,
          onChange: (nextVal) => {
            const cur = this.getActiveTab();
            if (!cur || cur.kind !== "text") return;
            cur.content = nextVal;
            const nextDirty = nextVal !== cur.savedContent;
            if (cur.dirty !== nextDirty) {
              cur.dirty = nextDirty;
              this.renderTabs();
              this.renderFileBar();
            }
            this.renderStatusBar();
          },
          onCursorChange: (pos) => {
            const cur = this.getActiveTab();
            if (cur) {
              cur.cursor = pos;
              this.renderStatusBar();
            }
          },
          onSave: () => void this.saveActiveTab(false),
        });
        this.editorBoundAbsPath = tab.absolutePath;
      } else if (this.editorBoundAbsPath !== tab.absolutePath) {
        this.editorBoundAbsPath = tab.absolutePath;
        this.editorHandle.setLanguage(tab.name);
        this.editorHandle.setValue(tab.content);
      }
      return;
    }

    // Fallback lightweight textarea while/if CodeMirror module loads
    if (!this.fallbackTextarea) {
      this.cmHostEl.replaceChildren();
      const ta = document.createElement("textarea");
      ta.className = "remu-ide-fallback-ta";
      ta.spellcheck = false;
      ta.addEventListener("input", () => {
        const cur = this.getActiveTab();
        if (!cur || cur.kind !== "text") return;
        cur.content = ta.value;
        cur.dirty = ta.value !== cur.savedContent;
        this.renderTabs();
        this.renderFileBar();
        this.renderStatusBar();
      });
      ta.addEventListener("keydown", (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          void this.saveActiveTab(false);
        }
      });
      this.fallbackTextarea = ta;
      this.cmHostEl.append(ta);
    }
    if (this.editorBoundAbsPath !== tab.absolutePath) {
      this.editorBoundAbsPath = tab.absolutePath;
      this.fallbackTextarea.value = tab.content;
    }
    void this.ensureCodeMirrorLoaded();
  }

  private renderStatusBar(): void {
    const tab = this.getActiveTab();
    this.statusBarEl.replaceChildren();

    const left = document.createElement("span");
    const right = document.createElement("span");
    right.className = "remu-ide-status-right";

    if (!tab) {
      left.textContent =
        this.extraDirs.length > 0
          ? `${this.rootPath} (+${this.extraDirs.length})`
          : this.rootPath;
      right.textContent = "CodeMirror 6 IDE";
    } else if (tab.kind !== "text") {
      left.textContent = tab.relativePath;
      right.textContent = `${Math.round((tab.previewFile?.size ?? tab.imageSize ?? 0) / 1024)} KB`;
    } else {
      const lang = this.cmModule ? this.cmModule.detectLanguageLabel(tab.name) : getExt(tab.name).toUpperCase() || "Text";
      const selStr = tab.cursor.selChars > 0 ? ` (${tab.cursor.selChars} ${tr(this.locale, "editorSelectedChars")})` : "";
      left.textContent = `Ln ${tab.cursor.line}, Col ${tab.cursor.col}${selStr} · ${tab.cursor.totalLines} ${tr(this.locale, "editorLines")}`;
      const stateStr = tab.dirty
        ? tr(this.locale, "editorDirtyState")
        : tr(this.locale, "editorCleanState");
      right.textContent = `${lang} · ${tab.encoding.toUpperCase()} · ${tab.eol} · ${stateStr}`;
    }

    this.statusBarEl.append(left, right);
  }

  dispose(): void {
    this.abort.abort();
    this.pdfAbort?.abort();
    if (this.imageUrl) URL.revokeObjectURL(this.imageUrl);
    this.closeContextMenu();
    if (this.toastTimer !== null) window.clearTimeout(this.toastTimer);
    this.editorHandle?.dispose();
    this.editorHandle = null;
    this.el.remove();
  }
}

interface ReplacedFilesRecord {
  readonly rootEl: HTMLElement;
  readonly mount: { container: HTMLElement; dispose(): void };
  view: WorkspaceIdeView | null;
  restorePill: HTMLButtonElement | null;
}

export class WorkspaceIdeManager {
  private readonly replaced = new Map<HTMLElement, ReplacedFilesRecord>();
  private readonly preferNative = new WeakSet<HTMLElement>();
  private enabled = true;
  private isDark = false;
  private locale: StudioLocale = "zh-CN";

  constructor(private readonly opts: WorkspaceIdeManagerOptions) {}

  setConfig(enabled: boolean, isDark: boolean, locale: StudioLocale): void {
    this.enabled = enabled;
    this.isDark = isDark;
    this.locale = locale;
  }

  sync(doc: Document): void {
    for (const [el, rec] of this.replaced) {
      const rootPath = el.getAttribute("data-files-root")?.trim() ?? "";
      const isLocal = Boolean(rootPath && rootPath !== ".");
      if (!el.isConnected || !this.enabled || !isLocal) {
        this.teardown(el, rec);
      }
    }

    if (!this.enabled) return;

    const containers = Array.from(
      doc.querySelectorAll<HTMLElement>('[data-files-state="tree"][data-files-root]'),
    );
    for (const el of containers) {
      if (el.closest(".remu-ide-shell, .remu-ide-mount")) continue;
      const rootPath = el.getAttribute("data-files-root")?.trim() ?? "";
      if (!rootPath || rootPath === ".") continue; // Remote host workspace -> keep native tree!

      const existing = this.replaced.get(el);
      const wantsNative = this.preferNative.has(el);

      if (wantsNative) {
        if (existing?.view) {
          existing.view.dispose();
          existing.view = null;
        }
        safeUnmark(this.opts.dom, el, "ide-replaced");
        if (existing && !existing.restorePill) {
          const pill = document.createElement("button");
          pill.type = "button";
          pill.className = "remu-ide-restore-pill";
          pill.textContent = tr(this.locale, "ideBackToIde");
          pill.addEventListener("click", () => {
            this.preferNative.delete(el);
            this.sync(doc);
          });
          existing.mount.container.className = "remu-ide-mount is-restore-only";
          existing.mount.container.replaceChildren(pill);
          existing.restorePill = pill;
        }
        continue;
      }

      const extraDirs = this.opts.getExtraDirs?.(rootPath) ?? [];

      if (existing?.view) {
        existing.view.setContext(rootPath, extraDirs, this.isDark, this.locale);
        continue;
      }

      safeMark(this.opts.dom, el, "ide-replaced");
      const mount = existing?.mount ?? this.opts.dom.mount(el, "append");
      if (!mount) continue;
      mount.container.className = "remu-ide-mount";
      mount.container.replaceChildren();

      const view = new WorkspaceIdeView(
        this.opts.backend,
        rootPath,
        extraDirs,
        this.isDark,
        this.locale,
        () => {
          this.preferNative.add(el);
          this.sync(doc);
        },
        this.opts.pdfViewer,
        this.opts.onOpenProjectDirs,
        this.opts.onRemoveExtraDir,
      );
      mount.container.append(view.el);

      this.replaced.set(el, {
        rootEl: el,
        mount,
        view,
        restorePill: null,
      });
    }
  }

  private teardown(el: HTMLElement, rec: ReplacedFilesRecord): void {
    rec.view?.dispose();
    rec.mount.dispose();
    safeUnmark(this.opts.dom, el, "ide-replaced");
    this.replaced.delete(el);
  }

  dispose(): void {
    for (const [el, rec] of this.replaced) {
      this.teardown(el, rec);
    }
  }
}
