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

export interface QuotaBackendApi {
  invoke(method: string, params?: unknown): Promise<unknown>;
}

interface CopilotQuotaWindow {
  readonly id: string;
  readonly label: string;
  readonly remainingPercent: number;
  readonly remaining: number;
  readonly entitlement: number;
  readonly used: number;
  readonly unlimited: boolean;
  readonly tone: "normal" | "warn" | "critical";
  readonly resetsAt?: string;
}

interface CopilotQuotaSnapshot {
  readonly available: boolean;
  readonly plan?: string;
  readonly planLabel?: string;
  readonly remainingPercent?: number;
  readonly tone: "normal" | "warn" | "critical";
  readonly resetsAt?: string;
  readonly windows: readonly CopilotQuotaWindow[];
  readonly fetchedAt: number;
}

function formatCompactPercent(pct: number): string {
  const clamped = Math.max(0, Math.min(100, pct));
  if (clamped >= 10 || Math.abs(clamped - Math.round(clamped)) < 0.05) {
    return `${Math.round(clamped)}%`;
  }
  return `${clamped.toFixed(1)}%`;
}

function formatResetCountdown(isoDate: string | undefined, locale: StudioLocale): string {
  if (!isoDate) return "";
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return isoDate;
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return locale === "zh-CN" ? "即将重置" : "Soon";
  const hours = Math.floor(diffMs / 3_600_000);
  const days = Math.floor(hours / 24);
  if (days >= 1) return locale === "zh-CN" ? `${days}天后重置` : `in ${days}d`;
  if (hours >= 1) return locale === "zh-CN" ? `${hours}小时后重置` : `in ${hours}h`;
  const mins = Math.max(1, Math.floor(diffMs / 60_000));
  return locale === "zh-CN" ? `${mins}分钟后重置` : `in ${mins}m`;
}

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
  private popoverCopilotMount: { container: HTMLElement; dispose(): void } | null = null;
  private copilotQuota: CopilotQuotaSnapshot | null = null;
  private copilotFetchTimer: number | null = null;
  private lastPopoverCopilotSig = "";
  private lastRenderSig = "";
  private popoverWasOpenOnDown = false;
  private syncQueued = false;
  private readonly abort = new AbortController();

  constructor(
    private readonly dom: DomBridge,
    private readonly backend?: QuotaBackendApi,
  ) {
    // Watch `document.body` so `[data-quota-orb-popover]` is anchored right above the footer pill
    // AND enriched with live GitHub Copilot quota on first paint.
    this.bodyObserver = new MutationObserver(() => {
      this.syncPopoverPosition(document);
      this.syncPopoverCopilotSection(document);
      if (this.enabled && (!this.observedAnchorEl || !this.observedAnchorEl.isConnected)) {
        this.scheduleSync();
      }
    });
    if (document.body) {
      this.bodyObserver.observe(document.body, { childList: true });
    }
    window.addEventListener("resize", () => this.syncPopoverPosition(document), {
      signal: this.abort.signal,
    });
    // Also listen for clicks on the popover's native Refresh icon so Copilot refreshes alongside Gemini/Codex/Cursor!
    document.addEventListener(
      "click",
      (e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-quota-orb-popover] button[class*="iconAction"]')) {
          void this.refreshCopilotQuota(true);
        }
      },
      { capture: true, signal: this.abort.signal },
    );

    if (this.backend) {
      void this.refreshCopilotQuota(false);
      this.copilotFetchTimer = window.setInterval(() => {
        void this.refreshCopilotQuota(false);
      }, 3 * 60_000);
    }
  }

  private async refreshCopilotQuota(refresh: boolean): Promise<void> {
    if (!this.backend || this.abort.signal.aborted) return;
    try {
      const res = (await this.backend.invoke("quota.copilot", { refresh })) as CopilotQuotaSnapshot | null;
      if (this.abort.signal.aborted) return;
      if (res && typeof res === "object" && "available" in res) {
        this.copilotQuota = res;
        this.scheduleSync();
      }
    } catch {
      // Copilot quota unavailable or unauthenticated; stay silent.
    }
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
    // Always keep Copilot quota synced inside `[data-quota-orb-popover]` even if footer docking is disabled.
    this.syncPopoverCopilotSection(doc);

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

    const rawSnap = readOrbSnapshot(native.anchor, native.dock);
    const snap = this.mergeCopilotIntoSnapshot(rawSnap);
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
    if (this.dockMount.container.hidden) this.dockMount.container.hidden = false;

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

  private mergeCopilotIntoSnapshot(snap: QuotaOrbSnapshot): QuotaOrbSnapshot {
    const cp = this.copilotQuota;
    if (!cp?.available || typeof cp.remainingPercent !== "number") return snap;
    if (snap.items.some((it) => /copilot/iu.test(it.harnessId))) return snap;

    const pct = cp.remainingPercent;
    const arcLen = pct <= 0 ? 0 : Math.max(2.5, pct);
    const valText = formatCompactPercent(pct);
    const primaryWin = cp.windows.find((w) => !w.unlimited) ?? cp.windows[0];
    const countDetail =
      primaryWin && !primaryWin.unlimited && primaryWin.entitlement > 0
        ? ` (${primaryWin.remaining.toLocaleString()} / ${primaryWin.entitlement.toLocaleString()})`
        : "";
    const label =
      this.locale === "zh-CN"
        ? `GitHub Copilot${cp.planLabel ? ` (${cp.planLabel})` : ""} 剩余 ${valText}${countDetail}`
        : `GitHub Copilot${cp.planLabel ? ` (${cp.planLabel})` : ""} ${valText} remaining${countDetail}`;

    const copilotItem: QuotaOrbItemSnapshot = {
      harnessId: "copilot",
      tone: cp.tone,
      ariaLabel: label,
      valueText: valText,
      dashArray: `${arcLen} 100`,
      expanded: snap.popoverOpen,
    };

    // If CodexHost hid the 4th account behind `+1` (because selectOrbQuotas caps visible at 3),
    // avoid showing a duplicate `+1` when we already render Copilot directly on the capsule!
    const overflowNum = snap.overflowText.match(/^\+(\d+)$/u);
    const nextOverflow =
      overflowNum && Number(overflowNum[1]) === 1 ? "" : snap.overflowText;

    return {
      ...snap,
      items: [...snap.items, copilotItem],
      overflowText: nextOverflow,
    };
  }

  private syncPopoverCopilotSection(doc: Document): void {
    const pop = doc.querySelector<HTMLElement>("[data-quota-orb-popover]");
    const cp = this.copilotQuota;

    if (!pop || !cp?.available) {
      this.popoverCopilotMount?.dispose();
      this.popoverCopilotMount = null;
      this.lastPopoverCopilotSig = "";
      return;
    }

    // Skip injection if CodexHost's native popover already contains a GitHub Copilot section.
    const nativeSections = Array.from(pop.querySelectorAll<HTMLElement>("section")).filter(
      (s) => !s.closest(".remu-copilot-quota-mount"),
    );
    const hasNativeCopilot = nativeSections.some((s) => /\bcopilot\b/iu.test(s.textContent ?? ""));
    if (hasNativeCopilot) {
      this.popoverCopilotMount?.dispose();
      this.popoverCopilotMount = null;
      this.lastPopoverCopilotSig = "";
      return;
    }

    const accountList =
      pop.querySelector<HTMLElement>('[class*="accountList"]') ??
      nativeSections[0]?.parentElement ??
      pop;

    if (
      !this.popoverCopilotMount ||
      !this.popoverCopilotMount.container.isConnected ||
      this.popoverCopilotMount.container.parentElement !== accountList
    ) {
      this.popoverCopilotMount?.dispose();
      const mount = this.dom.mount(accountList, "append");
      if (!mount) return;
      mount.container.className = "remu-copilot-quota-mount";
      this.popoverCopilotMount = mount;
      this.lastPopoverCopilotSig = "";
    }

    const limited = cp.windows.filter((w) => !w.unlimited);
    const displayWindows = limited.length > 0 ? limited : cp.windows.slice(0, 2);
    const countdowns = displayWindows.map((w) => formatResetCountdown(w.resetsAt ?? cp.resetsAt, this.locale));
    const sig = JSON.stringify([cp.planLabel, displayWindows, countdowns, this.locale]);
    if (sig === this.lastPopoverCopilotSig) return;
    this.lastPopoverCopilotSig = sig;

    const section = document.createElement("section");
    section.className = "remu-copilot-quota-block";

    const head = document.createElement("div");
    head.className = "remu-copilot-quota-head";
    const iconSpan = document.createElement("span");
    iconSpan.className = "remu-copilot-quota-icon";
    iconSpan.append(createBundledHarnessSvg("copilot", 14));
    const nameSpan = document.createElement("span");
    nameSpan.className = "remu-copilot-quota-name";
    nameSpan.textContent = "GitHub Copilot";
    head.append(iconSpan, nameSpan);
    if (cp.planLabel) {
      const meta = document.createElement("span");
      meta.className = "remu-copilot-quota-plan";
      meta.textContent = cp.planLabel;
      head.append(meta);
    }
    section.append(head);

    const winList = document.createElement("div");
    winList.className = "remu-copilot-quota-windows";
    // Show limited windows first (e.g. Premium Requests), plus compact unlimited badge if present.
    for (const [index, w] of displayWindows.entries()) {
      const row = document.createElement("div");
      row.className = `remu-copilot-quota-row is-${w.tone}`;

      const metaRow = document.createElement("div");
      metaRow.className = "remu-copilot-quota-meta";

      const leftGrp = document.createElement("span");
      leftGrp.className = "remu-copilot-quota-lblgrp";
      const lbl = document.createElement("span");
      lbl.className = "remu-copilot-quota-lbl";
      lbl.textContent =
        w.id === "premium_interactions"
          ? this.locale === "zh-CN"
            ? "高级请求"
            : "Premium"
          : w.label;
      leftGrp.append(lbl);

      const countdown = countdowns[index];
      if (countdown) {
        const rst = document.createElement("span");
        rst.className = "remu-copilot-quota-reset";
        rst.textContent = countdown;
        leftGrp.append(rst);
      }

      const valEl = document.createElement("span");
      valEl.className = "remu-copilot-quota-val";
      valEl.textContent = w.unlimited
        ? "∞"
        : w.entitlement > 0
          ? `${formatCompactPercent(w.remainingPercent)} (${w.remaining.toLocaleString()}/${w.entitlement.toLocaleString()})`
          : formatCompactPercent(w.remainingPercent);

      metaRow.append(leftGrp, valEl);

      const track = document.createElement("div");
      track.className = "remu-copilot-quota-track";
      const fill = document.createElement("span");
      fill.className = "remu-copilot-quota-fill";
      fill.style.width = `${Math.min(100, Math.max(0, w.remainingPercent))}%`;
      track.append(fill);

      row.append(metaRow, track);
      winList.append(row);
    }

    section.append(winList);
    this.popoverCopilotMount.container.replaceChildren(section);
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
        requestAnimationFrame(() => {
          this.syncPopoverPosition(document);
          this.syncPopoverCopilotSection(document);
        });
        window.setTimeout(() => {
          this.syncPopoverPosition(document);
          this.syncPopoverCopilotSection(document);
        }, 45);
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
    for (const [property, pixels] of [
      ["--remu-qpop-left", left],
      ["--remu-qpop-bottom", bottom],
      ["--remu-qpop-maxh", maxHeight],
    ] as const) {
      const value = `${pixels}px`;
      if (pop.style.getPropertyValue(property) !== value) pop.style.setProperty(property, value);
    }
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
    if (this.dockMount?.container.hidden === false) {
      this.dockMount.container.hidden = true;
    }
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
    if (this.copilotFetchTimer !== null) {
      window.clearInterval(this.copilotFetchTimer);
      this.copilotFetchTimer = null;
    }
    this.popoverCopilotMount?.dispose();
    this.popoverCopilotMount = null;
    this.bodyObserver?.disconnect();
    this.bodyObserver = null;
    this.teardown();
  }
}
