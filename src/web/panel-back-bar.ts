/** Keep a single return action above non-chat main panels, outside their own scrolling content. */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";

function findCenterColumn(doc: Document): HTMLElement | null {
  const app = doc.querySelector<HTMLElement>('[data-cx-region="app"]');
  // Since 0.52 the phone stage also wraps the desktop column. Never guess by
  // width: the first full-width child can be our own project tab strip.
  const stage = app?.querySelector<HTMLElement>(":scope > [data-phone-stage]") ?? app;
  return stage?.querySelector<HTMLElement>(':scope > [data-layout-center-col], :scope > [class*="centerCol"]') ?? null;
}

export class PanelBackBarManager {
  private mount: { container: HTMLElement; dispose(): void } | null = null;
  private mountedHost: HTMLElement | null = null;
  private lastSig = "";

  constructor(
    private readonly dom: DomBridge,
    private readonly onReturnToChat: () => void,
  ) {}

  sync(doc: Document, locale: StudioLocale, title?: string): void {
    const centerCol = findCenterColumn(doc);
    if (!centerCol || !centerCol.isConnected) {
      this.teardown(doc);
      return;
    }

    const main = centerCol.querySelector(':scope > [data-slot="main"]') ?? centerCol;
    if (
      main.querySelector('[data-cx-region="conversation"], [data-split-workspace], [data-group-chat-page]') ||
      !main.querySelector(':scope > :not([hidden], [data-cx-web-ext-mount], .remu-panel-back-bar, .remu-single-chrome, .remu-split-shell)')
    ) {
      this.teardown(doc);
      return;
    }

    if (
      !this.mount ||
      !this.mount.container.isConnected ||
      this.mountedHost !== centerCol ||
      this.mount.container.parentElement !== centerCol
    ) {
      this.mount?.dispose();
      const created = this.dom.mount(centerCol, "prepend");
      if (!created) return;
      created.container.className = "remu-panel-back-bar";
      created.container.setAttribute("role", "navigation");
      this.mount = created;
      this.mountedHost = centerCol;
      this.lastSig = "";
    }

    safeMark(this.dom, doc.documentElement, "panel-back-bar");

    // Keep bar pinned as the very first child of `centerCol` so it sits cleanly above every panel.
    if (centerCol.firstElementChild !== this.mount.container) {
      centerCol.prepend(this.mount.container);
    }

    const isWindowsTitlebar = doc.documentElement.hasAttribute("data-windows-titlebar");
    const sig = JSON.stringify({
      locale,
      title,
      win: isWindowsTitlebar,
    });
    if (sig === this.lastSig) return;
    this.lastSig = sig;

    const bar = this.mount.container;
    bar.setAttribute("aria-label", tr(locale, "backToChat"));
    if (!isWindowsTitlebar) {
      bar.setAttribute("data-window-drag", "");
    } else {
      bar.removeAttribute("data-window-drag");
    }
    bar.replaceChildren();

    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "remu-panel-back-btn";
    btn.title = title
      ? tr(locale, "backToChatTarget", { title })
      : tr(locale, "backToChatTitle");
    btn.setAttribute("aria-label", tr(locale, "backToChat"));
    btn.append(createUiIconSvg("arrowLeft", 14));
    const btnLbl = doc.createElement("span");
    btnLbl.textContent = tr(locale, "backToChat");
    btn.append(btnLbl);
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      // The host can dismiss a panel without reopening a session or losing an unsent draft.
      const close = centerCol.querySelector<HTMLButtonElement>('button[data-panel-close]:enabled');
      if (close) close.click();
      else this.onReturnToChat();
    });
    bar.append(btn);
  }

  private teardown(doc?: Document): void {
    this.mount?.dispose();
    this.mount = null;
    this.mountedHost = null;
    this.lastSig = "";
    if (doc?.documentElement) {
      safeUnmark(this.dom, doc.documentElement, "panel-back-bar");
    }
  }

  dispose(): void {
    this.teardown(typeof document !== "undefined" ? document : undefined);
  }
}
