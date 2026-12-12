/**
 * CJK IME composition guard for Enter-to-commit rename & modal inputs.
 * Handles BOTH standard browsers (`e.isComposing` / `e.keyCode === 229`) AND the macOS
 * Safari / WKWebView (Tauri Desktop Shell) quirk where `compositionend` fires immediately
 * BEFORE the closing `Enter` `keydown` event when confirming raw English letters inside a
 * Chinese IME (making `e.isComposing` already `false` on that Enter keydown!).
 */

const POST_COMPOSITION_GUARD_MS = 140;

export interface ImeEnterGuardOptions {
  readonly onCommit: () => void;
  readonly onCancel?: () => void;
  readonly onStep?: (step: -1 | 1) => void;
  readonly stopPropagation?: boolean;
}

/** Attach composition-safe Enter / Escape handlers to a specific `<input>` element. */
export function attachImeInputKeys(
  input: HTMLInputElement,
  opts: ImeEnterGuardOptions,
): () => void {
  let composing = false;
  let lastCompositionEndAt = 0;

  const onCompStart = (): void => {
    composing = true;
  };
  const onCompEnd = (): void => {
    composing = false;
    lastCompositionEndAt = performance.now();
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (opts.stopPropagation) e.stopPropagation();

    const isActivelyComposing = composing || e.isComposing || e.keyCode === 229;
    const justEndedComposition =
      !isActivelyComposing && lastCompositionEndAt > 0 && performance.now() - lastCompositionEndAt < POST_COMPOSITION_GUARD_MS;

    if (opts.onStep && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      if (isActivelyComposing || justEndedComposition) return;
      e.preventDefault();
      opts.onStep(e.key === "ArrowUp" ? -1 : 1);
      return;
    }

    if (e.key === "Enter") {
      if (isActivelyComposing) {
        // Let the OS IME confirm English/candidate characters — NEVER preventDefault or submit!
        return;
      }
      if (justEndedComposition) {
        // Safari/WKWebView duplicate Enter right after compositionend — swallow it without submitting!
        e.preventDefault();
        return;
      }
      e.preventDefault();
      opts.onCommit();
      return;
    }

    if (e.key === "Escape" && opts.onCancel) {
      if (isActivelyComposing || justEndedComposition) return;
      e.preventDefault();
      opts.onCancel();
    }
  };

  input.addEventListener("compositionstart", onCompStart);
  input.addEventListener("compositionend", onCompEnd);
  input.addEventListener("keydown", onKeyDown);

  return () => {
    input.removeEventListener("compositionstart", onCompStart);
    input.removeEventListener("compositionend", onCompEnd);
    input.removeEventListener("keydown", onKeyDown);
  };
}

/**
 * Install a document capture-phase IME Enter guard for ALL sidebar rename `<input>` elements
 * (including CodexHost's native `InlineEditor` conversation/project rename inputs!).
 * Prevents macOS Chinese/English mixed IME Enter confirmation from prematurely committing renames.
 */
export function installSidebarRenameImeGuard(signal: AbortSignal): void {
  const activeComposing = new WeakSet<EventTarget>();
  const lastEndAt = new WeakMap<EventTarget, number>();

  const isRenameOrModalInput = (target: EventTarget | null): target is HTMLInputElement =>
    target instanceof HTMLInputElement &&
    target.type !== "checkbox" &&
    target.type !== "radio" &&
    Boolean(target.closest('[data-cx-region="sidebar"], [role="dialog"]'));

  document.addEventListener(
    "compositionstart",
    (e: CompositionEvent) => {
      if (isRenameOrModalInput(e.target)) {
        activeComposing.add(e.target);
      }
    },
    { capture: true, signal },
  );

  document.addEventListener(
    "compositionend",
    (e: CompositionEvent) => {
      if (isRenameOrModalInput(e.target)) {
        activeComposing.delete(e.target);
        lastEndAt.set(e.target, performance.now());
      }
    },
    { capture: true, signal },
  );

  document.addEventListener(
    "keydown",
    (e: KeyboardEvent) => {
      if (e.key !== "Enter" && e.keyCode !== 229) return;
      if (!isRenameOrModalInput(e.target)) return;

      const isActivelyComposing = activeComposing.has(e.target) || e.isComposing || e.keyCode === 229;
      if (isActivelyComposing) {
        // Let the native browser/IME receive Enter to confirm raw English/candidate text,
        // but stop propagation so React/CodexHost rename commit handlers NEVER fire!
        e.stopPropagation();
        return;
      }

      const endedAt = lastEndAt.get(e.target) ?? 0;
      if (endedAt > 0 && performance.now() - endedAt < POST_COMPOSITION_GUARD_MS) {
        // Safari/WKWebView stray Enter immediately following compositionend: swallow cleanly!
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true, signal },
  );
}
