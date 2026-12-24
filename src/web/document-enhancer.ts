/**
 * Enhances CodexHost's right-sidebar Document Preview (`[data-textpreview-url]`):
 * 1) EmbedPDF Viewer: replaces CodexHost's default PDF preview (`.../pdf`) with the bundled
 *    offline EmbedPDF v3 (PDFium WASM) Web Component (`<embedpdf-viewer>`) mounted directly
 *    inside the preview body (Shadow DOM encapsulated, ZERO `<iframe>` navigation so Tauri
 *    Desktop Shell never launches the system default browser!).
 *    All EmbedPDF ESM modules (`embedpdf/*.mjs`), Web Workers, and PDFium WASM
 *    (`assets/embedpdf/wasm.json`) are served 100% locally and same-origin via CodexHost's
 *    extension asset endpoint — zero internet/CDN requests, working identically in Desktop
 *    Shell, Web, and LAN/iPad browsers.
 * 2) Inline Text File Editor & Saver: adds an "Edit" button to text/code/Markdown/HTML previews,
 *    opening a full-featured editor (line numbers, Tab/Shift+Tab indent, Find & Replace, wrap,
 *    ⌘S save, optimistic concurrency conflict guard, atomic write, and instant preview reload).
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";
import { PdfReviews } from "./pdf-review.js";

export interface DocumentBackendApi {
  invoke(method: string, params?: unknown): Promise<unknown>;
}

export interface DocumentEnhancerOptions {
  readonly dom: DomBridge;
  readonly backend?: DocumentBackendApi;
  readonly getActiveSessionId: () => string | undefined;
  readonly getActiveCwd: () => string | undefined;
  readonly getSessionCwd?: (sessionId: string) => string | undefined;
  readonly isSessionRemote?: (sessionId: string) => boolean;
  readonly isActiveSessionRemote?: () => boolean;
}

export type ParsedDshFileAddress =
  | { readonly scope: "session"; readonly sessionId: string; readonly path: string }
  | { readonly scope: "absolute"; readonly path: string };

interface EmbedPdfRuntime {
  readonly wasmBytes: Uint8Array;
  readonly workerBlobUrl: string;
  readonly encoderWorkerBlobUrl: string;
}

interface EmbedPdfViewerElement extends HTMLElement {
  config?: Record<string, unknown>;
  src?: File | string;
  theme?: "light" | "dark";
  locale?: string;
}

type TextFileEncoding = "utf-8" | "utf-16le" | "utf-16be";
type ReadonlyMode = "none" | "remote" | "workspace";

interface ReadTextPayload {
  readonly absolutePath: string;
  readonly content: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly sha256: string;
  readonly eol: "LF" | "CRLF";
  readonly hasBom: boolean;
  readonly encoding?: TextFileEncoding;
}

interface EditorSession {
  readonly overlay: HTMLElement;
  readonly textarea: HTMLTextAreaElement;
  readonly gutter: HTMLElement;
  readonly saveBtn: HTMLButtonElement;
  readonly revertBtn: HTMLButtonElement;
  readonly dirtyEl: HTMLElement;
  readonly metaEl: HTMLElement;
  readonly statusEl: HTMLElement;
  readonly conflictBanner: HTMLElement;
  readonly findBar: HTMLElement;
  readonly findInput: HTMLInputElement;
  readonly replaceInput: HTMLInputElement;
  readonly findCountEl: HTMLElement;
  readonly caseBtn: HTMLButtonElement;
  readonly wrapBtn: HTMLButtonElement;
  readonly readOnlyRemote: boolean;
  readonly readonlyMode: ReadonlyMode;
  readonly absolutePath?: string;
  readonly fileName: string;
  readonly cwd?: string;
  readonly preserveBom: boolean;
  readonly encoding: TextFileEncoding;
  originalContent: string;
  expectedSha256?: string;
  expectedMtimeMs?: number;
  eol: "LF" | "CRLF";
  saving: boolean;
  wrapped: boolean;
  caseSensitive: boolean;
  savedToastTimer: number | null;
}

interface EmbedPdfSession {
  readonly viewerId: string;
  readonly overlay: HTMLElement;
  readonly veil: HTMLElement;
  viewerEl: EmbedPdfViewerElement | null;
  failsafeTimer: number | null;
  fileName: string;
  abort: AbortController;
}

interface EnhancedPreviewRecord {
  readonly el: HTMLElement;
  url: string;
  previewId: string;
  state: string;
  hasEmptyFailure: boolean;
  preferNativePdf: boolean;
  toolsMount: { container: HTMLElement; dispose(): void } | null;
  pdfSession: EmbedPdfSession | null;
  editorSession: EditorSession | null;
  pdfToggleBtn: HTMLButtonElement | null;
  editBtn: HTMLButtonElement | null;
  reloadListenerAbort: AbortController | null;
}

const FILE_ADDRESS_PREFIX = "dsh-resource://file/";
const EDITABLE_PREVIEW_SUFFIXES = ["/plain", "/text", "/code", "/markdown", "/html"] as const;
const NON_TEXT_PREVIEW_SUFFIXES = [
  "/pdf",
  "/image",
  "/excel",
  "/office",
  "/audio",
  "/video",
  "/binary",
] as const;
const MAX_RPC_WRITE_BYTES = 1_350_000;

let viewerSeq = 0;

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function stripLeadingSlashBeforeWindowsDrive(filePath: string): string {
  return filePath.replace(/^\/+(?=[A-Za-z]:[/\\])/u, "");
}

export function isRemoteSessionId(sessionId: string | undefined): boolean {
  return Boolean(
    sessionId && (sessionId.startsWith("web-remote:") || sessionId.startsWith("remote-control:")),
  );
}

export function normalizeRemoteDownloadPath(rawPath: string): string {
  // Windows clients can carry backslashes in relative paths; remote POSIX peers require `/`.
  return rawPath.replace(/\\/g, "/");
}

export function buildWorkspaceDownloadUrl(
  sessionId: string,
  filePath: string,
  baseUri: string,
  isRemote: boolean,
): string {
  // Omit leading `/` so subpath / Relay `<base href="./">` prefixes are preserved!
  const dlUrl = new URL("api/workspace-file/download", baseUri);
  dlUrl.searchParams.set("sessionId", sessionId);
  dlUrl.searchParams.set("path", isRemote ? normalizeRemoteDownloadPath(filePath) : filePath);
  return dlUrl.toString();
}

/** Parse CodexHost `dsh-resource://file/session/<id>/<path>` or `.../absolute/<path>`. */
export function parseDshFileAddress(address: string): ParsedDshFileAddress | undefined {
  try {
    if (!address.startsWith(FILE_ADDRESS_PREFIX)) return undefined;
    const end = address.search(/[?#]/u);
    const [scope, ...rest] = address
      .slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end)
      .split("/");
    if (scope === "session") {
      const [id, ...segments] = rest;
      if (!id || segments.length === 0) return undefined;
      const rawJoined = segments.map(safeDecodeSegment).join("/");
      return {
        scope: "session",
        sessionId: safeDecodeSegment(id),
        path: stripLeadingSlashBeforeWindowsDrive(rawJoined),
      };
    }
    if (scope === "absolute") {
      const unc = rest[0] === "" && rest.length > 1;
      const segments = (unc ? rest.slice(1) : rest).map(safeDecodeSegment);
      if (segments.length === 0 || !segments[0]) return undefined;
      if (unc) return { scope: "absolute", path: `//${segments.join("/")}` };
      const isDrive = /^[A-Za-z]:$/u.test(segments[0]);
      return {
        scope: "absolute",
        path: isDrive ? segments.join("/") : `/${segments.join("/")}`,
      };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function isEditablePreviewId(previewId: string, previewState: string): boolean {
  if (previewState !== "text") return false;
  // CodexHost 0.38+ omits `data-document-preview` for empty 0-byte text files while setting state="text".
  if (!previewId) return true;
  if (EDITABLE_PREVIEW_SUFFIXES.some((suffix) => previewId.endsWith(suffix))) return true;
  // Future-proof: any text-state renderer other than explicit binary/rich-doc viewers remains editable.
  return !NON_TEXT_PREVIEW_SUFFIXES.some((suffix) => previewId.endsWith(suffix));
}

export function isPdfPreviewId(previewId: string, previewState: string): boolean {
  return previewState === "text" && previewId.endsWith("/pdf");
}

function fileNameFromPath(filePath: string): string {
  const norm = filePath.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  return idx >= 0 ? norm.slice(idx + 1) || "document" : norm || "document";
}

export function isAbsoluteFilePath(p: string): boolean {
  return (
    p.startsWith("/") ||
    /^[A-Za-z]:[/\\]/u.test(p) ||
    p.startsWith("//") ||
    p.startsWith("\\\\") ||
    p === "~" ||
    p.startsWith("~/") ||
    p.startsWith("~\\") ||
    /^file:/iu.test(p)
  );
}

/** Build ordered, deduplicated path candidates (preferring absolute paths, plus line-stripped/decoded variants). */
export function collectCandidatePaths(labelTitle: string, addrPath: string): string[] {
  const rawList: string[] = [];
  const push = (value: string | undefined): void => {
    const trimmed = (value ?? "").trim();
    if (!trimmed) return;
    const norm = stripLeadingSlashBeforeWindowsDrive(trimmed);
    if (!rawList.includes(norm)) rawList.push(norm);
  };

  const cleanLabel = stripLeadingSlashBeforeWindowsDrive(labelTitle.trim());
  const cleanAddr = stripLeadingSlashBeforeWindowsDrive(addrPath.trim());

  if (isAbsoluteFilePath(cleanLabel)) {
    push(cleanLabel);
    push(cleanAddr);
  } else if (isAbsoluteFilePath(cleanAddr)) {
    push(cleanAddr);
    push(cleanLabel);
  } else {
    push(cleanLabel);
    push(cleanAddr);
  }

  for (const candidate of [...rawList]) {
    // Strip accidental `:line` or `:line:col` suffixes while preserving any leading Windows drive (`C:`).
    const stripped = candidate.replace(
      /^([A-Za-z]:)?(.+?):\d+(?::\d+)?$/u,
      (_m, drive = "", base = "") => `${drive}${base}`,
    );
    if (stripped && stripped !== candidate) push(stripped);
    if (/%[0-9A-Fa-f]{2}/u.test(candidate)) {
      const decoded = safeDecodeSegment(candidate);
      if (decoded !== candidate) push(decoded);
    }
  }
  return rawList;
}

function decodeTextBytesInBrowser(bytes: Uint8Array): {
  readonly content: string;
  readonly encoding: TextFileEncoding;
  readonly hasBom: boolean;
} {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe && bytes.length % 2 === 0) {
    return {
      content: new TextDecoder("utf-16le", { fatal: false }).decode(bytes.subarray(2)),
      encoding: "utf-16le",
      hasBom: true,
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff && bytes.length % 2 === 0) {
    return {
      content: new TextDecoder("utf-16be", { fatal: false }).decode(bytes.subarray(2)),
      encoding: "utf-16be",
      hasBom: true,
    };
  }
  const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  return {
    content: new TextDecoder("utf-8", { fatal: false }).decode(hasBom ? bytes.subarray(3) : bytes),
    encoding: "utf-8",
    hasBom,
  };
}

function formatEncodingLabel(enc: TextFileEncoding | undefined): string {
  if (enc === "utf-16le") return "UTF-16LE";
  if (enc === "utf-16be") return "UTF-16BE";
  return "UTF-8";
}

function hasEmptyPreviewFailure(el: HTMLElement): boolean {
  return el.querySelector("div[data-textpreview-failed]") !== null;
}

// CH sets mode="preview" even on files it cannot edit. Only its actual mode switch opts in.
function nativeEditTab(el: HTMLElement): HTMLButtonElement | null {
  return el.querySelector(':scope > [class*="header"] button[role="tab"][id^="doc-mode-"][id$="-edit"]');
}

function hasNativeEditor(el: HTMLElement): boolean {
  return el.dataset.textpreviewMode === "edit" || !!nativeEditTab(el);
}

class WorkspaceFetchError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "WorkspaceFetchError";
  }
}

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function resolveExtensionAssetUrl(relativeFromRoot: string): string {
  return new URL(`../${relativeFromRoot.replace(/^\/+/u, "")}`, import.meta.url).href;
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/** Loopback points to the browser's own machine on LAN and Relay connections. */
export async function readPreviewBytes(
  backend: DocumentBackendApi,
  path: string,
  signal?: AbortSignal,
  expected?: { size: number; mtimeMs: number },
): Promise<ArrayBuffer> {
  let out: Uint8Array<ArrayBuffer> | undefined;
  let offset = 0;
  do {
    signal?.throwIfAborted();
    const chunk = (await backend.invoke("file.readBinary", { path, offset })) as {
      size: number;
      mtimeMs: number;
      base64: string;
    };
    expected ??= chunk;
    if (chunk.size !== expected.size || chunk.mtimeMs !== expected.mtimeMs) {
      throw new Error("File changed during the read.");
    }
    out ??= new Uint8Array(chunk.size);
    const bytes = decodeBase64ToBytes(chunk.base64);
    if (!bytes.length && offset < out.length) throw new Error("Incomplete file read.");
    out.set(bytes, offset);
    offset += bytes.length;
  } while (offset < out.length);
  return out.buffer;
}

export async function readPreviewText(
  backend: DocumentBackendApi,
  path: string,
  cwd?: string,
  signal?: AbortSignal,
): Promise<ReadTextPayload> {
  const response = (await backend.invoke("file.readText", { path, ...(cwd ? { cwd } : {}) })) as
    | ReadTextPayload
    | (Omit<ReadTextPayload, "content"> & { chunked: true });
  if ("content" in response) return response;
  const bytes = await readPreviewBytes(backend, response.absolutePath, signal, response);
  const content = new TextDecoder(response.encoding ?? "utf-8").decode(bytes);
  return { ...response, content };
}

async function gunzipBase64(b64: string): Promise<Uint8Array> {
  const gzBytes = decodeBase64ToBytes(b64);
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Browser lacks DecompressionStream('gzip') required to unpack local PDFium WASM.");
  }
  const blobPart = gzBytes.buffer.slice(gzBytes.byteOffset, gzBytes.byteOffset + gzBytes.byteLength) as ArrayBuffer;
  const stream = new Blob([blobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  const ab = await new Response(stream).arrayBuffer();
  return new Uint8Array(ab);
}

export class DocumentPreviewEnhancer {
  private readonly reviews: PdfReviews;
  private readonly records = new Map<HTMLElement, EnhancedPreviewRecord>();
  private readonly abort = new AbortController();
  private embedPdfRuntimePromise: Promise<EmbedPdfRuntime> | null = null;
  private embedPdfRuntime: EmbedPdfRuntime | null = null;
  private enableEmbedPdf = true;
  private enableTextEditor = true;
  private isDark = false;
  private locale: StudioLocale = "zh-CN";

  constructor(private readonly opts: DocumentEnhancerOptions) {
    this.reviews = new PdfReviews(opts.getActiveSessionId);
    // Keyboard shortcut: Cmd/Ctrl+E toggles inline text editor when focus is inside an editable preview.
    document.addEventListener(
      "keydown",
      (event: KeyboardEvent) => {
        if (!this.enableTextEditor) return;
        if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
        if (event.key.toLowerCase() !== "e") return;
        const target = event.target as HTMLElement | null;
        const previewEl = target?.closest<HTMLElement>("[data-textpreview-url]");
        if (!previewEl) return;
        const rec = this.records.get(previewEl);
        if (!rec || !isEditablePreviewId(rec.previewId, rec.state)) return;
        if (!rec.editorSession && previewEl.dataset.textpreviewMode === "edit") return;
        event.preventDefault();
        if (rec.editorSession) this.requestCloseEditor(rec);
        else void this.openTextEditor(rec);
      },
      { signal: this.abort.signal },
    );
  }

  setConfig(opts: {
    enableEmbedPdf: boolean;
    enableTextEditor: boolean;
    isDark: boolean;
    locale: StudioLocale;
  }): void {
    const themeChanged = this.isDark !== opts.isDark || this.locale !== opts.locale;
    this.enableEmbedPdf = opts.enableEmbedPdf;
    this.enableTextEditor = opts.enableTextEditor;
    this.isDark = opts.isDark;
    this.locale = opts.locale;

    if (themeChanged) {
      for (const rec of this.records.values()) {
        if (rec.pdfSession?.viewerEl) {
          this.syncEmbedPdfTheme(rec.pdfSession);
        }
      }
    }
  }

  sync(doc: Document): void {
    const live = new Set<HTMLElement>();
    const nodes = doc.querySelectorAll<HTMLElement>("[data-textpreview-url]");

    for (const el of nodes) {
      live.add(el);
      const url = el.getAttribute("data-textpreview-url") ?? "";
      const previewId = el.getAttribute("data-document-preview") ?? "";
      const state = el.getAttribute("data-textpreview-state") ?? "";
      const emptyFailure = hasEmptyPreviewFailure(el);

      let rec = this.records.get(el);
      if (!rec) {
        rec = {
          el,
          url,
          previewId,
          state,
          hasEmptyFailure: emptyFailure,
          preferNativePdf: false,
          toolsMount: null,
          pdfSession: null,
          editorSession: null,
          pdfToggleBtn: null,
          editBtn: null,
          reloadListenerAbort: null,
        };
        this.records.set(el, rec);
        this.attachReloadHook(rec);
      } else if (
        rec.url !== url ||
        rec.previewId !== previewId ||
        rec.state !== state ||
        rec.hasEmptyFailure !== emptyFailure
      ) {
        const urlChanged = rec.url !== url;
        rec.url = url;
        rec.previewId = previewId;
        rec.state = state;
        rec.hasEmptyFailure = emptyFailure;
        if (urlChanged) {
          rec.preferNativePdf = false;
          this.teardownEditor(rec);
          this.teardownPdf(rec);
        } else {
          if (emptyFailure || !isPdfPreviewId(previewId, state)) this.teardownPdf(rec);
          if (emptyFailure || !isEditablePreviewId(previewId, state)) this.teardownEditor(rec);
        }
      }

      this.reconcileRecord(rec);
    }

    for (const [el, rec] of this.records) {
      if (!live.has(el) || !el.isConnected) {
        this.disposeRecord(rec);
        this.records.delete(el);
      }
    }
  }

  private attachReloadHook(rec: EnhancedPreviewRecord): void {
    rec.reloadListenerAbort?.abort();
    const ac = new AbortController();
    rec.reloadListenerAbort = ac;
    rec.el.addEventListener(
      "click",
      (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (
          target.closest('[data-textpreview-tool="reload"], [data-textpreview-reload-now]') &&
          rec.pdfSession
        ) {
          void this.reloadPdfBytes(rec);
        }
      },
      { capture: true, signal: ac.signal },
    );
  }

  private reconcileRecord(rec: EnhancedPreviewRecord): void {
    const wantPdf = !rec.hasEmptyFailure && this.enableEmbedPdf && isPdfPreviewId(rec.previewId, rec.state);
    const wantEdit = !rec.hasEmptyFailure && this.enableTextEditor && isEditablePreviewId(rec.previewId, rec.state) &&
      (rec.editorSession || !hasNativeEditor(rec.el));

    if (!wantPdf) {
      this.teardownPdf(rec);
    }
    if (!wantEdit) {
      this.teardownEditor(rec);
    }

    if (!wantPdf && !wantEdit) {
      rec.toolsMount?.dispose();
      rec.toolsMount = null;
      rec.pdfToggleBtn = null;
      rec.editBtn = null;
      return;
    }

    // Append cleanly at the tail of `.header` (never calling `insertBefore` between React siblings).
    const header = rec.el.querySelector<HTMLElement>(':scope > [class*="header"]');
    if (header) {
      if (!rec.toolsMount || !rec.toolsMount.container.isConnected || rec.toolsMount.container.parentElement !== header) {
        rec.toolsMount?.dispose();
        const mount = this.opts.dom.mount(header, "append");
        if (mount) {
          mount.container.className = "remu-doc-tools-mount";
          rec.toolsMount = mount;
        }
      }
    }

    if (rec.toolsMount) {
      if (wantPdf) {
        if (!rec.pdfToggleBtn || !rec.pdfToggleBtn.isConnected) {
          rec.toolsMount.container.replaceChildren();
          rec.editBtn = null;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "remu-doc-header-btn";
          btn.dataset.remuDocAction = "toggle-pdf-engine";
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            rec.preferNativePdf = !rec.preferNativePdf;
            if (rec.preferNativePdf) {
              this.teardownPdf(rec);
            } else {
              void this.mountEmbedPdf(rec, { autoFallback: false });
            }
            this.updatePdfToggleLabel(rec);
          });
          rec.pdfToggleBtn = btn;
          rec.toolsMount.container.append(btn);
        }
        this.updatePdfToggleLabel(rec);
      } else if (wantEdit) {
        if (!rec.editBtn || !rec.editBtn.isConnected) {
          rec.toolsMount.container.replaceChildren();
          rec.pdfToggleBtn = null;
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "remu-doc-header-btn";
          btn.dataset.remuDocAction = "toggle-text-edit";
          btn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (rec.editorSession) this.requestCloseEditor(rec);
            else void this.openTextEditor(rec);
          });
          rec.editBtn = btn;
          rec.toolsMount.container.append(btn);
        }
        this.updateEditButtonLabel(rec);
      }
    }

    if (wantPdf && !rec.preferNativePdf && !rec.pdfSession) {
      void this.mountEmbedPdf(rec, { autoFallback: true });
    }
  }

  private updatePdfToggleLabel(rec: EnhancedPreviewRecord): void {
    const btn = rec.pdfToggleBtn;
    if (!btn) return;
    const usingEmbed = !rec.preferNativePdf;
    btn.classList.toggle("is-active", usingEmbed);
    btn.title = tr(this.locale, usingEmbed ? "pdfSwitchToNative" : "pdfSwitchToEmbed");
    btn.innerHTML = usingEmbed
      ? `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.2" y="1.8" width="11.6" height="12.4" rx="2"/><path d="M5 5.5h6M5 8.2h6M5 10.9h3.8" stroke-linecap="round"/></svg><span>EmbedPDF</span>`
      : `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="2.2" y="1.8" width="11.6" height="12.4" rx="2"/><path d="M5 8h6" stroke-linecap="round"/></svg><span>${tr(this.locale, "pdfNativeLabel")}</span>`;
  }

  private updateEditButtonLabel(rec: EnhancedPreviewRecord): void {
    const btn = rec.editBtn;
    if (!btn) return;
    const editing = Boolean(rec.editorSession);
    const dirty = Boolean(
      rec.editorSession && rec.editorSession.textarea.value !== rec.editorSession.originalContent,
    );
    btn.classList.toggle("is-active", editing);
    btn.classList.toggle("is-dirty", dirty);
    btn.title = tr(this.locale, editing ? "editorBackToPreview" : "editorEditFileHint");
    btn.innerHTML = editing
      ? `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M2 8s2.4-4 6-4 6 4 6 4-2.4 4-6 4-6-4-6-4z"/><circle cx="8" cy="8" r="1.8"/></svg><span>${tr(this.locale, "editorPreviewBtn")}</span>${dirty ? '<span class="remu-doc-dirty-dot"></span>' : ""}`
      : `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"><path d="M11.3 2.3l2.4 2.4-7.9 7.9-3.1.7.7-3.1 7.9-7.9z"/></svg><span>${tr(this.locale, "editorEditBtn")}</span>`;
  }

  // ── Part A: Local Same-Origin EmbedPDF (In-Page Shadow DOM, Zero Iframe) ──

  /**
   * Load bundled EmbedPDF v3 ESM, Web Workers, and PDFium WASM once from CodexHost's
   * same-origin extension asset route (`/api/extensions/assets/remu-studio/...`).
   * Workers are materialized as same-origin Blob URLs so WKWebView/Safari never drops
   * HttpOnly cookies when spawning module workers, and zero external network calls occur.
   */
  private ensureEmbedPdfRuntime(): Promise<EmbedPdfRuntime> {
    if (this.embedPdfRuntime) return Promise.resolve(this.embedPdfRuntime);
    if (this.embedPdfRuntimePromise) return this.embedPdfRuntimePromise;

    const entryUrl = resolveExtensionAssetUrl("embedpdf/embedpdf.mjs");
    const workerUrl = resolveExtensionAssetUrl("embedpdf/embedpdf-worker.mjs");
    const encoderUrl = resolveExtensionAssetUrl("embedpdf/encoder-worker.mjs");
    const wasmJsonUrl = resolveExtensionAssetUrl("assets/embedpdf/wasm.json");

    this.embedPdfRuntimePromise = (async () => {
      const [, wasmRes, workerRes, encoderRes] = await Promise.all([
        customElements.get("embedpdf-viewer")
          ? Promise.resolve()
          : import(/* @vite-ignore */ entryUrl),
        fetch(wasmJsonUrl, { credentials: "same-origin" }),
        fetch(workerUrl, { credentials: "same-origin" }),
        fetch(encoderUrl, { credentials: "same-origin" }),
      ]);

      if (!wasmRes.ok) throw new Error(`Failed to load local PDFium WASM (HTTP ${wasmRes.status})`);
      if (!workerRes.ok) throw new Error(`Failed to load local EmbedPDF worker (HTTP ${workerRes.status})`);
      if (!encoderRes.ok) throw new Error(`Failed to load local encoder worker (HTTP ${encoderRes.status})`);

      const [wasmPayload, workerText, encoderText] = await Promise.all([
        wasmRes.json() as Promise<{ wasmGzBase64?: string }>,
        workerRes.text(),
        encoderRes.text(),
      ]);
      if (!wasmPayload?.wasmGzBase64) {
        throw new Error("Local assets/embedpdf/wasm.json is missing wasmGzBase64");
      }

      const wasmBytes = await gunzipBase64(wasmPayload.wasmGzBase64);
      this.abort.signal.throwIfAborted();
      const workerBlobUrl = URL.createObjectURL(
        new Blob([workerText], { type: "text/javascript; charset=utf-8" }),
      );
      const encoderWorkerBlobUrl = URL.createObjectURL(
        new Blob([encoderText], { type: "text/javascript; charset=utf-8" }),
      );

      const runtime: EmbedPdfRuntime = { wasmBytes, workerBlobUrl, encoderWorkerBlobUrl };
      this.embedPdfRuntime = runtime;
      return runtime;
    })();

    this.embedPdfRuntimePromise.catch(() => {
      this.embedPdfRuntimePromise = null;
    });
    return this.embedPdfRuntimePromise;
  }

  private async fetchWorkspaceBytes(
    addr: ParsedDshFileAddress,
    signal: AbortSignal,
    overridePath?: string,
  ): Promise<ArrayBuffer> {
    if (addr.scope === "session") {
      const remote = isRemoteSessionId(addr.sessionId) || Boolean(this.opts.isSessionRemote?.(addr.sessionId));
      const dlUrl = buildWorkspaceDownloadUrl(
        addr.sessionId,
        overridePath ?? addr.path,
        document.baseURI,
        remote,
      );
      const res = await fetch(dlUrl, { credentials: "same-origin", signal });
      if (!res.ok) {
        const detail = await res.text().then((t) => t.trim().slice(0, 180)).catch(() => "");
        throw new WorkspaceFetchError(
          res.status,
          detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status} fetching file`,
        );
      }
      return await res.arrayBuffer();
    }

    // Fallback for `dsh-resource://file/absolute/...`: read local file bytes via extension backend.
    if (!this.opts.backend) {
      throw new Error("Unsupported file resource address (backend unavailable).");
    }
    return await readPreviewBytes(this.opts.backend, overridePath ?? addr.path, signal);
  }

  async createPdfViewer(pdfFile: File, path: string, signal: AbortSignal): Promise<HTMLElement | null> {
    if (!this.enableEmbedPdf) return null;
    const task = this.opts.getActiveSessionId();
    const runtime = await this.ensureEmbedPdfRuntime();
    if (this.abort.signal.aborted || signal.aborted || !this.enableEmbedPdf) return null;
    const overlay = document.createElement("div");
    overlay.className = "remu-embedpdf-overlay";
    const viewer = this.buildPdfViewer(pdfFile, runtime);
    overlay.append(viewer);
    this.reviews.mount(viewer, path, task, this.locale, signal);
    return overlay;
  }

  private buildPdfViewer(pdfFile: File, runtime: EmbedPdfRuntime): EmbedPdfViewerElement {
    const viewer = document.createElement("embedpdf-viewer") as EmbedPdfViewerElement;
    viewer.className = "remu-embedpdf-element";
    viewer.config = {
      src: pdfFile,
      theme: this.isDark ? "dark" : "light",
      locale: this.locale,
      engine: {
        wasmBinary: runtime.wasmBytes.slice(0),
        worker: runtime.workerBlobUrl,
        encoderWorker: runtime.encoderWorkerBlobUrl,
      },
    };
    return viewer;
  }

  private async mountEmbedPdf(
    rec: EnhancedPreviewRecord,
    opts: { readonly autoFallback?: boolean } = {},
  ): Promise<void> {
    const body = rec.el.querySelector<HTMLElement>("[data-textpreview-body]");
    const addr = parseDshFileAddress(rec.url);
    if (!body || !addr) return;
    if (rec.pdfSession) return;

    const mountUrl = rec.url;
    const viewerId = `epdf-${++viewerSeq}`;
    const ac = new AbortController();
    const fileName = fileNameFromPath(addr.path);
    const task = addr.scope === "session" ? addr.sessionId : this.opts.getActiveSessionId();

    const overlay = document.createElement("div");
    overlay.className = "remu-embedpdf-overlay";
    overlay.dataset.remuEmbedpdfViewer = viewerId;

    const veil = document.createElement("div");
    veil.className = "remu-embedpdf-veil";
    veil.innerHTML = `<span class="remu-pane-loading-dot"></span><span>${tr(this.locale, "pdfLoadingEmbed")}</span>`;

    overlay.append(veil);
    body.append(overlay);
    safeMark(this.opts.dom, rec.el, "embedpdf-active");

    const session: EmbedPdfSession = {
      viewerId,
      overlay,
      veil,
      viewerEl: null,
      failsafeTimer: null,
      fileName,
      abort: ac,
    };
    rec.pdfSession = session;

    try {
      const [runtime, buffer] = await Promise.all([
        this.ensureEmbedPdfRuntime(),
        this.fetchWorkspaceBytes(addr, ac.signal),
      ]);
      if (ac.signal.aborted || rec.pdfSession !== session || !rec.el.isConnected || rec.url !== mountUrl) {
        return;
      }
      const viewerEl = this.buildPdfViewer(new File([buffer], fileName, { type: "application/pdf" }), runtime);
      viewerEl.addEventListener("epdf:ready", () => {
        if (session.failsafeTimer !== null) {
          window.clearTimeout(session.failsafeTimer);
          session.failsafeTimer = null;
        }
        veil.hidden = true;
      });
      session.viewerEl = viewerEl;
      overlay.insertBefore(viewerEl, veil);
      const displayPath = this.resolveTargetPath(rec)?.path;
      const source = displayPath && isAbsoluteFilePath(displayPath) ? displayPath : addr.path;
      this.reviews.mount(viewerEl, source, task, this.locale, ac.signal);
      // Failsafe reveal in case epdf:ready fired before listener attachment or silently.
      session.failsafeTimer = window.setTimeout(() => {
        session.failsafeTimer = null;
        if (rec.pdfSession === session) veil.hidden = true;
      }, 1200);
    } catch (err) {
      if (ac.signal.aborted || rec.pdfSession !== session) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (opts.autoFallback) {
        // Gracefully reveal CodexHost's native PDF preview / error card instead of trapping behind a dead overlay!
        rec.preferNativePdf = true;
        this.teardownPdf(rec);
        this.updatePdfToggleLabel(rec);
        this.showInlineToast(rec.el, `${tr(this.locale, "pdfFallbackNotice")} (${msg})`, false);
        return;
      }
      veil.hidden = false;
      veil.replaceChildren();
      const errBox = document.createElement("div");
      errBox.className = "remu-embedpdf-err";
      const errSpan = document.createElement("span");
      errSpan.textContent = `${tr(this.locale, "pdfLoadFailed")}: ${msg}`;
      const fallbackBtn = document.createElement("button");
      fallbackBtn.type = "button";
      fallbackBtn.className = "remu-editor-btn";
      fallbackBtn.textContent = tr(this.locale, "pdfUseNativeBtn");
      fallbackBtn.addEventListener("click", () => {
        rec.preferNativePdf = true;
        this.teardownPdf(rec);
        this.updatePdfToggleLabel(rec);
      });
      errBox.append(errSpan, fallbackBtn);
      veil.append(errBox);
    }
  }

  private async reloadPdfBytes(rec: EnhancedPreviewRecord): Promise<void> {
    const session = rec.pdfSession;
    const addr = parseDshFileAddress(rec.url);
    if (!session || !session.viewerEl || !addr) return;
    try {
      const buffer = await this.fetchWorkspaceBytes(addr, session.abort.signal);
      if (session.abort.signal.aborted || rec.pdfSession !== session || !session.viewerEl) return;
      const pdfFile = new File([buffer], session.fileName, { type: "application/pdf" });
      session.viewerEl.theme = this.isDark ? "dark" : "light";
      session.viewerEl.locale = this.locale;
      session.viewerEl.src = pdfFile;
    } catch {
      // Keep current document rendered if reload fails transiently.
    }
  }

  private syncEmbedPdfTheme(session: EmbedPdfSession): void {
    if (!session.viewerEl) return;
    session.viewerEl.theme = this.isDark ? "dark" : "light";
    session.viewerEl.locale = this.locale;
  }

  private teardownPdf(rec: EnhancedPreviewRecord): void {
    if (rec.pdfSession) {
      rec.pdfSession.abort.abort();
      if (rec.pdfSession.failsafeTimer !== null) {
        window.clearTimeout(rec.pdfSession.failsafeTimer);
        rec.pdfSession.failsafeTimer = null;
      }
      rec.pdfSession.viewerEl = null;
      rec.pdfSession.overlay.remove();
      rec.pdfSession = null;
    }
    safeUnmark(this.opts.dom, rec.el, "embedpdf-active");
  }

  // ── Part B: Inline Text File Editor & Saver ──

  private resolveTargetPath(rec: EnhancedPreviewRecord): {
    path: string;
    candidatePaths: readonly string[];
    cwd?: string;
    isRemote: boolean;
    addr?: ParsedDshFileAddress;
  } | null {
    const addr = parseDshFileAddress(rec.url);
    const isRemote = Boolean(
      (addr?.scope === "session" &&
        (isRemoteSessionId(addr.sessionId) || this.opts.isSessionRemote?.(addr.sessionId))) ||
        (addr?.scope === "absolute" && this.opts.isActiveSessionRemote?.()),
    );
    const pathEl = rec.el.querySelector<HTMLElement>("[data-textpreview-path]");
    const labelTitle =
      pathEl?.getAttribute("title")?.trim() ||
      pathEl?.textContent?.trim() ||
      "";
    const addrPath = addr?.path || "";

    const candidatePaths = collectCandidatePaths(labelTitle, addrPath);
    if (candidatePaths.length === 0) return null;

    const chosen = candidatePaths[0];
    const sessionCwd =
      addr?.scope === "session" ? this.opts.getSessionCwd?.(addr.sessionId) : undefined;
    const cwd = sessionCwd || this.opts.getActiveCwd();
    return { path: chosen, candidatePaths, cwd, isRemote, addr };
  }

  private async readFromWorkspaceDownload(
    addr: Extract<ParsedDshFileAddress, { scope: "session" }>,
    candidatePaths: readonly string[],
    displayPath: string,
    readonlyMode: Exclude<ReadonlyMode, "none">,
  ): Promise<{ payload: ReadTextPayload; readonlyMode: ReadonlyMode }> {
    const pathsToTry: string[] = [addr.path];
    for (const c of candidatePaths) {
      if (c && !pathsToTry.includes(c)) pathsToTry.push(c);
    }

    let lastErr: unknown;
    for (const candidate of pathsToTry) {
      try {
        const ac = new AbortController();
        const buf = await this.fetchWorkspaceBytes(addr, ac.signal, candidate);
        const bytes = new Uint8Array(buf);
        const { content, encoding, hasBom } = decodeTextBytesInBrowser(bytes);
        return {
          readonlyMode,
          payload: {
            absolutePath: displayPath || candidate,
            content,
            mtimeMs: Date.now(),
            size: bytes.byteLength,
            sha256: "",
            eol: /\r\n/u.test(content) ? "CRLF" : "LF",
            hasBom,
            encoding,
          },
        };
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  private async readFullTextForEditor(target: {
    path: string;
    candidatePaths: readonly string[];
    cwd?: string;
    isRemote: boolean;
    addr?: ParsedDshFileAddress;
  }): Promise<{ payload: ReadTextPayload; readonlyMode: ReadonlyMode }> {
    if (target.isRemote && target.addr?.scope === "session") {
      return await this.readFromWorkspaceDownload(
        target.addr,
        target.candidatePaths,
        target.path,
        "remote",
      );
    }

    if (!this.opts.backend) {
      if (target.addr?.scope === "session") {
        return await this.readFromWorkspaceDownload(
          target.addr,
          target.candidatePaths,
          target.path,
          "workspace",
        );
      }
      throw new Error(tr(this.locale, "editorBackendUnavailable"));
    }

    let lastErr: unknown;
    for (const candidate of target.candidatePaths) {
      const candidateCwd = isAbsoluteFilePath(candidate) ? undefined : target.cwd;
      try {
        const payload = await readPreviewText(this.opts.backend, candidate, candidateCwd, this.abort.signal);
        return { payload, readonlyMode: "none" };
      } catch (err) {
        lastErr = err;
      }
    }

    // Fallback: if local path resolution failed (e.g., different worktree cwd, remote peer without prefix,
    // or inaccessible folder), fall back to CodexHost's own workspace stream!
    if (target.addr?.scope === "session") {
      try {
        return await this.readFromWorkspaceDownload(
          target.addr,
          target.candidatePaths,
          target.path,
          target.isRemote ? "remote" : "workspace",
        );
      } catch {
        // Surface original local error below so diagnostics stay clear.
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  private async writeFullTextFromEditor(
    ed: EditorSession,
    content: string,
    force = false,
  ): Promise<
    | { ok: true; absolutePath: string; mtimeMs: number; size: number; sha256: string }
    | { ok: false; conflict: true }
  > {
    if (!this.opts.backend) throw new Error(tr(this.locale, "editorBackendUnavailable"));
    const payload = {
      path: ed.absolutePath || "",
      ...(ed.cwd ? { cwd: ed.cwd } : {}),
      content,
      ...(ed.expectedSha256 ? { expectedSha256: ed.expectedSha256 } : {}),
      ...(ed.expectedMtimeMs !== undefined ? { expectedMtimeMs: ed.expectedMtimeMs } : {}),
      force,
      preserveBom: ed.preserveBom,
      encoding: ed.encoding,
    };

    const byteLen = new TextEncoder().encode(content).byteLength;
    if (byteLen > MAX_RPC_WRITE_BYTES) {
      const httpInfo = (await this.opts.backend.invoke("file.httpInfo")) as {
        origin: string;
        token: string;
      };
      const httpRes = await fetch(`${httpInfo.origin}/api/file/write`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-remu-token": httpInfo.token,
        },
        body: JSON.stringify(payload),
      });
      const json = (await httpRes.json()) as Record<string, unknown>;
      if (!httpRes.ok || typeof json.error === "string") {
        throw new Error(String(json.error || `HTTP ${httpRes.status}`));
      }
      return json as ReturnType<DocumentPreviewEnhancer["writeFullTextFromEditor"]> extends Promise<infer T>
        ? T
        : never;
    }

    return (await this.opts.backend.invoke("file.writeText", payload)) as
      | { ok: true; absolutePath: string; mtimeMs: number; size: number; sha256: string }
      | { ok: false; conflict: true };
  }

  private async openTextEditor(rec: EnhancedPreviewRecord): Promise<void> {
    if (rec.editorSession || rec.el.dataset.textpreviewMode === "edit") return;
    const native = nativeEditTab(rec.el);
    if (native) {
      native.click();
      return;
    }
    const body = rec.el.querySelector<HTMLElement>("[data-textpreview-body]");
    const target = this.resolveTargetPath(rec);
    if (!body || !target) return;

    const openingUrl = rec.url;
    const loadingOverlay = document.createElement("div");
    loadingOverlay.className = "remu-editor-overlay is-loading";
    loadingOverlay.innerHTML = `<div class="remu-embedpdf-veil"><span class="remu-pane-loading-dot"></span><span>${tr(this.locale, "editorLoading")}</span></div>`;
    body.append(loadingOverlay);
    safeMark(this.opts.dom, rec.el, "text-editing");

    let loaded: { payload: ReadTextPayload; readonlyMode: ReadonlyMode };
    try {
      loaded = await this.readFullTextForEditor(target);
    } catch (err) {
      loadingOverlay.remove();
      safeUnmark(this.opts.dom, rec.el, "text-editing");
      const msg = err instanceof Error ? err.message : String(err);
      this.showInlineToast(rec.el, `${tr(this.locale, "editorOpenFailed")}: ${msg}`, true);
      return;
    }

    if (!rec.el.isConnected || rec.url !== openingUrl) {
      loadingOverlay.remove();
      return;
    }

    loadingOverlay.remove();
    if (hasNativeEditor(rec.el)) {
      safeUnmark(this.opts.dom, rec.el, "text-editing");
      return;
    }
    const { payload, readonlyMode } = loaded;
    const readOnlyRemote = readonlyMode !== "none";
    const encoding: TextFileEncoding = payload.encoding ?? "utf-8";
    const fileName = fileNameFromPath(payload.absolutePath || target.path);

    const overlay = document.createElement("div");
    overlay.className = "remu-editor-overlay";
    overlay.dataset.remuTextEditor = "1";

    // ── Toolbar ──
    const toolbar = document.createElement("div");
    toolbar.className = "remu-editor-toolbar";

    const leftMeta = document.createElement("div");
    leftMeta.className = "remu-editor-toolbar-left";

    const dirtyEl = document.createElement("span");
    dirtyEl.className = "remu-editor-dirty-badge";
    dirtyEl.textContent =
      readonlyMode === "remote"
        ? tr(this.locale, "editorRemoteReadonly")
        : readonlyMode === "workspace"
          ? tr(this.locale, "editorWorkspaceReadonly")
          : tr(this.locale, "editorCleanState");

    const metaEl = document.createElement("span");
    metaEl.className = "remu-editor-meta-pill";
    metaEl.textContent = `${formatEncodingLabel(encoding)} · ${payload.eol} · ${formatByteSize(payload.size)}`;

    leftMeta.append(dirtyEl, metaEl);

    const rightBtns = document.createElement("div");
    rightBtns.className = "remu-editor-toolbar-right";

    const modKey =
      typeof navigator !== "undefined" && /mac|iphone|ipad|ipod/iu.test(navigator.platform || navigator.userAgent || "")
        ? "⌘"
        : "Ctrl+";

    const findToggleBtn = document.createElement("button");
    findToggleBtn.type = "button";
    findToggleBtn.className = "remu-editor-btn";
    findToggleBtn.title = `${tr(this.locale, "editorFindReplace")} (${modKey}F)`;
    findToggleBtn.textContent = tr(this.locale, "editorFindBtn");

    const wrapBtn = document.createElement("button");
    wrapBtn.type = "button";
    wrapBtn.className = "remu-editor-btn";
    wrapBtn.textContent = tr(this.locale, "editorWrapBtn");

    const revertBtn = document.createElement("button");
    revertBtn.type = "button";
    revertBtn.className = "remu-editor-btn";
    revertBtn.textContent = tr(this.locale, "editorRevertBtn");
    revertBtn.disabled = true;

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "remu-editor-btn is-primary";
    saveBtn.dataset.remuEditorSave = "1";
    saveBtn.textContent = readOnlyRemote
      ? tr(this.locale, "editorDownloadBtn")
      : `${tr(this.locale, "editorSaveBtn")} (${modKey}S)`;
    if (!readOnlyRemote) saveBtn.disabled = true;

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "remu-editor-btn";
    copyBtn.textContent = tr(this.locale, "editorCopyBtn");

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-editor-btn";
    closeBtn.dataset.remuEditorClose = "1";
    closeBtn.textContent = tr(this.locale, "editorPreviewBtn");

    rightBtns.append(findToggleBtn, wrapBtn, revertBtn);
    if (readOnlyRemote) rightBtns.append(copyBtn);
    rightBtns.append(saveBtn, closeBtn);
    toolbar.append(leftMeta, rightBtns);

    // ── Remote / Workspace Read-Only Notice ──
    const remoteBanner = document.createElement("div");
    remoteBanner.className = "remu-editor-notice";
    remoteBanner.hidden = !readOnlyRemote;
    remoteBanner.textContent =
      readonlyMode === "workspace"
        ? tr(this.locale, "editorWorkspaceReadonlyNotice")
        : tr(this.locale, "editorRemoteNotice");

    // ── Conflict Banner (optimistic concurrency guard) ──
    const conflictBanner = document.createElement("div");
    conflictBanner.className = "remu-editor-conflict";
    conflictBanner.hidden = true;
    const conflictText = document.createElement("span");
    conflictText.textContent = tr(this.locale, "editorConflictMsg");
    const conflictActions = document.createElement("div");
    conflictActions.className = "remu-editor-conflict-actions";
    const reloadDiskBtn = document.createElement("button");
    reloadDiskBtn.type = "button";
    reloadDiskBtn.className = "remu-editor-btn";
    reloadDiskBtn.textContent = tr(this.locale, "editorReloadDisk");
    const forceOverwriteBtn = document.createElement("button");
    forceOverwriteBtn.type = "button";
    forceOverwriteBtn.className = "remu-editor-btn is-danger";
    forceOverwriteBtn.textContent = tr(this.locale, "editorForceSave");
    conflictActions.append(reloadDiskBtn, forceOverwriteBtn);
    conflictBanner.append(conflictText, conflictActions);

    // ── Collapsible Find & Replace Bar ──
    const findBar = document.createElement("div");
    findBar.className = "remu-editor-findbar";
    findBar.hidden = true;

    const findInput = document.createElement("input");
    findInput.type = "text";
    findInput.className = "remu-editor-find-input";
    findInput.placeholder = tr(this.locale, "editorFindPlaceholder");

    const caseBtn = document.createElement("button");
    caseBtn.type = "button";
    caseBtn.className = "remu-editor-btn is-compact";
    caseBtn.title = tr(this.locale, "editorMatchCase");
    caseBtn.textContent = "Aa";

    const findCountEl = document.createElement("span");
    findCountEl.className = "remu-editor-find-count";
    findCountEl.textContent = "0/0";

    const prevBtn = document.createElement("button");
    prevBtn.type = "button";
    prevBtn.className = "remu-editor-btn is-compact";
    prevBtn.title = tr(this.locale, "editorPrevMatch");
    prevBtn.textContent = "↑";

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "remu-editor-btn is-compact";
    nextBtn.title = tr(this.locale, "editorNextMatch");
    nextBtn.textContent = "↓";

    const replaceInput = document.createElement("input");
    replaceInput.type = "text";
    replaceInput.className = "remu-editor-find-input";
    replaceInput.placeholder = tr(this.locale, "editorReplacePlaceholder");

    const replaceOneBtn = document.createElement("button");
    replaceOneBtn.type = "button";
    replaceOneBtn.className = "remu-editor-btn is-compact";
    replaceOneBtn.textContent = tr(this.locale, "editorReplaceOne");

    const replaceAllBtn = document.createElement("button");
    replaceAllBtn.type = "button";
    replaceAllBtn.className = "remu-editor-btn is-compact";
    replaceAllBtn.textContent = tr(this.locale, "editorReplaceAll");

    const closeFindBtn = document.createElement("button");
    closeFindBtn.type = "button";
    closeFindBtn.className = "remu-editor-btn is-compact";
    closeFindBtn.textContent = "×";

    findBar.append(
      findInput,
      caseBtn,
      findCountEl,
      prevBtn,
      nextBtn,
      replaceInput,
      replaceOneBtn,
      replaceAllBtn,
      closeFindBtn,
    );

    // ── Editor Main Area (Line Numbers + Textarea) ──
    const surface = document.createElement("div");
    surface.className = "remu-editor-surface";

    const gutter = document.createElement("div");
    gutter.className = "remu-editor-gutter";
    gutter.setAttribute("aria-hidden", "true");

    const textarea = document.createElement("textarea");
    textarea.className = "remu-editor-textarea";
    textarea.spellcheck = false;
    textarea.autocapitalize = "off";
    textarea.autocomplete = "off";
    textarea.setAttribute("aria-label", fileName);
    textarea.value = payload.content;

    surface.append(gutter, textarea);

    // ── Bottom Status Bar ──
    const statusEl = document.createElement("div");
    statusEl.className = "remu-editor-statusbar";

    overlay.append(toolbar, remoteBanner, conflictBanner, findBar, surface, statusEl);
    body.append(overlay);

    const ed: EditorSession = {
      overlay,
      textarea,
      gutter,
      saveBtn,
      revertBtn,
      dirtyEl,
      metaEl,
      statusEl,
      conflictBanner,
      findBar,
      findInput,
      replaceInput,
      findCountEl,
      caseBtn,
      wrapBtn,
      readOnlyRemote,
      readonlyMode,
      absolutePath: payload.absolutePath,
      fileName,
      cwd: target.cwd,
      preserveBom: payload.hasBom,
      encoding,
      originalContent: payload.content,
      expectedSha256: payload.sha256 || undefined,
      expectedMtimeMs: payload.mtimeMs,
      eol: payload.eol,
      saving: false,
      wrapped: false,
      caseSensitive: false,
      savedToastTimer: null,
    };

    rec.editorSession = ed;
    this.updateEditButtonLabel(rec);
    this.refreshEditorUi(rec, ed);

    // Sync gutter scroll with textarea scroll.
    textarea.addEventListener("scroll", () => {
      gutter.scrollTop = textarea.scrollTop;
    });

    textarea.addEventListener("input", () => {
      this.refreshEditorUi(rec, ed);
      if (!ed.findBar.hidden) this.updateFindMatchCount(ed);
    });
    textarea.addEventListener("keyup", () => this.updateStatusBar(ed));
    textarea.addEventListener("mouseup", () => this.updateStatusBar(ed));

    // Editor keyboard shortcuts (⌘S Save, ⌘F Find, Tab/Shift+Tab indent, Esc).
    overlay.addEventListener("keydown", (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "s") {
        event.preventDefault();
        event.stopPropagation();
        if (ed.readOnlyRemote) this.downloadEditedFile(ed);
        else void this.saveEditor(rec, ed, false);
        return;
      }
      if (mod && event.key.toLowerCase() === "f") {
        event.preventDefault();
        event.stopPropagation();
        this.openFindBar(ed);
        return;
      }
      if (event.key === "Escape") {
        event.stopPropagation();
        if (!ed.findBar.hidden) {
          ed.findBar.hidden = true;
          ed.textarea.focus();
        } else {
          this.requestCloseEditor(rec);
        }
        return;
      }
      if (event.key === "Tab" && document.activeElement === textarea) {
        event.preventDefault();
        this.handleTabIndent(textarea, event.shiftKey);
        this.refreshEditorUi(rec, ed);
      }
    });

    findToggleBtn.addEventListener("click", () => {
      if (ed.findBar.hidden) this.openFindBar(ed);
      else {
        ed.findBar.hidden = true;
        ed.textarea.focus();
      }
    });

    wrapBtn.addEventListener("click", () => {
      ed.wrapped = !ed.wrapped;
      ed.overlay.classList.toggle("is-wrapped", ed.wrapped);
      wrapBtn.classList.toggle("is-active", ed.wrapped);
    });

    revertBtn.addEventListener("click", () => {
      ed.textarea.value = ed.originalContent;
      ed.conflictBanner.hidden = true;
      this.refreshEditorUi(rec, ed);
      ed.textarea.focus();
    });

    copyBtn.addEventListener("click", () => {
      void navigator.clipboard?.writeText(ed.textarea.value).then(() => {
        this.flashSavedStatus(ed, tr(this.locale, "editorCopied"));
      });
    });

    saveBtn.addEventListener("click", () => {
      if (ed.readOnlyRemote) this.downloadEditedFile(ed);
      else void this.saveEditor(rec, ed, false);
    });

    closeBtn.addEventListener("click", () => this.requestCloseEditor(rec));

    reloadDiskBtn.addEventListener("click", () => {
      void this.reloadEditorFromDisk(rec, ed);
    });
    forceOverwriteBtn.addEventListener("click", () => {
      void this.saveEditor(rec, ed, true);
    });

    // Find & Replace bindings
    findInput.addEventListener("input", () => this.updateFindMatchCount(ed));
    findInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        this.jumpFindMatch(ed, e.shiftKey ? -1 : 1);
      }
    });
    caseBtn.addEventListener("click", () => {
      ed.caseSensitive = !ed.caseSensitive;
      caseBtn.classList.toggle("is-active", ed.caseSensitive);
      this.updateFindMatchCount(ed);
    });
    prevBtn.addEventListener("click", () => this.jumpFindMatch(ed, -1));
    nextBtn.addEventListener("click", () => this.jumpFindMatch(ed, 1));
    replaceOneBtn.addEventListener("click", () => {
      this.replaceCurrentMatch(rec, ed);
    });
    replaceAllBtn.addEventListener("click", () => {
      this.replaceAllMatches(rec, ed);
    });
    closeFindBtn.addEventListener("click", () => {
      ed.findBar.hidden = true;
      ed.textarea.focus();
    });

    textarea.focus();
    textarea.setSelectionRange(0, 0);
    this.updateStatusBar(ed);
  }

  private refreshEditorUi(rec: EnhancedPreviewRecord, ed: EditorSession): void {
    const val = ed.textarea.value;
    const dirty = val !== ed.originalContent;

    if (!ed.readOnlyRemote) {
      ed.saveBtn.disabled = ed.saving || !dirty;
      ed.dirtyEl.textContent = ed.saving
        ? tr(this.locale, "editorSaving")
        : dirty
          ? tr(this.locale, "editorDirtyState")
          : tr(this.locale, "editorCleanState");
      ed.dirtyEl.classList.toggle("is-dirty", dirty);
    }
    ed.revertBtn.disabled = ed.saving || !dirty;

    // Render line numbers efficiently.
    const lineCount = val.split("\n").length;
    const existingLines = Number(ed.gutter.dataset.lineCount || "0");
    if (existingLines !== lineCount) {
      const nums: string[] = [];
      for (let i = 1; i <= lineCount; i++) nums.push(String(i));
      ed.gutter.textContent = nums.join("\n");
      ed.gutter.dataset.lineCount = String(lineCount);
    }

    this.updateEditButtonLabel(rec);
    this.updateStatusBar(ed);
  }

  private updateStatusBar(ed: EditorSession): void {
    const ta = ed.textarea;
    const pos = ta.selectionStart ?? 0;
    const before = ta.value.slice(0, pos);
    const lines = before.split("\n");
    const ln = lines.length;
    const col = lines[lines.length - 1].length + 1;
    const totalLines = ta.value.split("\n").length;
    const selLen = Math.max(0, (ta.selectionEnd ?? pos) - pos);
    const selPart = selLen > 0 ? ` · ${selLen} ${tr(this.locale, "editorSelectedChars")}` : "";
    const bytes = new TextEncoder().encode(ta.value).byteLength;
    ed.statusEl.textContent = `Ln ${ln}, Col ${col}${selPart}  |  ${totalLines} ${tr(this.locale, "editorLines")}  |  ${formatByteSize(bytes)}  |  ${ed.absolutePath || ed.fileName}`;
  }

  private handleTabIndent(ta: HTMLTextAreaElement, dedent: boolean): void {
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const value = ta.value;

    if (start === end && !dedent) {
      ta.setRangeText("  ", start, end, "end");
      return;
    }

    const lineStart = value.lastIndexOf("\n", start - 1) + 1;
    const lineEndIdx = value.indexOf("\n", end);
    const blockEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
    const block = value.slice(lineStart, blockEnd);
    const lines = block.split("\n");

    let firstLineDelta = 0;
    const nextLines = lines.map((line, i) => {
      if (dedent) {
        if (line.startsWith("  ")) {
          if (i === 0) firstLineDelta = -2;
          return line.slice(2);
        }
        if (line.startsWith("\t") || line.startsWith(" ")) {
          if (i === 0) firstLineDelta = -1;
          return line.slice(1);
        }
        return line;
      }
      if (i === 0) firstLineDelta = 2;
      return `  ${line}`;
    });

    const replaced = nextLines.join("\n");
    ta.setRangeText(replaced, lineStart, blockEnd, "select");
    const newStart = Math.max(lineStart, start + firstLineDelta);
    const newEnd = Math.max(newStart, lineStart + replaced.length);
    ta.setSelectionRange(newStart, newEnd);
  }

  private openFindBar(ed: EditorSession): void {
    ed.findBar.hidden = false;
    const sel = ed.textarea.value.slice(ed.textarea.selectionStart, ed.textarea.selectionEnd);
    if (sel && !sel.includes("\n") && sel.length <= 120) {
      ed.findInput.value = sel;
    }
    ed.findInput.focus();
    ed.findInput.select();
    this.updateFindMatchCount(ed);
  }

  private findAllMatches(ed: EditorSession): Array<{ start: number; end: number }> {
    const query = ed.findInput.value;
    if (!query) return [];
    const flags = ed.caseSensitive ? "g" : "gi";
    const re = new RegExp(escapeRegExp(query), flags);
    const matches: Array<{ start: number; end: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(ed.textarea.value)) !== null) {
      matches.push({ start: m.index, end: m.index + m[0].length });
      if (matches.length >= 5000) break;
    }
    return matches;
  }

  private updateFindMatchCount(ed: EditorSession): void {
    const matches = this.findAllMatches(ed);
    if (matches.length === 0) {
      ed.findCountEl.textContent = "0/0";
      return;
    }
    const curStart = ed.textarea.selectionStart;
    const idx = matches.findIndex((m) => m.start === curStart);
    ed.findCountEl.textContent = `${idx >= 0 ? idx + 1 : 0}/${matches.length}`;
  }

  private jumpFindMatch(ed: EditorSession, direction: 1 | -1): void {
    const matches = this.findAllMatches(ed);
    if (matches.length === 0) {
      ed.findCountEl.textContent = "0/0";
      return;
    }
    const curPos = direction === 1 ? ed.textarea.selectionEnd : ed.textarea.selectionStart;
    let targetIdx = 0;
    if (direction === 1) {
      const next = matches.findIndex((m) => m.start >= curPos);
      targetIdx = next >= 0 ? next : 0;
    } else {
      let prev = -1;
      for (let i = matches.length - 1; i >= 0; i--) {
        if (matches[i].start < curPos) {
          prev = i;
          break;
        }
      }
      targetIdx = prev >= 0 ? prev : matches.length - 1;
    }
    const match = matches[targetIdx];
    ed.textarea.focus();
    ed.textarea.setSelectionRange(match.start, match.end);
    ed.findCountEl.textContent = `${targetIdx + 1}/${matches.length}`;
    this.updateStatusBar(ed);
  }

  private replaceCurrentMatch(rec: EnhancedPreviewRecord, ed: EditorSession): void {
    const query = ed.findInput.value;
    if (!query) return;
    const ta = ed.textarea;
    const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
    const matchesCurrent = ed.caseSensitive
      ? sel === query
      : sel.toLowerCase() === query.toLowerCase();
    if (!matchesCurrent) {
      this.jumpFindMatch(ed, 1);
      return;
    }
    ta.setRangeText(ed.replaceInput.value, ta.selectionStart, ta.selectionEnd, "end");
    this.refreshEditorUi(rec, ed);
    this.jumpFindMatch(ed, 1);
  }

  private replaceAllMatches(rec: EnhancedPreviewRecord, ed: EditorSession): void {
    const query = ed.findInput.value;
    if (!query) return;
    const re = new RegExp(escapeRegExp(query), ed.caseSensitive ? "g" : "gi");
    const next = ed.textarea.value.replace(re, () => ed.replaceInput.value);
    if (next !== ed.textarea.value) {
      ed.textarea.value = next;
      this.refreshEditorUi(rec, ed);
    }
    this.updateFindMatchCount(ed);
  }

  private async saveEditor(
    rec: EnhancedPreviewRecord,
    ed: EditorSession,
    force: boolean,
  ): Promise<void> {
    if (ed.saving || ed.readOnlyRemote) return;
    ed.saving = true;
    ed.conflictBanner.hidden = true;
    this.refreshEditorUi(rec, ed);

    try {
      const content = ed.textarea.value;
      const res = await this.writeFullTextFromEditor(ed, content, force);
      if (!rec.el.isConnected || rec.editorSession !== ed) return;

      if (!res.ok && res.conflict) {
        ed.conflictBanner.hidden = false;
        return;
      }

      if (res.ok) {
        ed.originalContent = content;
        ed.expectedSha256 = res.sha256;
        ed.expectedMtimeMs = res.mtimeMs;
        ed.metaEl.textContent = `${formatEncodingLabel(ed.encoding)} · ${ed.eol} · ${formatByteSize(res.size)}`;
        if (ed.textarea.value !== content) return;
        this.flashSavedStatus(ed, tr(this.locale, "editorSavedOk"));

        // Trigger CodexHost's native reload button so Markdown / Code / Plain preview refreshes instantly!
        const reloadBtn = rec.el.querySelector<HTMLButtonElement>('[data-textpreview-tool="reload"]');
        reloadBtn?.click();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showInlineToast(rec.el, `${tr(this.locale, "editorSaveFailed")}: ${msg}`, true);
    } finally {
      ed.saving = false;
      if (rec.editorSession === ed) this.refreshEditorUi(rec, ed);
    }
  }

  private async reloadEditorFromDisk(rec: EnhancedPreviewRecord, ed: EditorSession): Promise<void> {
    const target = this.resolveTargetPath(rec);
    if (!target) return;
    try {
      const { payload } = await this.readFullTextForEditor(target);
      if (rec.editorSession !== ed) return;
      ed.originalContent = payload.content;
      ed.textarea.value = payload.content;
      ed.expectedSha256 = payload.sha256;
      ed.expectedMtimeMs = payload.mtimeMs;
      ed.eol = payload.eol;
      ed.conflictBanner.hidden = true;
      ed.metaEl.textContent = `${formatEncodingLabel(payload.encoding ?? ed.encoding)} · ${payload.eol} · ${formatByteSize(payload.size)}`;
      this.refreshEditorUi(rec, ed);
      this.flashSavedStatus(ed, tr(this.locale, "editorReloadedDisk"));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.showInlineToast(rec.el, msg, true);
    }
  }

  private downloadEditedFile(ed: EditorSession): void {
    const blob = new Blob([ed.textarea.value], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = ed.fileName;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.flashSavedStatus(ed, tr(this.locale, "editorDownloaded"));
  }

  private flashSavedStatus(ed: EditorSession, text: string): void {
    if (ed.savedToastTimer !== null) window.clearTimeout(ed.savedToastTimer);
    ed.dirtyEl.textContent = text;
    ed.dirtyEl.classList.remove("is-dirty");
    ed.dirtyEl.classList.add("is-saved");
    ed.savedToastTimer = window.setTimeout(() => {
      ed.savedToastTimer = null;
      ed.dirtyEl.classList.remove("is-saved");
      if (!ed.readOnlyRemote) {
        const dirty = ed.textarea.value !== ed.originalContent;
        ed.dirtyEl.textContent = tr(this.locale, dirty ? "editorDirtyState" : "editorCleanState");
        ed.dirtyEl.classList.toggle("is-dirty", dirty);
      } else {
        ed.dirtyEl.textContent =
          ed.readonlyMode === "workspace"
            ? tr(this.locale, "editorWorkspaceReadonly")
            : tr(this.locale, "editorRemoteReadonly");
      }
    }, 2200);
  }

  private showInlineToast(container: HTMLElement, text: string, isError: boolean): void {
    const toast = document.createElement("div");
    toast.className = `remu-doc-toast ${isError ? "is-error" : ""}`;
    toast.textContent = text;
    container.append(toast);
    window.setTimeout(() => toast.remove(), 3600);
  }

  private requestCloseEditor(rec: EnhancedPreviewRecord): void {
    const ed = rec.editorSession;
    if (!ed) return;
    const dirty = ed.textarea.value !== ed.originalContent;
    if (dirty && !window.confirm(tr(this.locale, "editorDiscardConfirm"))) {
      return;
    }
    this.teardownEditor(rec);
    this.updateEditButtonLabel(rec);
  }

  private teardownEditor(rec: EnhancedPreviewRecord): void {
    if (rec.editorSession) {
      if (rec.editorSession.savedToastTimer !== null) {
        window.clearTimeout(rec.editorSession.savedToastTimer);
      }
      rec.editorSession.overlay.remove();
      rec.editorSession = null;
    }
    safeUnmark(this.opts.dom, rec.el, "text-editing");
  }

  private disposeRecord(rec: EnhancedPreviewRecord): void {
    rec.reloadListenerAbort?.abort();
    rec.reloadListenerAbort = null;
    this.teardownPdf(rec);
    this.teardownEditor(rec);
    rec.toolsMount?.dispose();
    rec.toolsMount = null;
    rec.pdfToggleBtn = null;
    rec.editBtn = null;
  }

  dispose(): void {
    this.abort.abort();
    for (const rec of this.records.values()) {
      this.disposeRecord(rec);
    }
    this.records.clear();
    if (this.embedPdfRuntime) {
      URL.revokeObjectURL(this.embedPdfRuntime.workerBlobUrl);
      URL.revokeObjectURL(this.embedPdfRuntime.encoderWorkerBlobUrl);
      this.embedPdfRuntime = null;
    }
    this.embedPdfRuntimePromise = null;
  }
}
