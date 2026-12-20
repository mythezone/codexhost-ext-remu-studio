import type { DomBridge } from "./dom-marks.js";

// Only bridge short gaps in native controls, never the underlying actions.
export const REFRESH_GRACE_MS = 200;

export function visualCopy(source: HTMLElement): HTMLElement {
  const copy = source.cloneNode(true) as HTMLElement;
  for (const el of [copy, ...copy.querySelectorAll("[id], [title], [aria-label], [aria-controls]")]) {
    for (const name of ["id", "title", "aria-label", "aria-controls"]) el.removeAttribute(name);
  }
  return copy;
}

export function mountVisual(
  dom: DomBridge,
  parent: HTMLElement,
  visual: HTMLElement,
  position: "prepend" | "append",
  area: "composer" | "sidebar",
) {
  const mount = dom.mount(parent, position);
  if (!mount) return;
  mount.container.className = `remu-${area}-placeholder`;
  mount.container.inert = true;
  mount.container.setAttribute("aria-hidden", "true");
  mount.container.append(visual);
  return mount;
}
