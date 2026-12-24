/**
 * Self-contained bundled SVG UI & Harness fallback icons.
 * Eliminates all OS-font Unicode/Emoji chrome dependencies (Windows Segoe UI tofu boxes)
 * and guarantees crisp harness icons even when viewing remote peers or uninstalled harnesses.
 */

export type UiIconId =
  | "folder"
  | "folderPlus"
  | "file"
  | "filePlus"
  | "search"
  | "sidebar"
  | "save"
  | "eye"
  | "edit"
  | "area"
  | "palette"
  | "sparkles"
  | "arrowLeft"
  | "arrowRight"
  | "reload"
  | "cookie"
  | "download"
  | "bot"
  | "externalLink"
  | "copy"
  | "trash"
  | "folderOpen"
  | "terminal"
  | "return"
  | "branch"
  | "branches"
  | "chevronRight"
  | "chevronDown"
  | "ellipsis"
  | "plus"
  | "close"
  | "check"
  | "none"
  | "handoff"
  | "chat"
  | "inbox"
  | "globe"
  | "pin"
  | "sortSegments"
  | "layoutSingle"
  | "layoutCols2"
  | "layoutRows2"
  | "layoutCols3"
  | "layoutLeft1Right2"
  | "layoutGrid2x2";

const UI_ICON_PATHS: Readonly<Record<UiIconId, string>> = {
  folder:
    '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-11Z"/>',
  folderPlus:
    '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l1.8 2h9A1.5 1.5 0 0 1 21 8.5v9A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-11Z"/><path d="M12 10.5v5M9.5 13h5"/>',
  file:
    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  filePlus:
    '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11.5v5M9.5 14h5"/>',
  search:
    '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.8-3.8"/>',
  sidebar:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  save:
    '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
  eye:
    '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  edit:
    '<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4L16.5 3.5Z"/>',
  area:
    '<path d="M8 4H5a1 1 0 0 0-1 1v3m12-4h3a1 1 0 0 1 1 1v3M4 16v3a1 1 0 0 0 1 1h3m8 0h3a1 1 0 0 0 1-1v-3"/><rect x="8" y="9" width="8" height="6" rx="1"/>',
  palette:
    '<circle cx="13.5" cy="6.5" r="1" fill="currentColor" stroke="none"/><circle cx="17.5" cy="10.5" r="1" fill="currentColor" stroke="none"/><circle cx="8.5" cy="7.5" r="1" fill="currentColor" stroke="none"/><circle cx="6.5" cy="12.5" r="1" fill="currentColor" stroke="none"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.5-.65 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-1 0-.83.67-1.5 1.5-1.5H16c3.31 0 6-2.69 6-6 0-4.96-4.49-9-10-9z"/>',
  sparkles:
    '<path d="M12 3l1.7 4.7L18.5 9.5l-4.8 1.8L12 16l-1.7-4.7L5.5 9.5l4.8-1.8L12 3Z"/><path d="M19 15l.7 1.8L21.5 17.5l-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7L19 15Z"/>',
  arrowLeft:
    '<path d="M19 12H5"/><path d="M11 6l-6 6 6 6"/>',
  arrowRight:
    '<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>',
  reload:
    '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
  cookie:
    '<path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5Z"/><circle cx="8.5" cy="9.5" r="1" fill="currentColor" stroke="none"/><circle cx="15.5" cy="14.5" r="1" fill="currentColor" stroke="none"/><circle cx="9.5" cy="15.5" r="1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="11.5" r="1" fill="currentColor" stroke="none"/>',
  download:
    '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 19h16"/>',
  bot:
    '<rect x="3" y="8" width="18" height="11" rx="3"/><path d="M12 3v5"/><circle cx="12" cy="3" r="1" fill="currentColor" stroke="none"/><circle cx="9" cy="13.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15" cy="13.5" r="1.2" fill="currentColor" stroke="none"/>',
  externalLink:
    '<path d="M14 4h6v6"/><path d="M10 14L20 4"/><path d="M20 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h5"/>',
  copy:
    '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  trash:
    '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M6 6l1 14a1.5 1.5 0 0 0 1.5 1.4h7A1.5 1.5 0 0 0 17 20l1-14"/>',
  folderOpen:
    '<path d="M3 7a1.5 1.5 0 0 1 1.5-1.5h4.2l1.8 2h8A1.5 1.5 0 0 1 20 9v1H4.5L3 18.5V7Z"/><path d="M3 18.5L5.2 10H21l-2.2 8.5a1.5 1.5 0 0 1-1.45 1.1H4.5A1.5 1.5 0 0 1 3 18.5Z"/>',
  terminal:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7.5 9.5L11 12l-3.5 2.5M12.5 14.5H16.5"/>',
  return:
    '<path d="M9 7L4 12l5 5"/><path d="M4 12h11a5 5 0 0 1 0 10h-2"/>',
  branch:
    '<path d="M6 4v9a3 3 0 0 0 3 3h10"/><path d="M15 12l4 4-4 4"/>',
  branches:
    '<path d="M6 6v12M6 8c0 4 3 4 6 4h3a3 3 0 0 0 3-3V6"/><circle cx="6" cy="4" r="2"/><circle cx="6" cy="20" r="2"/><circle cx="18" cy="4" r="2"/>',
  chevronRight:
    '<path d="M9 6l6 6-6 6"/>',
  chevronDown:
    '<path d="M6 9l6 6 6-6"/>',
  ellipsis:
    '<circle cx="6" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.6" fill="currentColor" stroke="none"/>',
  plus:
    '<path d="M12 5v14M5 12h14"/>',
  close:
    '<path d="M6 6l12 12M18 6L6 18"/>',
  check:
    '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  none:
    '<circle cx="12" cy="12" r="8"/><path d="M6.3 17.7L17.7 6.3"/>',
  handoff:
    '<path d="M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4"/>',
  chat:
    '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8A8.5 8.5 0 0 1 12.5 20a8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 8.5-8.5h.5a8.5 8.5 0 0 1 8 8v.5Z"/>',
  inbox:
    '<path d="M3 13l2.4-7.2A1.5 1.5 0 0 1 6.8 4.8h10.4a1.5 1.5 0 0 1 1.4 1L21 13v5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18v-5Z"/><path d="M3 13h5.5l1.3 2.5h4.4L15.5 13H21"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  pin:
    '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
  sortSegments:
    '<path d="M3 6h6M13 6h8M3 12h10M17 12h4M3 18h4M11 18h10"/><circle cx="11" cy="6" r="1.4" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="9" cy="18" r="1.4" fill="currentColor" stroke="none"/>',
  layoutSingle:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/>',
  layoutCols2:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16"/>',
  layoutRows2:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M3 12h18"/>',
  layoutCols3:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M9 4v16M15 4v16"/>',
  layoutLeft1Right2:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16M12 12h9"/>',
  layoutGrid2x2:
    '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M12 4v16M3 12h18"/>',
};

export function createUiIconSvg(
  id: UiIconId,
  size = 13,
  className?: string,
): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("remu-ui-svg");
  if (className) {
    for (const cls of className.split(/\s+/u)) {
      if (cls) svg.classList.add(cls);
    }
  }
  svg.innerHTML = UI_ICON_PATHS[id] ?? UI_ICON_PATHS.folder;
  return svg;
}

export function uiIconMarkup(id: UiIconId, size = 13, className = ""): string {
  const cls = className ? `remu-ui-svg ${className}` : "remu-ui-svg";
  return (
    `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" ` +
    `stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
    `${UI_ICON_PATHS[id] ?? UI_ICON_PATHS.folder}</svg>`
  );
}

/**
 * Self-contained fallback SVG icons for common AI Harnesses so tabs, floating windows,
 * task packs, and quota dock NEVER display broken or blank image boxes when a remote
 * peer uses a harness that is not installed locally.
 */
interface BundledHarnessGlyph {
  readonly color: string;
  readonly body: string;
}

const BUNDLED_HARNESS_GLYPHS: ReadonlyArray<readonly [RegExp, BundledHarnessGlyph]> = [
  [
    /codex|openai|gpt/iu,
    {
      color: "#10A37F",
      body:
        '<circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.9"/>' +
        '<path d="M12 6.8v10.4M7.5 9.4l9 5.2M16.5 9.4l-9 5.2" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/>',
    },
  ],
  [
    /claude|anthropic/iu,
    {
      color: "#D97757",
      body:
        '<path d="M12 3.2v17.6M3.2 12h17.6M5.8 5.8l12.4 12.4M18.2 5.8L5.8 18.2" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/>',
    },
  ],
  [
    /gemini|google/iu,
    {
      color: "#4E8DF5",
      body:
        '<path d="M12 3c1.2 4.8 4.2 7.8 9 9-4.8 1.2-7.8 4.2-9 9-1.2-4.8-4.2-7.8-9-9 4.8-1.2 7.8-4.2 9-9Z" fill="currentColor" opacity="0.24" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>',
    },
  ],
  [
    /opencode/iu,
    {
      color: "#6366F1",
      body:
        '<rect x="3.5" y="4.5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.9"/>' +
        '<path d="M8 9.5l3 2.5-3 2.5M12.5 14.5H16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    },
  ],
  [
    /cursor/iu,
    {
      color: "#0EA5E9",
      body:
        '<polygon points="12 3 20 8 12 21 4 8" fill="currentColor" opacity="0.2" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"/>',
    },
  ],
  [
    /grok|xai/iu,
    {
      color: "#64748B",
      body:
        '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.9"/>' +
        '<path d="M7.5 16.5L16.5 7.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    },
  ],
  [
    /deepseek/iu,
    {
      color: "#4D6BFE",
      body:
        '<path d="M4.5 14.5C6.2 9.5 10.5 6 16.5 6c.8 3.2-.2 6.8-3 9.2-2.6 2.2-6 2.6-9-.7Z" fill="currentColor" opacity="0.22" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"/>' +
        '<circle cx="13.5" cy="10.5" r="1.2" fill="currentColor"/>',
    },
  ],
  [
    /copilot/iu,
    {
      color: "#8B949E",
      body:
        '<path d="M5 10.5C5 7.5 7.8 5.5 12 5.5s7 2 7 5v1.5c1.1.4 1.8 1.3 1.8 2.5v1.8c0 .9-.7 1.7-1.6 1.9l-2.3.5c-1.5.3-3.2.5-4.9.5s-3.4-.2-4.9-.5l-2.3-.5c-.9-.2-1.6-1-1.6-1.9v-1.8c0-1.2.7-2.1 1.8-2.5v-1.5Z" fill="currentColor" opacity="0.24" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round"/>' +
        '<rect x="7.5" y="10.2" width="3.3" height="3.8" rx="1.4" fill="currentColor" stroke="none"/>' +
        '<rect x="13.2" y="10.2" width="3.3" height="3.8" rx="1.4" fill="currentColor" stroke="none"/>',
    },
  ],
  [
    /qwen|kimi|aider|goose|cline|windsurf/iu,
    {
      color: "#8B5CF6",
      body:
        '<polygon points="12 3 20 7.5 20 16.5 12 21 4 16.5 4 7.5" fill="currentColor" opacity="0.18" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round"/>' +
        '<circle cx="12" cy="12" r="2.6" fill="currentColor"/>',
    },
  ],
];

const GENERIC_HARNESS_GLYPH: BundledHarnessGlyph = {
  color: "#64748B",
  body:
    '<circle cx="12" cy="12" r="8.2" fill="currentColor" opacity="0.14" stroke="currentColor" stroke-width="1.85"/>' +
    '<path d="M9.5 9.5L7 12l2.5 2.5M14.5 9.5L17 12l-2.5 2.5" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>',
};

export function createBundledHarnessSvg(harnessId?: string, size = 14): SVGSVGElement {
  const key = (harnessId ?? "").trim();
  const match = key
    ? BUNDLED_HARNESS_GLYPHS.find(([re]) => re.test(key))?.[1]
    : undefined;
  const glyph = match ?? GENERIC_HARNESS_GLYPH;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("remu-harness-fallback-svg");
  svg.style.color = glyph.color;
  svg.innerHTML = glyph.body;
  return svg;
}

/**
 * Sanitize and build a captured native CodexHost inline SVG icon (only `<path>`, `<circle>`,
 * `<rect>`, `<polygon>`, `<polyline>`, `<ellipse>`, `<line>`, `<g>` with safe presentation attributes).
 */
export function buildSafeInlineSvg(rawSvg: string, size: number): SVGSVGElement | null {
  if (!rawSvg || rawSvg.length > 16_000) return null;
  try {
    const parser = new DOMParser();
    const parsed = parser.parseFromString(rawSvg, "image/svg+xml");
    const srcSvg = parsed.documentElement;
    if (!srcSvg || srcSvg.tagName.toLowerCase() !== "svg") return null;

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("viewBox", srcSvg.getAttribute("viewBox") || "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.classList.add("remu-harness-captured-svg");
    const srcStyle = (srcSvg as unknown as ElementCSSInlineStyle).style;
    const rootFill = srcSvg.getAttribute("fill") || srcStyle?.fill;
    if (rootFill && !/url\(/iu.test(rootFill)) svg.style.fill = rootFill;
    const rootStroke = srcSvg.getAttribute("stroke") || srcStyle?.stroke;
    if (rootStroke && !/url\(/iu.test(rootStroke)) svg.style.stroke = rootStroke;
    const rootColor = srcStyle?.color;
    if (rootColor && !/url\(/iu.test(rootColor)) svg.style.color = rootColor;

    const ALLOWED_TAGS = new Set(["path", "circle", "rect", "polygon", "polyline", "ellipse", "line", "g"]);
    const ALLOWED_ATTRS = new Set([
      "d",
      "cx",
      "cy",
      "r",
      "rx",
      "ry",
      "x",
      "y",
      "x1",
      "y1",
      "x2",
      "y2",
      "width",
      "height",
      "points",
      "fill",
      "fill-rule",
      "fill-opacity",
      "stroke",
      "stroke-width",
      "stroke-linecap",
      "stroke-linejoin",
      "stroke-opacity",
      "opacity",
      "transform",
    ]);

    const copyChildren = (src: Element, dst: Element): number => {
      let count = 0;
      for (const child of Array.from(src.children)) {
        const tag = child.tagName.toLowerCase();
        if (!ALLOWED_TAGS.has(tag)) continue;
        const clone = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const attr of Array.from(child.attributes)) {
          const name = attr.name.toLowerCase();
          if (!ALLOWED_ATTRS.has(name)) continue;
          if (/url\(/iu.test(attr.value)) continue;
          clone.setAttribute(attr.name, attr.value);
        }
        count += 1 + copyChildren(child, clone);
        dst.append(clone);
      }
      return count;
    };

    const shapes = copyChildren(srcSvg, svg);
    return shapes > 0 ? svg : null;
  } catch {
    return null;
  }
}

export interface HarnessIconSpec {
  readonly harnessId?: string;
  readonly capturedSvg?: string;
  readonly iconUrl?: string;
  readonly size?: number;
  readonly className?: string;
}

/**
 * Renders a guaranteed-visible circular harness icon badge:
 * 1) Live captured native inline SVG (from CodexHost's `RemotePluginIcon`)
 * 2) Image URL (live `/harness-icons/peer/...` or `/harness-icons/...`) with automatic
 *    `onerror` swap to a bundled self-contained harness SVG (zero blank/broken images!)
 * 3) Bundled self-contained harness SVG fallback
 */
export function createHarnessIconElement(spec: HarnessIconSpec): HTMLElement {
  const size = spec.size ?? 14;
  const wrap = document.createElement("span");
  wrap.className = spec.className ? `remu-harness-badge ${spec.className}` : "remu-harness-badge";
  wrap.setAttribute("aria-hidden", "true");
  wrap.style.width = `${size + 2}px`;
  wrap.style.height = `${size + 2}px`;

  if (spec.capturedSvg) {
    const safeSvg = buildSafeInlineSvg(spec.capturedSvg, size);
    if (safeSvg) {
      wrap.append(safeSvg);
      return wrap;
    }
  }

  if (spec.iconUrl) {
    const img = document.createElement("img");
    img.className = "remu-harness-badge-img";
    img.src = spec.iconUrl;
    img.alt = "";
    img.width = size;
    img.height = size;
    img.draggable = false;
    const swapToFallback = (): void => {
      if (!wrap.isConnected && !wrap.contains(img)) return;
      wrap.replaceChildren(createBundledHarnessSvg(spec.harnessId, size));
    };
    img.addEventListener("error", swapToFallback, { once: true });
    img.addEventListener(
      "load",
      () => {
        if (img.naturalWidth === 0 || img.naturalHeight === 0) swapToFallback();
      },
      { once: true },
    );
    wrap.append(img);
    return wrap;
  }

  wrap.append(createBundledHarnessSvg(spec.harnessId, size));
  return wrap;
}
