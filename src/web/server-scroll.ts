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
  readonly dotColor?: string;
  readonly dotBg?: string;
  readonly dotState?: string;
}

export interface ServerScrollCallbacks {
  onCustomizeHost?: (hostKey: string, defaultName: string) => void;
  onToggleHostHidden?: (hostKey: string, hidden: boolean) => void;
  onShowAllHosts?: () => void;
}

interface BoundServerBar {
  readonly tablist: HTMLElement;
  readonly bar: HTMLElement;
  readonly scroller: HTMLElement;
  readonly row: HTMLElement;
  readonly leftMount: { container: HTMLElement; dispose(): void } | null;
  readonly rightMount: { container: HTMLElement; dispose(): void } | null;
  readonly leftBtn: HTMLButtonElement;
  readonly rightBtn: HTMLButtonElement;
  readonly resizeObserver: ResizeObserver;
  readonly abort: AbortController;
}

interface PopoverVisibilityMount {
  readonly dialog: HTMLElement;
  readonly mount: { container: HTMLElement; dispose(): void };
  sig: string;
}

function resolveHostTabIdentity(
  tab: HTMLElement,
  indexInList: number,
  includeDotBackground: boolean,
): DiscoveredHostEntry | null {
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
  const key = lower === "local" || origName === "本地" || origName === "本机" ? "local" : origName;
  const dotEl = tab.querySelector<HTMLElement>('[class*="tabDot"]');
  const dotColor = dotEl?.getAttribute("data-color") || undefined;
  const dotState = dotEl?.getAttribute("data-state") || undefined;
  const dotBg = includeDotBackground && dotEl ? window.getComputedStyle(dotEl).backgroundColor : undefined;
  return {
    key,
    defaultName: origName,
    ...(dotColor ? { dotColor } : {}),
    ...(dotBg ? { dotBg } : {}),
    ...(dotState ? { dotState } : {}),
  };
}

export class ServerScrollEnhancer {
  private bound: BoundServerBar | null = null;
  private boundTrigger: { btn: HTMLButtonElement; abort: AbortController } | null = null;
  private popoverMount: PopoverVisibilityMount | null = null;
  private enabled = true;
  private locale: StudioLocale = "zh-CN";
  private isDark = false;
  private hostTagStyles: Record<string, HostTagStyle> = {};
  private hiddenHostSet = new Set<string>();
  private lastDiscoveredHosts: DiscoveredHostEntry[] = [];
  private readonly hostIconMounts = new Map<HTMLElement, { container: HTMLElement; dispose(): void }>();
  private readonly hostAliasMounts = new Map<HTMLElement, { container: HTMLElement; dispose(): void }>();
  private readonly hostTabSigs = new WeakMap<HTMLElement, string>();
  private readonly styledTabs = new Set<HTMLElement>();
  private readonly hiddenTabs = new Set<HTMLElement>();
  private readonly markedFilterTriggers = new Set<HTMLElement>();
  private lastDiscoveredSig = "";
  private switchingHiddenTab = false;

  constructor(
    private readonly dom: DomBridge,
    private readonly callbacks: ServerScrollCallbacks = {},
  ) {}

  setConfig(
    enabled: boolean,
    locale: StudioLocale,
    hostTagStyles: Record<string, HostTagStyle>,
    isDark: boolean,
    hiddenHosts: readonly string[] = [],
  ): void {
    const localeChanged = this.locale !== locale;
    this.enabled = enabled;
    this.locale = locale;
    this.hostTagStyles = hostTagStyles;
    this.isDark = isDark;
    this.hiddenHostSet = new Set(hiddenHosts);
    if (!enabled) {
      this.detachScrollOnly();
    } else if (this.bound && localeChanged) {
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

    // CH 0.52 SlidingTabs nests the tablist inside a scroller and a fixed outer bar.
    // In older versions the tablist itself serves all three purposes.
    const bar = tablist.closest<HTMLElement>('[data-variant="ghost"]') ?? tablist;
    const row = bar.parentElement ?? bar;
    if (this.enabled) {
      if (this.bound?.tablist !== tablist) {
        this.detachScrollOnly();
        this.attach(tablist, bar, row);
      }
    } else {
      this.detachScrollOnly();
    }

    this.syncHostTabCustomizations(tablist, row);
    this.bindFilterTrigger(doc, row);
    this.syncFilterPopover(doc, row);
  }

  private syncHostTabCustomizations(tablist: HTMLElement, row: HTMLElement): void {
    // Prune disconnected mounts
    for (const map of [this.hostIconMounts, this.hostAliasMounts]) {
      for (const [tab, mount] of map) {
        if (!tab.isConnected) {
          mount.dispose();
          map.delete(tab);
        }
      }
    }
    for (const tab of this.hiddenTabs) {
      if (!tab.isConnected) this.hiddenTabs.delete(tab);
    }

    const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
    const filterTrigger = row.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    const popoverOpen = filterTrigger?.getAttribute("aria-expanded") === "true";
    const discovered: DiscoveredHostEntry[] = [];
    let allTabEl: HTMLElement | null = null;
    let firstVisibleHostTab: HTMLElement | null = null;
    let activeTabHidden = false;

    for (let i = 0; i < tabs.length; i += 1) {
      const tab = tabs[i];
      const identity = resolveHostTabIdentity(tab, i, popoverOpen);
      if (!identity) {
        if (i === 0) allTabEl = tab;
        continue;
      }
      discovered.push(identity);

      if (tab.dataset.remuHostKey !== identity.key) tab.dataset.remuHostKey = identity.key;
      if (tab.dataset.remuHostDefaultName !== identity.defaultName) {
        tab.dataset.remuHostDefaultName = identity.defaultName;
      }

      // Apply host tab visibility mark (checked = visible, unchecked = hidden).
      const isHidden = this.hiddenHostSet.has(identity.key);
      if (isHidden) {
        safeMark(this.dom, tab, "host-hidden");
        this.hiddenTabs.add(tab);
        if (tab.getAttribute("aria-selected") === "true") {
          activeTabHidden = true;
        }
      } else {
        safeUnmark(this.dom, tab, "host-hidden");
        this.hiddenTabs.delete(tab);
        if (!firstVisibleHostTab) firstVisibleHostTab = tab;
      }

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

    this.lastDiscoveredHosts = discovered;

    // If the currently active host tab was just hidden, seamlessly fall back to "All" (or first visible tab).
    if (activeTabHidden && !this.switchingHiddenTab) {
      const fallbackTab = allTabEl ?? firstVisibleHostTab;
      if (fallbackTab && fallbackTab.getAttribute("aria-selected") !== "true") {
        this.switchingHiddenTab = true;
        requestAnimationFrame(() => {
          this.switchingHiddenTab = false;
          if (fallbackTab.isConnected && fallbackTab.getAttribute("aria-selected") !== "true") {
            fallbackTab.click();
          }
        });
      }
    }

    // Show a subtle indicator on the funnel filter icon whenever any present host tab is hidden.
    const anyHidden = discovered.some((h) => this.hiddenHostSet.has(h.key));
    if (filterTrigger) {
      if (anyHidden) {
        safeMark(this.dom, filterTrigger, "host-filter-has-hidden");
        this.markedFilterTriggers.add(filterTrigger);
      } else {
        safeUnmark(this.dom, filterTrigger, "host-filter-has-hidden");
        this.markedFilterTriggers.delete(filterTrigger);
      }
    }

    // Persist discovered hosts so the Studio management page can also list & edit them.
    const minimalDiscovered = discovered.map(({ key, defaultName }) => ({ key, defaultName }));
    const discSig = JSON.stringify(minimalDiscovered);
    if (minimalDiscovered.length > 0 && discSig !== this.lastDiscoveredSig) {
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

  private bindFilterTrigger(doc: Document, row: HTMLElement): void {
    const trigger = row.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    if (!trigger || !trigger.isConnected) {
      this.boundTrigger?.abort.abort();
      this.boundTrigger = null;
      return;
    }
    if (this.boundTrigger?.btn === trigger) return;
    this.boundTrigger?.abort.abort();
    const abort = new AbortController();
    const refresh = (): void => {
      if (!abort.signal.aborted) this.sync(doc);
    };
    trigger.addEventListener(
      "click",
      () => {
        requestAnimationFrame(refresh);
        window.setTimeout(refresh, 45);
      },
      { signal: abort.signal },
    );
    this.boundTrigger = { btn: trigger, abort };
  }

  private disposeFilterPopoverMount(): void {
    if (!this.popoverMount) return;
    this.popoverMount.mount.dispose();
    this.popoverMount = null;
  }

  private syncFilterPopover(doc: Document, row: HTMLElement): void {
    const trigger = row.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    if (!trigger || trigger.getAttribute("aria-expanded") !== "true") {
      this.disposeFilterPopoverMount();
      return;
    }
    const dialogId = trigger.getAttribute("aria-controls");
    const dialog = dialogId ? doc.getElementById(dialogId) : null;
    if (!dialog || !dialog.isConnected || this.lastDiscoveredHosts.length === 0) {
      if (!dialog || !dialog.isConnected) this.disposeFilterPopoverMount();
      return;
    }

    const scrollArea =
      dialog.querySelector<HTMLElement>('[class*="scrollArea"]') ?? dialog;

    const sig = JSON.stringify({
      hosts: this.lastDiscoveredHosts,
      hidden: [...this.hiddenHostSet].sort(),
      styles: this.lastDiscoveredHosts.map((h) => this.hostTagStyles[h.key] ?? null),
      locale: this.locale,
      isDark: this.isDark,
    });

    if (
      this.popoverMount &&
      this.popoverMount.dialog === dialog &&
      this.popoverMount.mount.container.isConnected &&
      this.popoverMount.mount.container.parentElement === scrollArea &&
      this.popoverMount.sig === sig
    ) {
      return;
    }

    let mount =
      this.popoverMount &&
      this.popoverMount.dialog === dialog &&
      this.popoverMount.mount.container.isConnected &&
      this.popoverMount.mount.container.parentElement === scrollArea
        ? this.popoverMount.mount
        : null;

    if (!mount) {
      this.disposeFilterPopoverMount();
      const created = this.dom.mount(scrollArea, "append");
      if (!created) return;
      created.container.className = "remu-host-visibility-section";
      created.container.addEventListener("click", (e) => e.stopPropagation());
      mount = created;
      this.popoverMount = { dialog, mount, sig };
    } else {
      this.popoverMount!.sig = sig;
    }

    const container = mount.container;
    container.replaceChildren();

    const divider = doc.createElement("div");
    divider.className = "remu-host-vis-divider";
    divider.setAttribute("role", "separator");

    const section = doc.createElement("div");
    section.className = "remu-host-vis-body";

    const header = doc.createElement("div");
    header.className = "remu-host-vis-header";

    const title = doc.createElement("span");
    title.className = "remu-host-vis-title";
    title.textContent = tr(this.locale, "hostVisibilityTitle");
    header.append(title);

    const anyHidden = this.lastDiscoveredHosts.some((h) => this.hiddenHostSet.has(h.key));
    if (anyHidden && this.callbacks.onShowAllHosts) {
      const showAllBtn = doc.createElement("button");
      showAllBtn.type = "button";
      showAllBtn.className = "remu-host-vis-reset";
      showAllBtn.textContent = tr(this.locale, "hostVisibilityShowAll");
      showAllBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.callbacks.onShowAllHosts?.();
      });
      header.append(showAllBtn);
    }

    const list = doc.createElement("div");
    list.className = "remu-host-vis-list";
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", tr(this.locale, "hostVisibilityTitle"));

    for (const host of this.lastDiscoveredHosts) {
      const style = this.hostTagStyles[host.key];
      const isHidden = this.hiddenHostSet.has(host.key);
      const displayName = style?.customName || host.defaultName;

      const label = doc.createElement("label");
      label.className = `remu-host-vis-row${isHidden ? " is-hidden" : ""}`;
      label.dataset.remuHostVisKey = host.key;
      label.title = style?.customName
        ? `${style.customName} (${host.defaultName}) · ${tr(this.locale, "hostVisibilityHint")}`
        : `${host.defaultName} · ${tr(this.locale, "hostVisibilityHint")}`;

      const checkbox = doc.createElement("input");
      checkbox.type = "checkbox";
      checkbox.className = "remu-host-vis-checkbox";
      checkbox.checked = !isHidden;
      checkbox.addEventListener("change", () => {
        this.callbacks.onToggleHostHidden?.(host.key, !checkbox.checked);
      });
      label.append(checkbox);

      if (style?.iconName) {
        const iconSpan = doc.createElement("span");
        iconSpan.className = "remu-host-vis-icon";
        if (style.color) {
          iconSpan.style.color = getColorMeta(style.color).swatch;
        }
        iconSpan.append(createHostIconSvg(style.iconName, 12));
        label.append(iconSpan);
      } else if (host.dotState || host.dotColor || host.dotBg) {
        const dot = doc.createElement("span");
        dot.className = "remu-host-vis-dot";
        if (host.dotState) dot.dataset.state = host.dotState;
        if (style?.color) {
          dot.style.background = getColorMeta(style.color).swatch;
        } else if (host.dotBg && host.dotBg !== "rgba(0, 0, 0, 0)" && host.dotBg !== "transparent") {
          dot.style.background = host.dotBg;
        } else if (host.dotColor) {
          dot.dataset.color = host.dotColor;
        }
        label.append(dot);
      }

      const nameSpan = doc.createElement("span");
      nameSpan.className = "remu-host-vis-name";
      nameSpan.textContent = displayName;
      label.append(nameSpan);

      if (isHidden) {
        const tag = doc.createElement("span");
        tag.className = "remu-host-vis-tag";
        tag.textContent = tr(this.locale, "hostTabHiddenBadge");
        label.append(tag);
      }

      list.append(label);
    }

    section.append(header, list);
    container.append(divider, section);
  }

  private attach(tablist: HTMLElement, bar: HTMLElement, row: HTMLElement): void {
    const scroller = bar === tablist ? tablist : tablist.parentElement ?? tablist;
    const abort = new AbortController();
    const { signal } = abort;

    safeMark(this.dom, row, "server-row");
    safeMark(this.dom, bar, "server-bar");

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
      if (bar.nextSibling && rightMount.container !== bar.nextSibling) {
        row.insertBefore(rightMount.container, bar.nextSibling);
      }
    }

    const state: BoundServerBar = {
      tablist,
      bar,
      scroller,
      row,
      leftMount,
      rightMount,
      leftBtn,
      rightBtn,
      resizeObserver: new ResizeObserver(() => this.updateOverflowState(state)),
      abort,
    };

    const scrollByStep = (direction: -1 | 1): void => {
      const step = Math.max(96, Math.round(scroller.clientWidth * 0.65));
      scroller.scrollBy({ left: direction * step, behavior: "smooth" });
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

    // Let SlidingTabs handle the wheel first. Keep native horizontal trackpad scrolling.
    bar.addEventListener(
      "wheel",
      (event: WheelEvent) => {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
        if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
        const max = scroller.scrollWidth - scroller.clientWidth;
        if (max <= 1 || (event.deltaY < 0 ? scroller.scrollLeft <= 0 : scroller.scrollLeft >= max - 0.5)) return;
        event.preventDefault();
        event.stopPropagation();
        const factor = event.deltaMode === 1 ? 28 : event.deltaMode === 2 ? scroller.clientWidth : 1;
        scroller.scrollLeft += event.deltaY * factor;
      },
      { passive: false, signal },
    );

    // 2. Host tag customize triggers: Right-Click, Alt+Click, or Double-Click
    const triggerHostCustomize = (target: EventTarget | null, event: Event): boolean => {
      if (!this.callbacks.onCustomizeHost) return false;
      const tab = (target as Element | null)?.closest<HTMLElement>('[role="tab"]');
      const hostKey = tab?.dataset.remuHostKey;
      const defaultName = tab?.dataset.remuHostDefaultName;
      if (!tab || !hostKey || !defaultName) return false;
      event.preventDefault();
      event.stopPropagation();
      this.callbacks.onCustomizeHost(hostKey, defaultName);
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
        if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
        if (bar !== tablist) {
          if (event.pointerType === "touch") return;
          // SlidingTabs selects on press. Defer selection to click so panning keeps the host.
          event.stopPropagation();
        }
        dragState = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startScrollLeft: scroller.scrollLeft,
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
          scroller.scrollLeft = dragState.startScrollLeft - dx;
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

    scroller.addEventListener("scroll", () => this.updateOverflowState(state), { passive: true, signal });
    state.resizeObserver.observe(scroller);
    state.resizeObserver.observe(tablist);
    state.resizeObserver.observe(row);

    this.bound = state;
  }

  private updateOverflowState(state: BoundServerBar): void {
    const { tablist, scroller, leftBtn, rightBtn, leftMount, rightMount } = state;
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    const hasOverflow = maxScroll > 2;
    const canLeft = hasOverflow && scroller.scrollLeft > 2;
    const canRight = hasOverflow && scroller.scrollLeft < maxScroll - 2;

    if (hasOverflow) safeMark(this.dom, tablist, "server-scrollable");
    else safeUnmark(this.dom, tablist, "server-scrollable");

    // Resizing the viewport at either edge makes SlidingTabs remeasure and clip the last tab.
    if (leftMount && leftMount.container.hidden !== !hasOverflow) leftMount.container.hidden = !hasOverflow;
    if (rightMount && rightMount.container.hidden !== !hasOverflow) rightMount.container.hidden = !hasOverflow;
    if (leftBtn.disabled !== !canLeft) leftBtn.disabled = !canLeft;
    if (rightBtn.disabled !== !canRight) rightBtn.disabled = !canRight;

    const fadeMark =
      canLeft && canRight
        ? "server-fade-both"
        : canLeft
          ? "server-fade-left"
          : canRight
            ? "server-fade-right"
            : null;
    setExclusiveMark(this.dom, scroller, fadeMark, FADE_MARKS);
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
    safeUnmark(this.dom, current.bar, "server-bar");
    safeUnmark(this.dom, current.tablist, "server-scrollable");
    safeUnmark(this.dom, current.tablist, "server-dragging");
    for (const name of FADE_MARKS) safeUnmark(this.dom, current.scroller, name);
  }

  detach(): void {
    this.detachScrollOnly();
    this.boundTrigger?.abort.abort();
    this.boundTrigger = null;
    this.disposeFilterPopoverMount();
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
    for (const tab of this.hiddenTabs) {
      safeUnmark(this.dom, tab, "host-hidden");
    }
    this.hiddenTabs.clear();
    for (const btn of this.markedFilterTriggers) {
      safeUnmark(this.dom, btn, "host-filter-has-hidden");
    }
    this.markedFilterTriggers.clear();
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
