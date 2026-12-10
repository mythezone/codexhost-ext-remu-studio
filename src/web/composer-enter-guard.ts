/**
 * Composer Enter-to-Newline Guard:
 * - Plain `Enter` inside CodexHost's chat composer NEVER submits; it ALWAYS inserts a newline.
 * - Platform quick-send shortcut (`Cmd+Enter` on macOS, `Ctrl+Enter` on Windows/Linux) submits.
 * - Preserves IME composition Enter (Chinese/Japanese/mixed input candidate confirm),
 *   highlighted slash/`@` trigger menu Enter selection, Shift+Enter, and no-workspace picker Enter.
 * - Works identically across Chromium/Electron (KEY_ENTER_COMMAND) and Safari/WebKit/Tauri (beforeinput).
 */

export type ComposerEnterAction = "newline" | "submit" | "block" | "pass";

export interface ComposerEnterClassifyInput {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly isComposing: boolean;
  readonly isMac: boolean;
  readonly hasHighlightedTriggerMenu: boolean;
}

export function detectMacPlatform(): boolean {
  if (typeof document !== "undefined" && document.documentElement?.dataset.platform) {
    return document.documentElement.dataset.platform === "darwin";
  }
  if (typeof navigator !== "undefined") {
    const plat =
      (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent ||
      "";
    return /mac|iphone|ipad|ipod|darwin/iu.test(plat);
  }
  return false;
}

export function classifyComposerEnterKey(input: ComposerEnterClassifyInput): ComposerEnterAction {
  if (input.key !== "Enter") return "pass";
  if (input.isComposing) return "pass";
  // Shift+Enter keeps native line-break path; Alt+Enter is ignored by composer.
  if (input.shiftKey || input.altKey) return "pass";

  // Plain Enter (no modifiers): if a slash/@ popup has an actively highlighted completion,
  // allow Enter to pick it (never sends the message); otherwise ALWAYS insert a newline.
  if (!input.metaKey && !input.ctrlKey) {
    return input.hasHighlightedTriggerMenu ? "pass" : "newline";
  }

  // Both Ctrl and Meta together: do not submit.
  if (input.metaKey && input.ctrlKey) return "block";

  // Quick-send shortcut: Cmd+Enter on macOS, Ctrl+Enter on Windows/Linux.
  const isQuickSend = input.isMac ? input.metaKey && !input.ctrlKey : input.ctrlKey && !input.metaKey;
  return isQuickSend ? "submit" : "block";
}

function findComposerEditor(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Node)) return null;
  const el = target instanceof HTMLElement ? target : target.parentElement;
  if (!el) return null;
  const editor = el.closest<HTMLElement>(
    '[data-composer-card] [contenteditable="true"], [data-composer-card] [contenteditable=""], [data-composer-card] textarea',
  );
  if (!editor) return null;
  // Workspace trigger card uses aria-haspopup="menu" to open workspace selector on Enter.
  if (editor.getAttribute("aria-haspopup") === "menu") return null;
  return editor;
}

function hasActiveTriggerMenuHighlight(editor: HTMLElement): boolean {
  const card = editor.closest<HTMLElement>("[data-composer-card]");
  const scope = card ?? editor.ownerDocument;
  const menu = scope.querySelector<HTMLElement>("[data-trigger-menu]");
  if (!menu) return false;
  return Boolean(menu.querySelector('[aria-selected="true"], [data-highlighted]'));
}

export class ComposerEnterGuard {
  private enabled = true;
  private composing = false;
  private composingUntil = 0;
  private readonly syntheticEvents = new WeakSet<Event>();
  private readonly abort = new AbortController();

  constructor(private readonly doc: Document = document) {
    this.doc.addEventListener(
      "compositionstart",
      () => {
        this.composing = true;
      },
      { capture: true, signal: this.abort.signal },
    );
    this.doc.addEventListener(
      "compositionend",
      () => {
        this.composing = false;
        this.composingUntil = Date.now() + 20;
      },
      { capture: true, signal: this.abort.signal },
    );
    this.doc.addEventListener("keydown", this.onKeyDown, {
      capture: true,
      signal: this.abort.signal,
    });
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled) return;
    if (this.syntheticEvents.has(event)) return;
    if (event.key !== "Enter") return;

    const editor = findComposerEditor(event.target);
    if (!editor) return;

    const isComposing =
      event.isComposing ||
      event.keyCode === 229 ||
      this.composing ||
      Date.now() < this.composingUntil ||
      editor.hasAttribute("data-composer-composing");

    const action = classifyComposerEnterKey({
      key: event.key,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      altKey: event.altKey,
      isComposing,
      isMac: detectMacPlatform(),
      hasHighlightedTriggerMenu: hasActiveTriggerMenuHighlight(editor),
    });

    if (action === "pass") return;

    if (action === "block") {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }

    if (action === "submit") {
      // On Lexical contenteditable editors, CodexHost's native keymap.ts already submits
      // immediately on Cmd+Enter / Ctrl+Enter. For plain <textarea> fallbacks, trigger the send button.
      if (editor instanceof HTMLTextAreaElement) {
        event.preventDefault();
        event.stopImmediatePropagation();
        const card = editor.closest<HTMLElement>("[data-composer-card]");
        const sendBtn = card?.querySelector<HTMLButtonElement>(
          '[data-toolbar-fixed="end"] button:not(:disabled), button[class*="primary"]:not(:disabled)',
        );
        sendBtn?.click();
      }
      return;
    }

    // action === "newline": suppress CodexHost's Enter-to-send completely and insert a line break.
    event.preventDefault();
    event.stopImmediatePropagation();
    this.insertNewlineIntoEditor(editor);
  };

  private insertNewlineIntoEditor(editor: HTMLElement): void {
    if (editor instanceof HTMLTextAreaElement) {
      const start = editor.selectionStart ?? editor.value.length;
      const end = editor.selectionEnd ?? start;
      editor.setRangeText("\n", start, end, "end");
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }

    // 1. Chromium / Electron / Firefox: Lexical's @lexical/plain-text handles Shift+Enter keydown
    //    directly via KEY_ENTER_COMMAND -> INSERT_LINE_BREAK_COMMAND and calls preventDefault().
    const shiftEnter = new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    this.syntheticEvents.add(shiftEnter);
    editor.dispatchEvent(shiftEnter);
    if (shiftEnter.defaultPrevented) return;

    // 2. Safari / Apple WebKit (Tauri WKWebView): @lexical/plain-text defers line breaks to
    //    `beforeinput` (`insertLineBreak`), where Lexical dispatches INSERT_LINE_BREAK_COMMAND.
    if (typeof InputEvent !== "undefined") {
      const beforeInput = new InputEvent("beforeinput", {
        inputType: "insertLineBreak",
        bubbles: true,
        cancelable: true,
      });
      this.syntheticEvents.add(beforeInput);
      editor.dispatchEvent(beforeInput);
      if (beforeInput.defaultPrevented) return;
    }

    // 3. Generic contenteditable fallback (non-Lexical editors).
    try {
      this.doc.execCommand("insertLineBreak");
    } catch {
      try {
        this.doc.execCommand("insertText", false, "\n");
      } catch {
        // Ignore unsupported execCommand environments.
      }
    }
  }

  dispose(): void {
    this.abort.abort();
  }
}
