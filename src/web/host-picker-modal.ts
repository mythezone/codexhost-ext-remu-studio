/**
 * iCodexHost-faithful Connected Host Tag Customization modal (`HostTagCustomizationSheet` parity):
 * custom display name, 12 SF-Symbol-matched host icons, and 16 adaptive color tags.
 * Changes persist in `settings.hostTagStyles[hostKey]` for direct portability to iPad iCodexHost.
 */
import {
  HOST_TAG_ICONS,
  createHostIconSvg,
  defaultHostIconForKey,
  type HostTagIconId,
  type HostTagStyle,
} from "../shared/host-tags.js";
import { COLOR_TAGS, getColorMeta, hexToRgba, type ColorTagId } from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import type { PickerModalHost } from "./picker-modal.js";

export function openHostTagModal(options: {
  host: PickerModalHost;
  hostKey: string;
  defaultName: string;
  existing?: HostTagStyle;
  isDark: boolean;
  locale: StudioLocale;
  onSave: (style: HostTagStyle | undefined) => void;
}): () => void {
  const { host, hostKey, defaultName, existing, isDark, locale, onSave } = options;
  const fallbackIcon = defaultHostIconForKey(hostKey);

  let customName = existing?.customName ?? "";
  let selectedIcon: HostTagIconId = existing?.iconName ?? fallbackIcon;
  let hasExplicitIcon = Boolean(existing?.iconName);
  let selectedColor: ColorTagId | undefined = existing?.color;

  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop";

  const dialog = document.createElement("div");
  dialog.className = "remu-modal remu-modal-host-card";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute("aria-label", tr(locale, "hostPickerTitle"));
  backdrop.append(dialog);

  const close = (): void => {
    window.removeEventListener("keydown", onKey, true);
    backdrop.remove();
  };
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  window.addEventListener("keydown", onKey, true);
  backdrop.addEventListener("pointerdown", (e) => {
    if (e.target === backdrop) close();
  });

  const render = (): void => {
    dialog.replaceChildren();

    // Header
    const head = document.createElement("div");
    head.className = "remu-modal-header";
    const title = document.createElement("h3");
    title.textContent = tr(locale, "hostPickerTitle");
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-modal-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", close);
    head.append(title, closeBtn);

    const body = document.createElement("div");
    body.className = "remu-modal-body";

    // Live capsule preview (matching iCodexHost HostTagCustomizationSheet)
    const previewSec = document.createElement("div");
    previewSec.className = "remu-host-preview-wrap";
    const previewHint = document.createElement("div");
    previewHint.className = "remu-modal-section-label";
    previewHint.textContent = tr(locale, "hostPreviewLabel");

    const previewPill = document.createElement("div");
    previewPill.className = "remu-host-preview-pill";
    const accent = selectedColor ? getColorMeta(selectedColor).swatch : isDark ? "#4ea98f" : "#2d6e5e";
    if (selectedColor) {
      const meta = getColorMeta(selectedColor);
      previewPill.style.background = isDark ? meta.darkTint : meta.lightTint;
      previewPill.style.borderColor = hexToRgba(meta.swatch, isDark ? 0.55 : 0.45);
    }
    const previewIconWrap = document.createElement("span");
    previewIconWrap.className = "remu-host-preview-icon";
    previewIconWrap.style.color = accent;
    previewIconWrap.append(createHostIconSvg(selectedIcon, 15));

    const previewText = document.createElement("span");
    previewText.className = "remu-host-preview-text";
    previewText.textContent = customName.trim() || defaultName;

    const previewOrig = document.createElement("span");
    previewOrig.className = "remu-host-preview-orig";
    previewOrig.textContent = `(${hostKey})`;

    previewPill.append(previewIconWrap, previewText);
    if (customName.trim() && customName.trim() !== defaultName) {
      previewPill.append(previewOrig);
    }
    previewSec.append(previewHint, previewPill);
    body.append(previewSec);

    // Custom display name input
    const nameLbl = document.createElement("div");
    nameLbl.className = "remu-modal-section-label";
    nameLbl.textContent = tr(locale, "hostCustomNameTitle");
    body.append(nameLbl);

    const nameRow = document.createElement("div");
    nameRow.className = "remu-sticker-input-row";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.maxLength = 64;
    nameInput.className = "remu-text-input";
    nameInput.value = customName;
    nameInput.placeholder = `${defaultName} — ${tr(locale, "hostCustomNamePlaceholder")}`;
    nameInput.addEventListener("input", () => {
      customName = nameInput.value;
      previewText.textContent = customName.trim() || defaultName;
    });
    const clearNameBtn = document.createElement("button");
    clearNameBtn.type = "button";
    clearNameBtn.className = "remu-btn-ghost";
    clearNameBtn.textContent = tr(locale, "clearItem");
    clearNameBtn.addEventListener("click", () => {
      customName = "";
      render();
    });
    nameRow.append(nameInput, clearNameBtn);
    body.append(nameRow);

    // 12 Host Icon Presets (1:1 with iPad iCodexHost)
    const iconLbl = document.createElement("div");
    iconLbl.className = "remu-modal-section-label";
    iconLbl.textContent = tr(locale, "hostIconTitle");
    body.append(iconLbl);

    const iconGrid = document.createElement("div");
    iconGrid.className = "remu-host-icon-grid";
    for (const preset of HOST_TAG_ICONS) {
      const chosen = selectedIcon === preset.id;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-host-icon-cell ${chosen ? "is-active" : ""}`;
      const ico = createHostIconSvg(preset.id, 18);
      if (chosen && selectedColor) {
        ico.style.color = getColorMeta(selectedColor).swatch;
      }
      const lbl = document.createElement("span");
      lbl.textContent = preset.label[locale];
      btn.append(ico, lbl);
      btn.addEventListener("click", () => {
        selectedIcon = preset.id;
        hasExplicitIcon = true;
        render();
      });
      iconGrid.append(btn);
    }
    body.append(iconGrid);

    // 16 HIG Adaptive Color Tags + Default
    const colorHead = document.createElement("div");
    colorHead.className = "remu-section-head-row";
    const colorLbl = document.createElement("div");
    colorLbl.className = "remu-modal-section-label";
    colorLbl.textContent = tr(locale, "hostColorTitle");
    const defaultBtn = document.createElement("button");
    defaultBtn.type = "button";
    defaultBtn.className = `remu-mini-chip ${selectedColor === undefined ? "is-active" : ""}`;
    defaultBtn.textContent = tr(locale, "noBgColor");
    defaultBtn.addEventListener("click", () => {
      selectedColor = undefined;
      render();
    });
    colorHead.append(colorLbl, defaultBtn);
    body.append(colorHead);

    const swatchGrid = document.createElement("div");
    swatchGrid.className = "remu-swatch-grid";
    for (const tag of COLOR_TAGS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-swatch-btn ${selectedColor === tag.id ? "is-active" : ""}`;
      btn.title = tag.name[locale];
      const dot = document.createElement("span");
      dot.className = "remu-swatch-dot";
      dot.style.background = tag.swatch;
      const lbl = document.createElement("span");
      lbl.className = "remu-swatch-lbl";
      lbl.textContent = tag.name[locale];
      btn.append(dot, lbl);
      btn.addEventListener("click", () => {
        selectedColor = tag.id;
        render();
      });
      swatchGrid.append(btn);
    }
    body.append(swatchGrid);

    // Footer
    const foot = document.createElement("div");
    foot.className = "remu-modal-footer";

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "remu-btn-ghost";
    resetBtn.textContent = tr(locale, "restoreDefault");
    resetBtn.addEventListener("click", () => {
      onSave(undefined);
      close();
    });

    const spacer = document.createElement("span");
    spacer.style.flex = "1";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "remu-btn-ghost";
    cancelBtn.textContent = tr(locale, "cancel");
    cancelBtn.addEventListener("click", close);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "remu-btn-primary";
    saveBtn.textContent = tr(locale, "save");
    saveBtn.addEventListener("click", () => {
      const trimmed = customName.trim();
      const next: HostTagStyle = {};
      if (trimmed && trimmed !== defaultName) next.customName = trimmed;
      if (hasExplicitIcon || selectedIcon !== fallbackIcon || trimmed || selectedColor) {
        next.iconName = selectedIcon;
      }
      if (selectedColor) next.color = selectedColor;
      const isEmpty = !next.customName && !next.iconName && !next.color;
      onSave(isEmpty ? undefined : next);
      close();
    });

    foot.append(resetBtn, spacer, cancelBtn, saveBtn);

    dialog.append(head, body, foot);
  };

  render();
  host.container.append(backdrop);
  return close;
}
