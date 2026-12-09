/**
 * Shared geometrically circular SVG working avatar ring builders.
 * Used uniformly across Sidebar conversation rows, Task Pack fallback rows,
 * Thread Style modal live previews, and the reMU Studio settings page gallery.
 *
 * Uses direct hex strokes (zero SVG `url(#id)` references) and pure SVG `<circle>`
 * primitives so every ring stays mathematically circular regardless of host
 * `corner-shape: superellipse(...)` rules and works reliably under `<base href="./">`.
 */
import type { WorkingAnimationId } from "./palette.js";

function toKebab(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
}

export interface WorkingRingOptions {
  /** Outer SVG ring box diameter in CSS pixels (default 28px around a 22px circular avatar). */
  readonly sizePx?: number;
  /** Inner circular avatar diameter for `minimalSheen` clipping (default proportional to sizePx). */
  readonly innerSizePx?: number;
}

/**
 * Renders a razor-sharp circular SVG halo centered mathematically around a circular avatar.
 */
export function buildWorkingRingElement(
  anim: WorkingAnimationId,
  accentHex: string,
  options: WorkingRingOptions = {},
): HTMLElement {
  const sizePx = options.sizePx ?? 28;
  const innerSizePx = options.innerSizePx ?? Math.round((sizePx * 22) / 28);

  const wrap = document.createElement("span");
  wrap.className = `remu-work-ring remu-work-ring-${toKebab(anim)}`;
  wrap.setAttribute("aria-hidden", "true");
  wrap.style.width = `${sizePx}px`;
  wrap.style.height = `${sizePx}px`;
  wrap.style.setProperty("--remu-work-color", accentHex);

  if (anim === "minimalSheen") {
    const sheen = document.createElement("span");
    sheen.className = "remu-work-sheen-clip";
    sheen.style.width = `${innerSizePx}px`;
    sheen.style.height = `${innerSizePx}px`;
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

  wrap.innerHTML =
    `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 28 28" class="remu-work-svg" aria-hidden="true">${inner}</svg>`;
  return wrap;
}

/**
 * Distinct circular working avatar halo for parent conversations awaiting running delegated
 * sub-threads: a warm amber + violet dashed relay orbit with two orbiting satellite nodes.
 */
export function buildSubagentRelayRingElement(isDark: boolean, sizePx = 28): HTMLElement {
  const wrap = document.createElement("span");
  wrap.className = "remu-work-ring remu-work-ring-subagent-relay";
  wrap.setAttribute("aria-hidden", "true");
  wrap.style.width = `${sizePx}px`;
  wrap.style.height = `${sizePx}px`;
  const primary = isDark ? "#FBBF24" : "#D97706";
  const secondary = isDark ? "#A78BFA" : "#7C3AED";

  wrap.innerHTML =
    `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 28 28" class="remu-work-svg" aria-hidden="true">` +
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

/**
 * Calm circular breathing glow ring for conversations / sub-threads that have finished running
 * and have not yet been read (`completionUnread` / `data-state="done"`).
 */
export function buildUnreadGlowRingElement(
  isDark: boolean,
  options: { readonly subtle?: boolean; readonly sizePx?: number } = {},
): HTMLElement {
  const sizePx = options.sizePx ?? 28;
  const subtle = Boolean(options.subtle);
  const wrap = document.createElement("span");
  wrap.className = `remu-work-ring remu-work-ring-unread${subtle ? " is-subtle" : ""}`;
  wrap.setAttribute("aria-hidden", "true");
  wrap.style.width = `${sizePx}px`;
  wrap.style.height = `${sizePx}px`;
  const glowColor = isDark ? "#34D399" : "#10B981";
  wrap.style.setProperty("--remu-unread-color", glowColor);

  wrap.innerHTML =
    `<svg width="${sizePx}" height="${sizePx}" viewBox="0 0 28 28" class="remu-work-svg" aria-hidden="true">` +
    `<circle class="remu-svg-unread-halo" cx="14" cy="14" r="12.4" fill="none" stroke="${glowColor}" stroke-width="${subtle ? "2.4" : "3.2"}" stroke-opacity="${subtle ? "0.24" : "0.34"}"/>` +
    `<circle class="remu-svg-unread-breathe" cx="14" cy="14" r="12.1" fill="none" stroke="${glowColor}" stroke-width="${subtle ? "1.45" : "1.85"}"${subtle ? ' stroke-dasharray="3.2 2.4"' : ""}/>` +
    `</svg>`;
  return wrap;
}
