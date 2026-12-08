/**
 * Enhances the left sidebar HostScopeTabBar (`[data-cx-region="sidebar"] [role="tablist"]`):
 * 1) Mouse wheel (vertical -> horizontal smooth scroll), click-and-drag panning (zero text selection),
 *    and left/right quick-scroll chevrons & fade masks when overflowing.
 * 2) Connected Host Tag customization (1:1 aligned with iCodexHost iPad):
 *    custom icon (12 presets), custom display alias, and 16-color adaptive pill tint,
 *    editable via Right-Click, Alt+Click, or Double-Click on any host tab.
 */
import { createHostIconSvg } from "../shared/host-tags.js";
import { getColorMeta, hexToRgba } from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import type { HostTagStyle } from "../shared/settings.js";
import {
  beginGlobalDragLock,
  endGlobalDragLock,
  safeMark,
  safeUnmark,
  setExclusiveMark,
  type DomBridge,
} from "./dom-marks.js";

export type { DomBridge };

const FADE_MARKS = ["server-fade-left", "server-fade-right", "server-fade-both"] as const;
const DISCOVERED_HOSTS_STORAGE_KEY = "remu-studio:discovered-hosts:v1";

export interface DiscoveredHostEntry {
  readonly key: string;
  readonly defaultName: string;
}

interface BoundServerBar {
  readonly tablist: HTMLElement;
  readonly row: HTMLElement;
  readonly leftMount: { container: HTMLElement; dispose(): void } | null;
  readonly rightMount: { container: HTMLElement; dispose(): void } | null;
  readonly leftBtn: HTMLButtonElement;
  readonly rightBtn: HTMLButtonElement;
  readonly resizeObserver: ResizeObserver;
  readonly abort: AbortController;
}

function resolveHostTabIdentity(
  tab: HTMLElement,
  indexInList: number,
): { key: string; defaultName: string } | null {
  const labelEl = tab.querySelector<HTMLElement>('[class*="tabLabel"]') ?? tab;
  if (!tab.dataset.remuHostOrigName) {
    const raw = labelEl.textContent?.trim() || "";
    if (!raw) return null;
    tab.dataset.remuHostOrigName = raw;
  }
  const origName = tab.dataset.remuHostOrigName;
  const lower = origName.toLowerCase();
  if (indexInList === 0 && (lower === "all" || origName === "全部")) {
    return null;
  }
  const key = lower === "local" || origName === "本地" ? "local" : origName;
  return { key, defaultName: origName };
}

export class ServerScrollEnhancer {
  private bound: BoundServerBar | null = null;
  private enabled = true;
  private locale: StudioLocale = "zh-CN";
  private isDark = false;
  private hostTagStyles: Record<string, HostTagStyle> = {};
  private readonly hostIconMounts = new Map<HTMLElement, { container: HTMLElement; dispose(): void }>();
  private readonly hostAliasMounts = new Map<HTMLElement, { container: HTMLElement; dispose(): void }>();
  private readonly hostTabSigs = new WeakMap<HTMLElement, string>();
  private readonly styledTabs = new Set<HTMLElement>();
  private lastDiscoveredSig = "";

  constructor(
    private readonly dom: DomBridge,
    private readonly onCustomizeHost?: (hostKey: string, defaultName: string) => void,
  ) {}

  setConfig(
    enabled: boolean,
    locale: StudioLocale,
    hostTagStyles: Record<string, HostTagStyle>,
    isDark: boolean,
  ): void {
    this.enabled = enabled;
    this.locale = locale;
    this.hostTagStyles = hostTagStyles;
    this.isDark = isDark;
    if (!enabled) {
      this.detachScrollOnly();
    } else if (this.bound) {
      this.bound.leftBtn.title = tr(locale, "scrollLeft");
      this.bound.leftBtn.setAttribute("aria-label", tr(locale, "scrollLeft"));
      this.bound.rightBtn.title = tr(locale, "scrollRight");
      this.bound.rightBtn.setAttribute("aria-label", tr(locale, "scrollRight"));
    }
  }

  sync(doc: Document): void {
    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
    const tablist = sidebar?.querySelector<HTMLElement>('[role="tablist"]') ?? null;

    if (!tablist || !tablist.isConnected) {
      this.detach();
      return;
    }

    if (this.enabled) {
      if (this.bound && this.bound.tablist === tablist) {
        this.updateOverflowState(this.bound);
      } else {
        this.detachScrollOnly();
        this.attach(tablist);
      }
    } else {
      this.detachScrollOnly();
    }

    this.syncHostTabCustomizations(tablist);
  }

  private syncHostTabCustomizations(tablist: HTMLElement): void {
    // Prune disconnected mounts
    for (const map of [this.hostIconMounts, this.hostAliasMounts]) {
      for (const [tab, mount] of map) {
        if (!tab.isConnected) {
          mount.dispose();
          map.delete(tab);
        }
      }
    }

    const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
    const discovered: DiscoveredHostEntry[] = [];

    for (let i = 0; i < tabs.length; i += 1) {
      const tab = tabs[i];
      const identity = resolveHostTabIdentity(tab, i);
      if (!identity) continue;
      discovered.push(identity);

      tab.dataset.remuHostKey = identity.key;
      tab.dataset.remuHostDefaultName = identity.defaultName;

      const style = this.hostTagStyles[identity.key];
      const sig = JSON.stringify({
        style,
        isDark: this.isDark,
        locale: this.locale,
        orig: identity.defaultName,
      });
      if (this.hostTabSigs.get(tab) === sig) continue;
      this.hostTabSigs.set(tab, sig);

      // Base hint tooltip so users immediately discover right-click / Alt+Click host editing
      const hint = tr(this.locale, "hostCustomizeHint");
      const baseTitle = style?.customName
        ? `${style.customName} (${identity.defaultName})`
        : identity.defaultName;
      tab.title = `${baseTitle} · ${hint}`;

      // 1. Custom host icon
      if (style?.iconName) {
        safeMark(this.dom, tab, "host-has-icon");
        this.styledTabs.add(tab);
        let iconMount = this.hostIconMounts.get(tab);
        if (!iconMount || !iconMount.container.isConnected || iconMount.container.parentElement !== tab) {
          iconMount?.dispose();
          const created = this.dom.mount(tab, "prepend");
          if (created) {
            created.container.className = "remu-host-tab-icon";
            iconMount = created;
            this.hostIconMounts.set(tab, iconMount);
          }
        }
        if (iconMount) {
          iconMount.container.replaceChildren(createHostIconSvg(style.iconName, 11));
        }
      } else {
        safeUnmark(this.dom, tab, "host-has-icon");
        const iconMount = this.hostIconMounts.get(tab);
        if (iconMount) {
          iconMount.dispose();
          this.hostIconMounts.delete(tab);
        }
      }

      // 2. Custom host display alias (mounted non-destructively without touching React's text node)
      if (style?.customName) {
        safeMark(this.dom, tab, "host-renamed");
        this.styledTabs.add(tab);
        let aliasMount = this.hostAliasMounts.get(tab);
        if (!aliasMount || !aliasMount.container.isConnected || aliasMount.container.parentElement !== tab) {
          aliasMount?.dispose();
          const created = this.dom.mount(tab, "append");
          if (created) {
            created.container.className = "remu-host-tab-alias";
            aliasMount = created;
            this.hostAliasMounts.set(tab, aliasMount);
          }
        }
        if (aliasMount) {
          aliasMount.container.textContent = style.customName;
        }
      } else {
        safeUnmark(this.dom, tab, "host-renamed");
        const aliasMount = this.hostAliasMounts.get(tab);
        if (aliasMount) {
          aliasMount.dispose();
          this.hostAliasMounts.delete(tab);
        }
      }

      // 3. Adaptive 16-color pill tint & accent
      if (style?.color) {
        const meta = getColorMeta(style.color);
        safeMark(this.dom, tab, "host-tinted");
        this.styledTabs.add(tab);
        tab.style.setProperty("--remu-host-tint", this.isDark ? meta.darkTint : meta.lightTint);
        tab.style.setProperty("--remu-host-accent", meta.swatch);
        tab.style.setProperty("--remu-host-border", hexToRgba(meta.swatch, this.isDark ? 0.55 : 0.45));
      } else {
        safeUnmark(this.dom, tab, "host-tinted");
        tab.style.removeProperty("--remu-host-tint");
        tab.style.removeProperty("--remu-host-accent");
        tab.style.removeProperty("--remu-host-border");
      }
    }

    // Persist discovered hosts so the Studio management page can also list & edit them.
    const discSig = JSON.stringify(discovered);
    if (discovered.length > 0 && discSig !== this.lastDiscoveredSig) {
      this.lastDiscoveredSig = discSig;
      try {
        window.localStorage.setItem(DISCOVERED_HOSTS_STORAGE_KEY, discSig);
      } catch {
        // Ignore quota errors.
      }
    }

    if (this.bound && this.bound.tablist === tablist) {
      this.updateOverflowState(this.bound);
    }
  }

  private attach(tablist: HTMLElement): void {
    const row = tablist.parentElement ?? tablist;
    const abort = new AbortController();
    const { signal } = abort;

    safeMark(this.dom, row, "server-row");
    safeMark(this.dom, tablist, "server-bar");

    const leftBtn = document.createElement("button");
    leftBtn.type = "button";
    leftBtn.className = "remu-server-scroll-btn remu-server-scroll-left";
    leftBtn.title = tr(this.locale, "scrollLeft");
    leftBtn.setAttribute("aria-label", tr(this.locale, "scrollLeft"));
    leftBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M7.5 2.5L4 6l3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    const rightBtn = document.createElement("button");
    rightBtn.type = "button";
    rightBtn.className = "remu-server-scroll-btn remu-server-scroll-right";
    rightBtn.title = tr(this.locale, "scrollRight");
    rightBtn.setAttribute("aria-label", tr(this.locale, "scrollRight"));
    rightBtn.innerHTML =
      '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M4.5 2.5L8 6l-3.5 3.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    const leftMount = this.dom.mount(row, "prepend");
    if (leftMount) {
      leftMount.container.className = "remu-server-scroll-slot remu-server-scroll-slot-left";
      leftMount.container.append(leftBtn);
    }

    const rightMount = this.dom.mount(row, "append");
    if (rightMount) {
      rightMount.container.className = "remu-server-scroll-slot remu-server-scroll-slot-right";
      rightMount.container.append(rightBtn);
      if (tablist.nextSibling && rightMount.container !== tablist.nextSibling) {
        row.insertBefore(rightMount.container, tablist.nextSibling);
      }
    }

    const state: BoundServerBar = {
      tablist,
      row,
      leftMount,
      rightMount,
      leftBtn,
      rightBtn,
      resizeObserver: new ResizeObserver(() => this.updateOverflowState(state)),
      abort,
    };

    const scrollByStep = (direction: -1 | 1): void => {
      const step = Math.max(96, Math.round(tablist.clientWidth * 0.65));
      tablist.scrollBy({ left: direction * step, behavior: "smooth" });
    };

    leftBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      scrollByStep(-1);
    }, { signal });

    rightBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      scrollByStep(1);
    }, { signal });

    // 1. Mouse wheel vertical -> horizontal smooth scrolling
    tablist.addEventListener(
      "wheel",
      (event: WheelEvent) => {
        if (tablist.scrollWidth <= tablist.clientWidth + 1) return;
        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
        if (delta === 0) return;
        event.preventDefault();
        event.stopPropagation();
        const factor = event.deltaMode === 1 ? 28 : event.deltaMode === 2 ? tablist.clientWidth : 1;
        tablist.scrollLeft += delta * factor;
        this.updateOverflowState(state);
      },
      { passive: false, signal },
    );

    // 2. Host tag customize triggers: Right-Click, Alt+Click, or Double-Click
    const triggerHostCustomize = (target: EventTarget | null, event: Event): boolean => {
      if (!this.onCustomizeHost) return false;
      const tab = (target as Element | null)?.closest<HTMLElement>('[role="tab"]');
      const hostKey = tab?.dataset.remuHostKey;
      const defaultName = tab?.dataset.remuHostDefaultName;
      if (!tab || !hostKey || !defaultName) return false;
      event.preventDefault();
      event.stopPropagation();
      this.onCustomizeHost(hostKey, defaultName);
      return true;
    };

    tablist.addEventListener(
      "contextmenu",
      (event: MouseEvent) => {
        triggerHostCustomize(event.target, event);
      },
      { capture: true, signal },
    );

    tablist.addEventListener(
      "dblclick",
      (event: MouseEvent) => {
        triggerHostCustomize(event.target, event);
      },
      { capture: true, signal },
    );

    // 3. Click-and-drag horizontal panning (with global drag lock preventing text selection!)
    let dragState: {
      pointerId: number;
      startX: number;
      startScrollLeft: number;
      dragged: boolean;
    } | null = null;
    let suppressNextClickUntil = 0;

    tablist.addEventListener(
      "pointerdown",
      (event: PointerEvent) => {
        if (event.button !== 0 || event.altKey) return;
        if (tablist.scrollWidth <= tablist.clientWidth + 1) return;
        dragState = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startScrollLeft: tablist.scrollLeft,
          dragged: false,
        };
      },
      { signal },
    );

    window.addEventListener(
      "pointermove",
      (event: PointerEvent) => {
        if (!dragState || event.pointerId !== dragState.pointerId) return;
        if (!(event.buttons & 1)) {
          finishDrag();
          return;
        }
        const dx = event.clientX - dragState.startX;
        if (!dragState.dragged && Math.abs(dx) >= 5) {
          dragState.dragged = true;
          beginGlobalDragLock(this.dom);
          safeMark(this.dom, tablist, "server-dragging");
          try {
            tablist.setPointerCapture(event.pointerId);
          } catch {
            // Optional.
          }
        }
        if (dragState.dragged) {
          event.preventDefault();
          tablist.scrollLeft = dragState.startScrollLeft - dx;
          this.updateOverflowState(state);
        }
      },
      { signal },
    );

    const finishDrag = (): void => {
      if (!dragState) return;
      const wasDragged = dragState.dragged;
      const pid = dragState.pointerId;
      dragState = null;
      if (wasDragged) {
        suppressNextClickUntil = performance.now() + 180;
        endGlobalDragLock(this.dom);
        try {
          if (tablist.hasPointerCapture(pid)) tablist.releasePointerCapture(pid);
        } catch {
          // Ignore.
        }
        safeUnmark(this.dom, tablist, "server-dragging");
      }
    };

    window.addEventListener("pointerup", finishDrag, { signal });
    window.addEventListener("pointercancel", finishDrag, { signal });
    tablist.addEventListener("lostpointercapture", finishDrag, { signal });

    tablist.addEventListener(
      "click",
      (event: MouseEvent) => {
        if (event.altKey) {
          if (triggerHostCustomize(event.target, event)) return;
        }
        if (performance.now() < suppressNextClickUntil) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        const target = (event.target as Element | null)?.closest<HTMLElement>('[role="tab"]');
        if (target) {
          requestAnimationFrame(() => {
            target.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
          });
        }
      },
      { capture: true, signal },
    );

    tablist.addEventListener("scroll", () => this.updateOverflowState(state), { passive: true, signal });
    state.resizeObserver.observe(tablist);
    state.resizeObserver.observe(row);

    this.bound = state;
    this.updateOverflowState(state);
  }

  private updateOverflowState(state: BoundServerBar): void {
    const { tablist, leftBtn, rightBtn, leftMount, rightMount } = state;
    const maxScroll = Math.max(0, tablist.scrollWidth - tablist.clientWidth);
    const hasOverflow = maxScroll > 2;
    const canLeft = hasOverflow && tablist.scrollLeft > 2;
    const canRight = hasOverflow && tablist.scrollLeft < maxScroll - 2;

    if (hasOverflow) safeMark(this.dom, tablist, "server-scrollable");
    else safeUnmark(this.dom, tablist, "server-scrollable");

    if (leftMount) leftMount.container.hidden = !canLeft;
    if (rightMount) rightMount.container.hidden = !canRight;
    leftBtn.disabled = !canLeft;
    rightBtn.disabled = !canRight;

    const fadeMark =
      canLeft && canRight
        ? "server-fade-both"
        : canLeft
          ? "server-fade-left"
          : canRight
            ? "server-fade-right"
            : null;
    setExclusiveMark(this.dom, tablist, fadeMark, FADE_MARKS);
  }

  private detachScrollOnly(): void {
    const current = this.bound;
    if (!current) return;
    this.bound = null;
    current.abort.abort();
    current.resizeObserver.disconnect();
    current.leftMount?.dispose();
    current.rightMount?.dispose();
    safeUnmark(this.dom, current.row, "server-row");
    for (const name of ["server-bar", "server-scrollable", "server-dragging", ...FADE_MARKS]) {
      safeUnmark(this.dom, current.tablist, name);
    }
  }

  detach(): void {
    this.detachScrollOnly();
    for (const map of [this.hostIconMounts, this.hostAliasMounts]) {
      for (const mount of map.values()) mount.dispose();
      map.clear();
    }
    for (const tab of this.styledTabs) {
      for (const attr of ["host-has-icon", "host-renamed", "host-tinted"]) {
        safeUnmark(this.dom, tab, attr);
      }
      tab.style.removeProperty("--remu-host-tint");
      tab.style.removeProperty("--remu-host-accent");
      tab.style.removeProperty("--remu-host-border");
    }
    this.styledTabs.clear();
  }
}

export function loadDiscoveredHosts(): DiscoveredHostEntry[] {
  try {
    const raw = window.localStorage.getItem(DISCOVERED_HOSTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is DiscoveredHostEntry =>
        Boolean(x && typeof x === "object" && typeof x.key === "string" && typeof x.defaultName === "string"),
    );
  } catch {
    return [];
  }
}
