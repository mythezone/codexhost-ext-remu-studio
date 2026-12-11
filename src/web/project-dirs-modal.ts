/**
 * Studio Modal for attaching and managing multiple local directories on a CodexHost project
 * (bringing original Codex multi-folder workspace ergonomics to CodexHost).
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

function baseFolderName(dirPath: string): string {
  const clean = dirPath.replace(/[\\/]+$/u, "");
  const idx = Math.max(clean.lastIndexOf("/"), clean.lastIndexOf("\\"));
  return idx >= 0 ? clean.slice(idx + 1) : clean;
}

export function openProjectDirsModal(opts: ProjectDirsModalOptions): () => void {
  const abort = new AbortController();
  let extraDirs = [...opts.initialExtraDirs];
  let statusMsg = "";
  let isError = false;
  let picking = false;

  const backdrop = document.createElement("div");
  backdrop.className = "remu-modal-backdrop remu-pdirs-backdrop";

  const dialog = document.createElement("div");
  dialog.className = "remu-modal remu-pdirs-modal";
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  backdrop.append(dialog);

  const close = (): void => {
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

  const addValidatedPath = async (rawPath: string): Promise<void> => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    isError = false;
    statusMsg = "";
    try {
      let resolved = trimmed;
      if (opts.backend) {
        const res = (await opts.backend.invoke("fs.validateDir", { path: trimmed })) as {
          absolutePath?: string;
        };
        if (res?.absolutePath) resolved = res.absolutePath;
      }
      if (
        opts.primaryRoot &&
        resolved.replace(/[/\\]+$/u, "") === opts.primaryRoot.replace(/[/\\]+$/u, "")
      ) {
        isError = true;
        statusMsg = opts.locale === "zh-CN" ? "该路径已是项目主目录" : "Already the primary folder";
        render();
        return;
      }
      if (!extraDirs.includes(resolved)) {
        extraDirs = [...extraDirs, resolved];
        opts.onAddDir(resolved);
        statusMsg = tr(opts.locale, "projectDirsAddedToast", { dir: baseFolderName(resolved) });
      }
    } catch (err) {
      isError = true;
      statusMsg = err instanceof Error ? err.message : String(err);
    }
    render();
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

    // Picker + manual input row
    const addSec = document.createElement("div");
    addSec.className = "remu-pdirs-add-sec";

    const pickBtn = document.createElement("button");
    pickBtn.type = "button";
    pickBtn.className = "remu-ide-btn is-primary remu-pdirs-pick-btn";
    pickBtn.disabled = picking || !opts.backend;
    pickBtn.append(createUiIconSvg("folderPlus", 13));
    const pickTxt = document.createElement("span");
    pickTxt.textContent = tr(opts.locale, "projectDirsPickBtn");
    pickBtn.append(pickTxt);
    pickBtn.addEventListener("click", async () => {
      if (!opts.backend || picking) return;
      picking = true;
      render();
      try {
        const res = (await opts.backend.invoke("fs.pickLocalDir", {
          prompt: tr(opts.locale, "projectDirsModalTitle"),
        })) as { path?: string | null };
        if (res?.path) {
          await addValidatedPath(res.path);
        }
      } catch (err) {
        isError = true;
        statusMsg = err instanceof Error ? err.message : String(err);
      } finally {
        picking = false;
        render();
      }
    });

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

    addSec.append(pickBtn, manualRow);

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
