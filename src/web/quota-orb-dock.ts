/**
 * Docks CodexHost 0.38+'s floating edge Quota Orb (`[data-quota-orb="dock"]`) horizontally
 * into the conversation footer bar (`[data-cx-region="composer-dock"]`) alongside status pills
 * and the GitLab Connect plugin:
 * - Zero React DOM reparenting: reads live harness gauges, icons, percentages, and tones from
 *   CodexHost's mounted orb DOM and renders a compact 22px horizontal capsule in-flow inside
 *   `[data-cx-region="composer-dock"]`.
 * - Visually suppresses the floating edge orb only while actively docked in a visible footer.
 * - Clicking the docked capsule toggles CodexHost's real native `[data-quota-orb-popover]`
 *   dialog and anchors it cleanly right above the footer pill.
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { buildSafeInlineSvg, createBundledHarnessSvg } from "../shared/ui-icons.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";

interface QuotaOrbItemSnapshot {
  readonly harnessId: string;
  readonly tone: "normal" | "warn" | "critical";
  readonly ariaLabel: string;
  readonly valueText: string;
  readonly dashArray: string;
  readonly iconSrc?: string;
  readonly iconSvg?: string;
  readonly expanded: boolean;
}

interface QuotaOrbSnapshot {
  readonly hiddenByHost: boolean;
  readonly items: readonly QuotaOrbItemSnapshot[];
  readonly overflowText: string;
  readonly popoverOpen: boolean;
}

function readTone(raw: string | null): "normal" | "warn" | "critical" {
  if (raw === "warn" || raw === "critical") return raw;
  return "normal";
}

function extractFallbackValue(ariaLabel: string): string {
  const pct = ariaLabel.match(/\b\d+(?:\.\d+)?%/u);
  if (pct) return pct[0];
  const currency = ariaLabel.match(/[$¥€£]\s*\d+(?:\.\d+)?/u);
  if (currency) return currency[0].replace(/\s+/gu, "");
  return "";
}

function findNativeOrb(doc: Document): { anchor: HTMLElement; dock: HTMLElement } | null {
  const dock = doc.querySelector<HTMLElement>('[data-quota-orb="dock"]');
  if (!dock) return null;
  const anchor =
    dock.closest<HTMLElement>('[class*="viewportAnchor"]') ?? dock.parentElement ?? dock;
  return { anchor, dock };
}

function readOrbSnapshot(anchor: HTMLElement, dock: HTMLElement): QuotaOrbSnapshot {
  const hiddenByHost =
    anchor.getAttribute("data-quota-orb-hidden") === "true" ||
    anchor.getAttribute("aria-hidden") === "true";

  const rows = dock.querySelectorAll<HTMLButtonElement>("button[data-quota-orb-button]");
  const items: QuotaOrbItemSnapshot[] = [];
  let popoverOpen = false;

  for (const btn of rows) {
    const harnessId = btn.getAttribute("data-quota-orb-button") || "";
    const tone = readTone(btn.getAttribute("data-tone"));
    const ariaLabel = btn.getAttribute("aria-label")?.trim() || harnessId;
    const rawValue = btn.querySelector<HTMLElement>('[class*="orbValue"]')?.textContent?.trim() || "";
    const valueText = rawValue || extractFallbackValue(ariaLabel);
    const arcEl = btn.querySelector<SVGCircleElement>('circle[class*="orbRingArc"]');
    const dashArray = arcEl?.getAttribute("stroke-dasharray")?.trim() || "";
    const imgEl = btn.querySelector<HTMLImageElement>('[class*="orbIcon"] img');
    const iconSrc = imgEl?.getAttribute("src") || undefined;
    const svgEl = !iconSrc ? btn.querySelector<SVGElement>('[class*="orbIcon"] svg') : null;
    const iconSvg = svgEl ? svgEl.outerHTML : undefined;
    const expanded = btn.getAttribute("aria-expanded") === "true";
    if (expanded) popoverOpen = true;

    items.push({
      harnessId,
      tone,
      ariaLabel,
      valueText,
      dashArray,
      iconSrc,
      iconSvg,
      expanded,
    });
  }

  const overflowText =
    dock.querySelector<HTMLElement>('[class*="overflowRow"]')?.textContent?.trim() || "";

  return { hiddenByHost, items, overflowText, popoverOpen };
}

export class QuotaOrbDockManager {
  private enabled = true;
  private locale: StudioLocale = "zh-CN";
  private dockMount: { container: HTMLElement; dispose(): void } | null = null;
  private dockedAnchorEl: HTMLElement | null = null;
  private observedAnchorEl: HTMLElement | null = null;
  private orbObserver: MutationObserver | null = null;
  private bodyObserver: MutationObserver | null = null;
  private anchoredPopoverEl: HTMLElement | null = null;
  private lastRenderSig = "";
  private popoverWasOpenOnDown = false;
  private syncQueued = false;
  private readonly abort = new AbortController();

  constructor(private readonly dom: DomBridge) {
    // Watch `document.body` so `[data-quota-orb-popover]` is anchored right above the footer pill on first paint.
    this.bodyObserver = new MutationObserver(() => {
      if (!this.enabled) return;
      this.syncPopoverPosition(document);
      if (!this.observedAnchorEl || !this.observedAnchorEl.isConnected) {
        this.scheduleSync();
      }
    });
    if (document.body) {
      this.bodyObserver.observe(document.body, { childList: true });
    }
    window.addEventListener("resize", () => this.syncPopoverPosition(document), {
      signal: this.abort.signal,
    });
  }

  setConfig(enabled: boolean, locale: StudioLocale): void {
    const changed = this.enabled !== enabled || this.locale !== locale;
    this.enabled = enabled;
    this.locale = locale;
    if (!enabled) {
      this.teardown();
    } else if (changed) {
      this.lastRenderSig = "";
    }
  }

  private scheduleSync(): void {
    if (this.syncQueued || this.abort.signal.aborted) return;
    this.syncQueued = true;
    requestAnimationFrame(() => {
      this.syncQueued = false;
      if (!this.abort.signal.aborted) this.sync(document);
    });
  }

  sync(doc: Document): void {
    if (!this.enabled) {
      this.teardown();
      return;
    }

    const native = findNativeOrb(doc);
    const composerDock =
      doc.querySelector<HTMLElement>('[data-cx-region="conversation"] [data-cx-region="composer-dock"]') ??
      doc.querySelector<HTMLElement>('[data-cx-region="composer-dock"]');

    if (!native || !composerDock || !composerDock.isConnected) {
      this.releaseDockedVisuals();
      return;
    }

    // Attach a dedicated live observer on the native orb so async harness loads & % updates sync instantly.
    if (this.observedAnchorEl !== native.anchor) {
      this.orbObserver?.disconnect();
      this.observedAnchorEl = native.anchor;
      this.orbObserver = new MutationObserver(() => this.scheduleSync());
      this.orbObserver.observe(native.anchor, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "stroke-dasharray",
          "data-tone",
          "data-quota-orb-hidden",
          "aria-hidden",
          "aria-expanded",
          "aria-label",
          "src",
        ],
      });
    }

    const snap = readOrbSnapshot(native.anchor, native.dock);
    if (snap.hiddenByHost || snap.items.length === 0) {
      this.releaseDockedVisuals();
      return;
    }

    // Mark the floating edge orb anchor as docked so CSS hides the vertical side floater cleanly.
    if (this.dockedAnchorEl && this.dockedAnchorEl !== native.anchor) {
      safeUnmark(this.dom, this.dockedAnchorEl, "orb-docked");
    }
    this.dockedAnchorEl = native.anchor;
    safeMark(this.dom, native.anchor, "orb-docked");

    // Ensure our horizontal quota capsule is mounted inside `[data-cx-region="composer-dock"]` (same row as GitLab).
    if (
      !this.dockMount ||
      !this.dockMount.container.isConnected ||
      this.dockMount.container.parentElement !== composerDock
    ) {
      this.dockMount?.dispose();
      const mount = this.dom.mount(composerDock, "append");
      if (!mount) return;
      mount.container.className = "remu-quota-dock-mount";
      this.dockMount = mount;
      this.lastRenderSig = "";
    }
    this.dockMount.container.hidden = false;

    const sig = JSON.stringify({
      locale: this.locale,
      items: snap.items,
      overflowText: snap.overflowText,
      popoverOpen: snap.popoverOpen,
    });
    if (sig !== this.lastRenderSig) {
      this.lastRenderSig = sig;
      this.renderDockedCapsule(snap);
    }

    this.syncPopoverPosition(doc);
  }

  private renderDockedCapsule(snap: QuotaOrbSnapshot): void {
    if (!this.dockMount) return;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `remu-quota-dock-pill ${snap.popoverOpen ? "is-open" : ""}`;
    btn.dataset.remuQuotaDockPill = "1";
    btn.setAttribute("aria-haspopup", "dialog");
    btn.setAttribute("aria-expanded", String(snap.popoverOpen));
    const combinedLabel =
      snap.items.map((it) => it.ariaLabel).filter(Boolean).join(" · ") ||
      tr(this.locale, "quotaDockTitle");
    btn.setAttribute("aria-label", combinedLabel);
    btn.title = combinedLabel;

    snap.items.forEach((item, idx) => {
      if (idx > 0) {
        const sep = document.createElement("span");
        sep.className = "remu-quota-dock-sep";
        sep.setAttribute("aria-hidden", "true");
        btn.append(sep);
      }

      const seg = document.createElement("span");
      seg.className = `remu-quota-dock-item is-${item.tone}`;
      seg.dataset.remuQuotaHarness = item.harnessId;
      seg.dataset.tone = item.tone;
      seg.title = item.ariaLabel;

      const gauge = document.createElement("span");
      gauge.className = "remu-quota-dock-gauge";
      gauge.setAttribute("aria-hidden", "true");

      const arcMarkup = item.dashArray
        ? `<circle class="remu-quota-dock-arc" cx="10" cy="10" r="8.2" pathLength="100" stroke-dasharray="${item.dashArray}" transform="rotate(-90 10 10)"></circle>`
        : "";
      gauge.innerHTML =
        `<svg class="remu-quota-dock-ring" viewBox="0 0 20 20">` +
        `<circle class="remu-quota-dock-track" cx="10" cy="10" r="8.2"></circle>` +
        arcMarkup +
        `</svg>`;

      const iconWrap = document.createElement("span");
      iconWrap.className = "remu-quota-dock-icon";
      if (item.iconSrc) {
        const img = document.createElement("img");
        img.src = item.iconSrc;
        img.width = 10;
        img.height = 10;
        img.alt = "";
        img.draggable = false;
        const swapFallback = (): void => {
          iconWrap.replaceChildren(createBundledHarnessSvg(item.harnessId, 10));
        };
        img.addEventListener("error", swapFallback, { once: true });
        img.addEventListener(
          "load",
          () => {
            if (img.naturalWidth === 0 || img.naturalHeight === 0) swapFallback();
          },
          { once: true },
        );
        iconWrap.append(img);
      } else if (item.iconSvg) {
        const safe = buildSafeInlineSvg(item.iconSvg, 10);
        iconWrap.append(safe ?? createBundledHarnessSvg(item.harnessId, 10));
      } else {
        iconWrap.append(createBundledHarnessSvg(item.harnessId, 10));
      }
      gauge.append(iconWrap);
      seg.append(gauge);

      if (item.valueText) {
        const val = document.createElement("span");
        val.className = "remu-quota-dock-val";
        val.textContent = item.valueText;
        seg.append(val);
      }

      btn.append(seg);
    });

    if (snap.overflowText) {
      const sep = document.createElement("span");
      sep.className = "remu-quota-dock-sep";
      sep.setAttribute("aria-hidden", "true");
      const over = document.createElement("span");
      over.className = "remu-quota-dock-overflow";
      over.textContent = snap.overflowText;
      btn.append(sep, over);
    }

    // Track whether native popover was already open before React's outside-pointerdown dismiss fires.
    btn.addEventListener("pointerdown", () => {
      this.popoverWasOpenOnDown = Boolean(document.querySelector("[data-quota-orb-popover]"));
    });

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (this.popoverWasOpenOnDown) {
        this.popoverWasOpenOnDown = false;
        return;
      }
      const native = findNativeOrb(document);
      const nativeBtn = native?.dock.querySelector<HTMLButtonElement>("button[data-quota-orb-button]");
      if (nativeBtn) {
        nativeBtn.click();
        requestAnimationFrame(() => this.syncPopoverPosition(document));
        window.setTimeout(() => this.syncPopoverPosition(document), 45);
      }
    });

    this.dockMount.container.replaceChildren(btn);
  }

  private syncPopoverPosition(doc: Document): void {
    const pop = doc.querySelector<HTMLElement>("[data-quota-orb-popover]");
    const pill = this.dockMount?.container.querySelector<HTMLElement>(".remu-quota-dock-pill");

    if (!pop || !pill || !pill.isConnected || !this.dockedAnchorEl) {
      if (this.anchoredPopoverEl && (!pop || this.anchoredPopoverEl !== pop)) {
        safeUnmark(this.dom, this.anchoredPopoverEl, "quota-popover-anchored");
        this.anchoredPopoverEl.style.removeProperty("--remu-qpop-left");
        this.anchoredPopoverEl.style.removeProperty("--remu-qpop-bottom");
        this.anchoredPopoverEl.style.removeProperty("--remu-qpop-maxh");
        this.anchoredPopoverEl = null;
      }
      return;
    }

    const pr = pill.getBoundingClientRect();
    if (pr.width <= 0 || pr.height <= 0) return;
    const popRect = pop.getBoundingClientRect();
    const popW = popRect.width > 40 ? popRect.width : Math.min(296, window.innerWidth - 24);
    const left = Math.max(
      12,
      Math.min(Math.round(pr.left + pr.width / 2 - popW / 2), Math.round(window.innerWidth - popW - 12)),
    );
    const bottom = Math.max(12, Math.round(window.innerHeight - pr.top + 8));
    const maxHeight = Math.max(160, Math.min(440, Math.round(pr.top - 24)));

    safeMark(this.dom, pop, "quota-popover-anchored");
    pop.style.setProperty("--remu-qpop-left", `${left}px`);
    pop.style.setProperty("--remu-qpop-bottom", `${bottom}px`);
    pop.style.setProperty("--remu-qpop-maxh", `${maxHeight}px`);
    this.anchoredPopoverEl = pop;
  }

  private releaseDockedVisuals(): void {
    if (this.dockedAnchorEl) {
      safeUnmark(this.dom, this.dockedAnchorEl, "orb-docked");
      this.dockedAnchorEl = null;
    }
    if (this.anchoredPopoverEl) {
      safeUnmark(this.dom, this.anchoredPopoverEl, "quota-popover-anchored");
      this.anchoredPopoverEl.style.removeProperty("--remu-qpop-left");
      this.anchoredPopoverEl.style.removeProperty("--remu-qpop-bottom");
      this.anchoredPopoverEl.style.removeProperty("--remu-qpop-maxh");
      this.anchoredPopoverEl = null;
    }
    if (this.dockMount) {
      this.dockMount.container.hidden = true;
    }
    this.lastRenderSig = "";
  }

  private teardown(): void {
    this.releaseDockedVisuals();
    this.orbObserver?.disconnect();
    this.orbObserver = null;
    this.observedAnchorEl = null;
    this.dockMount?.dispose();
    this.dockMount = null;
  }

  dispose(): void {
    this.abort.abort();
    this.bodyObserver?.disconnect();
    this.bodyObserver = null;
    this.teardown();
  }
}
