/**
 * Modal for creating & customizing Project Task Packs ("任务包"):
 * supports naming/renaming, 48 vector icons across 6 categories, 4 icon color modes,
 * 16 adaptive colors, optional folder row tint, 7 border styles, smart icon suggestion,
 * and safe ungrouping (preserves all conversations in the project).
 */
import {
  ICON_CATEGORIES,
  TASK_ICONS,
  createIconTileElement,
  suggestIconLocally,
  type CustomIconStyle,
  type TaskIconCategoryId,
  type TaskIconPresetId,
} from "../shared/icons.js";
import {
  CARD_BORDER_STYLES,
  COLOR_TAGS,
  ICON_COLOR_MODES,
  getColorMeta,
  hexToRgba,
  type CardBorderStyleId,
  type ColorTagId,
  type IconColorMode,
} from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import type { TaskPack } from "../shared/task-packs.js";
import { attachImeInputKeys } from "./ime-guard.js";
import type { PickerModalHost } from "./picker-modal.js";

export interface TaskPackModalResult {
  readonly name: string;
  readonly icon?: CustomIconStyle;
  readonly color?: ColorTagId;
  readonly borderStyle?: CardBorderStyleId;
}

export function openTaskPackModal(options: {
  readonly host: PickerModalHost;
  readonly projectLabel: string;
  readonly existing?: TaskPack;
  readonly seedSessionTitle?: string;
  readonly isDark: boolean;
  readonly locale: StudioLocale;
  readonly onSave: (result: TaskPackModalResult) => void;
  readonly onDelete?: () => void;
}): () => void {
  const { host, projectLabel, existing, seedSessionTitle, isDark, locale, onSave, onDelete } =
    options;

  const isEdit = Boolean(existing);
  const defaultSuggested: CustomIconStyle = seedSessionTitle
    ? suggestIconLocally(seedSessionTitle)
    : { preset: "code", color: "indigo", colorMode: "duotone" };

  let packName = existing?.name ?? (seedSessionTitle ? seedSessionTitle.slice(0, 28) : "");
  let selectedPreset: TaskIconPresetId = existing?.icon?.preset ?? defaultSuggested.preset;
  let selectedColor: ColorTagId = existing?.icon?.color ?? defaultSuggested.color;
  let selectedMode: IconColorMode = existing?.icon?.colorMode ?? defaultSuggested.colorMode;
  let selectedSecondary: ColorTagId = existing?.icon?.secondaryColor ?? "sky";
  let rowTint: ColorTagId | undefined = existing?.color;
  let borderStyle: CardBorderStyleId = existing?.borderStyle ?? "standard";
  let activeCat: TaskIconCategoryId | "all" = "all";
  let shouldFocusName = true;

  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop";

  const dialog = document.createElement("div");
  dialog.className = "remu-modal remu-modal-pack-card";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  dialog.setAttribute(
    "aria-label",
    tr(locale, isEdit ? "taskPackModalEditTitle" : "taskPackModalCreateTitle"),
  );
  backdrop.append(dialog);

  const close = (): void => {
    window.removeEventListener("keydown", onKey, true);
    backdrop.remove();
  };

  const submit = (): void => {
    const cleanName = packName.trim() || tr(locale, "taskPackDefaultName");
    const icon: CustomIconStyle = {
      preset: selectedPreset,
      color: selectedColor,
      colorMode: selectedMode,
      ...(selectedMode === "gradient" || selectedMode === "multicolor"
        ? { secondaryColor: selectedSecondary }
        : {}),
      source: "manual",
    };
    onSave({
      name: cleanName,
      icon,
      color: rowTint,
      borderStyle: borderStyle === "standard" ? undefined : borderStyle,
    });
    close();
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

  const buildCurrentIcon = (): CustomIconStyle => ({
    preset: selectedPreset,
    color: selectedColor,
    colorMode: selectedMode,
    ...(selectedMode === "gradient" || selectedMode === "multicolor"
      ? { secondaryColor: selectedSecondary }
      : {}),
    source: "manual",
  });

  const render = (): void => {
    dialog.replaceChildren();

    // Header
    const head = document.createElement("div");
    head.className = "remu-modal-header";
    const titleWrap = document.createElement("div");
    titleWrap.className = "remu-modal-title-group";
    const title = document.createElement("h3");
    title.textContent = tr(locale, isEdit ? "taskPackModalEditTitle" : "taskPackModalCreateTitle");
    const sub = document.createElement("span");
    sub.className = "remu-modal-subtitle";
    sub.textContent = projectLabel;
    titleWrap.append(title, sub);
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-modal-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", close);
    head.append(titleWrap, closeBtn);

    const body = document.createElement("div");
    body.className = "remu-modal-body";

    // Seed session notice when creating pack from a right-clicked conversation
    if (!isEdit && seedSessionTitle) {
      const seedNotice = document.createElement("div");
      seedNotice.className = "remu-pack-seed-notice";
      seedNotice.textContent = tr(locale, "taskPackSeedNotice", { title: seedSessionTitle });
      body.append(seedNotice);
    }

    // Live Preview Card
    const previewRow = document.createElement("div");
    previewRow.className = "remu-pack-preview-card";
    const tintMeta = rowTint ? getColorMeta(rowTint) : null;
    const borderAccent = tintMeta?.swatch ?? getColorMeta(selectedColor).swatch;
    if (tintMeta) {
      previewRow.style.background = isDark ? tintMeta.darkTint : tintMeta.lightTint;
    }
    if (borderStyle === "subtle") {
      previewRow.style.boxShadow = `inset 0 0 0 1.25px ${borderAccent}`;
    } else if (borderStyle === "thick") {
      previewRow.style.boxShadow = `inset 0 0 0 2.2px ${borderAccent}`;
    } else if (borderStyle === "dashed") {
      previewRow.style.outline = `1.5px dashed ${borderAccent}`;
      previewRow.style.outlineOffset = "-1.5px";
    } else if (borderStyle === "doubleLine") {
      previewRow.style.boxShadow = `inset 0 0 0 1.2px ${borderAccent}, inset 0 0 0 3.5px transparent, inset 0 0 0 4.5px ${hexToRgba(borderAccent, 0.45)}`;
    } else if (borderStyle === "glow") {
      previewRow.style.boxShadow = `inset 0 0 0 1.5px ${borderAccent}, 0 0 10px ${hexToRgba(borderAccent, 0.42)}`;
    } else if (borderStyle === "flowingRainbow") {
      previewRow.classList.add("remu-preview-border-flowingRainbow");
    }

    const chev = document.createElement("span");
    chev.className = "remu-pack-preview-chev";
    chev.append(createUiIconSvg("chevronDown", 11));

    const previewIcon = createIconTileElement(buildCurrentIcon(), {
      size: 22,
      shape: "squircle",
      isDark,
    });

    const previewName = document.createElement("span");
    previewName.className = "remu-pack-preview-name";
    previewName.textContent = packName.trim() || tr(locale, "taskPackDefaultName");

    const previewCount = document.createElement("span");
    previewCount.className = "remu-pack-count-pill";
    previewCount.textContent = String(existing ? existing.sessionIds.length : seedSessionTitle ? 1 : 0);

    previewRow.append(chev, previewIcon, previewName, previewCount);
    body.append(previewRow);

    // Name Input + Smart Suggest
    const nameLbl = document.createElement("div");
    nameLbl.className = "remu-modal-section-label";
    nameLbl.textContent = tr(locale, "taskPackNameTitle");
    body.append(nameLbl);

    const nameRow = document.createElement("div");
    nameRow.className = "remu-pack-name-row";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "remu-text-input";
    nameInput.maxLength = 80;
    nameInput.value = packName;
    nameInput.placeholder = tr(locale, "taskPackNamePlaceholder");
    nameInput.dataset.remuPackNameInput = "1";
    nameInput.addEventListener("input", () => {
      packName = nameInput.value;
      previewName.textContent = packName.trim() || tr(locale, "taskPackDefaultName");
    });
    attachImeInputKeys(nameInput, {
      onCommit: submit,
      onCancel: close,
      stopPropagation: true,
    });

    const smartBtn = document.createElement("button");
    smartBtn.type = "button";
    smartBtn.className = "remu-btn-ghost remu-pack-smart-btn";
    smartBtn.append(createUiIconSvg("sparkles", 13), document.createTextNode(` ${tr(locale, "smartSuggestBtn")}`));
    smartBtn.title = tr(locale, "smartSuggestBtn");
    smartBtn.addEventListener("click", () => {
      const pick = suggestIconLocally(packName || seedSessionTitle || projectLabel);
      selectedPreset = pick.preset;
      selectedColor = pick.color;
      selectedMode = pick.colorMode;
      if (pick.secondaryColor) selectedSecondary = pick.secondaryColor;
      rowTint = pick.color;
      shouldFocusName = false;
      render();
    });

    nameRow.append(nameInput, smartBtn);
    body.append(nameRow);

    // Icon Color Mode
    const modeLbl = document.createElement("div");
    modeLbl.className = "remu-modal-section-label";
    modeLbl.textContent = tr(locale, "colorModeTitle");
    body.append(modeLbl);

    const modeSeg = document.createElement("div");
    modeSeg.className = "remu-segmented-row";
    for (const m of ICON_COLOR_MODES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-seg-btn ${selectedMode === m.id ? "is-active" : ""}`;
      btn.textContent = m.name[locale];
      btn.addEventListener("click", () => {
        selectedMode = m.id;
        shouldFocusName = false;
        render();
      });
      modeSeg.append(btn);
    }
    body.append(modeSeg);

    // Icon Primary Color (16 swatches)
    const colorLbl = document.createElement("div");
    colorLbl.className = "remu-modal-section-label";
    colorLbl.textContent = tr(locale, "primaryColorTitle");
    body.append(colorLbl);

    const swatchRow = document.createElement("div");
    swatchRow.className = "remu-swatch-grid";
    swatchRow.dataset.remuSwatchGroup = "primary";
    for (const c of COLOR_TAGS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-swatch-btn ${selectedColor === c.id ? "is-active" : ""}`;
      btn.title = c.name[locale];
      const dot = document.createElement("span");
      dot.className = "remu-swatch-dot";
      dot.style.background = c.swatch;
      const lbl = document.createElement("span");
      lbl.className = "remu-swatch-lbl";
      lbl.textContent = c.name[locale];
      btn.append(dot, lbl);
      btn.addEventListener("click", () => {
        selectedColor = c.id;
        shouldFocusName = false;
        render();
      });
      swatchRow.append(btn);
    }
    body.append(swatchRow);

    if (selectedMode === "gradient" || selectedMode === "multicolor") {
      const secLbl = document.createElement("div");
      secLbl.className = "remu-modal-section-label";
      secLbl.textContent = tr(locale, "secondaryColorTitle");
      body.append(secLbl);
      const secRow = document.createElement("div");
      secRow.className = "remu-swatch-grid";
      secRow.dataset.remuSwatchGroup = "secondary";
      for (const c of COLOR_TAGS) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `remu-swatch-btn ${selectedSecondary === c.id ? "is-active" : ""}`;
        btn.title = c.name[locale];
        const dot = document.createElement("span");
        dot.className = "remu-swatch-dot";
        dot.style.background = c.swatch;
        const lbl = document.createElement("span");
        lbl.className = "remu-swatch-lbl";
        lbl.textContent = c.name[locale];
        btn.append(dot, lbl);
        btn.addEventListener("click", () => {
          selectedSecondary = c.id;
          shouldFocusName = false;
          render();
        });
        secRow.append(btn);
      }
      body.append(secRow);
    }

    // Folder Row Background Tint (None + 16 colors)
    const tintLbl = document.createElement("div");
    tintLbl.className = "remu-modal-section-label";
    tintLbl.textContent = tr(locale, "taskPackTintTitle");
    body.append(tintLbl);

    const tintRow = document.createElement("div");
    tintRow.className = "remu-swatch-grid";
    tintRow.dataset.remuSwatchGroup = "tint";
    const noneTint = document.createElement("button");
    noneTint.type = "button";
    noneTint.className = `remu-swatch-btn ${!rowTint ? "is-active" : ""}`;
    noneTint.title = tr(locale, "noBgColor");
    const noneDot = document.createElement("span");
    noneDot.className = "remu-swatch-dot remu-swatch-none";
    noneDot.append(createUiIconSvg("none", 11));
    const noneLbl = document.createElement("span");
    noneLbl.className = "remu-swatch-lbl";
    noneLbl.textContent = tr(locale, "noBgColor");
    noneTint.append(noneDot, noneLbl);
    noneTint.addEventListener("click", () => {
      rowTint = undefined;
      shouldFocusName = false;
      render();
    });
    tintRow.append(noneTint);
    for (const c of COLOR_TAGS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-swatch-btn ${rowTint === c.id ? "is-active" : ""}`;
      btn.title = c.name[locale];
      const dot = document.createElement("span");
      dot.className = "remu-swatch-dot";
      dot.style.background = c.swatch;
      const lbl = document.createElement("span");
      lbl.className = "remu-swatch-lbl";
      lbl.textContent = c.name[locale];
      btn.append(dot, lbl);
      btn.addEventListener("click", () => {
        rowTint = c.id;
        shouldFocusName = false;
        render();
      });
      tintRow.append(btn);
    }
    body.append(tintRow);

    // Border Style
    const borderLbl = document.createElement("div");
    borderLbl.className = "remu-modal-section-label";
    borderLbl.textContent = tr(locale, "borderStyleTitle");
    body.append(borderLbl);

    const borderRow = document.createElement("div");
    borderRow.className = "remu-border-grid";
    for (const b of CARD_BORDER_STYLES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-border-cell ${borderStyle === b.id ? "is-active" : ""}`;
      btn.textContent = b.name[locale];
      btn.addEventListener("click", () => {
        borderStyle = b.id;
        shouldFocusName = false;
        render();
      });
      borderRow.append(btn);
    }
    body.append(borderRow);

    // 48 Vector Icons with Category Filter
    const iconLbl = document.createElement("div");
    iconLbl.className = "remu-modal-section-label";
    iconLbl.textContent = tr(locale, "iconGridTitle");
    body.append(iconLbl);

    const catRow = document.createElement("div");
    catRow.className = "remu-chip-row";
    const cats: Array<{ id: TaskIconCategoryId | "all"; label: string }> = [
      { id: "all", label: tr(locale, "allCategories") },
      ...ICON_CATEGORIES.map((c) => ({ id: c.id, label: c.name[locale] })),
    ];
    for (const cat of cats) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-mini-chip ${activeCat === cat.id ? "is-active" : ""}`;
      btn.textContent = cat.label;
      btn.addEventListener("click", () => {
        activeCat = cat.id;
        shouldFocusName = false;
        render();
      });
      catRow.append(btn);
    }
    body.append(catRow);

    const iconGrid = document.createElement("div");
    iconGrid.className = "remu-icon-grid";
    const visibleIcons =
      activeCat === "all" ? TASK_ICONS : TASK_ICONS.filter((i) => i.category === activeCat);
    for (const item of visibleIcons) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `remu-icon-cell ${selectedPreset === item.id ? "is-active" : ""}`;
      btn.title = item.name[locale];
      btn.append(
        createIconTileElement(
          {
            preset: item.id,
            color: selectedColor,
            colorMode: selectedMode,
            secondaryColor: selectedSecondary,
          },
          { size: 28, shape: "squircle", isDark },
        ),
      );
      const lbl = document.createElement("span");
      lbl.textContent = item.name[locale];
      btn.append(lbl);
      btn.addEventListener("click", () => {
        selectedPreset = item.id;
        shouldFocusName = false;
        render();
      });
      iconGrid.append(btn);
    }
    body.append(iconGrid);

    // Footer
    const foot = document.createElement("div");
    foot.className = "remu-modal-footer";

    if (isEdit && onDelete) {
      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "remu-btn-ghost remu-btn-danger";
      delBtn.textContent = tr(locale, "taskPackDelete");
      delBtn.addEventListener("click", () => {
        if (window.confirm(tr(locale, "taskPackDeleteConfirm", { name: existing?.name ?? "" }))) {
          onDelete();
          close();
        }
      });
      foot.append(delBtn);
    }
    const spacer = document.createElement("div");
    spacer.style.flex = "1";
    foot.append(spacer);

    const rightBtns = document.createElement("div");
    rightBtns.className = "remu-modal-footer-right";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "remu-btn-ghost";
    cancelBtn.textContent = tr(locale, "cancel");
    cancelBtn.addEventListener("click", close);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "remu-btn-primary";
    saveBtn.dataset.remuPackSave = "1";
    saveBtn.textContent = tr(locale, "save");
    saveBtn.addEventListener("click", submit);

    rightBtns.append(cancelBtn, saveBtn);
    foot.append(rightBtns);

    dialog.append(head, body, foot);

    if (shouldFocusName) {
      shouldFocusName = false;
      requestAnimationFrame(() => {
        nameInput.focus();
        nameInput.select();
      });
    }
  };

  render();
  host.container.append(backdrop);
  return close;
}
