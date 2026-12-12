/**
 * Cross-platform reMU Studio management page (`page/index.mjs`).
 * Runs identically in CodexHost Web and Codex Desktop Settings using standard `--cx-page-*` CSS variables.
 * Includes full theme & animation galleries, module toggles, Connected Host Tag editor (1:1 iPad parity),
 * and iCodexHost-compatible JSON Export / Import.
 */
import {
  createIconTileElement,
  setActiveIconPackStyle,
  type IconPackStyle,
  type TaskIconPresetId,
} from "../shared/icons.js";
import { createUiIconSvg } from "../shared/ui-icons.js";
import { buildWorkingRingElement } from "../shared/working-rings.js";
import {
  HOST_TAG_ICONS,
  createHostIconSvg,
  defaultHostIconForKey,
  type HostTagIconId,
  type HostTagStyle,
} from "../shared/host-tags.js";
import { detectLocale, tr, type StudioLocale } from "../shared/i18n.js";
import { COLOR_TAGS, THEMES, WORKING_ANIMATIONS, getColorMeta, type ColorTagId } from "../shared/palette.js";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  serializeSettings,
  type RemuStudioSettings,
} from "../shared/settings.js";
import { loadDiscoveredHosts } from "../web/server-scroll.js";
import type {
  BrowserMcpConfigSnippets,
  BrowserStatusSnapshot,
} from "../shared/browser-types.js";

interface HostExtensionPageApi {
  readonly id: string;
  readonly hostTarget: "desktop" | "web";
  readonly locale: string;
  onLocaleChange(cb: (locale: string) => void): () => void;
  readonly colorScheme: "light" | "dark";
  onColorSchemeChange(cb: (scheme: "light" | "dark") => void): () => void;
  readonly signal: AbortSignal;
  backend?: {
    invoke(method: string, params?: unknown): Promise<unknown>;
  };
  storage: {
    get(): Promise<Record<string, unknown>>;
    set(values: Record<string, unknown>): Promise<Record<string, unknown>>;
    onChange(cb: (values: Record<string, unknown>) => void): () => void;
  };
}

export async function mount(root: HTMLElement, api: HostExtensionPageApi): Promise<() => void> {
  let settings: RemuStudioSettings = normalizeSettings(await api.storage.get().catch(() => ({})));
  let locale: StudioLocale = detectLocale(api.locale);
  let isDark = api.colorScheme === "dark";
  let statusMessage = "";
  let statusTimer: number | null = null;
  let editingHostKey: string | null = null;
  let browserStatus: BrowserStatusSnapshot | null = null;
  let browserMcp: BrowserMcpConfigSnippets | null = null;

  const refreshBrowserInfo = async (): Promise<void> => {
    if (!api.backend) return;
    try {
      const [st, mcp] = await Promise.all([
        api.backend.invoke("browser.status").catch(() => null),
        api.backend.invoke("browser.mcpConfigs").catch(() => null),
      ]);
      if (st) browserStatus = st as BrowserStatusSnapshot;
      if (mcp) browserMcp = mcp as BrowserMcpConfigSnippets;
      render();
    } catch {
      // Ignore if backend is starting up.
    }
  };

  const flashStatus = (msg: string): void => {
    statusMessage = msg;
    if (statusTimer !== null) window.clearTimeout(statusTimer);
    render();
    statusTimer = window.setTimeout(() => {
      statusMessage = "";
      statusTimer = null;
      render();
    }, 2200);
  };

  const update = (mutator: (cur: RemuStudioSettings) => RemuStudioSettings): void => {
    settings = mutator(settings);
    render();
    void api.storage
      .set(serializeSettings(settings))
      .then(() => flashStatus(tr(locale, "savedToast")))
      .catch((err) => flashStatus(String(err)));
  };

  const render = (): void => {
    setActiveIconPackStyle(settings.iconPackStyle);
    root.replaceChildren();

    const shell = document.createElement("div");
    shell.className = "rmp-shell";

    // Header with Back button
    const head = document.createElement("header");
    head.className = "rmp-header";
    const headLeft = document.createElement("div");
    headLeft.className = "rmp-header-left";

    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "rmp-back-btn";
    backBtn.title = tr(locale, "backToChatTitle");
    backBtn.setAttribute("aria-label", tr(locale, "backToChat"));
    backBtn.append(createUiIconSvg("arrowLeft", 15));
    const backLbl = document.createElement("span");
    backLbl.textContent = tr(locale, "backToChat");
    backBtn.append(backLbl);
    backBtn.addEventListener("click", () => {
      const evt = new CustomEvent("remu-studio:exit-page", {
        cancelable: true,
        detail: { hostTarget: api.hostTarget },
      });
      window.dispatchEvent(evt);
      if (!evt.defaultPrevented) {
        const sidebarRow = document.querySelector<HTMLElement>(
          '[data-cx-region="sidebar"] [data-row-key^="session:"][aria-selected="true"], ' +
            '[data-cx-region="sidebar"] [data-row-key^="session:"], ' +
            '[data-cx-region="sidebar"] [data-row-key^="recent:"]',
        );
        if (sidebarRow) {
          sidebarRow.click();
        } else if (window.history.length > 1) {
          window.history.back();
        }
      }
    });

    const headText = document.createElement("div");
    headText.className = "rmp-header-text";
    const h1 = document.createElement("h1");
    h1.textContent = tr(locale, "studioTitle");
    const sub = document.createElement("p");
    sub.textContent = tr(locale, "studioSubtitle");
    headText.append(h1, sub);
    // Avoid duplicating the Back button when the universal web PanelBackBar is already active above this page.
    if (!document.documentElement.hasAttribute("data-cx-ext-remu-studio-panel-back-bar")) {
      headLeft.append(backBtn);
    }
    headLeft.append(headText);

    const headRight = document.createElement("div");
    headRight.className = "rmp-header-actions";
    if (statusMessage) {
      const toast = document.createElement("span");
      toast.className = "rmp-toast";
      toast.textContent = statusMessage;
      headRight.append(toast);
    }
    const exportBtn = document.createElement("button");
    exportBtn.type = "button";
    exportBtn.className = "rmp-btn";
    exportBtn.textContent = tr(locale, "exportConfig");
    exportBtn.addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(serializeSettings(settings), null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "remu-studio-config.json";
      a.click();
      URL.revokeObjectURL(url);
    });

    const importBtn = document.createElement("button");
    importBtn.type = "button";
    importBtn.className = "rmp-btn";
    importBtn.textContent = tr(locale, "importConfig");
    importBtn.addEventListener("click", () => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "application/json,.json";
      input.addEventListener("change", async () => {
        const file = input.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          update(() => normalizeSettings(parsed));
        } catch (err) {
          flashStatus(String(err));
        }
      });
      input.click();
    });

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "rmp-btn rmp-btn-danger";
    resetBtn.textContent = tr(locale, "resetAll");
    resetBtn.addEventListener("click", () => {
      editingHostKey = null;
      update(() => ({ ...DEFAULT_SETTINGS }));
    });

    headRight.append(exportBtn, importBtn, resetBtn);
    head.append(headLeft, headRight);
    shell.append(head);

    // 1. Visual Theme Gallery
    const themeSec = makeSection(tr(locale, "themeLabel"));
    const themeGrid = document.createElement("div");
    themeGrid.className = "rmp-theme-grid";
    for (const theme of THEMES) {
      const pal = isDark ? theme.previewDark : theme.previewLight;
      const active = settings.theme === theme.id;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `rmp-theme-card ${active ? "is-active" : ""}`;
      card.dataset.themeId = theme.id;
      card.innerHTML =
        `<div class="rmp-theme-mockup" style="background:${pal.bg};border-color:${pal.border}">` +
        `<div class="rmp-mock-sidebar" style="background:${pal.sidebar};border-color:${pal.border}">` +
        `<span class="rmp-mock-bar" style="background:${pal.accent}"></span>` +
        `<span class="rmp-mock-line" style="background:${pal.ink}"></span>` +
        `<span class="rmp-mock-line short" style="background:${pal.ink}"></span>` +
        `</div>` +
        `<div class="rmp-mock-main">` +
        `<div class="rmp-mock-tabs" style="border-color:${pal.border}"><span style="background:${pal.accent}"></span><span style="background:${pal.border}"></span></div>` +
        `<div class="rmp-mock-card" style="background:${pal.card};border-color:${pal.border}">` +
        `<span class="rmp-mock-pill" style="background:${pal.accent}"></span>` +
        `<span class="rmp-mock-line" style="background:${pal.ink}"></span>` +
        `</div>` +
        `</div></div>` +
        `<div class="rmp-theme-meta"><div class="rmp-theme-title-row"><strong></strong></div><span></span></div>`;
      const strong = card.querySelector("strong");
      const titleRow = card.querySelector(".rmp-theme-title-row");
      const span = card.querySelector(".rmp-theme-meta > span");
      if (strong) strong.textContent = theme.name[locale];
      if (theme.darkCraft && titleRow) {
        const pill = document.createElement("em");
        pill.className = "rmp-theme-pill";
        pill.textContent = tr(locale, "themeDarkBadge");
        titleRow.append(pill);
      }
      if (span) span.textContent = theme.subtitle[locale];
      card.addEventListener("click", () => update((cur) => ({ ...cur, theme: theme.id })));
      themeGrid.append(card);
    }
    themeSec.append(themeGrid);
    shell.append(themeSec);

    // 1b. Icon Pack Visual Style (Nano Banana 3D Models vs Classic Vector)
    const iconPackSec = makeSection(tr(locale, "iconPackLabel"));
    const iconPackGrid = document.createElement("div");
    iconPackGrid.className = "rmp-iconpack-grid";
    const samplePresets: ReadonlyArray<{ preset: TaskIconPresetId; color: ColorTagId }> = [
      { preset: "terminal", color: "sage" },
      { preset: "aiBrain", color: "lavender" },
      { preset: "rocket", color: "coral" },
      { preset: "palette", color: "blossom" },
      { preset: "council", color: "indigo" },
      { preset: "compass", color: "sky" },
    ];
    const packOptions: ReadonlyArray<{
      id: IconPackStyle;
      title: string;
      desc: string;
    }> = [
      {
        id: "studio3d",
        title: tr(locale, "iconPackStudio3d"),
        desc: tr(locale, "iconPackStudio3dDesc"),
      },
      {
        id: "vector",
        title: tr(locale, "iconPackVector"),
        desc: tr(locale, "iconPackVectorDesc"),
      },
    ];
    for (const opt of packOptions) {
      const active = settings.iconPackStyle === opt.id;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `rmp-iconpack-card ${active ? "is-active" : ""}`;
      card.dataset.iconPack = opt.id;

      const strip = document.createElement("div");
      strip.className = "rmp-iconpack-strip";
      for (const s of samplePresets) {
        strip.append(
          createIconTileElement(
            { preset: s.preset, color: s.color, colorMode: "duotone" },
            { size: 32, shape: "squircle", isDark, iconPackStyle: opt.id },
          ),
        );
      }

      const meta = document.createElement("div");
      meta.className = "rmp-iconpack-meta";
      const title = document.createElement("strong");
      title.textContent = opt.title;
      const desc = document.createElement("span");
      desc.textContent = opt.desc;
      meta.append(title, desc);

      card.append(strip, meta);
      card.addEventListener("click", () =>
        update((cur) => ({ ...cur, iconPackStyle: opt.id })),
      );
      iconPackGrid.append(card);
    }
    iconPackSec.append(iconPackGrid);
    shell.append(iconPackSec);

    // 2. Working Avatar Animation Gallery (true circular avatars + real circular SVG rings)
    const activeThemeMeta = THEMES.find((t) => t.id === settings.theme) ?? THEMES[0];
    const animAccentHex = (isDark ? activeThemeMeta.previewDark : activeThemeMeta.previewLight).accent;
    const animSec = makeSection(tr(locale, "animationLabel"));
    const animGrid = document.createElement("div");
    animGrid.className = "rmp-anim-grid";
    for (const anim of WORKING_ANIMATIONS) {
      const active = settings.workingAnimation === anim.id;
      const card = document.createElement("button");
      card.type = "button";
      card.className = `rmp-anim-card ${active ? "is-active" : ""}`;
      card.dataset.animId = anim.id;
      const stage = document.createElement("span");
      stage.className = "rmp-anim-stage";
      const avatar = document.createElement("span");
      avatar.className = "rmp-anim-avatar";
      avatar.style.background = animAccentHex;
      avatar.textContent = "AI";
      const ringHost = document.createElement("span");
      ringHost.className = "rmp-anim-ring-mount";
      ringHost.append(buildWorkingRingElement(anim.id, animAccentHex, { sizePx: 38, innerSizePx: 30 }));
      stage.append(avatar, ringHost);
      const meta = document.createElement("div");
      const title = document.createElement("div");
      title.className = "rmp-anim-title";
      title.textContent = anim.name[locale];
      const desc = document.createElement("div");
      desc.className = "rmp-anim-sub";
      desc.textContent = anim.subtitle[locale];
      meta.append(title, desc);
      card.append(stage, meta);
      card.addEventListener("click", () =>
        update((cur) => ({ ...cur, workingAnimation: anim.id })),
      );
      animGrid.append(card);
    }
    animSec.append(animGrid);
    shell.append(animSec);

    // 3. Connected Hosts Customization (iPad iCodexHost parity)
    const hostSec = makeSection(tr(locale, "customizedHosts"));
    const discovered = loadDiscoveredHosts();
    const hostMap = new Map<string, string>();
    hostMap.set("local", locale === "zh-CN" ? "本机" : "Local");
    for (const h of discovered) hostMap.set(h.key, h.defaultName);
    for (const k of Object.keys(settings.hostTagStyles)) {
      if (!hostMap.has(k)) hostMap.set(k, k);
    }
    for (const k of settings.hiddenHosts) {
      if (!hostMap.has(k)) hostMap.set(k, k);
    }

    const hiddenSet = new Set(settings.hiddenHosts);
    const hostList = document.createElement("div");
    hostList.className = "rmp-inv-list";
    for (const [hostKey, defaultName] of hostMap) {
      const st = settings.hostTagStyles[hostKey];
      const isHidden = hiddenSet.has(hostKey);
      const iconId: HostTagIconId = st?.iconName ?? defaultHostIconForKey(hostKey);
      const colorMeta = st?.color ? getColorMeta(st.color) : undefined;

      const wrap = document.createElement("div");
      wrap.className = `rmp-host-card${isHidden ? " is-hidden" : ""}`;

      const row = document.createElement("div");
      row.className = "rmp-inv-row";

      const badge = document.createElement("span");
      badge.className = "rmp-host-badge";
      if (colorMeta) {
        badge.style.background = isDark ? colorMeta.darkTint : colorMeta.lightTint;
        badge.style.color = colorMeta.swatch;
        badge.style.borderColor = colorMeta.swatch;
      }
      badge.append(createHostIconSvg(iconId, 15));

      const info = document.createElement("div");
      info.className = "rmp-inv-info";
      const k = document.createElement("div");
      k.className = "rmp-inv-key";
      k.textContent = st?.customName ? `${st.customName} (${defaultName})` : defaultName;
      if (isHidden) {
        const pill = document.createElement("span");
        pill.className = "rmp-host-hidden-pill";
        pill.textContent = tr(locale, "hostTabHiddenBadge");
        k.append(pill);
      }
      info.append(k);

      const visBtn = document.createElement("button");
      visBtn.type = "button";
      visBtn.className = "rmp-btn";
      visBtn.textContent = tr(locale, isHidden ? "hostTabShowAction" : "hostTabHideAction");
      visBtn.addEventListener("click", () => {
        update((cur) => {
          const nextHidden = cur.hiddenHosts.includes(hostKey)
            ? cur.hiddenHosts.filter((x) => x !== hostKey)
            : [...cur.hiddenHosts, hostKey];
          return { ...cur, hiddenHosts: nextHidden };
        });
      });

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "rmp-btn";
      editBtn.textContent = editingHostKey === hostKey ? tr(locale, "cancel") : tr(locale, "editItem");
      editBtn.addEventListener("click", () => {
        editingHostKey = editingHostKey === hostKey ? null : hostKey;
        render();
      });

      row.append(badge, info, visBtn, editBtn);
      if (st) {
        const clr = document.createElement("button");
        clr.type = "button";
        clr.className = "rmp-btn";
        clr.textContent = tr(locale, "clearItem");
        clr.addEventListener("click", () => {
          update((cur) => {
            const hostTagStyles = { ...cur.hostTagStyles };
            delete hostTagStyles[hostKey];
            return { ...cur, hostTagStyles };
          });
        });
        row.append(clr);
      }
      wrap.append(row);

      if (editingHostKey === hostKey) {
        wrap.append(renderInlineHostEditor(hostKey, defaultName, st, locale, isDark, (next) => {
          editingHostKey = null;
          update((cur) => {
            const hostTagStyles = { ...cur.hostTagStyles };
            if (next) hostTagStyles[hostKey] = next;
            else delete hostTagStyles[hostKey];
            return { ...cur, hostTagStyles };
          });
        }));
      }

      hostList.append(wrap);
    }
    hostSec.append(hostList);
    shell.append(hostSec);

    // 4. Workspace Module Toggles
    const toggleSec = makeSection(tr(locale, "featureToggles"));
    const toggleList = document.createElement("div");
    toggleList.className = "rmp-toggle-list";
    const toggles: ReadonlyArray<{
      key:
        | "autoSuggestProjectIcons"
        | "enableServerScroll"
        | "enableSubthreadFolding"
        | "openSubthreadsInFloatingWindow"
        | "enableSquadBar"
        | "enableTwoLevelTabs"
        | "compactTabs"
        | "useTabLights"
        | "showStickersOnTabs"
        | "compactSidebarCards"
        | "enableEmbedPdf"
        | "enableTextEditor"
        | "enableWorkspaceIde"
        | "enableAgentBrowser"
        | "dockQuotaOrbInFooter"
        | "enableUnreadGlow"
        | "collapseNewSessionRow"
        | "enterInsertsNewline";
      label: string;
      desc?: string;
    }> = [
      { key: "enableAgentBrowser", label: tr(locale, "toggleAgentBrowser"), desc: tr(locale, "toggleAgentBrowserDesc") },
      { key: "enableWorkspaceIde", label: tr(locale, "toggleWorkspaceIde"), desc: tr(locale, "toggleWorkspaceIdeDesc") },
      { key: "enterInsertsNewline", label: tr(locale, "toggleEnterNewline"), desc: tr(locale, "toggleEnterNewlineDesc") },
      { key: "autoSuggestProjectIcons", label: tr(locale, "toggleAutoIcons"), desc: tr(locale, "toggleAutoIconsDesc") },
      { key: "enableUnreadGlow", label: tr(locale, "toggleUnreadGlow"), desc: tr(locale, "toggleUnreadGlowDesc") },
      { key: "collapseNewSessionRow", label: tr(locale, "toggleCollapseNewSession"), desc: tr(locale, "toggleCollapseNewSessionDesc") },
      { key: "enableServerScroll", label: tr(locale, "toggleServerScroll"), desc: tr(locale, "toggleServerScrollDesc") },
      { key: "enableSubthreadFolding", label: tr(locale, "toggleSubthreadFold"), desc: tr(locale, "toggleSubthreadFoldDesc") },
      { key: "openSubthreadsInFloatingWindow", label: tr(locale, "toggleFloatingSubthreads"), desc: tr(locale, "toggleFloatingSubthreadsDesc") },
      { key: "enableSquadBar", label: tr(locale, "toggleSquadBar"), desc: tr(locale, "toggleSquadBarDesc") },
      { key: "enableTwoLevelTabs", label: tr(locale, "toggleTwoLevelTabs"), desc: tr(locale, "toggleTwoLevelTabsDesc") },
      { key: "compactTabs", label: tr(locale, "toggleCompactTabs"), desc: tr(locale, "toggleCompactTabsDesc") },
      { key: "useTabLights", label: tr(locale, "toggleTabLights"), desc: tr(locale, "toggleTabLightsDesc") },
      { key: "enableEmbedPdf", label: tr(locale, "toggleEmbedPdf"), desc: tr(locale, "toggleEmbedPdfDesc") },
      { key: "enableTextEditor", label: tr(locale, "toggleTextEditor"), desc: tr(locale, "toggleTextEditorDesc") },
      { key: "dockQuotaOrbInFooter", label: tr(locale, "toggleDockQuotaOrb"), desc: tr(locale, "toggleDockQuotaOrbDesc") },
      { key: "showStickersOnTabs", label: tr(locale, "toggleStickersOnTabs") },
      { key: "compactSidebarCards", label: tr(locale, "toggleCompactCards") },
    ];

    for (const item of toggles) {
      const row = document.createElement("label");
      row.className = "rmp-toggle-row";
      const info = document.createElement("div");
      const lbl = document.createElement("div");
      lbl.className = "rmp-toggle-label";
      lbl.textContent = item.label;
      info.append(lbl);
      if (item.desc) {
        const d = document.createElement("div");
        d.className = "rmp-toggle-desc";
        d.textContent = item.desc;
        info.append(d);
      }
      const input = document.createElement("input");
      input.type = "checkbox";
      input.className = "rmp-switch";
      input.checked = settings[item.key];
      input.addEventListener("change", () => {
        update((cur) => ({ ...cur, [item.key]: input.checked }));
      });
      row.append(info, input);
      toggleList.append(row);
    }
    toggleSec.append(toggleList);
    shell.append(toggleSec);

    // 4b. Agent Interactive Browser Control & MCP / CDP Bridge
    const browserSec = makeSection(tr(locale, "browserCardSectionTitle"));
    const browserCard = document.createElement("div");
    browserCard.className = "rmp-browser-card";

    const bDesc = document.createElement("p");
    bDesc.className = "rmp-browser-desc";
    bDesc.textContent = tr(locale, "browserCardDesc");

    const bStatusBar = document.createElement("div");
    bStatusBar.className = "rmp-browser-status-bar";
    const statusPill = document.createElement("span");
    statusPill.className = `rmp-browser-pill${browserStatus?.running ? " is-live" : ""}`;
    statusPill.textContent = browserStatus?.running
      ? `${tr(locale, "browserMcpStatusRunning")} · Profile: ${browserStatus.activeProfile} · CDP :${browserStatus.cdpPort}`
      : tr(locale, "browserMcpStatusStandby");

    const launchBtn = document.createElement("button");
    launchBtn.type = "button";
    launchBtn.className = "rmp-btn rmp-btn-primary";
    launchBtn.textContent = browserStatus?.running
      ? tr(locale, "browserPopoutChrome")
      : tr(locale, "browserStartBtn");
    launchBtn.addEventListener("click", () => {
      if (!api.backend) return;
      const method = browserStatus?.running ? "browser.popoutChrome" : "browser.ensure";
      void api.backend.invoke(method).then(() => {
        void refreshBrowserInfo();
        flashStatus(tr(locale, "savedToast"));
      });
    });

    const restartBtn = document.createElement("button");
    restartBtn.type = "button";
    restartBtn.className = "rmp-btn";
    restartBtn.textContent = tr(locale, "browserRestartBtn");
    restartBtn.addEventListener("click", () => {
      if (!api.backend) return;
      void api.backend.invoke("browser.restart").then(() => refreshBrowserInfo());
    });
    bStatusBar.append(statusPill, launchBtn, restartBtn);

    // Settings form (Download Dir, Confirm Downloads, CDP Port, Executable Path)
    const bForm = document.createElement("div");
    bForm.className = "rmp-browser-form";

    const dlDirInput = document.createElement("input");
    dlDirInput.type = "text";
    dlDirInput.className = "rmp-text-input";
    dlDirInput.value = settings.browserDownloadDir || browserStatus?.downloadDir || "";
    dlDirInput.placeholder = tr(locale, "browserDownloadDirPlaceholder");

    const portInput = document.createElement("input");
    portInput.type = "number";
    portInput.className = "rmp-text-input";
    portInput.value = String(settings.browserCdpPort);
    portInput.min = "1024";
    portInput.max = "65530";

    const execInput = document.createElement("input");
    execInput.type = "text";
    execInput.className = "rmp-text-input";
    execInput.value = settings.browserExecutablePath;
    execInput.placeholder = browserStatus?.executablePath || "/Applications/Google Chrome.app/...";

    const confirmLabel = document.createElement("label");
    confirmLabel.className = "rmp-browser-check";
    const confirmCb = document.createElement("input");
    confirmCb.type = "checkbox";
    confirmCb.checked = settings.browserConfirmDownloads;
    confirmCb.addEventListener("change", () => {
      const checked = confirmCb.checked;
      update((cur) => ({ ...cur, browserConfirmDownloads: checked }));
      void api.backend?.invoke("browser.updateConfig", { confirmDownloads: checked });
    });
    const confirmTxt = document.createElement("span");
    confirmTxt.textContent = tr(locale, "browserDownloadConfirmToggle");
    confirmLabel.append(confirmCb, confirmTxt);

    const saveCfgBtn = document.createElement("button");
    saveCfgBtn.type = "button";
    saveCfgBtn.className = "rmp-btn rmp-btn-primary";
    saveCfgBtn.textContent = tr(locale, "save");
    saveCfgBtn.addEventListener("click", () => {
      const nextDir = dlDirInput.value.trim();
      const nextPort = Number(portInput.value) || 9333;
      const nextExec = execInput.value.trim();
      update((cur) => ({
        ...cur,
        browserDownloadDir: nextDir,
        browserCdpPort: nextPort,
        browserExecutablePath: nextExec,
      }));
      void api.backend
        ?.invoke("browser.updateConfig", {
          downloadDir: nextDir,
          cdpPort: nextPort,
          executablePath: nextExec,
        })
        .then(() => refreshBrowserInfo());
    });

    const addField = (label: string, control: HTMLElement): void => {
      const wrap = document.createElement("div");
      wrap.className = "rmp-browser-field";
      const lbl = document.createElement("label");
      lbl.textContent = label;
      wrap.append(lbl, control);
      bForm.append(wrap);
    };
    addField(tr(locale, "browserDownloadDirLabel"), dlDirInput);
    addField(tr(locale, "browserCdpPortLabel"), portInput);
    addField(tr(locale, "browserExecPathLabel"), execInput);
    const formFooter = document.createElement("div");
    formFooter.className = "rmp-browser-form-footer";
    formFooter.append(confirmLabel, saveCfgBtn);
    bForm.append(formFooter);

    // 1-Click MCP Install buttons
    const mcpBar = document.createElement("div");
    mcpBar.className = "rmp-browser-mcp-bar";
    const mcpTitle = document.createElement("div");
    mcpTitle.className = "rmp-browser-subhead";
    mcpTitle.textContent = tr(locale, "browserMcpOneClickTitle");
    const mcpBtns = document.createElement("div");
    mcpBtns.className = "rmp-browser-btn-row";
    for (const h of [
      { id: "codex" as const, label: tr(locale, "browserMcpInstallCodex") },
      { id: "claude" as const, label: tr(locale, "browserMcpInstallClaude") },
      { id: "copilot" as const, label: tr(locale, "browserMcpInstallCopilot") },
    ]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rmp-btn";
      btn.textContent = h.label;
      btn.addEventListener("click", () => {
        void api.backend
          ?.invoke("browser.installMcp", { target: h.id })
          .then((res) => {
            const obj = res as { filePath?: string; configPath?: string } | null;
            const p = obj?.filePath || obj?.configPath;
            if (p) flashStatus(tr(locale, "browserMcpInstalledToast", { path: p }));
          })
          .catch((err) => flashStatus(String(err)));
      });
      mcpBtns.append(btn);
    }
    mcpBar.append(mcpTitle, mcpBtns);

    // Copyable Endpoints table
    const epList = document.createElement("div");
    epList.className = "rmp-browser-ep-list";
    const endpoints: ReadonlyArray<{ label: string; value: string }> = [
      {
        label: "CDP Endpoint",
        value: browserMcp?.cdpUrl ?? browserStatus?.cdpUrl ?? `http://127.0.0.1:${settings.browserCdpPort}`,
      },
      {
        label: "MCP HTTP (Streamable)",
        value: browserMcp?.mcpHttpUrl ?? browserStatus?.mcpUrl ?? "http://127.0.0.1:9334/mcp",
      },
      {
        label: "Agent CLI",
        value: browserMcp?.cliScript ? `node "${browserMcp.cliScript}" snapshot` : "",
      },
      {
        label: "@playwright/mcp",
        value: browserMcp?.playwrightMcpJson ?? "",
      },
      {
        label: "chrome-devtools-mcp",
        value: browserMcp?.chromeDevtoolsMcpJson ?? "",
      },
    ].filter((e) => Boolean(e.value));

    for (const ep of endpoints) {
      const row = document.createElement("div");
      row.className = "rmp-browser-ep-row";
      const lbl = document.createElement("span");
      lbl.textContent = ep.label;
      const code = document.createElement("code");
      code.textContent = ep.value;
      const copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "rmp-btn";
      copyBtn.textContent = tr(locale, "browserMcpCopy");
      copyBtn.addEventListener("click", () => {
        void navigator.clipboard?.writeText(ep.value).then(() => {
          flashStatus(tr(locale, "browserMcpCopied"));
        });
      });
      row.append(lbl, code, copyBtn);
      epList.append(row);
    }

    browserCard.append(bDesc, bStatusBar, bForm, mcpBar, epList);
    browserSec.append(browserCard);
    shell.append(browserSec);

    // 5. Customized Projects & Conversations Inventory
    const invSec = makeSection(tr(locale, "customizedItems"));
    const projEntries = Object.entries(settings.workspaceIcons);
    const threadIds = new Set([
      ...Object.keys(settings.threadIcons),
      ...Object.keys(settings.threadDecorations),
    ]);

    if (projEntries.length === 0 && threadIds.size === 0) {
      const empty = document.createElement("p");
      empty.className = "rmp-empty";
      empty.textContent = tr(locale, "noCustomItems");
      invSec.append(empty);
    } else {
      const list = document.createElement("div");
      list.className = "rmp-inv-list";

      for (const [key, icon] of projEntries) {
        const row = document.createElement("div");
        row.className = "rmp-inv-row";
        row.append(createIconTileElement(icon, { size: 26, shape: "squircle", isDark }));
        const info = document.createElement("div");
        info.className = "rmp-inv-info";
        const k = document.createElement("div");
        k.className = "rmp-inv-key";
        k.textContent = `${tr(locale, "customizedProjects")} · ${key}`;
        info.append(k);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rmp-btn";
        btn.textContent = tr(locale, "clearItem");
        btn.addEventListener("click", () => {
          update((cur) => {
            const workspaceIcons = { ...cur.workspaceIcons };
            const workspaceColors = { ...cur.workspaceColors };
            delete workspaceIcons[key];
            delete workspaceColors[key];
            return { ...cur, workspaceIcons, workspaceColors };
          });
        });
        row.append(info, btn);
        list.append(row);
      }

      for (const tid of threadIds) {
        const icon = settings.threadIcons[tid];
        const deco = settings.threadDecorations[tid];
        const row = document.createElement("div");
        row.className = "rmp-inv-row";
        if (icon) {
          row.append(createIconTileElement(icon, { size: 26, shape: "circle", isDark }));
        } else {
          const dot = document.createElement("span");
          dot.className = "rmp-inv-sticker";
          if (deco?.sticker) {
            dot.textContent = deco.sticker;
          } else {
            dot.append(createUiIconSvg("chat", 14));
          }
          row.append(dot);
        }
        const info = document.createElement("div");
        info.className = "rmp-inv-info";
        const k = document.createElement("div");
        k.className = "rmp-inv-key";
        k.textContent = `${tr(locale, "customizedThreads")} · ${tid} ${deco?.sticker ?? ""}`;
        info.append(k);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "rmp-btn";
        btn.textContent = tr(locale, "clearItem");
        btn.addEventListener("click", () => {
          update((cur) => {
            const threadIcons = { ...cur.threadIcons };
            const threadDecorations = { ...cur.threadDecorations };
            delete threadIcons[tid];
            delete threadDecorations[tid];
            return { ...cur, threadIcons, threadDecorations };
          });
        });
        row.append(info, btn);
        list.append(row);
      }

      invSec.append(list);
    }
    shell.append(invSec);

    root.append(shell);
  };

  const stopStorage = api.storage.onChange((raw) => {
    settings = normalizeSettings(raw);
    render();
  });
  const stopLocale = api.onLocaleChange((next) => {
    locale = detectLocale(next);
    render();
  });
  const stopScheme = api.onColorSchemeChange((next) => {
    isDark = next === "dark";
    render();
  });

  render();
  void refreshBrowserInfo();

  return () => {
    if (statusTimer !== null) window.clearTimeout(statusTimer);
    stopStorage();
    stopLocale();
    stopScheme();
    root.replaceChildren();
  };
}

function renderInlineHostEditor(
  hostKey: string,
  defaultName: string,
  existing: HostTagStyle | undefined,
  locale: StudioLocale,
  _isDark: boolean,
  onSave: (next: HostTagStyle | undefined) => void,
): HTMLElement {
  let customName = existing?.customName ?? "";
  let iconName: HostTagIconId = existing?.iconName ?? defaultHostIconForKey(hostKey);
  let color: ColorTagId | undefined = existing?.color;

  const box = document.createElement("div");
  box.className = "rmp-host-editor";

  const draw = (): void => {
    box.replaceChildren();

    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.className = "rmp-text-input";
    nameInput.value = customName;
    nameInput.placeholder = `${defaultName} — ${tr(locale, "hostCustomNamePlaceholder")}`;
    nameInput.addEventListener("input", () => {
      customName = nameInput.value;
    });
    box.append(nameInput);

    const iconRow = document.createElement("div");
    iconRow.className = "rmp-host-icon-row";
    for (const preset of HOST_TAG_ICONS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `rmp-mini-btn ${iconName === preset.id ? "is-active" : ""}`;
      btn.title = preset.label[locale];
      btn.append(createHostIconSvg(preset.id, 14));
      const sp = document.createElement("span");
      sp.textContent = preset.label[locale];
      btn.append(sp);
      btn.addEventListener("click", () => {
        iconName = preset.id;
        draw();
      });
      iconRow.append(btn);
    }
    box.append(iconRow);

    const colorRow = document.createElement("div");
    colorRow.className = "rmp-host-color-row";
    const noneBtn = document.createElement("button");
    noneBtn.type = "button";
    noneBtn.className = `rmp-color-chip ${color === undefined ? "is-active" : ""}`;
    noneBtn.textContent = tr(locale, "noBgColor");
    noneBtn.addEventListener("click", () => {
      color = undefined;
      draw();
    });
    colorRow.append(noneBtn);
    for (const c of COLOR_TAGS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `rmp-color-chip ${color === c.id ? "is-active" : ""}`;
      btn.title = c.name[locale];
      const dot = document.createElement("i");
      dot.style.background = c.swatch;
      btn.append(dot);
      btn.addEventListener("click", () => {
        color = c.id;
        draw();
      });
      colorRow.append(btn);
    }
    box.append(colorRow);

    const actions = document.createElement("div");
    actions.className = "rmp-host-editor-actions";
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "rmp-btn rmp-btn-primary";
    saveBtn.textContent = tr(locale, "save");
    saveBtn.addEventListener("click", () => {
      const trimmed = customName.trim();
      const next: HostTagStyle = {
        ...(trimmed && trimmed !== defaultName ? { customName: trimmed } : {}),
        iconName,
        ...(color ? { color } : {}),
      };
      onSave(next);
    });
    actions.append(saveBtn);
    box.append(actions);
  };

  draw();
  return box;
}

function makeSection(title: string): HTMLElement {
  const sec = document.createElement("section");
  sec.className = "rmp-section";
  const h2 = document.createElement("h2");
  h2.textContent = title;
  sec.append(h2);
  return sec;
}
