/**
 * Studio Modal for attaching and managing multiple local directories on a CodexHost project
 * (bringing original Codex multi-folder workspace ergonomics to CodexHost).
 *
 * Uses:
 *  - Built-in instant folder browser (`fs.listLocalDirs`, <10ms, zero OS TCC friction)
 *  - Non-blocking native OS folder picker (`fs.pickLocalDirStart` + `fs.pickLocalDirPoll` + `Cancel`)
 *    so browsing Finder/Explorer for >10s NEVER triggers CodexHost's 10s backend RPC SIGKILL!
 *  - Structured non-throwing `fs.validateDir` validation with clear localized error messages.
 */
import { tr, type StudioLocale } from "../shared/i18n.js";
import { createUiIconSvg } from "../shared/ui-icons.js";

export interface ProjectDirsBackendApi {
  invoke(method: string, params?: unknown): Promise<unknown>;
}

export interface ProjectDirsModalOptions {
  readonly host: HTMLElement;
  readonly projectLabel: string;
  readonly primaryRoot?: string;
  readonly initialExtraDirs: readonly string[];
  readonly locale: StudioLocale;
  readonly backend?: ProjectDirsBackendApi;
  readonly onAddDir: (dirPath: string) => void;
  readonly onRemoveDir: (dirPath: string) => void;
  readonly onSendPathsToChat: (paths: readonly string[]) => void;
}

interface BrowseDirsPayload {
  readonly ok: boolean;
  readonly currentDir?: string;
  readonly parentDir?: string | null;
  readonly homeDir?: string;
  readonly dirs?: readonly { readonly name: string; readonly path: string }[];
  readonly error?: string;
}

interface ValidateDirPayload {
  readonly ok?: boolean;
  readonly absolutePath?: string;
  readonly name?: string;
  readonly code?: string;
  readonly error?: string;
}

interface PickerPollPayload {
  readonly status?: "pending" | "done" | "cancelled" | "error";
  readonly path?: string;
  readonly name?: string;
  readonly error?: string;
}

function baseFolderName(dirPath: string): string {
  const clean = dirPath.replace(/[\\/]+$/u, "");
  const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

function parentFolderPath(dirPath: string | undefined): string | undefined {
  if (!dirPath) return undefined;
  const clean = dirPath.replace(/[\\/]+$/u, "");
  const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  if (idx <= 0) return clean.startsWith("/") ? "/" : undefined;
  return clean.slice(0, idx);
}

function normCompare(p: string): string {
  return p.trim().replaceAll("\\", "/").replace(/\/+$/u, "");
}

export function openProjectDirsModal(opts: ProjectDirsModalOptions): () => void {
  const abort = new AbortController();
  let extraDirs = [...opts.initialExtraDirs];
  let statusMsg = "";
  let isError = false;

  // Non-blocking OS picker state
  let activePickJobId: string | null = null;
  let pickPollTimer: number | null = null;

  // Built-in instant folder browser state
  let browserOpen = false;
  let browserLoading = false;
  let browserState: BrowseDirsPayload | null = null;
  let browserFilter = "";

  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop remu-pdirs-backdrop";

  const dialog = document.createElement("div");
  dialog.className = "remu-modal remu-pdirs-modal";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  backdrop.append(dialog);

  const stopPickerPolling = (cancelRemote: boolean): void => {
    if (pickPollTimer !== null) {
      window.clearTimeout(pickPollTimer);
      pickPollTimer = null;
    }
    const jobId = activePickJobId;
    activePickJobId = null;
    if (cancelRemote && jobId && opts.backend) {
      void opts.backend.invoke("fs.pickLocalDirCancel", { jobId }).catch(() => undefined);
    }
  };

  const close = (): void => {
    stopPickerPolling(true);
    abort.abort();
    backdrop.remove();
  };

  backdrop.addEventListener(
    "pointerdown",
    (e) => {
      if (e.target === backdrop) close();
    },
    { signal: abort.signal },
  );
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") close();
    },
    { signal: abort.signal },
  );

  const commitAddedDir = (resolved: string): void => {
    if (opts.primaryRoot && normCompare(resolved) === normCompare(opts.primaryRoot)) {
      isError = true;
      statusMsg = opts.locale === "zh-CN" ? "该路径已是项目主目录" : "Already the primary folder";
      render();
      return;
    }
    if (extraDirs.some((d) => normCompare(d) === normCompare(resolved))) {
      isError = false;
      statusMsg =
        opts.locale === "zh-CN"
          ? `目录已在列表中：${baseFolderName(resolved)}`
          : `Already attached: ${baseFolderName(resolved)}`;
      render();
      return;
    }
    extraDirs = [...extraDirs, resolved];
    opts.onAddDir(resolved);
    isError = false;
    statusMsg = tr(opts.locale, "projectDirsAddedToast", { dir: baseFolderName(resolved) });
    render();
  };

  const addValidatedPath = async (rawPath: string): Promise<void> => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    isError = false;
    statusMsg = "";
    try {
      let resolved = trimmed;
      if (opts.backend) {
        const res = (await opts.backend.invoke("fs.validateDir", {
          path: trimmed,
        })) as ValidateDirPayload;
        if (res?.ok === false) {
          isError = true;
          if (res.code === "NOT_FOUND") {
            statusMsg = tr(opts.locale, "projectDirsNotFound", { path: trimmed });
          } else if (res.code === "NOT_DIRECTORY") {
            statusMsg = tr(opts.locale, "projectDirsNotDir", { path: trimmed });
          } else {
            statusMsg = res.error || tr(opts.locale, "projectDirsNotFound", { path: trimmed });
          }
          render();
          return;
        }
        if (res?.absolutePath) resolved = res.absolutePath;
      }
      commitAddedDir(resolved);
    } catch (err) {
      isError = true;
      const msg = err instanceof Error ? err.message : String(err);
      statusMsg =
        /Extension backend could not complete/iu.test(msg)
          ? opts.locale === "zh-CN"
            ? "扩展后端连接异常，请刷新 CodexHost 页面后重试（或直接使用下方手动路径）"
            : "Extension backend unavailable — please reload CodexHost and try again."
          : msg;
      render();
    }
  };

  const loadBrowserDir = async (targetDir?: string): Promise<void> => {
    if (!opts.backend) return;
    browserLoading = true;
    browserFilter = "";
    render();
    try {
      const res = (await opts.backend.invoke("fs.listLocalDirs", {
        dir: targetDir,
      })) as BrowseDirsPayload;
      if (abort.signal.aborted) return;
      if (!res?.ok) {
        isError = true;
        statusMsg = res?.error || tr(opts.locale, "projectDirsNotFound", { path: targetDir || "" });
      } else {
        browserState = res;
      }
    } catch (err) {
      if (abort.signal.aborted) return;
      isError = true;
      statusMsg = err instanceof Error ? err.message : String(err);
    } finally {
      browserLoading = false;
      if (!abort.signal.aborted) render();
    }
  };

  const startSystemPicker = async (): Promise<void> => {
    if (!opts.backend) return;
    if (activePickJobId) {
      stopPickerPolling(true);
      render();
      return;
    }
    isError = false;
    statusMsg = "";
    try {
      const started = (await opts.backend.invoke("fs.pickLocalDirStart", {
        prompt: tr(opts.locale, "projectDirsModalTitle"),
        defaultPath: parentFolderPath(opts.primaryRoot),
      })) as { ok?: boolean; jobId?: string };
      if (abort.signal.aborted) return;
      if (!started?.jobId) {
        isError = true;
        statusMsg =
          opts.locale === "zh-CN"
            ? "无法唤起系统文件夹选择器，请改用「浏览本机文件夹」"
            : "Could not launch system folder picker; try Browse Folders instead.";
        render();
        return;
      }
      activePickJobId = started.jobId;
      render();

      const pollOnce = async (): Promise<void> => {
        const jobId = activePickJobId;
        if (!jobId || abort.signal.aborted || !opts.backend) return;
        try {
          const st = (await opts.backend.invoke("fs.pickLocalDirPoll", {
            jobId,
          })) as PickerPollPayload;
          if (abort.signal.aborted || activePickJobId !== jobId) return;
          if (!st || st.status === "pending") {
            pickPollTimer = window.setTimeout(() => void pollOnce(), 350);
            return;
          }
          stopPickerPolling(false);
          if (st.status === "done" && st.path) {
            commitAddedDir(st.path);
          } else if (st.status === "error") {
            isError = true;
            statusMsg =
              st.error ||
              (opts.locale === "zh-CN"
                ? "系统选择器打开失败，请改用「浏览本机文件夹」"
                : "System picker failed; try Browse Folders instead.");
            render();
          } else {
            render();
          }
        } catch (err) {
          stopPickerPolling(false);
          if (abort.signal.aborted) return;
          isError = true;
          statusMsg = err instanceof Error ? err.message : String(err);
          render();
        }
      };

      pickPollTimer = window.setTimeout(() => void pollOnce(), 350);
    } catch (err) {
      stopPickerPolling(false);
      isError = true;
      statusMsg = err instanceof Error ? err.message : String(err);
      render();
    }
  };

  const render = (): void => {
    dialog.replaceChildren();

    const header = document.createElement("div");
    header.className = "remu-pdirs-header";
    const titleWrap = document.createElement("div");
    titleWrap.className = "remu-pdirs-title-wrap";
    const h3 = document.createElement("h3");
    h3.textContent = `${tr(opts.locale, "projectDirsModalTitle")} · ${opts.projectLabel}`;
    const sub = document.createElement("p");
    sub.textContent = tr(opts.locale, "projectDirsModalSub");
    titleWrap.append(h3, sub);

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "remu-ide-icon-btn";
    closeBtn.append(createUiIconSvg("close", 14));
    closeBtn.addEventListener("click", close);
    header.append(titleWrap, closeBtn);

    // Picker buttons + inline browser + manual input row
    const addSec = document.createElement("div");
    addSec.className = "remu-pdirs-add-sec";

    const btnRow = document.createElement("div");
    btnRow.className = "remu-pdirs-btn-row";

    const browseBtn = document.createElement("button");
    browseBtn.type = "button";
    browseBtn.className = `remu-ide-btn ${browserOpen ? "is-active" : "is-primary"} remu-pdirs-pick-btn`;
    browseBtn.disabled = !opts.backend;
    browseBtn.append(createUiIconSvg("folderOpen", 13));
    const browseTxt = document.createElement("span");
    browseTxt.textContent = tr(opts.locale, "projectDirsBrowseBtn");
    browseBtn.append(browseTxt);
    browseBtn.addEventListener("click", () => {
      browserOpen = !browserOpen;
      if (browserOpen && !browserState) {
        void loadBrowserDir(parentFolderPath(opts.primaryRoot));
      } else {
        render();
      }
    });

    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = `remu-ide-btn${activePickJobId ? " is-active" : ""} remu-pdirs-pick-btn`;
    pickBtn.disabled = !opts.backend;
    pickBtn.append(createUiIconSvg("folderPlus", 13));
    const pickTxt = document.createElement("span");
    pickTxt.textContent = activePickJobId
      ? tr(opts.locale, "projectDirsPickingCancel")
      : tr(opts.locale, "projectDirsPickBtn");
    pickBtn.append(pickTxt);
    pickBtn.addEventListener("click", () => void startSystemPicker());

    btnRow.append(browseBtn, pickBtn);
    addSec.append(btnRow);

    // Inline instant directory browser
    if (browserOpen) {
      const panel = document.createElement("div");
      panel.className = "remu-pdirs-browser";

      const bar = document.createElement("div");
      bar.className = "remu-pdirs-browser-bar";

      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.className = "remu-ide-btn";
      upBtn.disabled = browserLoading || !browserState?.parentDir;
      upBtn.textContent = `↑ ${tr(opts.locale, "projectDirsBrowseUp")}`;
      upBtn.addEventListener("click", () => {
        if (browserState?.parentDir) void loadBrowserDir(browserState.parentDir);
      });

      const homeBtn = document.createElement("button");
      homeBtn.type = "button";
      homeBtn.className = "remu-ide-btn";
      homeBtn.disabled = browserLoading || !browserState?.homeDir;
      homeBtn.textContent = "~";
      homeBtn.title = tr(opts.locale, "projectDirsBrowseHome");
      homeBtn.addEventListener("click", () => {
        if (browserState?.homeDir) void loadBrowserDir(browserState.homeDir);
      });

      const curPathEl = document.createElement("span");
      curPathEl.className = "remu-pdirs-browser-cwd";
      curPathEl.textContent = browserState?.currentDir ?? "…";
      curPathEl.title = browserState?.currentDir ?? "";

      const selectCurBtn = document.createElement("button");
      selectCurBtn.type = "button";
      selectCurBtn.className = "remu-ide-btn is-primary";
      selectCurBtn.disabled = browserLoading || !browserState?.currentDir;
      selectCurBtn.textContent = tr(opts.locale, "projectDirsBrowseAddCurrent");
      selectCurBtn.addEventListener("click", () => {
        if (browserState?.currentDir) commitAddedDir(browserState.currentDir);
      });

      bar.append(upBtn, homeBtn, curPathEl, selectCurBtn);

      const filterInput = document.createElement("input");
      filterInput.type = "text";
      filterInput.className = "remu-ide-input remu-pdirs-browser-filter";
      filterInput.placeholder = tr(opts.locale, "ideFilterFilesPlaceholder");
      filterInput.value = browserFilter;

      const listEl = document.createElement("div");
      listEl.className = "remu-pdirs-browser-list";

      const renderSubdirs = (): void => {
        listEl.replaceChildren();
        if (browserLoading) {
          const ld = document.createElement("div");
          ld.className = "remu-ide-muted";
          ld.textContent = "…";
          listEl.append(ld);
          return;
        }
        const q = browserFilter.trim().toLowerCase();
        const dirs = (browserState?.dirs ?? []).filter(
          (d) => !q || d.name.toLowerCase().includes(q),
        );
        if (dirs.length === 0) {
          const emp = document.createElement("div");
          emp.className = "remu-ide-muted";
          emp.textContent = tr(opts.locale, "projectDirsBrowseEmpty");
          listEl.append(emp);
          return;
        }
        for (const d of dirs) {
          const item = document.createElement("div");
          item.className = "remu-pdirs-browser-item";

          const openArea = document.createElement("button");
          openArea.type = "button";
          openArea.className = "remu-pdirs-browser-open";
          openArea.append(createUiIconSvg("folder", 13));
          const lbl = document.createElement("span");
          lbl.textContent = d.name;
          openArea.append(lbl);
          openArea.addEventListener("click", () => void loadBrowserDir(d.path));

          const addOneBtn = document.createElement("button");
          addOneBtn.type = "button";
          addOneBtn.className = "remu-ide-btn remu-pdirs-browser-add";
          const already =
            (opts.primaryRoot && normCompare(opts.primaryRoot) === normCompare(d.path)) ||
            extraDirs.some((x) => normCompare(x) === normCompare(d.path));
          addOneBtn.disabled = Boolean(already);
          addOneBtn.textContent = already ? "✓" : "+";
          addOneBtn.title = tr(opts.locale, "projectDirsAddBtn");
          addOneBtn.addEventListener("click", () => commitAddedDir(d.path));

          item.append(openArea, addOneBtn);
          listEl.append(item);
        }
      };

      filterInput.addEventListener("input", () => {
        browserFilter = filterInput.value;
        renderSubdirs();
      });

      renderSubdirs();
      panel.append(bar, filterInput, listEl);
      addSec.append(panel);
    }

    const manualRow = document.createElement("div");
    manualRow.className = "remu-pdirs-manual-row";
    const pathInput = document.createElement("input");
    pathInput.type = "text";
    pathInput.className = "remu-ide-input";
    pathInput.placeholder = tr(opts.locale, "projectDirsManualPlaceholder");
    pathInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        void addValidatedPath(pathInput.value);
      }
    });
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "remu-ide-btn";
    addBtn.textContent = tr(opts.locale, "projectDirsAddBtn");
    addBtn.addEventListener("click", () => void addValidatedPath(pathInput.value));
    manualRow.append(pathInput, addBtn);

    addSec.append(manualRow);

    if (statusMsg) {
      const fb = document.createElement("div");
      fb.className = `remu-pdirs-feedback${isError ? " is-error" : ""}`;
      fb.textContent = statusMsg;
      addSec.append(fb);
    }

    // List of attached directories (primary + extras)
    const list = document.createElement("div");
    list.className = "remu-pdirs-list";

    if (opts.primaryRoot) {
      list.append(buildDirRow(opts.primaryRoot, true));
    }

    if (extraDirs.length === 0) {
      const empty = document.createElement("div");
      empty.className = "remu-pdirs-empty";
      empty.textContent = tr(opts.locale, "projectDirsEmptyHint");
      list.append(empty);
    } else {
      for (const dir of extraDirs) {
        list.append(buildDirRow(dir, false));
      }
    }

    // Footer actions
    const footer = document.createElement("div");
    footer.className = "remu-pdirs-footer";
    const allDirs = [
      ...(opts.primaryRoot ? [opts.primaryRoot] : []),
      ...extraDirs,
    ];
    if (allDirs.length > 0) {
      const sendAllBtn = document.createElement("button");
      sendAllBtn.type = "button";
      sendAllBtn.className = "remu-ide-btn";
      sendAllBtn.textContent = tr(opts.locale, "projectDirsSendAllToChat");
      sendAllBtn.addEventListener("click", () => {
        opts.onSendPathsToChat(allDirs);
        isError = false;
        statusMsg = tr(opts.locale, "projectDirsSentAllToast");
        render();
      });
      footer.append(sendAllBtn);
    }
    const doneBtn = document.createElement("button");
    doneBtn.type = "button";
    doneBtn.className = "remu-ide-btn is-primary";
    doneBtn.textContent = tr(opts.locale, "save");
    doneBtn.addEventListener("click", close);
    footer.append(doneBtn);

    dialog.append(header, addSec, list, footer);
  };

  const buildDirRow = (dirPath: string, isPrimary: boolean): HTMLDivElement => {
    const row = document.createElement("div");
    row.className = `remu-pdirs-row${isPrimary ? " is-primary" : ""}`;

    const icon = document.createElement("span");
    icon.className = "remu-ide-entry-icon";
    icon.append(createUiIconSvg("folder", 14));

    const info = document.createElement("div");
    info.className = "remu-pdirs-info";
    const top = document.createElement("div");
    top.className = "remu-pdirs-name-row";
    const nm = document.createElement("strong");
    nm.textContent = baseFolderName(dirPath);
    top.append(nm);
    if (isPrimary) {
      const badge = document.createElement("span");
      badge.className = "remu-pdirs-primary-badge";
      badge.textContent = tr(opts.locale, "projectDirsPrimaryBadge");
      top.append(badge);
    }
    const sub = document.createElement("div");
    sub.className = "remu-pdirs-path";
    sub.textContent = dirPath;
    sub.title = dirPath;
    info.append(top, sub);

    const acts = document.createElement("div");
    acts.className = "remu-pdirs-row-actions";

    if (opts.backend) {
      const revBtn = document.createElement("button");
      revBtn.type = "button";
      revBtn.className = "remu-ide-btn";
      revBtn.title = tr(opts.locale, "ideRevealInFinder");
      revBtn.append(createUiIconSvg("folderOpen", 12));
      revBtn.addEventListener("click", () => {
        void opts.backend?.invoke("fs.reveal", { path: dirPath }).catch(() => undefined);
      });
      acts.append(revBtn);
    }

    if (!isPrimary) {
      const rmBtn = document.createElement("button");
      rmBtn.type = "button";
      rmBtn.className = "remu-ide-btn is-danger";
      rmBtn.textContent = tr(opts.locale, "projectDirsRemove");
      rmBtn.addEventListener("click", () => {
        extraDirs = extraDirs.filter((d) => d !== dirPath);
        opts.onRemoveDir(dirPath);
        isError = false;
        statusMsg = tr(opts.locale, "projectDirsRemovedToast", { dir: baseFolderName(dirPath) });
        render();
      });
      acts.append(rmBtn);
    }

    row.append(icon, info, acts);
    return row;
  };

  render();
  opts.host.append(backdrop);
  return close;
}
