/**
 * iCodexHost-faithful Project Icon Studio & Conversation Style/Icon/Sticker Studio modals.
 * Mounted inside an extension-owned body overlay; Escape or backdrop click closes cleanly.
 */
import {
  ICON_CATEGORIES,
  createIconTileElement,
  presetsInCategory,
  suggestIconLocally,
  suggestProjectIcon,
  type CustomIconStyle,
  type TaskIconCategoryId,
  type TaskIconPresetId,
} from "../shared/icons.js";
import {
  CARD_BORDER_STYLES,
  COLOR_TAGS,
  CURATED_STICKERS,
  ICON_COLOR_MODES,
  WORKING_ANIMATIONS,
  getColorMeta,
  getComplementaryColor,
  sanitizeSticker,
  type CardBorderStyleId,
  type ColorTagId,
  type IconColorMode,
  type WorkingAnimationId,
} from "../shared/palette.js";
import { tr, type StudioLocale } from "../shared/i18n.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import { buildWorkingRingElement } from "../shared/working-rings.js";
import type { RemuStudioSettings, ThreadDecoration } from "../shared/settings.js";
import type { IndexedProject, IndexedSession } from "./sidebar-index.js";

export interface PickerModalHost {
  readonly container: HTMLElement;
}

export function openProjectIconModal(options: {
  host: PickerModalHost;
  project: IndexedProject;
  sampleThreadTitles: readonly string[];
  settings: RemuStudioSettings;
  isDark: boolean;
  locale: StudioLocale;
  onSave: (patch: {
    icon: CustomIconStyle | null;
    color: ColorTagId | null;
  }) => void;
}): () => void {
  const { host, project, sampleThreadTitles, settings, isDark, locale, onSave } = options;

  const existingIcon = settings.workspaceIcons[project.key];
  const existingColor = settings.workspaceColors[project.key];
  const suggested = suggestProjectIcon(project.label, project.cwd, sampleThreadTitles);

  let selectedPreset: TaskIconPresetId = existingIcon?.preset ?? suggested.preset;
  let selectedColor: ColorTagId = existingIcon?.color ?? existingColor ?? suggested.color;
  let selectedSecondary: ColorTagId =
    existingIcon?.secondaryColor ?? getComplementaryColor(selectedColor);
  let selectedMode: IconColorMode = existingIcon?.colorMode ?? "duotone";
  let selectedCategory: TaskIconCategoryId | null = null;
  let syncTint = existingColor !== undefined || existingIcon === undefined;

  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop";

  const dialog = document.createElement("div");
  dialog.className = "remu-modal";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  backdrop.append(dialog);

  const close = (): void => {
    window.removeEventListener("keydown", onKeyDown, true);
    backdrop.remove();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  window.addEventListener("keydown", onKeyDown, true);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const currentStyle = (): CustomIconStyle => ({
    preset: selectedPreset,
    color: selectedColor,
    secondaryColor: selectedMode === "monochrome" ? undefined : selectedSecondary,
    colorMode: selectedMode,
    source: "manual",
  });

  const render = (): void => {
    dialog.replaceChildren();

    // Header
    const header = document.createElement("div");
    header.className = "remu-modal-header";
    const titleEl = document.createElement("h3");
    titleEl.textContent = `${tr(locale, "projectPickerTitle")} · ${project.label}`;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-modal-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", close);
    header.append(titleEl, closeBtn);

    const body = document.createElement("div");
    body.className = "remu-modal-body";

    // 1. Live Preview
    const previewCard = document.createElement("div");
    previewCard.className = "remu-preview-card";
    const colorMeta = getColorMeta(selectedColor);
    if (syncTint) {
      previewCard.style.background = isDark ? colorMeta.darkTint : colorMeta.lightTint;
      previewCard.style.borderColor = colorMeta.swatch;
    }
    const previewIcon = createIconTileElement(currentStyle(), {
      size: 40,
      shape: "squircle",
      isDark,
    });
    const previewMeta = document.createElement("div");
    previewMeta.className = "remu-preview-meta";
    const pTitle = document.createElement("div");
    pTitle.className = "remu-preview-title";
    pTitle.textContent = project.label;
    const pSub = document.createElement("div");
    pSub.className = "remu-preview-sub";
    pSub.textContent = project.cwd || project.hostName || tr(locale, "livePreview");
    previewMeta.append(pTitle, pSub);
    previewCard.append(previewIcon, previewMeta);
    body.append(previewCard);

    // 2. Smart Suggest button
    const suggestBtn = document.createElement("button");
    suggestBtn.type = "button";
    suggestBtn.className = "remu-smart-btn";
    suggestBtn.append(createUiIconSvg("sparkles", 13), document.createTextNode(` ${tr(locale, "smartSuggestBtn")}`));
    suggestBtn.addEventListener("click", () => {
      const next = suggestProjectIcon(project.label, project.cwd, sampleThreadTitles);
      selectedPreset = next.preset;
      selectedColor = next.color;
      selectedSecondary = getComplementaryColor(next.color);
      render();
    });
    body.append(suggestBtn);

    // 3. Color Mode strip
    body.append(makeSectionLabel(tr(locale, "colorModeTitle")));
    const modeRow = document.createElement("div");
    modeRow.className = "remu-segmented-row";
    for (const mode of ICON_COLOR_MODES) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `remu-seg-btn ${selectedMode === mode.id ? "is-active" : ""}`;
      b.textContent = mode.name[locale];
      b.addEventListener("click", () => {
        selectedMode = mode.id;
        if (mode.id !== "monochrome" && selectedSecondary === selectedColor) {
          selectedSecondary = getComplementaryColor(selectedColor);
        }
        render();
      });
      modeRow.append(b);
    }
    body.append(modeRow);

    // 4. Primary & Secondary Color Swatches
    body.append(makeSectionLabel(tr(locale, "primaryColorTitle")));
    body.append(
      makeColorSwatchGrid(selectedColor, locale, (tag) => {
        selectedColor = tag;
        if (selectedSecondary === tag) selectedSecondary = getComplementaryColor(tag);
        render();
      }),
    );

    if (selectedMode !== "monochrome") {
      body.append(makeSectionLabel(tr(locale, "secondaryColorTitle")));
      body.append(
        makeColorSwatchGrid(selectedSecondary, locale, (tag) => {
          selectedSecondary = tag;
          render();
        }),
      );
    }

    // Sync project tint checkbox
    const tintLabel = document.createElement("label");
    tintLabel.className = "remu-checkbox-row";
    const tintCheck = document.createElement("input");
    tintCheck.type = "checkbox";
    tintCheck.checked = syncTint;
    tintCheck.addEventListener("change", () => {
      syncTint = tintCheck.checked;
      render();
    });
    const tintText = document.createElement("span");
    tintText.textContent = tr(locale, "syncProjectTint");
    tintLabel.append(tintCheck, tintText);
    body.append(tintLabel);

    // 5. Category chips + 48-icon grid
    body.append(makeSectionLabel(tr(locale, "iconGridTitle")));
    body.append(
      makeCategoryChips(selectedCategory, locale, (cat) => {
        selectedCategory = cat;
        render();
      }),
    );

    const cats = selectedCategory ? [selectedCategory] : ICON_CATEGORIES.map((c) => c.id);
    for (const catId of cats) {
      const catMeta = ICON_CATEGORIES.find((c) => c.id === catId);
      if (catMeta && !selectedCategory) {
        const subHead = document.createElement("div");
        subHead.className = "remu-cat-subhead";
        subHead.textContent = catMeta.name[locale];
        body.append(subHead);
      }
      const grid = document.createElement("div");
      grid.className = "remu-icon-grid";
      for (const preset of presetsInCategory(catId)) {
        const chosen = selectedPreset === preset.id;
        const tileColor = chosen ? selectedColor : preset.recommendedColor;
        const tileSec = chosen ? selectedSecondary : getComplementaryColor(tileColor);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = `remu-icon-cell ${chosen ? "is-active" : ""}`;
        btn.append(
          createIconTileElement(
            {
              preset: preset.id,
              color: tileColor,
              secondaryColor: selectedMode === "monochrome" ? undefined : tileSec,
              colorMode: selectedMode,
            },
            { size: 30, shape: "squircle", isDark },
          ),
        );
        const lbl = document.createElement("span");
        lbl.textContent = preset.name[locale];
        btn.append(lbl);
        btn.addEventListener("click", () => {
          selectedPreset = preset.id;
          render();
        });
        grid.append(btn);
      }
      body.append(grid);
    }

    // Footer
    const footer = document.createElement("div");
    footer.className = "remu-modal-footer";
    if (existingIcon || existingColor) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "remu-btn-ghost";
      resetBtn.textContent = tr(locale, "restoreDefault");
      resetBtn.addEventListener("click", () => {
        onSave({ icon: null, color: null });
        close();
      });
      footer.append(resetBtn);
    }
    const spacer = document.createElement("div");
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
      onSave({
        icon: currentStyle(),
        color: syncTint ? selectedColor : null,
      });
      close();
    });
    footer.append(spacer, cancelBtn, saveBtn);

    dialog.append(header, body, footer);
  };

  render();
  host.container.append(backdrop);
  return close;
}

export function openThreadStyleModal(options: {
  host: PickerModalHost;
  session: IndexedSession;
  projectLabel?: string;
  settings: RemuStudioSettings;
  isDark: boolean;
  locale: StudioLocale;
  onSave: (patch: {
    icon: CustomIconStyle | null;
    decoration: ThreadDecoration | null;
    workingAnimation?: WorkingAnimationId;
  }) => void;
}): () => void {
  const { host, session, projectLabel, settings, isDark, locale, onSave } = options;

  const existingIcon = settings.threadIcons[session.id];
  const existingDeco = settings.threadDecorations[session.id];
  const suggested = suggestIconLocally(session.title || session.id, undefined, projectLabel);

  let useCustomIcon = Boolean(existingIcon);
  let selectedPreset: TaskIconPresetId = existingIcon?.preset ?? suggested.preset;
  let selectedColor: ColorTagId = existingIcon?.color ?? existingDeco?.backgroundColor ?? suggested.color;
  let selectedSecondary: ColorTagId =
    existingIcon?.secondaryColor ?? getComplementaryColor(selectedColor);
  let selectedMode: IconColorMode = existingIcon?.colorMode ?? "duotone";
  let selectedCategory: TaskIconCategoryId | null = null;

  let bgColor: ColorTagId | undefined = existingDeco?.backgroundColor;
  let borderColor: ColorTagId | undefined = existingDeco?.borderColor;
  let borderStyle: CardBorderStyleId = existingDeco?.borderStyle ?? "standard";
  let sticker: string | undefined = existingDeco?.sticker;
  let workingAnim: WorkingAnimationId = settings.workingAnimation;
  let activeTab: "icon" | "style" = "icon";

  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop";
  const dialog = document.createElement("div");
  dialog.className = "remu-modal";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  backdrop.append(dialog);

  const close = (): void => {
    window.removeEventListener("keydown", onKeyDown, true);
    backdrop.remove();
  };

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  window.addEventListener("keydown", onKeyDown, true);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  const currentIcon = (): CustomIconStyle | null =>
    useCustomIcon
      ? {
          preset: selectedPreset,
          color: selectedColor,
          secondaryColor: selectedMode === "monochrome" ? undefined : selectedSecondary,
          colorMode: selectedMode,
          source: "manual",
        }
      : null;

  const render = (): void => {
    dialog.replaceChildren();

    const header = document.createElement("div");
    header.className = "remu-modal-header";
    const titleEl = document.createElement("h3");
    titleEl.textContent = `${tr(locale, "threadPickerTitle")}`;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-modal-close";
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", close);
    header.append(titleEl, closeBtn);

    const body = document.createElement("div");
    body.className = "remu-modal-body";

    // Live Card Preview
    const previewCard = document.createElement("div");
    previewCard.className = `remu-preview-card remu-preview-border-${borderStyle}`;
    if (bgColor) {
      const m = getColorMeta(bgColor);
      previewCard.style.background = isDark ? m.darkTint : m.lightTint;
    }
    const accentMeta = getColorMeta(borderColor ?? bgColor ?? selectedColor);
    previewCard.style.setProperty("--remu-card-border", accentMeta.swatch);

    const avatarWrap = document.createElement("div");
    avatarWrap.className = "remu-preview-avatar-wrap";
    avatarWrap.style.setProperty("--remu-work-color", accentMeta.swatch);
    const iconPreview = currentIcon();
    if (iconPreview) {
      avatarWrap.append(createIconTileElement(iconPreview, { size: 36, shape: "circle", isDark }));
    } else {
      const fallback = document.createElement("span");
      fallback.className = "remu-preview-agent-dot";
      fallback.textContent = (session.harnessId || "AI").slice(0, 2).toUpperCase();
      avatarWrap.append(fallback);
    }
    const previewRingMount = document.createElement("span");
    previewRingMount.className = "remu-preview-ring-mount";
    previewRingMount.append(
      buildWorkingRingElement(workingAnim, accentMeta.swatch, { sizePx: 46, innerSizePx: 36 }),
    );
    avatarWrap.append(previewRingMount);

    const previewMeta = document.createElement("div");
    previewMeta.className = "remu-preview-meta";
    const pTitle = document.createElement("div");
    pTitle.className = "remu-preview-title";
    pTitle.textContent = session.title || tr(locale, "untitledThread");
    const pSub = document.createElement("div");
    pSub.className = "remu-preview-sub";
    pSub.textContent = [projectLabel, borderStyle !== "standard" ? borderStyle : "", sticker || ""]
      .filter(Boolean)
      .join(" · ") || tr(locale, "livePreview");
    previewMeta.append(pTitle, pSub);
    previewCard.append(avatarWrap, previewMeta);
    if (sticker) {
      const st = document.createElement("span");
      st.className = "remu-sticker-badge";
      st.textContent = sticker;
      previewCard.append(st);
    }
    body.append(previewCard);

    // Sub-tabs: Icon vs Card Style & Sticker
    const tabRow = document.createElement("div");
    tabRow.className = "remu-segmented-row";
    for (const [key, lbl] of [
      ["icon", locale === "zh-CN" ? "对话图标（48 款）" : "Thread Icon (48)"],
      ["style", locale === "zh-CN" ? "卡片配色 · 边框 · 贴纸 · 动效" : "Card Fill · Border · Sticker · Motion"],
    ] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `remu-seg-btn ${activeTab === key ? "is-active" : ""}`;
      b.textContent = lbl;
      b.addEventListener("click", () => {
        activeTab = key;
        render();
      });
      tabRow.append(b);
    }
    body.append(tabRow);

    if (activeTab === "icon") {
      const smartBtn = document.createElement("button");
      smartBtn.type = "button";
      smartBtn.className = "remu-smart-btn";
      smartBtn.append(createUiIconSvg("sparkles", 13), document.createTextNode(` ${tr(locale, "smartSuggestBtn")}`));
      smartBtn.addEventListener("click", () => {
        const next = suggestIconLocally(session.title || session.id, undefined, projectLabel);
        useCustomIcon = true;
        selectedPreset = next.preset;
        selectedColor = next.color;
        selectedSecondary = getComplementaryColor(next.color);
        if (!bgColor) bgColor = next.color;
        render();
      });
      body.append(smartBtn);

      const toggleIconRow = document.createElement("label");
      toggleIconRow.className = "remu-checkbox-row";
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = useCustomIcon;
      chk.addEventListener("change", () => {
        useCustomIcon = chk.checked;
        render();
      });
      const sp = document.createElement("span");
      sp.textContent =
        locale === "zh-CN" ? "替换默认 Agent 图标为自定义 3D / 矢量图标" : "Replace default Agent icon with custom 3D / vector icon";
      toggleIconRow.append(chk, sp);
      body.append(toggleIconRow);

      // Color modes
      body.append(makeSectionLabel(tr(locale, "colorModeTitle")));
      const modeRow = document.createElement("div");
      modeRow.className = "remu-segmented-row";
      for (const mode of ICON_COLOR_MODES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `remu-seg-btn ${selectedMode === mode.id ? "is-active" : ""}`;
        b.textContent = mode.name[locale];
        b.addEventListener("click", () => {
          useCustomIcon = true;
          selectedMode = mode.id;
          render();
        });
        modeRow.append(b);
      }
      body.append(modeRow);

      body.append(makeSectionLabel(tr(locale, "primaryColorTitle")));
      body.append(
        makeColorSwatchGrid(selectedColor, locale, (tag) => {
          useCustomIcon = true;
          selectedColor = tag;
          if (selectedSecondary === tag) selectedSecondary = getComplementaryColor(tag);
          render();
        }),
      );

      if (selectedMode !== "monochrome") {
        body.append(makeSectionLabel(tr(locale, "secondaryColorTitle")));
        body.append(
          makeColorSwatchGrid(selectedSecondary, locale, (tag) => {
            useCustomIcon = true;
            selectedSecondary = tag;
            render();
          }),
        );
      }

      body.append(makeSectionLabel(tr(locale, "iconGridTitle")));
      body.append(
        makeCategoryChips(selectedCategory, locale, (cat) => {
          selectedCategory = cat;
          render();
        }),
      );

      const cats = selectedCategory ? [selectedCategory] : ICON_CATEGORIES.map((c) => c.id);
      for (const catId of cats) {
        const grid = document.createElement("div");
        grid.className = "remu-icon-grid";
        for (const preset of presetsInCategory(catId)) {
          const chosen = useCustomIcon && selectedPreset === preset.id;
          const tileColor = chosen ? selectedColor : preset.recommendedColor;
          const tileSec = chosen ? selectedSecondary : getComplementaryColor(tileColor);
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = `remu-icon-cell ${chosen ? "is-active" : ""}`;
          btn.append(
            createIconTileElement(
              {
                preset: preset.id,
                color: tileColor,
                secondaryColor: selectedMode === "monochrome" ? undefined : tileSec,
                colorMode: selectedMode,
              },
              { size: 28, shape: "circle", isDark },
            ),
          );
          const lbl = document.createElement("span");
          lbl.textContent = preset.name[locale];
          btn.append(lbl);
          btn.addEventListener("click", () => {
            useCustomIcon = true;
            selectedPreset = preset.id;
            render();
          });
          grid.append(btn);
        }
        body.append(grid);
      }
    } else {
      // Background colors (None + 16)
      const bgHead = document.createElement("div");
      bgHead.className = "remu-section-head-row";
      bgHead.append(makeSectionLabel(tr(locale, "cardBgTitle")));
      const clearBg = document.createElement("button");
      clearBg.type = "button";
      clearBg.className = `remu-mini-chip ${bgColor === undefined ? "is-active" : ""}`;
      clearBg.textContent = tr(locale, "noBgColor");
      clearBg.addEventListener("click", () => {
        bgColor = undefined;
        render();
      });
      bgHead.append(clearBg);
      body.append(bgHead);

      body.append(
        makeColorSwatchGrid(bgColor ?? null, locale, (tag) => {
          bgColor = tag;
          render();
        }),
      );

      // 7 Border styles
      body.append(makeSectionLabel(tr(locale, "borderStyleTitle")));
      const borderRow = document.createElement("div");
      borderRow.className = "remu-border-grid";
      for (const bs of CARD_BORDER_STYLES) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `remu-border-cell remu-preview-border-${bs.id} ${borderStyle === bs.id ? "is-active" : ""}`;
        b.style.setProperty("--remu-card-border", accentMeta.swatch);
        b.textContent = bs.name[locale];
        b.addEventListener("click", () => {
          borderStyle = bs.id;
          render();
        });
        borderRow.append(b);
      }
      body.append(borderRow);

      if (borderStyle !== "standard" && borderStyle !== "flowingRainbow") {
        const bHead = document.createElement("div");
        bHead.className = "remu-section-head-row";
        bHead.append(makeSectionLabel(tr(locale, "borderColorTitle")));
        const followBtn = document.createElement("button");
        followBtn.type = "button";
        followBtn.className = `remu-mini-chip ${borderColor === undefined ? "is-active" : ""}`;
        followBtn.textContent = tr(locale, "followBg");
        followBtn.addEventListener("click", () => {
          borderColor = undefined;
          render();
        });
        bHead.append(followBtn);
        body.append(bHead);
        body.append(
          makeColorSwatchGrid(borderColor ?? null, locale, (tag) => {
            borderColor = tag;
            render();
          }),
        );
      }

      // Stickers (custom input + 20 curated)
      const stHead = document.createElement("div");
      stHead.className = "remu-section-head-row";
      stHead.append(makeSectionLabel(tr(locale, "stickerTitle")));
      if (sticker) {
        const rmBtn = document.createElement("button");
        rmBtn.type = "button";
        rmBtn.className = "remu-mini-chip";
        rmBtn.textContent = tr(locale, "removeSticker");
        rmBtn.addEventListener("click", () => {
          sticker = undefined;
          render();
        });
        stHead.append(rmBtn);
      }
      body.append(stHead);

      const input = document.createElement("input");
      input.type = "text";
      input.className = "remu-text-input";
      input.placeholder = tr(locale, "stickerPlaceholder");
      input.value = sticker ?? "";
      input.maxLength = 6;
      input.addEventListener("input", () => {
        sticker = sanitizeSticker(input.value);
      });
      body.append(input);

      const stickerGrid = document.createElement("div");
      stickerGrid.className = "remu-sticker-grid";
      for (const emoji of CURATED_STICKERS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `remu-sticker-cell ${sticker === emoji ? "is-active" : ""}`;
        b.textContent = emoji;
        b.addEventListener("click", () => {
          sticker = sticker === emoji ? undefined : emoji;
          render();
        });
        stickerGrid.append(b);
      }
      body.append(stickerGrid);

      // Working animation selector
      body.append(makeSectionLabel(tr(locale, "animationLabel")));
      const animGrid = document.createElement("div");
      animGrid.className = "remu-anim-grid";
      for (const a of WORKING_ANIMATIONS) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = `remu-anim-cell ${workingAnim === a.id ? "is-active" : ""}`;
        b.innerHTML = `<span class="remu-anim-name"></span><span class="remu-anim-sub"></span>`;
        const n = b.querySelector<HTMLElement>(".remu-anim-name");
        const s = b.querySelector<HTMLElement>(".remu-anim-sub");
        if (n) n.textContent = a.name[locale];
        if (s) s.textContent = a.subtitle[locale];
        b.addEventListener("click", () => {
          workingAnim = a.id;
          render();
        });
        animGrid.append(b);
      }
      body.append(animGrid);
    }

    // Footer
    const footer = document.createElement("div");
    footer.className = "remu-modal-footer";
    if (existingIcon || existingDeco) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "remu-btn-ghost";
      resetBtn.textContent = tr(locale, "restoreDefault");
      resetBtn.addEventListener("click", () => {
        onSave({ icon: null, decoration: null });
        close();
      });
      footer.append(resetBtn);
    }
    const spacer = document.createElement("div");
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
      const cleanSticker = sanitizeSticker(sticker);
      const hasDeco =
        Boolean(bgColor) || Boolean(borderColor) || borderStyle !== "standard" || Boolean(cleanSticker);
      onSave({
        icon: currentIcon(),
        decoration: hasDeco
          ? {
              ...(bgColor ? { backgroundColor: bgColor } : {}),
              ...(borderColor ? { borderColor } : {}),
              borderStyle,
              ...(cleanSticker ? { sticker: cleanSticker } : {}),
            }
          : null,
        workingAnimation: workingAnim,
      });
      close();
    });
    footer.append(spacer, cancelBtn, saveBtn);

    dialog.append(header, body, footer);
  };

  render();
  host.container.append(backdrop);
  return close;
}

function makeSectionLabel(text: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "remu-modal-section-label";
  el.textContent = text;
  return el;
}

function makeColorSwatchGrid(
  selected: ColorTagId | null,
  locale: StudioLocale,
  onPick: (tag: ColorTagId) => void,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "remu-swatch-grid";
  for (const tag of COLOR_TAGS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `remu-swatch-btn ${selected === tag.id ? "is-active" : ""}`;
    btn.title = tag.name[locale];
    const dot = document.createElement("span");
    dot.className = "remu-swatch-dot";
    dot.style.background = tag.swatch;
    const lbl = document.createElement("span");
    lbl.className = "remu-swatch-lbl";
    lbl.textContent = tag.name[locale];
    btn.append(dot, lbl);
    btn.addEventListener("click", () => onPick(tag.id));
    row.append(btn);
  }
  return row;
}

function makeCategoryChips(
  selected: TaskIconCategoryId | null,
  locale: StudioLocale,
  onPick: (cat: TaskIconCategoryId | null) => void,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "remu-chip-row";
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = `remu-mini-chip ${selected === null ? "is-active" : ""}`;
  allBtn.textContent = tr(locale, "allCategories");
  allBtn.addEventListener("click", () => onPick(null));
  row.append(allBtn);

  for (const cat of ICON_CATEGORIES) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `remu-mini-chip ${selected === cat.id ? "is-active" : ""}`;
    b.textContent = cat.name[locale];
    b.addEventListener("click", () => onPick(cat.id));
    row.append(b);
  }
  return row;
}
