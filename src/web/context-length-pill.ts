/**
 * Inline Context Length ("上下文长度") pill inside `[data-cx-region="composer-dock"]`.
 * Runs in BOTH primary and secondary split panes so every conversation window displays its own
 * live context token usage & window capacity (e.g. `84K/200K · 42%` or `42% · 200K`) right
 * alongside its model quota and `tok/s` stats, even during streaming or when DSH's native
 * `ContextMeter` only renders a bare percentage or returns null.
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { safeMark, safeUnmark, type DomBridge } from "./dom-marks.js";
import type { WebActiveSessionInfo } from "./sidebar-index.js";

export interface ContextUsageSnapshot {
  readonly usedTokens?: number;
  readonly windowTokens?: number;
  readonly percent?: number;
}

interface CachedSessionContext {
  readonly threadId: string;
  readonly fetchedAt: number;
  readonly usageSig: string;
  readonly snapshot: ContextUsageSnapshot | null;
}

const RADIUS = 5.5;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export function formatCompactTokens(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0";
  const fmt = (n: number): string => (n >= 100 ? String(Math.round(n)) : n.toFixed(1).replace(/\.0$/u, ""));
  if (value < 1_000) return String(Math.round(value));
  if (value < 1_000_000) return `${fmt(value / 1_000)}K`;
  if (value < 1_000_000_000) return `${fmt(value / 1_000_000)}M`;
  return `${fmt(value / 1_000_000_000)}B`;
}

export function formatContextSummary(
  snap: ContextUsageSnapshot,
  locale: StudioLocale,
): { readonly shortText: string; readonly detailText: string; readonly percent: number } | null {
  const used =
    typeof snap.usedTokens === "number" && Number.isFinite(snap.usedTokens) && snap.usedTokens >= 0
      ? snap.usedTokens
      : undefined;
  const win =
    typeof snap.windowTokens === "number" && Number.isFinite(snap.windowTokens) && snap.windowTokens > 0
      ? snap.windowTokens
      : undefined;
  const rawPct =
    typeof snap.percent === "number" && Number.isFinite(snap.percent)
      ? snap.percent
      : used !== undefined && win !== undefined
        ? (used / win) * 100
        : undefined;

  if (rawPct === undefined && (used === undefined || win === undefined)) return null;
  const pct = Math.min(100, Math.max(0, Math.round((rawPct ?? 0) * 10) / 10));
  const pctLabel = `${Number.isInteger(pct) ? String(pct) : pct.toFixed(1)}%`;

  if (used !== undefined && win !== undefined) {
    const usedStr = formatCompactTokens(used);
    const winStr = formatCompactTokens(win);
    return {
      shortText: `${usedStr}/${winStr} · ${pctLabel}`,
      detailText: `${usedStr} / ${winStr} (${pctLabel})`,
      percent: pct,
    };
  }
  if (win !== undefined) {
    const winStr = formatCompactTokens(win);
    return {
      shortText: `${pctLabel} · ${winStr}`,
      detailText: `${pctLabel} / ${winStr}`,
      percent: pct,
    };
  }
  return {
    shortText: `${tr(locale, "contextLengthLabel")} ${pctLabel}`,
    detailText: pctLabel,
    percent: pct,
  };
}

function parseUsageSnapshotFromRpc(raw: unknown): ContextUsageSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const result = (raw as { result?: unknown }).result;
  if (!result || typeof result !== "object") return null;
  const usage = (result as { usage?: unknown }).usage;
  if (!usage || typeof usage !== "object") return null;
  const rec = usage as Record<string, unknown>;
  const usedTokens = typeof rec.contextUsedTokens === "number" ? rec.contextUsedTokens : undefined;
  const windowTokens = typeof rec.contextWindowTokens === "number" ? rec.contextWindowTokens : undefined;
  const percent = typeof rec.contextUsagePercent === "number" ? rec.contextUsagePercent : undefined;
  if (usedTokens === undefined && windowTokens === undefined && percent === undefined) return null;
  return { usedTokens, windowTokens, percent };
}

function findNativeContextMeter(dock: HTMLElement): { root: HTMLElement; trigger: HTMLButtonElement } | null {
  for (const btn of dock.querySelectorAll<HTMLButtonElement>("button[aria-haspopup='dialog']")) {
    if (btn.closest(".remu-context-len-mount, .remu-quota-dock-mount, [data-composer-stat]")) continue;
    const aria = btn.getAttribute("aria-label") || "";
    if (/上下文|context/iu.test(aria)) {
      const root = btn.parentElement ?? btn;
      return { root, trigger: btn };
    }
  }
  return null;
}

export class ContextLengthPillManager {
  private mount: { container: HTMLElement; dispose(): void } | null = null;
  private replacedNativeEl: HTMLElement | null = null;
  private cache: CachedSessionContext | null = null;
  private inFlightThreadId: string | null = null;
  private fetchAbort: AbortController | null = null;
  private lastRenderSig = "";
  private activeSession: WebActiveSessionInfo | null = null;
  private locale: StudioLocale = "zh-CN";
  private disposed = false;

  constructor(private readonly dom: DomBridge) {}

  sync(doc: Document, activeSession: WebActiveSessionInfo | null, locale: StudioLocale): void {
    if (this.disposed) return;
    this.locale = locale;
    this.activeSession = activeSession;

    const dock =
      doc.querySelector<HTMLElement>('[data-cx-region="conversation"] [data-cx-region="composer-dock"]') ??
      doc.querySelector<HTMLElement>('[data-cx-region="composer-dock"]');
    const threadId = activeSession && !activeSession.isBlank ? activeSession.id : null;

    if (!dock || !dock.isConnected || !threadId) {
      this.hidePill();
      return;
    }

    const usageStatText =
      dock.querySelector<HTMLElement>('[data-composer-stat="codexhost-usage"]')?.textContent?.trim() ?? "";

    // Trigger throttled usage inspection for the active thread (skip remote IDs not served by local `/api/ch/v1/rpc`).
    const isLocalThread = !threadId.startsWith("web-remote:") && !threadId.startsWith("remote-control:");
    if (isLocalThread) {
      const now = Date.now();
      const ttl = activeSession?.running ? 4_000 : 20_000;
      const stale =
        !this.cache ||
        this.cache.threadId !== threadId ||
        (usageStatText !== "" && usageStatText !== this.cache.usageSig && now - this.cache.fetchedAt > 1_500) ||
        now - this.cache.fetchedAt > ttl;
      if (stale && this.inFlightThreadId !== threadId) {
        void this.fetchContextUsage(doc, threadId, usageStatText);
      }
    }

    const snap = this.cache?.threadId === threadId ? this.cache.snapshot : null;
    const formatted = snap ? formatContextSummary(snap, locale) : null;
    const nativeMeter = findNativeContextMeter(dock);

    // Only mount our enriched pill when we have token window/used info OR native ContextMeter isn't visible.
    const hasEnrichedWindow = Boolean(
      snap && (snap.windowTokens !== undefined || snap.usedTokens !== undefined),
    );
    if (!formatted || (!hasEnrichedWindow && nativeMeter)) {
      this.hidePill();
      return;
    }

    // Suppress duplicate native bare-% ContextMeter while our enriched pill (with K/M length) is visible.
    if (nativeMeter) {
      if (this.replacedNativeEl && this.replacedNativeEl !== nativeMeter.root) {
        safeUnmark(this.dom, this.replacedNativeEl, "native-ctx-replaced");
      }
      this.replacedNativeEl = nativeMeter.root;
      safeMark(this.dom, this.replacedNativeEl, "native-ctx-replaced");
    } else if (this.replacedNativeEl) {
      safeUnmark(this.dom, this.replacedNativeEl, "native-ctx-replaced");
      this.replacedNativeEl = null;
    }

    if (
      !this.mount ||
      !this.mount.container.isConnected ||
      this.mount.container.parentElement !== dock
    ) {
      this.mount?.dispose();
      const created = this.dom.mount(dock, "append");
      if (!created) return;
      created.container.className = "remu-context-len-mount";
      // Place cleanly right before our docked Quota Orb pill (if present in this pane).
      const quotaMount = dock.querySelector<HTMLElement>(".remu-quota-dock-mount");
      if (quotaMount && quotaMount.parentElement === dock) {
        dock.insertBefore(created.container, quotaMount);
      }
      this.mount = created;
      this.lastRenderSig = "";
    }
    if (this.mount.container.hidden) this.mount.container.hidden = false;

    const tone: "normal" | "warn" | "critical" =
      formatted.percent >= 82 ? "critical" : formatted.percent >= 62 ? "warn" : "normal";
    const sig = `${threadId}|${formatted.shortText}|${formatted.detailText}|${tone}|${locale}`;
    if (sig === this.lastRenderSig) return;
    this.lastRenderSig = sig;

    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = `remu-context-len-pill is-${tone}`;
    btn.dataset.remuContextPill = "1";
    const tip = tr(locale, "contextLengthTooltip", { detail: formatted.detailText });
    btn.title = tip;
    btn.setAttribute("aria-label", tip);

    const dash = ((CIRCUMFERENCE * formatted.percent) / 100).toFixed(2);
    const svgWrap = doc.createElement("span");
    svgWrap.className = "remu-context-len-ring";
    svgWrap.setAttribute("aria-hidden", "true");
    svgWrap.innerHTML =
      `<svg viewBox="0 0 14 14" width="13" height="13">` +
      `<circle class="remu-context-len-track" cx="7" cy="7" r="${RADIUS}"/>` +
      `<circle class="remu-context-len-fill" cx="7" cy="7" r="${RADIUS}" stroke-dasharray="${dash} ${CIRCUMFERENCE.toFixed(2)}" transform="rotate(-90 7 7)"/>` +
      `</svg>`;

    const lbl = doc.createElement("span");
    lbl.className = "remu-context-len-text";
    lbl.textContent = formatted.shortText;

    btn.append(svgWrap, lbl);
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const liveDock = btn.closest<HTMLElement>('[data-cx-region="composer-dock"]');
      if (!liveDock) return;
      const meter = findNativeContextMeter(liveDock);
      if (meter) {
        meter.trigger.click();
        return;
      }
      const usageBtn = liveDock.querySelector<HTMLButtonElement>(
        '[data-composer-stat="codexhost-usage"] button',
      );
      usageBtn?.click();
    });

    this.mount.container.replaceChildren(btn);
  }

  private async fetchContextUsage(
    doc: Document,
    threadId: string,
    usageSig: string,
  ): Promise<void> {
    this.fetchAbort?.abort();
    const ac = new AbortController();
    this.fetchAbort = ac;
    this.inFlightThreadId = threadId;

    try {
      const rpcUrl = new URL("./api/ch/v1/rpc", doc.baseURI || window.location.href).href;
      const resp = await fetch(rpcUrl, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          method: "codexhost/thread/usage/inspect",
          params: { threadId },
        }),
        signal: ac.signal,
      });
      if (ac.signal.aborted || this.disposed) return;
      if (!resp.ok) throw new Error(`Context usage request failed (${resp.status})`);
      const data: unknown = await resp.json();
      if (ac.signal.aborted || this.disposed) return;
      const snapshot = parseUsageSnapshotFromRpc(data);
      this.cache = {
        threadId,
        fetchedAt: Date.now(),
        usageSig,
        snapshot,
      };
      // Re-sync on next frame if the same thread is still active.
      requestAnimationFrame(() => {
        if (!this.disposed && this.cache?.threadId === threadId && this.activeSession?.id === threadId) {
          this.sync(doc, this.activeSession, this.locale);
        }
      });
    } catch {
      // Ignore network/abort errors; leave native ContextMeter untouched.
      if (!ac.signal.aborted && !this.disposed) {
        this.cache = {
          threadId,
          fetchedAt: Date.now(),
          usageSig,
          snapshot: this.cache?.threadId === threadId ? this.cache.snapshot : null,
        };
      }
    } finally {
      if (this.inFlightThreadId === threadId) {
        this.inFlightThreadId = null;
      }
    }
  }

  private hidePill(): void {
    if (this.mount?.container.hidden === false) {
      this.mount.container.hidden = true;
    }
    if (this.replacedNativeEl) {
      safeUnmark(this.dom, this.replacedNativeEl, "native-ctx-replaced");
      this.replacedNativeEl = null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.fetchAbort?.abort();
    this.fetchAbort = null;
    this.hidePill();
    this.mount?.dispose();
    this.mount = null;
    this.lastRenderSig = "";
  }
}
