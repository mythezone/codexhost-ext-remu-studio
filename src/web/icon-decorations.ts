/**
 * Applies iCodexHost custom Project icons (rounded-rectangle / squircle), Conversation icons (circular),
 * 16 HIG adaptive color tints, 7 border styles (incl. flowingRainbow), stickers,
 * dedicated 8-style circular working avatar animations, host tag mirroring,
 * and zero-overlap hover / Alt+Click customize triggers inside `.rowActions`.
 */
import {
  createIconTileElement,
  suggestProjectIcon,
  type CustomIconStyle,
} from "../shared/icons.js";
import { createHostIconSvg } from "../shared/host-tags.js";
import { createBundledHarnessSvg } from "../shared/ui-icons.js";
import {
  CARD_BORDER_STYLES,
  getColorMeta,
  hexToRgba,
  type WorkingAnimationId,
} from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import type { HostTagStyle, RemuStudioSettings } from "../shared/settings.js";
import {
  safeMark,
  safeUnmark,
  setExclusiveMark,
  toKebab,
  type DomBridge,
} from "./dom-marks.js";
import {
  extractSessionIdFromRowKey,
  extractWorkspaceKeyFromRowKey,
  isRemoteFallbackWorkspaceKey,
  type SidebarIndex,
} from "./sidebar-index.js";

const BORDER_MARKS = CARD_BORDER_STYLES.map((b) => `card-border-${toKebab(b.id)}`);

/**
 * Renders a razor-sharp 28×28 SVG circular halo centered mathematically around the 22×22 circular
 * conversation avatar. Uses direct hex strokes (zero SVG `url(#id)` references) so every ring
 * animates reliably across Safari/WKWebView & Chromium/Edge WebView2 under `<base href="./">`.
 */
function buildWorkingRingElement(anim: WorkingAnimationId, accentHex: string): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = `remu-work-ring remu-work-ring-${toKebab(anim)}`;
  wrap.setAttribute("aria-hidden", "true");

  if (anim === "minimalSheen") {
    // Clipped circular light sheen gliding smoothly across the circular avatar surface
    const sheen = document.createElement("span");
    sheen.className = "remu-work-sheen-clip";
    wrap.append(sheen);
    return wrap;
  }

  let inner = "";

  switch (anim) {
    case "orbitalSweep":
      inner =
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-opacity="0.16" stroke-width="1.75"/>` +
        `<g class="remu-svg-spin">` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-opacity="0.22" stroke-width="2.0" stroke-linecap="round" stroke-dasharray="30 47"/>` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-opacity="0.54" stroke-width="2.1" stroke-linecap="round" stroke-dasharray="19 58" stroke-dashoffset="-10"/>` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-opacity="1" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="9 68" stroke-dashoffset="-20"/>` +
        `</g>`;
      break;
    case "eclipseCorona":
      inner =
        `<circle class="remu-svg-breathe" cx="14" cy="14" r="12.1" fill="none" stroke="${accentHex}" stroke-width="2" stroke-opacity="0.88"/>`;
      break;
    case "prismSpectrum":
      inner =
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="#818cf8" stroke-opacity="0.2" stroke-width="1.7"/>` +
        `<g class="remu-svg-spin">` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="#38bdf8" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="12 65" stroke-dashoffset="0"/>` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="#818cf8" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="12 65" stroke-dashoffset="-13"/>` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="#e879f9" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="12 65" stroke-dashoffset="-26"/>` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="#fb7185" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="12 65" stroke-dashoffset="-39"/>` +
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="#34d399" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="11 66" stroke-dashoffset="-52"/>` +
        `</g>`;
      break;
    case "sonarRipple":
      inner =
        `<circle class="remu-svg-sonar" cx="14" cy="14" r="11.5" fill="none" stroke="${accentHex}" stroke-width="1.6"/>` +
        `<circle class="remu-svg-sonar remu-svg-sonar-delay" cx="14" cy="14" r="11.5" fill="none" stroke="${accentHex}" stroke-width="1.4"/>`;
      break;
    case "constellationOrbit":
      inner =
        `<circle cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-opacity="0.2" stroke-width="1.2" stroke-dasharray="2 3.5"/>` +
        `<g class="remu-svg-spin-slow">` +
        `<circle cx="14" cy="1.8" r="1.7" fill="${accentHex}"/>` +
        `<circle cx="24.5" cy="20" r="1.25" fill="${accentHex}" opacity="0.72"/>` +
        `<circle cx="3.5" cy="20" r="1" fill="${accentHex}" opacity="0.45"/>` +
        `</g>`;
      break;
    case "quantumArcs":
      inner =
        `<circle class="remu-svg-spin" cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-width="2" stroke-linecap="round" stroke-dasharray="18 20.3"/>` +
        `<circle class="remu-svg-spin-rev" cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-opacity="0.38" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="10 28.3"/>`;
      break;
    case "waveformRing":
      inner =
        `<circle class="remu-svg-wave" cx="14" cy="14" r="12.2" fill="none" stroke="${accentHex}" stroke-width="2" stroke-linecap="round" stroke-dasharray="6 4"/>`;
      break;
  }

  wrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 28 28" class="remu-work-svg" aria-hidden="true">${inner}</svg>`;
  return wrap;
}

/**
 * Distinct working avatar halo for parent conversations that are idle/waiting while one or more
 * delegated sub-threads are actively running: a warm amber + violet dashed relay orbit with two
 * orbiting satellite nodes, clearly distinct from direct active generation.
 */
function buildSubagentRelayRingElement(isDark: boolean): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "remu-work-ring remu-work-ring-subagent-relay";
  wrap.setAttribute("aria-hidden", "true");
  const primary = isDark ? "#FBBF24" : "#D97706";
  const secondary = isDark ? "#A78BFA" : "#7C3AED";

  wrap.innerHTML =
    `<svg width="28" height="28" viewBox="0 0 28 28" class="remu-work-svg" aria-hidden="true">` +
    `<circle class="remu-svg-relay-track" cx="14" cy="14" r="12.2" fill="none" stroke="${primary}" stroke-opacity="0.34" stroke-width="1.35" stroke-dasharray="2.4 3.2"/>` +
    `<g class="remu-svg-relay-orbit">` +
    `<circle cx="14" cy="14" r="12.2" fill="none" stroke="${primary}" stroke-width="1.95" stroke-linecap="round" stroke-dasharray="8.5 29.8"/>` +
    `<circle cx="14" cy="14" r="12.2" fill="none" stroke="${secondary}" stroke-width="1.95" stroke-linecap="round" stroke-dasharray="8.5 29.8" stroke-dashoffset="-19.15"/>` +
    `<circle class="remu-svg-relay-sat" cx="14" cy="1.8" r="2.05" fill="${primary}"/>` +
    `<circle class="remu-svg-relay-sat" cx="14" cy="26.2" r="2.05" fill="${secondary}"/>` +
    `</g>` +
    `</svg>`;
  return wrap;
}

export interface DecorationCallbacks {
  onCustomizeProject(projectKey: string): void;
  onCustomizeThread(sessionId: string): void;
}

interface MountedRecord {
  mount: { container: HTMLElement; dispose(): void };
}

export class IconDecorationManager {
  private readonly iconMounts = new Map<HTMLElement, MountedRecord>();
  private readonly workRingMounts = new Map<HTMLElement, MountedRecord>();
  private readonly badgeMounts = new Map<HTMLElement, MountedRecord>();
  private readonly triggerMounts = new Map<HTMLElement, MountedRecord>();
  private readonly hostMetaMounts = new Map<HTMLElement, MountedRecord>();
  private readonly brokenImgWatched = new WeakSet<HTMLImageElement>();
  private readonly sigs = new WeakMap<HTMLElement, string>();
  private readonly markedEls = new Set<HTMLElement>();
  private readonly abort = new AbortController();

  constructor(
    private readonly dom: DomBridge,
    private readonly callbacks: DecorationCallbacks,
  ) {
    document.addEventListener(
      "click",
      (event: MouseEvent) => {
        if (!event.altKey) return;
        const target = event.target as HTMLElement | null;
        if (!target) return;
        const sidebar = target.closest('[data-cx-region="sidebar"]');
        if (!sidebar) return;

        const projectRow = target.closest<HTMLElement>('[data-row-key^="workspace:"]');
        if (projectRow) {
          const key = extractWorkspaceKeyFromRowKey(projectRow.getAttribute("data-row-key"));
          if (key) {
            event.preventDefault();
            event.stopPropagation();
            this.callbacks.onCustomizeProject(key);
          }
          return;
        }
        const sessionRow = target.closest<HTMLElement>(
          ':is([data-row-key^="session:"], [data-row-key^="recent:"], [data-row-key^="linked:"])',
        );
        if (sessionRow) {
          const sid = extractSessionIdFromRowKey(sessionRow.getAttribute("data-row-key"));
          if (sid) {
            event.preventDefault();
            event.stopPropagation();
            this.callbacks.onCustomizeThread(sid);
          }
        }
      },
      { capture: true, signal: this.abort.signal },
    );
  }

  resolveProjectIcon(
    projectKey: string,
    settings: RemuStudioSettings,
    index: SidebarIndex,
  ): CustomIconStyle | undefined {
    const manual = settings.workspaceIcons[projectKey];
    if (manual) return manual;
    if (!settings.autoSuggestProjectIcons) return undefined;
    const proj = index.projects.get(projectKey);
    if (proj?.isRemoteFallback || isRemoteFallbackWorkspaceKey(projectKey)) {
      return {
        preset: "cloud",
        color: "sky",
        secondaryColor: "ocean",
        colorMode: "duotone",
        source: "smartLocal",
      };
    }
    const title = proj?.label || projectKey;
    const sampleTitles = (proj?.sessionIds ?? [])
      .slice(0, 5)
      .map((id) => index.sessions.get(id)?.title || "")
      .filter(Boolean);
    return suggestProjectIcon(title, proj?.cwd, sampleTitles);
  }

  sync(
    doc: Document,
    settings: RemuStudioSettings,
    index: SidebarIndex,
    isDark: boolean,
    locale: StudioLocale,
  ): void {
    const sidebar = doc.querySelector<HTMLElement>('[data-cx-region="sidebar"]');
    this.pruneDisconnected();
    if (!sidebar) return;

    // 1. Decorate all Project (Workspace) rows — rounded rectangle (`squircle`) icons
    const projectRows = sidebar.querySelectorAll<HTMLElement>('[data-row-key^="workspace:"]');
    for (const row of projectRows) {
      const key = extractWorkspaceKeyFromRowKey(row.getAttribute("data-row-key"));
      if (!key) continue;
      const iconStyle = this.resolveProjectIcon(key, settings, index);
      const colorTag = settings.workspaceColors[key];

      const hostMetaEl = row.querySelector<HTMLElement>('[class*="remoteHostMeta"]');
      const origHost = hostMetaEl ? this.captureOrigText(hostMetaEl) : "";
      const hostStyle = origHost ? settings.hostTagStyles[origHost] : undefined;

      const sig = JSON.stringify({ iconStyle, colorTag, hostStyle, isDark, locale });
      const hasTrigger = this.triggerMounts.get(row)?.mount.container.isConnected === true;
      if (this.sigs.get(row) === sig && hasTrigger) continue;
      this.sigs.set(row, sig);

      const slot = row.querySelector<HTMLElement>(":scope > span:first-child");
      if (slot && iconStyle) {
        safeMark(this.dom, slot, "icon-replaced");
        safeMark(this.dom, slot, "project-rect-slot");
        this.markedEls.add(slot);
        this.mountIcon(slot, iconStyle, { size: 20, shape: "squircle", isDark });
      } else if (slot) {
        safeUnmark(this.dom, slot, "icon-replaced");
        safeUnmark(this.dom, slot, "project-rect-slot");
        this.disposeMount(this.iconMounts, slot);
      }

      if (colorTag) {
        const meta = getColorMeta(colorTag);
        safeMark(this.dom, row, "project-tinted");
        this.markedEls.add(row);
        row.style.setProperty("--remu-row-tint", isDark ? meta.darkTint : meta.lightTint);
        row.style.setProperty("--remu-row-accent", meta.swatch);
        row.style.setProperty("--remu-row-accent-soft", hexToRgba(meta.swatch, isDark ? 0.42 : 0.34));
      } else {
        safeUnmark(this.dom, row, "project-tinted");
        row.style.removeProperty("--remu-row-tint");
        row.style.removeProperty("--remu-row-accent");
        row.style.removeProperty("--remu-row-accent-soft");
      }

      if (hostMetaEl && origHost) {
        this.applyHostStyleToMeta(hostMetaEl, origHost, hostStyle, isDark);
      }

      // Mount customize button INSIDE `.rowActions` so it never overlaps native `...` / `+` buttons!
      const actionsContainer =
        row.querySelector<HTMLElement>(':scope > [class*="rowActions"]') ??
        row.querySelector<HTMLElement>('[class*="rowActions"]') ??
        row;
      this.ensureCustomizeTrigger(row, actionsContainer, locale, () =>
        this.callbacks.onCustomizeProject(key),
      );
    }

    // 2. Decorate all Conversation (Session / Recent / Linked) rows — circular (`circle`) icons
    const sessionRows = sidebar.querySelectorAll<HTMLElement>(
      ':is([data-row-key^="session:"], [data-row-key^="recent:"], [data-row-key^="linked:"])',
    );
    for (const row of sessionRows) {
      const sid = extractSessionIdFromRowKey(row.getAttribute("data-row-key"));
      if (!sid) continue;
      const iconStyle = settings.threadIcons[sid];
      const deco = settings.threadDecorations[sid];
      const sess = index.sessions.get(sid);
      const hasDomOngoing =
        row.querySelector('[class*="timeStatus"] [data-state="ongoing"]') !== null ||
        row.querySelector('[class*="trailing"] [data-state="ongoing"]') !== null ||
        row.querySelector('[data-session-status="ongoing"]') !== null;
      const hiddenTexts = Array.from(row.querySelectorAll<HTMLElement>('[class*="visuallyHidden"]'))
        .map((el) => el.textContent?.trim() ?? "")
        .filter(Boolean);
      const hasSelfRunningLabel = hiddenTexts.some((t) => /^(?:进行中|Running)$/i.test(t));
      const hasSubagentRunningLabel = hiddenTexts.some((t) =>
        /(?:子智能体运行中|subagents?\s+running)/i.test(t),
      );
      const owningBranch = row.closest<HTMLElement>("[data-thread-branch]");
      const hasDomChildRunning = Boolean(
        owningBranch &&
          owningBranch.getAttribute("data-thread-branch") === sid &&
          owningBranch.querySelector(
            ':scope > [role="group"] [data-state="ongoing"], :scope > [role="group"] [data-session-status="ongoing"]',
          ),
      );
      const isDirectRunning =
        hasSelfRunningLabel ||
        (hasDomOngoing && !hasSubagentRunningLabel) ||
        sess?.status === "running";
      const isAwaitingSubthreads =
        !isDirectRunning &&
        (hasSubagentRunningLabel || Boolean(sess?.awaitingSubthreads) || hasDomChildRunning);
      const runMode: "none" | "running" | "awaiting-subs" = isDirectRunning
        ? "running"
        : isAwaitingSubthreads
          ? "awaiting-subs"
          : "none";
      const anim = settings.workingAnimation;

      const hostBadge = row.querySelector<HTMLElement>('[class*="hostBadge"]');
      const hostBadgeLabel = hostBadge?.querySelector<HTMLElement>('[class*="hostLabel"]');
      const origBadgeHost = hostBadgeLabel ? this.captureOrigText(hostBadgeLabel) : "";
      const hostStyle = origBadgeHost ? settings.hostTagStyles[origBadgeHost] : undefined;

      const innerRow =
        row.querySelector<HTMLElement>(':scope > [class*="sessionMain"]') ??
        row.querySelector<HTMLElement>(":scope > div") ??
        row;
      const avatarSlot =
        innerRow.querySelector<HTMLElement>("[data-thread-icon-toggle]") ??
        innerRow.querySelector<HTMLElement>(":scope > span:first-child");
      const nativeHarnessEl = avatarSlot?.querySelector<HTMLElement>("[data-harness-id]") ?? null;
      const nativeHarnessImg = nativeHarnessEl?.querySelector<HTMLImageElement>("img") ?? null;
      const nativeImgBroken = Boolean(
        nativeHarnessImg && nativeHarnessImg.complete && nativeHarnessImg.naturalWidth === 0,
      );
      if (nativeHarnessImg && !this.brokenImgWatched.has(nativeHarnessImg)) {
        this.brokenImgWatched.add(nativeHarnessImg);
        nativeHarnessImg.addEventListener(
          "error",
          () => {
            this.sigs.delete(row);
            if (avatarSlot && avatarSlot.isConnected && !settings.threadIcons[sid]) {
              const hid = nativeHarnessEl?.getAttribute("data-harness-id") || sess?.harnessId;
              safeMark(this.dom, avatarSlot, "icon-replaced");
              this.markedEls.add(avatarSlot);
              this.mountFallbackHarnessSvg(avatarSlot, hid);
            }
          },
          { once: true },
        );
      }

      const sig = JSON.stringify({ iconStyle, deco, runMode, anim, hostStyle, nativeImgBroken, isDark, locale });
      const hasTrigger = this.triggerMounts.get(row)?.mount.container.isConnected === true;
      if (this.sigs.get(row) === sig && hasTrigger) continue;
      this.sigs.set(row, sig);

      // Mark the row itself when running or awaiting sub-threads so CSS cancels CodexHost's native right-side spinner.
      if (runMode !== "none") {
        safeMark(this.dom, row, "row-running");
        this.markedEls.add(row);
      } else {
        safeUnmark(this.dom, row, "row-running");
      }

      if (avatarSlot) {
        // Every conversation icon (custom OR native harness) renders inside a crisp 22×22 circle!
        safeMark(this.dom, avatarSlot, "conv-circle-slot");
        this.markedEls.add(avatarSlot);

        if (iconStyle) {
          safeMark(this.dom, avatarSlot, "icon-replaced");
          this.mountIcon(avatarSlot, iconStyle, { size: 22, shape: "circle", isDark });
        } else if (nativeImgBroken) {
          const hid = nativeHarnessEl?.getAttribute("data-harness-id") || sess?.harnessId;
          safeMark(this.dom, avatarSlot, "icon-replaced");
          this.mountFallbackHarnessSvg(avatarSlot, hid);
        } else {
          safeUnmark(this.dom, avatarSlot, "icon-replaced");
          this.disposeMount(this.iconMounts, avatarSlot);
        }

        if (runMode === "running") {
          safeMark(this.dom, avatarSlot, "conv-running");
          safeUnmark(this.dom, avatarSlot, "conv-awaiting-subs");
          const accent = iconStyle
            ? getColorMeta(iconStyle.color).swatch
            : isDark
              ? "#4EA98F"
              : "#2D6E5E";
          this.mountWorkRing(avatarSlot, anim, accent);
        } else if (runMode === "awaiting-subs") {
          safeUnmark(this.dom, avatarSlot, "conv-running");
          safeMark(this.dom, avatarSlot, "conv-awaiting-subs");
          this.mountAwaitingSubthreadsRing(avatarSlot, isDark);
        } else {
          safeUnmark(this.dom, avatarSlot, "conv-running");
          safeUnmark(this.dom, avatarSlot, "conv-awaiting-subs");
          this.disposeMount(this.workRingMounts, avatarSlot);
        }
      }

      const bgTag = deco?.backgroundColor;
      const borderTag = deco?.borderColor ?? deco?.backgroundColor ?? iconStyle?.color;
      const borderStyle = deco?.borderStyle ?? "standard";

      if (bgTag) {
        const bgMeta = getColorMeta(bgTag);
        safeMark(this.dom, row, "card-tinted");
        this.markedEls.add(row);
        row.style.setProperty("--remu-card-bg", isDark ? bgMeta.darkTint : bgMeta.lightTint);
      } else {
        safeUnmark(this.dom, row, "card-tinted");
        row.style.removeProperty("--remu-card-bg");
      }

      if (borderStyle !== "standard" || bgTag) {
        const bMeta = getColorMeta(borderTag ?? "indigo");
        setExclusiveMark(this.dom, row, `card-border-${toKebab(borderStyle)}`, BORDER_MARKS);
        this.markedEls.add(row);
        row.style.setProperty("--remu-card-border", bMeta.swatch);
        row.style.setProperty("--remu-card-border-soft", hexToRgba(bMeta.swatch, isDark ? 0.45 : 0.35));
      } else {
        setExclusiveMark(this.dom, row, null, BORDER_MARKS);
        row.style.removeProperty("--remu-card-border");
        row.style.removeProperty("--remu-card-border-soft");
      }

      if (deco?.sticker) {
        this.mountSticker(innerRow, deco.sticker);
      } else {
        this.disposeMount(this.badgeMounts, innerRow);
      }

      if (hostBadge && origBadgeHost) {
        this.applyHostStyleToMeta(hostBadge, origBadgeHost, hostStyle, isDark);
      }

      const actionsContainer =
        innerRow.querySelector<HTMLElement>(':scope > [class*="rowActions"]') ??
        innerRow.querySelector<HTMLElement>('[class*="rowActions"]') ??
        innerRow;
      this.ensureCustomizeTrigger(row, actionsContainer, locale, () =>
        this.callbacks.onCustomizeThread(sid),
      );
    }
  }

  private captureOrigText(el: HTMLElement): string {
    if (!el.dataset.remuOrigHost && !el.querySelector(".remu-host-meta-chip")) {
      const txt = el.textContent?.trim() || "";
      if (txt) el.dataset.remuOrigHost = txt;
    }
    return el.dataset.remuOrigHost || "";
  }

  private applyHostStyleToMeta(
    el: HTMLElement,
    origName: string,
    style: HostTagStyle | undefined,
    isDark: boolean,
  ): void {
    const hasCustom = Boolean(style && (style.customName || style.iconName || style.color));
    if (!hasCustom || !style) {
      safeUnmark(this.dom, el, "host-meta-styled");
      el.style.removeProperty("--remu-host-accent");
      el.style.removeProperty("--remu-host-tint");
      this.disposeMount(this.hostMetaMounts, el);
      return;
    }

    safeMark(this.dom, el, "host-meta-styled");
    this.markedEls.add(el);
    if (style.color) {
      const cm = getColorMeta(style.color);
      el.style.setProperty("--remu-host-accent", cm.swatch);
      el.style.setProperty("--remu-host-tint", isDark ? cm.darkTint : cm.lightTint);
    } else {
      el.style.removeProperty("--remu-host-accent");
      el.style.removeProperty("--remu-host-tint");
    }

    let rec = this.hostMetaMounts.get(el);
    if (!rec || !rec.mount.container.isConnected || rec.mount.container.parentElement !== el) {
      rec?.mount.dispose();
      const mount = this.dom.mount(el, "prepend");
      if (!mount) return;
      mount.container.className = "remu-host-meta-chip";
      rec = { mount };
      this.hostMetaMounts.set(el, rec);
    }

    const nodes: Node[] = [];
    if (style.iconName) {
      nodes.push(createHostIconSvg(style.iconName, 11));
    }
    const labelSpan = document.createElement("span");
    labelSpan.className = "remu-host-meta-label";
    labelSpan.textContent = style.customName || origName;
    nodes.push(labelSpan);
    rec.mount.container.replaceChildren(...nodes);
  }

  private mountIcon(
    slot: HTMLElement,
    style: CustomIconStyle,
    opts: { size: number; shape: "squircle" | "circle"; isDark: boolean },
  ): void {
    let rec = this.iconMounts.get(slot);
    if (!rec || !rec.mount.container.isConnected || rec.mount.container.parentElement !== slot) {
      rec?.mount.dispose();
      const mount = this.dom.mount(slot, "prepend");
      if (!mount) return;
      mount.container.className = "remu-icon-slot-mount";
      rec = { mount };
      this.iconMounts.set(slot, rec);
    }
    const tile = createIconTileElement(style, opts);
    rec.mount.container.replaceChildren(tile);
  }

  private mountFallbackHarnessSvg(slot: HTMLElement, harnessId: string | undefined): void {
    let rec = this.iconMounts.get(slot);
    if (!rec || !rec.mount.container.isConnected || rec.mount.container.parentElement !== slot) {
      rec?.mount.dispose();
      const mount = this.dom.mount(slot, "prepend");
      if (!mount) return;
      mount.container.className = "remu-icon-slot-mount";
      rec = { mount };
      this.iconMounts.set(slot, rec);
    }
    rec.mount.container.replaceChildren(createBundledHarnessSvg(harnessId, 14));
  }

  private mountWorkRing(
    slot: HTMLElement,
    anim: WorkingAnimationId,
    accentHex: string,
  ): void {
    let rec = this.workRingMounts.get(slot);
    if (!rec || !rec.mount.container.isConnected || rec.mount.container.parentElement !== slot) {
      rec?.mount.dispose();
      const mount = this.dom.mount(slot, "append");
      if (!mount) return;
      mount.container.className = "remu-work-ring-mount";
      rec = { mount };
      this.workRingMounts.set(slot, rec);
    }
    const sig = `${anim}|${accentHex}`;
    if (rec.mount.container.dataset.remuWorkSig === sig) return;
    rec.mount.container.dataset.remuWorkSig = sig;
    rec.mount.container.style.setProperty("--remu-work-color", accentHex);

    const ring = buildWorkingRingElement(anim, accentHex);
    rec.mount.container.replaceChildren(ring);
  }

  private mountAwaitingSubthreadsRing(slot: HTMLElement, isDark: boolean): void {
    let rec = this.workRingMounts.get(slot);
    if (!rec || !rec.mount.container.isConnected || rec.mount.container.parentElement !== slot) {
      rec?.mount.dispose();
      const mount = this.dom.mount(slot, "append");
      if (!mount) return;
      mount.container.className = "remu-work-ring-mount";
      rec = { mount };
      this.workRingMounts.set(slot, rec);
    }
    const sig = `awaiting-subs|${isDark ? 1 : 0}`;
    if (rec.mount.container.dataset.remuWorkSig === sig) return;
    rec.mount.container.dataset.remuWorkSig = sig;
    rec.mount.container.style.setProperty("--remu-work-color", isDark ? "#FBBF24" : "#D97706");

    const ring = buildSubagentRelayRingElement(isDark);
    rec.mount.container.replaceChildren(ring);
  }

  private mountSticker(row: HTMLElement, sticker: string): void {
    let rec = this.badgeMounts.get(row);
    if (!rec || !rec.mount.container.isConnected || rec.mount.container.parentElement !== row) {
      rec?.mount.dispose();
      const mount = this.dom.mount(row, "append");
      if (!mount) return;
      mount.container.className = "remu-sticker-mount";
      const trailing = row.querySelector<HTMLElement>(':scope > [class*="trailing"]');
      if (trailing && trailing.parentElement === row) {
        row.insertBefore(mount.container, trailing);
      }
      rec = { mount };
      this.badgeMounts.set(row, rec);
    }
    const pill = document.createElement("span");
    pill.className = "remu-sticker-badge";
    pill.textContent = sticker;
    rec.mount.container.replaceChildren(pill);
  }

  /** Mounts inside `.rowActions` as the first flex button so it NEVER overlaps native icons. */
  private ensureCustomizeTrigger(
    rowKeyEl: HTMLElement,
    targetParent: HTMLElement,
    locale: StudioLocale,
    onOpen: () => void,
  ): void {
    const rec = this.triggerMounts.get(rowKeyEl);
    if (rec && rec.mount.container.isConnected && rec.mount.container.parentElement === targetParent) {
      const btn = rec.mount.container.querySelector("button");
      if (btn) btn.title = tr(locale, "customizeBtnTitle");
      return;
    }
    rec?.mount.dispose();
    const isRowActions = targetParent !== rowKeyEl;
    const mount = this.dom.mount(targetParent, isRowActions ? "prepend" : "append");
    if (!mount) return;
    mount.container.className = isRowActions
      ? "remu-customize-trigger-mount remu-in-row-actions"
      : "remu-customize-trigger-mount";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "remu-customize-trigger";
    btn.title = tr(locale, "customizeBtnTitle");
    btn.setAttribute("aria-label", tr(locale, "customizeBtnTitle"));
    btn.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="13.5" cy="6.5" r="1" fill="currentColor"/><circle cx="17.5" cy="10.5" r="1" fill="currentColor"/>' +
      '<circle cx="8.5" cy="7.5" r="1" fill="currentColor"/><circle cx="6.5" cy="12.5" r="1" fill="currentColor"/>' +
      '<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.65 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-1 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9z"/></svg>';
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      onOpen();
    });
    mount.container.append(btn);
    this.triggerMounts.set(rowKeyEl, { mount });
  }

  private disposeMount(map: Map<HTMLElement, MountedRecord>, el: HTMLElement): void {
    const rec = map.get(el);
    if (!rec) return;
    rec.mount.dispose();
    map.delete(el);
  }

  private pruneDisconnected(): void {
    for (const map of [
      this.iconMounts,
      this.workRingMounts,
      this.badgeMounts,
      this.triggerMounts,
      this.hostMetaMounts,
    ]) {
      for (const [el, rec] of map) {
        if (!el.isConnected) {
          rec.mount.dispose();
          map.delete(el);
        }
      }
    }
    for (const el of this.markedEls) {
      if (!el.isConnected) this.markedEls.delete(el);
    }
  }

  dispose(): void {
    this.abort.abort();
    for (const map of [
      this.iconMounts,
      this.workRingMounts,
      this.badgeMounts,
      this.triggerMounts,
      this.hostMetaMounts,
    ]) {
      for (const rec of map.values()) rec.mount.dispose();
      map.clear();
    }
    for (const el of this.markedEls) {
      for (const attr of [
        "icon-replaced",
        "project-rect-slot",
        "conv-circle-slot",
        "conv-running",
        "conv-awaiting-subs",
        "row-running",
        "project-tinted",
        "card-tinted",
        "host-meta-styled",
        ...BORDER_MARKS,
      ]) {
        safeUnmark(this.dom, el, attr);
      }
      el.style.removeProperty("--remu-row-tint");
      el.style.removeProperty("--remu-row-accent");
      el.style.removeProperty("--remu-row-accent-soft");
      el.style.removeProperty("--remu-card-bg");
      el.style.removeProperty("--remu-card-border");
      el.style.removeProperty("--remu-card-border-soft");
      el.style.removeProperty("--remu-host-accent");
      el.style.removeProperty("--remu-host-tint");
    }
    this.markedEls.clear();
  }
}
