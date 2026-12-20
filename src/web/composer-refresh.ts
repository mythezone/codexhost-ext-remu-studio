import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";
import { mountVisual, REFRESH_GRACE_MS, visualCopy } from "./refresh-visual.js";
import type { WebActiveSessionInfo } from "./sidebar-index.js";

const SLOTS = '[class*="controls_"], [class*="modes_"]';
const MARK = "composer-refresh";

// The host can briefly drop all three controls while refreshing a session.
// Keep only their appearance. Never retain live actions or touch the editor.
export class ComposerRefreshGuard {
  private readonly observer = new MutationObserver((records) => {
    if (records.some(({ target }) => (target instanceof Element ? target : target.parentElement)?.closest(SLOTS))) {
      this.update();
    }
  });
  private id?: string;
  private toolbar?: HTMLElement;
  private previous?: { controls: HTMLElement; model: HTMLElement; permission?: HTMLElement };
  private modelMount?: { dispose(): void };
  private permissionMount?: { dispose(): void };
  private timer?: number;

  constructor(private readonly dom: DomBridge) {}

  onSessionChange(session: WebActiveSessionInfo | null): void {
    if (session?.id !== this.id || session?.isBlank) this.dispose();
  }

  sync(session: WebActiveSessionInfo | null): void {
    this.onSessionChange(session);
    if (!session?.id || session.isBlank || this.toolbar?.isConnected) return;
    this.dispose();
    const toolbar = document.querySelector<HTMLElement>(
      '[data-cx-region="conversation"] [data-composer-toolbar]:not([data-split-focused="false"] *)',
    );
    if (!toolbar) return;
    this.id = session.id;
    this.toolbar = toolbar;
    this.observer.observe(toolbar, {
      subtree: true, childList: true, characterData: true,
      attributeFilter: ["title", "aria-label", "aria-pressed", "aria-expanded", "src"],
    });
    this.update();
  }

  private update(): void {
    const label = this.toolbar?.querySelector(
      '[class*="controls_"] button[title][aria-haspopup="menu"] [class*="triggerLabel"]',
    );
    const controls = label?.closest<HTMLElement>('[class*="controls_"]');
    const name = label?.textContent?.trim();
    if (!controls?.parentElement || !name || controls.querySelector('[aria-expanded="true"]')) {
      return this.clear();
    }
    const modes = this.toolbar?.querySelector<HTMLElement>('[data-composer-tools] [class*="modes_"]');
    const permission = modes?.querySelector<HTMLElement>('button[aria-label]:has([class*="triggerLabel"])');
    if (name !== "正在加载模型…" && name !== "Loading models…") {
      this.clear();
      if (name !== "请选择模型" && name !== "Select model") {
        this.previous = { controls, model: visualCopy(controls), permission: permission ? visualCopy(permission) : undefined };
      }
      return;
    }
    if (this.previous?.controls !== controls || controls.contains(document.activeElement)) return this.clear();
    if (!this.modelMount) {
      this.modelMount = mountVisual(this.dom, controls.parentElement, this.previous.model, "append", "composer");
      if (!this.modelMount) return this.clear();
      safeMark(this.dom, controls, MARK);
      this.timer = window.setTimeout(() => this.clear(), REFRESH_GRACE_MS);
    }
    if (permission) {
      this.permissionMount?.dispose();
      this.permissionMount = undefined;
    } else if (modes && this.previous.permission && !this.permissionMount) {
      this.permissionMount = mountVisual(this.dom, modes, this.previous.permission, "prepend", "composer");
    }
  }

  private clear(): void {
    window.clearTimeout(this.timer);
    if (this.modelMount && this.previous) safeUnmark(this.dom, this.previous.controls, MARK);
    this.modelMount?.dispose();
    this.permissionMount?.dispose();
    this.modelMount = undefined;
    this.permissionMount = undefined;
    this.previous = undefined;
  }

  dispose(): void {
    this.observer.disconnect();
    this.clear();
    this.toolbar = undefined;
    this.id = undefined;
  }
}
