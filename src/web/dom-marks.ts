/**
 * Safe, idempotent helpers for CodexHost `api.dom.mark(el, name)` (`data-cx-ext-remu-studio-<name>=""`).
 * Marker names MUST be lowercase letters, digits, or hyphens (`/^[a-z0-9][a-z0-9-]{0,63}$/`).
 * Short-circuiting on `el.hasAttribute(attr)` prevents redundant DOM writes and style recalculations.
 */

export interface DomBridge {
  mark(target: Element, name: string): void;
  unmark(target: Element, name: string): void;
  mount(
    target: HTMLElement,
    position?: "append" | "prepend",
  ): { container: HTMLElement; dispose(): void } | null;
}

const MARK_PREFIX = "data-cx-ext-remu-studio-";

export function toKebab(value: string): string {
  return value.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`).replace(/[^a-z0-9-]/g, "-");
}

export function safeMark(dom: DomBridge, el: Element, name: string): void {
  if (el.hasAttribute(`${MARK_PREFIX}${name}`)) return;
  try {
    dom.mark(el, name);
  } catch {
    // Ignore teardown races.
  }
}

export function safeUnmark(dom: DomBridge, el: Element, name: string): void {
  if (!el.hasAttribute(`${MARK_PREFIX}${name}`)) return;
  try {
    dom.unmark(el, name);
  } catch {
    // Ignore teardown races.
  }
}

/** Switch one mutually exclusive marker among `allNames` on `el`. */
export function setExclusiveMark(
  dom: DomBridge,
  el: Element,
  activeName: string | null,
  allNames: readonly string[],
): void {
  for (const name of allNames) {
    if (name !== activeName) safeUnmark(dom, el, name);
  }
  if (activeName) safeMark(dom, el, activeName);
}

/** Shared global drag-lock so tab/sash/window/server dragging never selects underlying text. */
let activeDragLocks = 0;
let blockSelectListener: ((e: Event) => void) | null = null;

export function beginGlobalDragLock(dom: DomBridge): void {
  activeDragLocks += 1;
  if (activeDragLocks === 1) {
    safeMark(dom, document.documentElement, "dragging-any");
    try {
      window.getSelection()?.removeAllRanges();
    } catch {
      // Ignore.
    }
    blockSelectListener = (e: Event) => {
      e.preventDefault();
    };
    document.addEventListener("selectstart", blockSelectListener, { capture: true });
  }
}

export function endGlobalDragLock(dom: DomBridge): void {
  if (activeDragLocks <= 0) return;
  activeDragLocks -= 1;
  if (activeDragLocks === 0) {
    safeUnmark(dom, document.documentElement, "dragging-any");
    if (blockSelectListener) {
      document.removeEventListener("selectstart", blockSelectListener, { capture: true });
      blockSelectListener = null;
    }
  }
}
