/**
 * iCodexHost-faithful Project Icon Studio & Conversation Style/Icon/Sticker Studio modals.
 * Mounted inside an extension-owned body overlay; Escape or backdrop click closes cleanly.
 */
import {
  ICON_CATEGORIES,
  createIconTileElement,
  TASK_ICONS,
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
import { createHarnessIconElement, createUiIconSvg } from "../shared/ui-icons.js";
import { buildWorkingRingElement } from "../shared/working-rings.js";
import { tabPair, type TabColor, type TabColorPair, type IdleTabStyle, type ProjectTabColors, type RemuStudioSettings, type TabColors, type TabDisplaySettings, type ThreadDecoration } from "../shared/settings.js";
import type { IndexedProject, IndexedSession } from "./sidebar-index.js";
import {
  applyConversationTabColors, applyProjectTabColors, conversationTabMode, createTabLight, createTabStatus,
  tabIconSizes, type ProjectTabAppearance,
} from "./tab-appearance.js";

type AppearanceSection = "defaults" | "tab" | "icon" | "card" | "light";
type AppearancePreviewScheme = "follow" | "light" | "dark";

export interface PickerModalHost {
  readonly container: HTMLElement;
}

export function openProjectIconModal(options: {
  host: PickerModalHost;
  project: IndexedProject;
  displayIcon?: CustomIconStyle;
  sampleThreadTitles: readonly string[];
  settings: RemuStudioSettings;
  locale: StudioLocale;
  onSave: (patch: {
    icon: CustomIconStyle | null;
    color: ColorTagId | null;
    tabColors: ProjectTabColors | null;
  }) => void;
}): () => void {
  const { host, project, sampleThreadTitles, settings, locale, onSave } = options;

  const existingIcon = settings.workspaceIcons[project.key];
  const existingColor = settings.workspaceColors[project.key];
  const existingTabColors = settings.workspaceTabColors[project.key];
  const suggested = suggestProjectIcon(project.label, project.cwd, sampleThreadTitles);

  const initialIcon = existingIcon ?? options.displayIcon ?? suggested;
  let selectedPreset: TaskIconPresetId = initialIcon.preset;
  let selectedColor: ColorTagId = initialIcon.color;
  let selectedSecondary: ColorTagId =
    initialIcon.secondaryColor ?? getComplementaryColor(selectedColor);
  let selectedMode: IconColorMode = initialIcon.colorMode ?? "duotone";
  const gallery = createIconGallery(locale);
  let sidebarColor: ColorTagId | undefined = existingColor;
  let iconEdited = false;
  const tabColors: ProjectTabColors = { ...existingTabColors };
  const idleColors: IdleTabStyle = { mode: "tint", ...existingTabColors?.idleTab };
  const conversationColors = { ...existingTabColors?.conversationColors };
  let activeTab: AppearanceSection = "tab";
  let editingIdle = false;
  let openPalette: string | undefined;
  let previewScheme: AppearancePreviewScheme = "follow";
  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop";

  const dialog = document.createElement("div");
  dialog.className = "remu-modal remu-appearance-modal";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  backdrop.append(dialog);

  const close = (): void => {
    window.removeEventListener("keydown", onKeyDown, true);
    themeObserver.disconnect();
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

  const togglePalette = (name: string): void => {
    openPalette = openPalette === name ? undefined : name;
    render();
  };

  const selectSection = (next: AppearanceSection): void => {
    if (activeTab === next) return;
    dialog.querySelector(".remu-modal-body")?.scrollTo(0, 0);
    activeTab = next;
    openPalette = undefined;
    render();
  };

  const render = (): void => {
    const restore = resetAppearanceDialog(dialog);
    const interfaceIsDark = document.body.hasAttribute("data-ds-dark-theme");
    const isDark = previewScheme === "follow" ? interfaceIsDark : previewScheme === "dark";
    if (isDark === interfaceIsDark) delete dialog.dataset.remuPreviewScheme;
    else dialog.dataset.remuPreviewScheme = isDark ? "dark" : "light";

    // Header
    const header = makeAppearanceHeader(dialog, locale, "project", project.label, previewScheme, (scheme) => {
      previewScheme = scheme;
      render();
    }, close);

    const body = document.createElement("div");
    body.className = "remu-modal-body";

    // 1. Live Preview
    const previewCard = document.createElement("div");
    previewCard.className = "remu-preview-card";
    const displayIcon = iconEdited ? currentStyle() : existingIcon ?? options.displayIcon;
    if (sidebarColor) {
      const colorMeta = getColorMeta(sidebarColor);
      previewCard.style.background = isDark ? colorMeta.darkTint : colorMeta.lightTint;
      previewCard.style.borderColor = colorMeta.swatch;
    }
    const previewIcon = displayIcon
      ? createIconTileElement(displayIcon, { size: 30, shape: "squircle", isDark })
      : createUiIconSvg("folder", 23);
    const previewMeta = document.createElement("div");
    previewMeta.className = "remu-preview-meta";
    const pTitle = document.createElement("div");
    pTitle.className = "remu-preview-title";
    pTitle.textContent = project.label;
    const pSub = document.createElement("div");
    pSub.className = "remu-preview-sub";
    pSub.textContent = project.hostName ?? "";
    previewMeta.append(pTitle, pSub);
    previewCard.append(previewIcon, previewMeta);
    const projectAppearance: ProjectTabAppearance = { colors: { ...tabColors, conversationColors }, fallbackAccent: sidebarColor ?? displayIcon?.color };
    const preview = activeTab === "defaults" ? null : makeAppearancePreview({
      locale, isDark, enabled: settings.showStickersOnTabs,
      projectAppearance, projectTitle: project.label, projectIcon: displayIcon, tabLights: settings,
      sidebar: previewCard, edit: { target: "project", activeTab, onSelect: selectSection },
    });
    const navigation = appearanceNavigation(locale, "project", activeTab, selectSection);
    if (activeTab === "tab") {
      body.append(...makeTabFields("project", tabColors, isDark, locale, openPalette, togglePalette, render,
        projectAppearance.fallbackAccent));
    } else if (activeTab === "defaults") {
      body.append(makeSectionLabel(tr(locale, "defaultsHint")));
      body.append(makeStatePicker(locale, editingIdle, projectAppearance, undefined, isDark, settings.showStickersOnTabs, idle => {
        editingIdle = idle;
        openPalette = undefined;
        render();
      }));
      if (editingIdle) {
        body.append(...idleFields(locale, idleColors, false, false, isDark, openPalette, togglePalette, () => {
          tabColors.idleTab = idleColors;
          render();
        }));
      } else {
        body.append(makeConversationColorOptions(locale, tabColors.conversationMode ?? "project", projectAppearance,
          undefined, settings.showStickersOnTabs, isDark, (mode) => {
            tabColors.conversationMode = mode;
            openPalette = undefined;
            render();
          }, false));
        if (tabColors.conversationMode === "custom") {
          body.append(...makeTabFields("project-default", conversationColors, isDark, locale, openPalette, togglePalette, render));
        }
      }
    } else if (activeTab === "card") {
      body.append(makeColorField("project-card", tr(locale, "appearanceCardFill"), sidebarColor,
        tr(locale, "appearanceThemeColor"), locale, openPalette, togglePalette, (value) => {
          sidebarColor = value ?? undefined;
          render();
        }));
    } else {
      const suggestBtn = document.createElement("button");
      suggestBtn.type = "button";
      suggestBtn.className = "remu-smart-btn";
      suggestBtn.append(createUiIconSvg("sparkles", 13), document.createTextNode(` ${tr(locale, "smartSuggestBtn")}`));
      suggestBtn.addEventListener("click", () => {
        const next = suggestProjectIcon(project.label, project.cwd, sampleThreadTitles);
        iconEdited = true;
        selectedPreset = next.preset;
        selectedColor = next.color;
        selectedSecondary = getComplementaryColor(next.color);
        render();
      });


      body.append(makeIconModeOptions(locale, currentStyle(), "squircle", isDark, (mode) => {
        iconEdited = true;
        selectedMode = mode;
        if (mode !== "monochrome" && selectedSecondary === selectedColor) {
          selectedSecondary = getComplementaryColor(selectedColor);
        }
        render();
      }));

      body.append(makeColorField("project-icon-primary", tr(locale, "primaryColorTitle"), selectedColor,
        undefined, locale, openPalette, togglePalette, (tag) => {
          if (!tag) return;
          iconEdited = true;
          selectedColor = tag;
          if (selectedSecondary === tag) selectedSecondary = getComplementaryColor(tag);
          render();
        }));

      if (selectedMode !== "monochrome") {
        body.append(makeColorField("project-icon-secondary", tr(locale, "secondaryColorTitle"), selectedSecondary,
          undefined, locale, openPalette, togglePalette, (tag) => {
            if (!tag) return;
            iconEdited = true;
            selectedSecondary = tag;
            render();
          }));
      }

      body.prepend(gallery({
        suggest: suggestBtn, selected: displayIcon?.preset,
        color: selectedColor, secondary: selectedSecondary, mode: selectedMode, shape: "squircle", isDark,
        pick: (preset, mode) => {
          iconEdited = true;
          selectedPreset = preset;
          selectedMode = mode;
          openPalette = undefined;
          render();
        },
      }));

    }

    // Footer
    const footer = document.createElement("div");
    footer.className = "remu-modal-footer";
    if (existingIcon || existingColor || existingTabColors) {
      const resetBtn = document.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "remu-btn-ghost";
      resetBtn.textContent = tr(locale, "restoreDefault");
      resetBtn.addEventListener("click", () => {
        onSave({ icon: null, color: null, tabColors: null });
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
        icon: iconEdited ? currentStyle() : existingIcon ?? null,
        color: sidebarColor ?? null,
        tabColors: Object.keys(tabColors).length || Object.keys(conversationColors).length
          ? { ...tabColors, conversationColors }
          : null,
      });
      close();
    });
    footer.append(spacer, cancelBtn, saveBtn);

    dialog.append(header, navigation);
    if (preview) dialog.append(preview);
    dialog.append(body, footer);
    restore();
  };

  const themeObserver = observeInterfaceScheme(render);
  render();
  host.container.append(backdrop);
  return close;
}

export function openThreadStyleModal(options: {
  host: PickerModalHost;
  session: IndexedSession;
  projectLabel?: string;
  projectTabAppearance: ProjectTabAppearance;
  projectIcon?: CustomIconStyle;
  harnessId?: string;
  harnessIconUrl?: string;
  settings: RemuStudioSettings;
  locale: StudioLocale;
  onSave: (patch: {
    icon: CustomIconStyle | null;
    decoration: ThreadDecoration | null;
    workingAnimation?: WorkingAnimationId;
    tabLights?: TabDisplaySettings;
  }) => void;
}): () => void {
  const { host, session, projectLabel, settings, locale, onSave } = options;

  const existingIcon = settings.threadIcons[session.id];
  const existingDeco = settings.threadDecorations[session.id];
  const suggested = suggestIconLocally(session.title || session.id, undefined, projectLabel);

  let useCustomIcon = Boolean(existingIcon);
  let selectedPreset: TaskIconPresetId = existingIcon?.preset ?? suggested.preset;
  let selectedColor: ColorTagId = existingIcon?.color ?? existingDeco?.backgroundColor ?? suggested.color;
  let selectedSecondary: ColorTagId =
    existingIcon?.secondaryColor ?? getComplementaryColor(selectedColor);
  let selectedMode: IconColorMode = existingIcon?.colorMode ?? "duotone";
  const gallery = createIconGallery(locale);

  let bgColor: ColorTagId | undefined = existingDeco?.backgroundColor;
  let tabColorMode = conversationTabMode(existingDeco);
  const idleColors: IdleTabStyle = { mode: "tint", ...existingDeco?.idleTab };
  let inheritIdle = !existingDeco?.idleTab;
  const tabColors: TabColors = {};
  for (const key of ["tabBackgroundColor", "tabAccentColor", "light", "dark"] as const) {
    if (existingDeco?.[key]) Object.assign(tabColors, { [key]: existingDeco[key] });
  }
  let borderColor: ColorTagId | undefined = existingDeco?.borderColor;
  let borderStyle: CardBorderStyleId = existingDeco?.borderStyle ?? "standard";
  let sticker: string | undefined = existingDeco?.sticker;
  let workingAnim: WorkingAnimationId = settings.workingAnimation;
  let activeTab: AppearanceSection = "tab";
  let editingIdle = false;
  let openPalette: string | undefined;
  let previewScheme: AppearancePreviewScheme = "follow";
  let tabLights: TabDisplaySettings = {
    compactTabs: settings.compactTabs,
    useTabLights: settings.useTabLights,
    tabLightMotion: settings.tabLightMotion,
    tabRunningColor: settings.tabRunningColor,
  };

  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop";
  const dialog = document.createElement("div");
  dialog.className = "remu-modal remu-appearance-modal";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  backdrop.append(dialog);

  const close = (): void => {
    window.removeEventListener("keydown", onKeyDown, true);
    themeObserver.disconnect();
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

  const togglePalette = (name: string): void => {
    openPalette = openPalette === name ? undefined : name;
    render();
  };

  const selectSection = (next: AppearanceSection): void => {
    if (activeTab === next) return;
    dialog.querySelector(".remu-modal-body")?.scrollTo(0, 0);
    activeTab = next;
    openPalette = undefined;
    render();
  };

  const render = (): void => {
    const restore = resetAppearanceDialog(dialog);
    const interfaceIsDark = document.body.hasAttribute("data-ds-dark-theme");
    const isDark = previewScheme === "follow" ? interfaceIsDark : previewScheme === "dark";
    if (isDark === interfaceIsDark) delete dialog.dataset.remuPreviewScheme;
    else dialog.dataset.remuPreviewScheme = isDark ? "dark" : "light";

    const header = makeAppearanceHeader(dialog, locale, "thread", session.title || tr(locale, "untitledThread"), previewScheme, (scheme) => {
      previewScheme = scheme;
      render();
    }, close, activeTab === "light");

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
      avatarWrap.append(createHarnessIconElement({
        harnessId: options.harnessId, capturedSvg: session.harnessIconSvg,
        iconUrl: options.harnessIconUrl, size: 29,
      }));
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
    const decoration = {
      backgroundColor: bgColor, tabColorMode, sticker,
      ...(tabColorMode ? tabColors : {}),
      idleTab: inheritIdle ? undefined : idleColors,
    };
    const preview = makeAppearancePreview({
      locale, isDark, enabled: settings.showStickersOnTabs,
      projectAppearance: options.projectTabAppearance,
      projectTitle: projectLabel ?? tr(locale, "ungroupedProject"), projectIcon: options.projectIcon,
      threadTitle: pTitle.textContent, icon: iconPreview ?? undefined,
      harness: { harnessId: options.harnessId, capturedSvg: session.harnessIconSvg, iconUrl: options.harnessIconUrl },
      decoration,
      editingIdle,
      onEditState: idle => {
        editingIdle = idle;
        dialog.querySelector(".remu-modal-body")?.scrollTo(0, 0);
        activeTab = "tab";
        openPalette = undefined;
        render();
      },
      sidebar: previewCard, edit: { target: "thread", activeTab, onSelect: selectSection }, tabLights,
    });
    const navigation = appearanceNavigation(locale, "thread", activeTab, selectSection);

    if (activeTab === "light") {
      body.append(makeTabLightSettings(locale, tabLights, openPalette, togglePalette, (next) => {
        tabLights = next;
        render();
      }));
      body.append(makeSectionLabel(tr(locale, "appearanceAvatarAnimation")));
      const animGrid = document.createElement("div");
      animGrid.className = "remu-anim-grid";
      for (const anim of WORKING_ANIMATIONS) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = `remu-anim-cell ${workingAnim === anim.id ? "is-active" : ""}`;
        button.dataset.remuAppearanceFocus = anim.id;
        button.setAttribute("aria-pressed", String(workingAnim === anim.id));
        const title = document.createElement("span");
        title.className = "remu-anim-name";
        title.textContent = anim.name[locale];
        const subtitle = document.createElement("span");
        subtitle.className = "remu-anim-sub";
        subtitle.textContent = anim.subtitle[locale];
        button.append(title, subtitle);
        button.addEventListener("click", () => {
          workingAnim = anim.id;
          render();
        });
        animGrid.append(button);
      }
      body.append(animGrid);
    } else if (activeTab === "icon") {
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
        render();
      });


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
        locale === "zh-CN" ? "使用自选图标，取消勾选可恢复 Agent 图标" : "Use custom icon (uncheck to restore the agent icon)";
      toggleIconRow.append(chk, sp);
      body.append(toggleIconRow);

      body.append(makeIconModeOptions(locale, {
        preset: selectedPreset, color: selectedColor, secondaryColor: selectedSecondary, colorMode: selectedMode,
      }, "circle", isDark, (mode) => {
        useCustomIcon = true;
        selectedMode = mode;
        render();
      }));

      body.append(makeColorField("thread-icon-primary", tr(locale, "primaryColorTitle"), selectedColor,
        undefined, locale, openPalette, togglePalette, (tag) => {
          if (!tag) return;
          useCustomIcon = true;
          selectedColor = tag;
          if (selectedSecondary === tag) selectedSecondary = getComplementaryColor(tag);
          render();
        }));

      if (selectedMode !== "monochrome") {
        body.append(makeColorField("thread-icon-secondary", tr(locale, "secondaryColorTitle"), selectedSecondary,
          undefined, locale, openPalette, togglePalette, (tag) => {
            if (!tag) return;
            useCustomIcon = true;
            selectedSecondary = tag;
            render();
          }));
      }

      body.prepend(gallery({
        suggest: smartBtn, selected: iconPreview?.preset,
        color: selectedColor, secondary: selectedSecondary, mode: selectedMode, shape: "circle", isDark,
        pick: (preset, mode) => {
          useCustomIcon = true;
          selectedPreset = preset;
          selectedMode = mode;
          openPalette = undefined;
          render();
        },
      }));

    } else if (activeTab === "tab") {
      body.append(makeStatePicker(locale, editingIdle, options.projectTabAppearance, decoration, isDark,
        settings.showStickersOnTabs, idle => {
          editingIdle = idle;
          openPalette = undefined;
          render();
        }));
      if (editingIdle) {
        body.append(...idleFields(locale, idleColors, true, inheritIdle, isDark, openPalette, togglePalette, inherit => {
          inheritIdle = inherit;
          render();
        }));
      } else {
        body.append(makeConversationColorOptions(locale, tabColorMode, options.projectTabAppearance,
          { ...tabColors, backgroundColor: bgColor }, settings.showStickersOnTabs, isDark, mode => {
            tabColorMode = mode;
            openPalette = undefined;
            render();
          }, true));
        if (tabColorMode === "custom") {
          body.append(...makeTabFields("thread", tabColors, isDark, locale, openPalette, togglePalette, render, bgColor));
        }
      }
    } else {
      body.append(makeColorField("sidebar-fill", tr(locale, "appearanceCardFill"), bgColor,
        tr(locale, "appearanceThemeColor"), locale, openPalette, togglePalette, (value) => {
          bgColor = value ?? undefined;
          render();
        }));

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
        Boolean(bgColor || tabColorMode || !inheritIdle || borderColor || cleanSticker) || borderStyle !== "standard";
      onSave({
        icon: currentIcon(),
        decoration: hasDeco
          ? {
              ...(bgColor ? { backgroundColor: bgColor } : {}),
              tabColorMode,
              ...(tabColorMode ? tabColors : {}),
              ...(!inheritIdle ? { idleTab: idleColors } : {}),
              ...(borderColor ? { borderColor } : {}),
              borderStyle,
              ...(cleanSticker ? { sticker: cleanSticker } : {}),
            }
          : null,
        workingAnimation: workingAnim === settings.workingAnimation ? undefined : workingAnim,
        tabLights: changedTabLights(tabLights, settings),
      });
      close();
    });
    footer.append(spacer, cancelBtn, saveBtn);

    dialog.append(header, navigation, preview, body, footer);
    restore();
  };

  const themeObserver = observeInterfaceScheme(render);
  render();
  host.container.append(backdrop);
  return close;
}

function makeAppearanceHeader(
  dialog: HTMLElement,
  locale: StudioLocale,
  target: "project" | "thread",
  name: string,
  scheme: AppearancePreviewScheme,
  onSchemeChange: (scheme: AppearancePreviewScheme) => void,
  onClose: () => void,
  globalDisplay = false,
): HTMLElement {
  const header = document.createElement("div");
  header.className = "remu-modal-header remu-appearance-header";
  const identity = document.createElement("div");
  identity.className = "remu-appearance-identity";
  const title = document.createElement("h3");
  title.id = "remu-appearance-title";
  title.textContent = `${tr(locale, target === "project" ? "projectPickerTitle" : "threadPickerTitle")} · ${name}`;
  title.title = title.textContent;
  const scope = document.createElement("div");
  scope.className = "remu-appearance-scope";
  scope.textContent = tr(locale, globalDisplay ? "appearanceLightGlobal"
    : target === "project" ? "projectAppearanceScope" : "threadAppearanceScope");
  identity.append(title, scope);
  dialog.setAttribute("aria-labelledby", title.id);

  const controls = document.createElement("div");
  controls.className = "remu-appearance-header-controls";
  const switcher = document.createElement("div");
  switcher.className = "remu-appearance-switch";
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", tr(locale, "appearancePreviewScheme"));
  for (const [choice, caption] of [
    ["follow", "appearancePreviewFollow"], ["light", "appearancePreviewLight"], ["dark", "appearancePreviewDark"],
  ] as const) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.remuAppearanceFocus = `scheme-${choice}`;
    button.setAttribute("aria-pressed", String(scheme === choice));
    button.textContent = tr(locale, caption);
    button.addEventListener("click", () => {
      if (scheme !== choice) onSchemeChange(choice);
    });
    switcher.append(button);
  }
  const close = document.createElement("button");
  close.type = "button";
  close.className = "remu-modal-close";
  close.setAttribute("aria-label", tr(locale, "cancel"));
  close.textContent = "×";
  close.addEventListener("click", onClose);
  controls.append(switcher, close);
  header.append(identity, controls);
  return header;
}

function observeInterfaceScheme(onChange: () => void): MutationObserver {
  const observer = new MutationObserver(onChange);
  observer.observe(document.body, { attributes: true, attributeFilter: ["data-ds-dark-theme"] });
  return observer;
}

function resetAppearanceDialog(dialog: HTMLElement): () => void {
  const scrollTop = dialog.querySelector(".remu-modal-body")?.scrollTop ?? 0;
  const focused = document.activeElement instanceof HTMLElement && dialog.contains(document.activeElement)
    ? document.activeElement.dataset.remuAppearanceFocus : undefined;
  dialog.replaceChildren();
  return () => {
    if (focused) {
      dialog.querySelector<HTMLElement>(`[data-remu-appearance-focus="${CSS.escape(focused)}"]`)
        ?.focus({ preventScroll: true });
    }
    const body = dialog.querySelector<HTMLElement>(".remu-modal-body");
    if (body) body.scrollTop = scrollTop;
  };
}

function appearanceNavigation(
  locale: StudioLocale, scope: "project" | "thread", selected: AppearanceSection,
  select: (section: AppearanceSection) => void,
): HTMLElement {
  const nav = document.createElement("div");
  nav.className = "remu-editor-nav";
  const items = scope === "project"
    ? [["tab", "projectTabLabel"], ["defaults", "defaultsSection"], ["icon", "projectIconLabel"], ["card", "appearanceCardSection"]] as const
    : [["tab", "appearanceTabSection"], ["icon", "appearanceIconSection"], ["card", "appearanceCardSection"], ["light", "appearanceLightSection"]] as const;
  for (const [section, label] of items) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.remuAppearanceFocus = "nav-" + section;
    button.setAttribute("aria-pressed", String(section === selected));
    button.textContent = tr(locale, label);
    button.addEventListener("click", () => select(section));
    nav.append(button);
  }
  return nav;
}

function makeStatePicker(
  locale: StudioLocale, editingIdle: boolean, project: ProjectTabAppearance,
  decoration: Partial<ThreadDecoration> | undefined, dark: boolean, enabled: boolean,
  select: (idle: boolean) => void,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "remu-state-picker";
  for (const idle of [false, true]) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.remuAppearanceFocus = idle ? "state-idle" : "state-selected";
    button.setAttribute("aria-pressed", String(idle === editingIdle));
    const sample = document.createElement("span");
    sample.className = "remu-thread-tab remu-tab-color-sample" + (idle ? "" : " is-active");
    applyConversationTabColors(sample, decoration, project, enabled, dark);
    sample.setAttribute("aria-hidden", "true");
    sample.textContent = "Aa";
    button.append(sample, tr(locale, idle ? "idleState" : "selectedState"));
    button.addEventListener("click", () => select(idle));
    row.append(button);
  }
  return row;
}

function idleFields(
  locale: StudioLocale, draft: IdleTabStyle, thread: boolean, inherit: boolean, dark: boolean,
  open: string | undefined, toggle: (name: string) => void, change: (inherit: boolean) => void,
): HTMLElement[] {
  const choices = document.createElement("div");
  choices.className = "remu-tab-color-options";
  for (const [mode, label] of [
    [undefined, "threadTabProjectDefault"], ["tint", "idleTint"], ["plain", "idlePlain"], ["custom", "threadTabColorCustom"],
  ] as const) {
    if (!mode && !thread) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "remu-tab-color-option";
    button.dataset.remuAppearanceFocus = "idle-" + (mode ?? "inherit");
    button.setAttribute("aria-pressed", String(mode === (inherit ? undefined : draft.mode)));
    button.textContent = tr(locale, label);
    button.addEventListener("click", () => {
      if (mode) draft.mode = mode;
      change(!mode);
    });
    choices.append(button);
  }
  const fields: HTMLElement[] = [choices];
  if (!inherit && draft.mode === "custom") {
    fields.push(...makeTabFields("idle", draft, dark, locale, open, toggle, () => change(false)));
  }
  return fields;
}

function makeIconModeOptions(
  locale: StudioLocale,
  style: CustomIconStyle,
  shape: "squircle" | "circle",
  isDark: boolean,
  onSelect: (mode: IconColorMode) => void,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "remu-appearance-icon-modes";
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", tr(locale, "colorModeTitle"));
  for (const mode of ICON_COLOR_MODES) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "remu-tab-color-option";
    button.dataset.remuAppearanceFocus = `icon-mode-${mode.id}`;
    button.setAttribute("aria-pressed", String(mode.id === style.colorMode));
    button.append(createIconTileElement({ ...style, colorMode: mode.id }, { size: 26, shape, isDark }), mode.name[locale]);
    button.addEventListener("click", () => onSelect(mode.id));
    row.append(button);
  }
  return row;
}

function changedTabLights(next: TabDisplaySettings, saved: TabDisplaySettings): TabDisplaySettings | undefined {
  return next.compactTabs !== saved.compactTabs || next.useTabLights !== saved.useTabLights ||
    next.tabLightMotion !== saved.tabLightMotion || next.tabRunningColor !== saved.tabRunningColor
    ? next : undefined;
}

function makeTabLightSettings(
  locale: StudioLocale,
  lights: TabDisplaySettings,
  openPalette: string | undefined,
  togglePalette: (name: string) => void,
  onChange: (lights: TabDisplaySettings) => void,
): HTMLElement {
  const settings = document.createElement("div");
  settings.className = "remu-appearance-light-settings";
  const addOptions = (label: string) => {
    const row = document.createElement("div");
    row.className = "remu-display-options";
    const group = document.createElement("div");
    group.className = "remu-appearance-switch";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", label);
    row.append(label, group);
    settings.append(row);
    return group;
  };
  for (const [key, label, normal, alternate] of [
    ["compactTabs", "appearanceTabLayout", "appearanceTabStandard", "appearanceTabCompact"],
    ["useTabLights", "appearanceStatusStyle", "appearanceStatusSymbols", "appearanceStatusLights"],
  ] as const) {
    const group = addOptions(tr(locale, label));
    for (const value of [false, true]) {
      const choice = document.createElement("button");
      choice.type = "button";
      choice.dataset.remuAppearanceFocus = `${key}-${value}`;
      choice.setAttribute("aria-pressed", String(lights[key] === value));
      choice.textContent = tr(locale, value ? alternate : normal);
      choice.addEventListener("click", () => onChange({ ...lights, [key]: value }));
      group.append(choice);
    }
  }
  const sample = document.createElement("div");
  sample.className = "remu-appearance-light-samples";
  const samples = [
    ["waiting", lights.useTabLights ? "appearanceLightWaiting" : "squadWaiting"],
    ["running", "appearanceLightRunning"],
    ["awaiting-subs", "appearanceLightChild"],
    ["done", "appearanceLightDone"],
  ] as const;
  for (const [state, caption] of samples) {
    if (lights.useTabLights && state === "awaiting-subs") continue;
    const item = document.createElement("span");
    item.append(tr(locale, caption), createTabStatus(state, lights));
    if (state === "done") item.title = tr(locale, "unreadFinishedLabel");
    sample.append(item);
  }
  settings.append(sample);
  const motionOptions = addOptions(tr(locale, "appearanceLightMotion"));
  for (const [motion, caption] of [
    ["soft", "appearanceLightSoft"], ["clear", "appearanceLightClear"], ["steady", "appearanceLightSteady"],
  ] as const) {
    const choice = document.createElement("button");
    choice.type = "button";
    choice.dataset.remuAppearanceFocus = `light-mode-${motion}`;
    choice.setAttribute("aria-pressed", String(lights.tabLightMotion === motion));
    choice.append(tr(locale, caption), createTabLight("running", { ...lights, tabLightMotion: motion }));
    choice.addEventListener("click", () => onChange({ ...lights, tabLightMotion: motion }));
    motionOptions.append(choice);
  }
  settings.append(makeColorField(
    "tab-running-color", tr(locale, "appearanceRunningColor"), lights.tabRunningColor,
    tr(locale, "appearanceDefaultBlue"), locale, openPalette, togglePalette,
    (color) => onChange({ ...lights, tabRunningColor: color ?? undefined }),
  ));
  return settings;
}

function makeAppearancePreview(options: {
  locale: StudioLocale;
  isDark: boolean;
  enabled: boolean;
  projectAppearance: ProjectTabAppearance;
  projectTitle: string;
  projectIcon?: CustomIconStyle;
  threadTitle?: string;
  onEditState?: (idle: boolean) => void;
  editingIdle?: boolean;
  icon?: CustomIconStyle;
  harness?: Parameters<typeof createHarnessIconElement>[0];
  decoration?: Partial<ThreadDecoration>;
  sidebar: HTMLElement;
  edit: {
    target: "project" | "thread";
    activeTab: AppearanceSection;
    onSelect: (section: AppearanceSection) => void;
  };
  tabLights: TabDisplaySettings;
}): HTMLElement {
  const { locale, isDark, enabled, projectAppearance, decoration, edit, tabLights } = options;
  const preview = document.createElement("div");
  preview.className = "remu-appearance-preview";

  const target = (section: AppearanceSection, label: string, extraClass: string, ...children: (Node | string)[]): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `remu-appearance-target ${extraClass}`;
    button.dataset.remuAppearanceFocus = `preview-${section}`;
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(section === edit.activeTab));
    button.append(...children);
    button.addEventListener("click", () => {
      if (section === "tab" && options.onEditState) options.onEditState(button.dataset.remuAppearanceFocus === "preview-idle");
      else edit.onSelect(section);
    });
    return button;
  };

  const tabPreview = document.createElement("div");
  tabPreview.className = "remu-appearance-preview-pane";
  const tabStack = document.createElement("div");
  tabStack.className = "remu-appearance-tab-stack";
  const iconSizes = tabIconSizes(tabLights.compactTabs);
  tabStack.classList.toggle("is-compact", tabLights.compactTabs);
  const projectRow = document.createElement("div");
  projectRow.className = "remu-proj-row";
  const project = document.createElement("div");
  project.classList.add("remu-proj-tab", "is-active");
  applyProjectTabColors(project, projectAppearance, enabled, isDark);
  const projectIcon = options.projectIcon
    ? createIconTileElement(options.projectIcon, { size: iconSizes.custom, shape: "squircle", isDark })
    : createUiIconSvg("folder", 13);
  const projectTitle = document.createElement("span");
  projectTitle.className = "remu-tab-label";
  projectTitle.textContent = options.projectTitle;
  if (edit.target === "project") {
    project.append(
      target("icon", tr(locale, "projectIconLabel"), "remu-preview-icon-target", projectIcon),
      target("tab", tr(locale, "projectTabLabel"), "remu-preview-tab-target remu-tab-label", projectTitle),
    );
    project.addEventListener("click", event => {
      if (!(event.target as Element).closest("button")) edit.onSelect("tab");
    });
  } else {
    project.append(projectIcon, projectTitle);
  }
  projectRow.append(project);

  tabStack.append(projectRow);
  const heading = document.createElement("div");
  heading.className = "remu-appearance-preview-heading";
  heading.append(makeSectionLabel(tr(locale, edit.target === "project" ? "projectTabLabel" : "appearanceProjectPreview")));
  if (decoration) {
    const threadRow = document.createElement("div");
    threadRow.className = "remu-thread-row";
    for (const active of [true, false]) {
      const thread = document.createElement("div");
      thread.className = `remu-thread-tab${active ? " is-active" : ""}`;
      applyConversationTabColors(thread, decoration, projectAppearance, enabled, isDark);
      const threadIcon = options.icon
        ? createIconTileElement(options.icon, { size: iconSizes.custom, shape: "circle", isDark })
        : createHarnessIconElement({ ...options.harness, size: iconSizes.agent, className: "remu-tab-harness-badge" });
      const title = document.createElement("span");
      title.className = "remu-tab-label";
      title.textContent = active ? options.threadTitle ?? "" : tr(locale, "appearanceIdlePreview");
      if (active && edit.target === "thread") {
        thread.append(
          target("icon", tr(locale, "appearanceEditIcon"), "remu-preview-icon-target", threadIcon),
          target("tab", tr(locale, "appearanceEditTabs"), "remu-preview-tab-target remu-tab-label", title),
        );
      } else {
        const idleTarget = target("tab", tr(locale, "idleState"), "remu-preview-tab-target", title);
        idleTarget.dataset.remuAppearanceFocus = "preview-idle";
        const idleIcon = target("icon", tr(locale, "appearanceEditIcon"), "remu-preview-icon-target", threadIcon);
        idleIcon.dataset.remuAppearanceFocus = "preview-idle-icon";
        thread.append(idleIcon, idleTarget);
      }
      if (enabled && decoration.sticker) {
        const sticker = document.createElement("span");
        sticker.className = "remu-tab-sticker";
        sticker.textContent = decoration.sticker;
        thread.append(sticker);
      }
      if (active) thread.append(target("light", tr(locale, "appearanceLightSection"),
        "remu-preview-light-target", createTabLight("running", tabLights)));
      const editButton = thread.querySelector(".remu-preview-tab-target");
      editButton?.setAttribute("aria-pressed", String(edit.activeTab === "tab" && active !== options.editingIdle));
      thread.addEventListener("click", event => {
        if (!(event.target as Element).closest("button")) options.onEditState?.(!active);
      });
      threadRow.append(thread);
    }
    tabStack.append(threadRow);

  }
  tabPreview.append(heading, tabStack);
  const sidebarPreview = document.createElement("div");
  sidebarPreview.className = "remu-appearance-preview-pane";
  const card = options.sidebar;
  const avatar = card.firstElementChild!;
  const cardIcon = target("icon", tr(locale, "appearanceEditIcon"), "remu-preview-icon-target", avatar);
  cardIcon.dataset.remuAppearanceFocus = "preview-card-icon";
  const cardBody = target("card", tr(locale, "appearanceEditCard"), "remu-preview-card-target", ...Array.from(card.children));
  card.replaceChildren(cardIcon, cardBody);
  card.addEventListener("click", event => {
    if (!(event.target as Element).closest("button")) edit.onSelect("card");
  });
  sidebarPreview.append(makeSectionLabel(tr(locale, "appearanceCardSection")), card);
  preview.dataset.section = edit.activeTab;
  preview.append(tabPreview, sidebarPreview);
  const caption = document.createElement("div");
  caption.className = "remu-edit-caption";
  const hint = edit.activeTab === "icon" ? "editIconHint" : edit.activeTab === "card" ? "editCardHint"
    : edit.activeTab === "light" ? (tabLights.compactTabs ? "toggleCompactTabsDesc" : "appearanceStandardHint")
    : edit.target === "project" ? "editProjectHint" : "editThreadHint";
  caption.textContent = tr(locale, hint);
  preview.append(caption);
  return preview;
}

function makeConversationColorOptions(
  locale: StudioLocale, selected: ThreadDecoration["tabColorMode"], project: ProjectTabAppearance,
  colors: Partial<ThreadDecoration> | undefined, enabled: boolean, dark: boolean,
  onSelect: (mode: ThreadDecoration["tabColorMode"]) => void, includeDefault: boolean,
): HTMLElement {
  const options = document.createElement("div");
  options.className = "remu-tab-color-options";
  options.setAttribute("role", "group");
  options.setAttribute("aria-label", tr(locale, includeDefault ? "threadTabColor" : "projectConversationDefault"));
  const modes = [
    [undefined, "threadTabProjectDefault"], ["project", "threadTabColorProject"],
    ["project-soft", "threadTabColorProjectSoft"], ["custom", "threadTabColorCustom"],
  ] as const;
  for (const [mode, label] of modes) {
    if (!mode && !includeDefault) continue;
    const choice = document.createElement("button");
    choice.type = "button";
    choice.className = "remu-tab-color-option";
    choice.dataset.remuAppearanceFocus = mode ?? "project-default";
    choice.setAttribute("aria-pressed", String(selected === mode));
    const sample = document.createElement("span");
    sample.className = "remu-tab-color-sample remu-thread-tab is-active";
    sample.setAttribute("aria-hidden", "true");
    applyConversationTabColors(sample, mode
      ? { ...(includeDefault ? colors : project.colors?.conversationColors), tabColorMode: mode }
      : undefined, project, enabled, dark);
    choice.append(sample, tr(locale, label));
    choice.addEventListener("click", () => onSelect(mode));
    options.append(choice);
  }
  return options;
}

function makeTabFields(
  target: "project" | "thread" | "project-default" | "idle", colors: TabColors, dark: boolean, locale: StudioLocale,
  open: string | undefined, toggle: (name: string) => void, render: () => void, fallback?: ColorTagId,
): HTMLElement[] {
  const scheme = dark ? "dark" : "light";
  const other = dark ? "light" : "dark";
  const pair = tabPair(colors, dark);
  const update = (key: keyof TabColorPair, value?: TabColor | "default"): void => {
    const previous = tabPair(colors, !dark);
    if (previous.tabAccentColor || previous.tabBackgroundColor) colors[other] = { ...previous };
    delete colors.tabAccentColor;
    delete colors.tabBackgroundColor;
    const next = { ...pair };
    if (!value) delete next[key];
    else if (key === "tabBackgroundColor") next[key] = value;
    else if (value !== "default") next[key] = value;
    if (next.tabAccentColor || next.tabBackgroundColor) colors[scheme] = next;
    else delete colors[scheme];
    render();
  };
  const fields = [makeSectionLabel(tr(locale, dark ? "darkTabColors" : "lightTabColors"))];
  for (const key of ["tabBackgroundColor", "tabAccentColor"] as const) {
    const fill = key === "tabBackgroundColor";
    const name = target + (fill ? "-fill" : "-accent");
    const selected = pair[key];
    const label = tr(locale, fill ? "appearanceTabFill" : "appearanceTabAccent");
    const field = makeColorField(name, label, selected,
      target === "idle" ? tr(locale, fill ? "idlePlain" : "idleNoLine") : tr(locale, fill ? (target !== "thread" ? "appearanceThemeColor" : "appearanceUseCardColor") : "appearanceAutoColor"),
      locale, open, toggle, value => update(key, value ?? undefined),
      target === "idle" ? undefined : target === "project" ? (fill ? undefined : fallback) : (fill ? fallback : pair.tabBackgroundColor === "default" ? undefined : pair.tabBackgroundColor ?? fallback),
      fill && target === "thread" ? () => update(key, "default") : undefined);
    if (open === name) {
      const custom = document.createElement("label");
      custom.className = "remu-custom-tab-color";
      const picker = document.createElement("input");
      picker.type = "color";
      picker.value = selected && selected !== "default" ? tabSwatch(selected) : "#808080";
      picker.addEventListener("change", () => update(key, picker.value as TabColor));
      custom.append(tr(locale, "customTabColor"), picker);
      field.append(custom);
    }
    fields.push(field);
  }
  return fields;
}

function tabSwatch(color: TabColor): string {
  return color.startsWith("#") ? color : getColorMeta(color as ColorTagId).swatch;
}

function makeColorField(
  name: string,
  label: string,
  selected: TabColor | "default" | undefined,
  automaticLabel: string | undefined,
  locale: StudioLocale,
  openPalette: string | undefined,
  onToggle: (name: string) => void,
  onPick: (value: ColorTagId | null) => void,
  fallback?: TabColor,
  onTheme?: () => void,
): HTMLElement {
  const field = document.createElement("div");
  field.className = "remu-appearance-field";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "remu-appearance-field-trigger";
  button.dataset.remuAppearanceFocus = name;
  button.setAttribute("aria-expanded", String(openPalette === name));
  const color = selected === "default" ? undefined : selected ?? fallback;
  const colorMeta = color && !color.startsWith("#") ? getColorMeta(color as ColorTagId) : undefined;
  const swatch = document.createElement("span");
  swatch.className = "remu-appearance-field-swatch";
  if (color) swatch.style.background = tabSwatch(color);
  swatch.setAttribute("aria-hidden", "true");
  const value = document.createElement("span");
  value.className = "remu-appearance-field-value";
  value.textContent = selected === "default" ? tr(locale, "appearanceThemeColor")
    : selected ? colorMeta?.name[locale] ?? selected
    : [automaticLabel, colorMeta?.name[locale] ?? color].filter(Boolean).join(" · ");
  button.append(label, swatch, value, createUiIconSvg("chevronDown", 12));
  button.addEventListener("click", () => onToggle(name));
  field.append(button);
  if (openPalette === name) {
    const choices = document.createElement("div");
    choices.className = "remu-appearance-field-choices";
    for (const [caption, active, pick] of [
      [automaticLabel, selected === undefined, () => onPick(null)],
      [onTheme ? tr(locale, "appearanceThemeColor") : undefined, selected === "default", onTheme],
    ] as const) {
      if (!caption || !pick) continue;
      const option = document.createElement("button");
      option.type = "button";
      option.className = `remu-mini-chip${active ? " is-active" : ""}`;
      option.textContent = caption;
      option.dataset.remuAppearanceFocus = `${name}-${caption}`;
      option.setAttribute("aria-pressed", String(active));
      option.addEventListener("click", pick);
      choices.append(option);
    }
    if (choices.childElementCount) field.append(choices);
    field.append(makeColorSwatchGrid(COLOR_TAGS.find(tag => tag.id === selected)?.id ?? null, locale, onPick, name));
  }
  return field;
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
  focusGroup?: string,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "remu-swatch-grid";
  for (const tag of COLOR_TAGS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `remu-swatch-btn ${selected === tag.id ? "is-active" : ""}`;
    btn.title = tag.name[locale];
    btn.setAttribute("aria-pressed", String(selected === tag.id));
    if (focusGroup) btn.dataset.remuAppearanceFocus = `${focusGroup}-${tag.id}`;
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

interface GalleryOptions {
  suggest: HTMLButtonElement;
  selected?: TaskIconPresetId;
  color: ColorTagId;
  secondary: ColorTagId;
  mode: IconColorMode;
  shape: "circle" | "squircle";
  isDark: boolean;
  pick: (preset: TaskIconPresetId, mode: IconColorMode) => void;
}

function createIconGallery(locale: StudioLocale) {
  let category: TaskIconCategoryId | null = null;
  let searchText = "";
  let scrollTop = 0;
  let pack: "line" | "original" = "line";
  return (options: GalleryOptions): HTMLElement => {
    const gallery = document.createElement("div");
    gallery.className = "remu-gallery";
    const toolbar = document.createElement("div");
    toolbar.className = "remu-gallery-toolbar";
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = tr(locale, "iconSearch");
    search.setAttribute("aria-label", search.placeholder);
    search.value = searchText;
    const categories = document.createElement("select");
    categories.setAttribute("aria-label", tr(locale, "allCategories"));
    categories.add(new Option(tr(locale, "allCategories"), ""));
    for (const item of ICON_CATEGORIES) categories.add(new Option(item.name[locale], item.id));
    categories.value = category ?? "";
    const grid = document.createElement("div");
    grid.className = "remu-icon-grid";
    const filters = document.createElement("div");
    filters.className = "remu-gallery-filters";
    const refresh = (): void => {
      for (const button of filters.querySelectorAll("button")) {
        button.setAttribute("aria-pressed", String(button.dataset.pack === pack));
      }
      grid.replaceChildren();
      const query = searchText.trim().toLowerCase();
      for (const preset of TASK_ICONS) {
        const line = preset.id.startsWith("line-");
        if (category && category !== preset.category) continue;
        if ((pack === "line") !== line) continue;
        if (query && ![preset.id, preset.name.en, preset.name["zh-CN"]].some(text => text.toLowerCase().includes(query))) continue;
        const chosen = options.selected === preset.id;
        const mode = line && !options.selected?.startsWith("line-") ? "monochrome" : options.mode;
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "remu-icon-cell" + (chosen ? " is-active" : "");
        cell.dataset.remuAppearanceFocus = "glyph-" + preset.id;
        cell.setAttribute("aria-pressed", String(chosen));
        cell.title = preset.name[locale];
        const label = document.createElement("span");
        label.textContent = preset.name[locale];
        cell.append(createIconTileElement({
          preset: preset.id, color: options.color, colorMode: mode, secondaryColor: options.secondary,
        }, { size: 28, shape: options.shape, isDark: options.isDark }), label);
        cell.addEventListener("click", () => {
          scrollTop = grid.scrollTop;
          options.pick(preset.id, mode);
        });
        grid.append(cell);
      }
      if (!grid.childElementCount) grid.append(makeSectionLabel(tr(locale, "noIcons")));
      grid.scrollTop = scrollTop;
    };
    const filter = (): void => {
      scrollTop = 0;
      refresh();
    };
    for (const key of ["line", "original"] as const) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.pack = key;
      button.textContent = tr(locale, key === "line" ? "linePack" : "originalPack");
      button.addEventListener("click", () => { pack = key; filter(); });
      filters.append(button);
    }
    search.addEventListener("input", () => { searchText = search.value; filter(); });
    categories.addEventListener("change", () => {
      category = ICON_CATEGORIES.find(cat => cat.id === categories.value)?.id ?? null;
      filter();
    });
    grid.addEventListener("scroll", () => { if (grid.isConnected) scrollTop = grid.scrollTop; });
    toolbar.append(filters, search, categories, options.suggest);
    gallery.append(toolbar, grid);
    refresh();
    const offset = scrollTop;
    queueMicrotask(() => { if (grid.isConnected) grid.scrollTop = offset; });
    return gallery;
  };
}
