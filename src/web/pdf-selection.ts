import type { Viewer, ViewerPlugins } from "@embedpdf/viewer-chrome";

type Box = { x: number; y: number; width: number; height: number };
type PickMode = "text" | "area";

export interface PdfSelection {
  /** One-based page and fractions of its unrotated crop box, from the top left. */
  page: number;
  rect: Box;
  text: string;
  image?: Blob;
}

function normalized(rect: Box, size: { width: number; height: number }): Box {
  const fraction = (value: number) => Math.max(0, Math.min(1, value));
  const x = fraction(rect.x / size.width);
  const y = fraction(rect.y / size.height);
  return {
    x, y,
    width: fraction((rect.x + rect.width) / size.width) - x,
    height: fraction((rect.y + rect.height) / size.height) - y,
  };
}

// The snapshot is authoritative. Add only complete lines inside it, never text
// from neighbouring columns. Programmatic selections don't emit onCommitted.
async function areaText(selection: ViewerPlugins["selection"], page: number, rect: Box): Promise<string> {
  if (!selection.canCopy() || !selection.canSelect()) return "";
  const inside = (line: Box) => line.x >= rect.x && line.y >= rect.y &&
    line.x + line.width <= rect.x + rect.width && line.y + line.height <= rect.y + rect.height;
  const lines = new Map<number, Promise<string>>();
  try {
    selection.selectPage(page);
    for (const line of selection.listRects(page)) {
      if (!inside(line)) continue;
      const center = { x: line.x + line.width / 2, y: line.y + line.height / 2 };
      if (!selection.selectLineAt(page, center)) continue;
      const range = selection.getRange();
      const anchor = selection.getAnchor();
      if (range && anchor && inside(anchor.bounds)) {
        lines.set(range.start.index, selection.readTextInRange(range));
      }
    }
  } finally {
    selection.clear();
  }
  return (await Promise.all(lines.values())).join("\n").trim();
}

type PdfElement = HTMLElement & { viewer?: Viewer | null };

export function bindPdfSelection(
  viewer: HTMLElement,
  onPick: (selection: PdfSelection, kind: PickMode) => void,
  onError: () => void,
) {
  let stop: (() => void) | undefined;
  function dispose(): void {
    stop?.();
    stop = undefined;
  }
  function setMode(mode: PickMode | null): void {
    dispose();
    if (!mode) return;
    const api = (viewer as PdfElement).viewer;
    const selection = api?.tryGet("selection");
    const interaction = api?.tryGet("interaction");
    const render = api?.tryGet("render");
    if (!api || !interaction || !selection || !render) return onError();
    if (mode === "area" ? !render.canSnapshot() : !selection.canSelect() || !selection.canCopy()) return onError();
    const tool = mode === "area" ? "snapshot" : "pointer";
    const documentId = api.documents.getActiveId();
    const active = () => stop === release && viewer.isConnected && api.documents.getActiveId() === documentId;
    const read = async (work: () => Promise<PdfSelection | null>): Promise<void> => {
      const pick = await work().catch(() => null);
      if (!active()) return;
      dispose();
      if (pick) onPick(pick, mode);
      else onError();
    };
    selection.clear();
    interaction.pushTool(tool);
    const unsubscribe = mode === "text"
      ? selection.onCommitted(({ range }) => {
          void read(async () => {
            const anchor = selection.getAnchor();
            const page = anchor && api.documents.getPage(anchor.page);
            if (!page || !anchor || range.start.page.objectNumber !== range.end.page.objectNumber) return null;
            const text = (await selection.readTextInRange(range)).trim();
            return text ? { page: page.index + 1, rect: normalized(anchor.bounds, page.size), text } : null;
          });
        })
      : render.onSnapshotChanged(({ snapshot }) => {
          if (!snapshot) return;
          void read(async () => {
            const page = api.documents.getPage(snapshot.page);
            if (!page) return null;
            const image = await (await snapshot.image).blob();
            if (!active()) return null;
            const text = await areaText(selection, page.index, snapshot.rect).catch(() => "");
            return { page: page.index + 1, rect: normalized(snapshot.rect, page.size), text, image };
          });
        });
    function release(): void {
      unsubscribe();
      if (!viewer.isConnected || api?.documents.getActiveId() !== documentId) return;
      if (interaction?.getActiveToolId() === tool) {
        if (mode === "text") selection?.clear();
        else render?.clearSnapshot();
        interaction.popTool();
      }
    }
    stop = release;
  }
  return { setMode, dispose };
}

export function revealPdfSelection(viewer: HTMLElement, selection: PdfSelection): void {
  const api = (viewer as PdfElement).viewer;
  const stage = api?.tryGet("stage");
  const page = api?.documents.getPage(selection.page - 1);
  if (!page || !stage) return;
  const { x, y, width, height } = selection.rect;
  const rect = {
    x: x * page.size.width, y: y * page.size.height,
    width: width * page.size.width, height: height * page.size.height,
  };
  stage.reveal(page.ref, { rect, align: { x: "center", y: "center" }, behavior: "instant" });

  // Locate the main Stage by its own viewport dimensions, excluding thumbnails.
  const size = stage.getViewportSize();
  const viewport = Array.from(viewer.shadowRoot?.querySelectorAll<HTMLElement>('[style*="touch-action"]') ?? [])
    .find((el) => Math.abs(el.clientWidth - size.width) < 1 && Math.abs(el.clientHeight - size.height) < 1);
  const target = stage.pageRectToViewport(page.ref, rect);
  if (!viewport || !target) return;
  viewport.querySelector(".remu-review-target")?.remove();
  const flash = document.createElement("div");
  flash.className = "remu-review-target";
  Object.assign(flash.style, {
    position: "absolute", pointerEvents: "none", zIndex: "10",
    top: target.y + "px", left: target.x + "px", width: target.width + "px", height: target.height + "px",
    outline: "2px solid #ef9b20", background: "rgba(255,190,45,0.24)", borderRadius: "3px",
  });
  viewport.append(flash);
  window.setTimeout(() => flash.remove(), 1300);
}
