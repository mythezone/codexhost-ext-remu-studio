import type { StudioLocale } from "../shared/i18n.js";
import { createUiIconSvg, type UiIconId } from "../shared/ui-icons.js";
import { bindPdfSelection, revealPdfSelection } from "./pdf-selection.js";
import { appendPdfDraft } from "./pdf-composer.js";
import { pdfArchive, pdfDraft, type PdfNote } from "./pdf-review-packet.js";

interface Batch {
  id: string;
  notes: PdfNote[];
  attach: boolean;
  inserted: boolean;
  editing?: { note: PdfNote; index: number };
}

function batchId(): string {
  return crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, "0");
}

function newBatch(): Batch {
  return { id: batchId(), notes: [], attach: true, inserted: false };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

function button(label: string, icon: UiIconId, action: () => void, compact = false) {
  const btn = el("button", "remu-review-btn");
  btn.type = "button";
  btn.title = label;
  btn.setAttribute("aria-label", label);
  btn.append(createUiIconSvg(icon, 15));
  if (!compact) btn.append(el("span", "", label));
  btn.onclick = action;
  return btn;
}

// Keep unsent reviews in this pane only, including across preview/IDE tab switches.
// No document text or screenshots are stored in extension settings.
export class PdfReviews {
  private readonly batches = new Map<string, Batch>();

  constructor(private readonly activeId: () => string | undefined) {}

  mount(viewer: HTMLElement, source: string, task: string | undefined, locale: StudioLocale, signal: AbortSignal) {
    if (!viewer.parentElement || signal.aborted) return;
    const key = JSON.stringify([task, source]);
    const batch = this.batches.get(key) ?? newBatch();
    const zh = locale === "zh-CN";
    const t = (cn: string, en: string) => zh ? cn : en;
    const bar = el("div", "remu-review");
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", t("PDF 任务批注", "PDF task notes"));
    const panel = el("section", "remu-review-panel");
    const status = el("div", "remu-review-status");
    status.setAttribute("role", "status");
    const controls = el("div", "remu-review-controls");
    const textBtn = button(t("文字批注", "Text note"), "edit", () => pick("text"));
    const areaBtn = button(t("框选区域", "Area note"), "area", () => pick("area"));
    const listBtn = button(t("批注", "Notes"), "chat", () => {
      if (batch.editing) return;
      resetMode();
      if (panel.hidden) showList();
      else closePanel();
    });
    const count = el("span", "remu-review-count");
    listBtn.append(count);
    const send = button(t("发送到任务", "Add to task"), "handoff", () => void insert());
    send.classList.add("is-primary");
    const tools = el("div", "remu-review-modes");
    tools.append(textBtn, areaBtn);
    controls.append(tools, listBtn, send);
    bar.append(panel, status, controls);
    viewer.after(bar);

    let mode: PdfNote["kind"] | null = null;
    let busy = false;
    let timer: number | undefined;
    const urls = new Map<Blob, string>();
    const feedback = (message: string, hold = false) => {
      window.clearTimeout(timer);
      status.textContent = message;
      status.hidden = !message;
      if (!hold && message) timer = window.setTimeout(() => { status.hidden = true; }, 4200);
    };
    function update() {
      count.textContent = String(batch.notes.length);
      listBtn.setAttribute("aria-expanded", String(!panel.hidden && !batch.editing));
      textBtn.setAttribute("aria-pressed", String(mode === "text"));
      areaBtn.setAttribute("aria-pressed", String(mode === "area"));
      textBtn.disabled = areaBtn.disabled = listBtn.disabled = !!batch.editing || busy;
      send.disabled = !batch.notes.length || !!batch.editing || busy || batch.inserted;
      const title = busy ? t("正在加入…", "Adding…") : batch.inserted ? t("已加入草稿", "In draft") :
        t("发送到任务", "Add to task");
      send.querySelector("span")!.textContent = title;
      send.setAttribute("aria-label", title);
      send.title = t("追加到当前任务输入框，确认后手动发送", "Append to the composer for review. Does not submit.");
    }
    function closePanel() {
      panel.hidden = true;
      panel.replaceChildren();
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
      update();
    }
    function resetMode() {
      mode = null;
      selection.setMode(null);
      feedback("");
      update();
    }
    function pick(kind: PdfNote["kind"]) {
      if (mode === kind) return resetMode();
      closePanel();
      mode = kind;
      feedback(kind === "text" ? t("在同一页内拖选文字", "Select text on a single page") :
        t("拖出矩形，截取要批注的区域", "Drag a rectangle around the area"), true);
      selection.setMode(kind);
      update();
    }
    const selection = bindPdfSelection(viewer, (picked, kind) => {
      if (signal.aborted || !mode || busy) return;
      resetMode();
      edit({ ...picked, kind, comment: "" }, -1);
    }, () => {
      resetMode();
      feedback(t("未能读取选区。请在单页内选择，扫描件可用框选。", "Select on one page. Use an area note for scans."));
    });

    function anchor(note: PdfNote) {
      const preview = el("div", "remu-review-anchor");
      if (note.image) {
        const image = el("img");
        image.alt = t("所选区域", "Selected area");
        if (!urls.has(note.image)) urls.set(note.image, URL.createObjectURL(note.image));
        image.src = urls.get(note.image)!;
        preview.append(image);
      }
      if (note.text) preview.append(el("div", "remu-review-quote", note.text));
      else if (!note.image) preview.append(el("div", "", t("按页码和坐标定位", "Located by page and coordinates")));
      return preview;
    }
    function edit(note: PdfNote, index: number) {
      closePanel();
      feedback("");
      const working = { ...note };
      batch.editing = { note: working, index };
      panel.hidden = false;
      const input = el("textarea", "remu-review-input");
      input.placeholder = t("这里需要怎样修改？", "What should change here?");
      input.setAttribute("aria-label", t("批注内容", "Comment"));
      input.value = working.comment;
      const row = el("div", "remu-review-row");
      const label = note.kind === "text" ? t("文字批注", "Text note") : t("区域批注", "Area note");
      const title = el("strong", "", t(`第 ${note.page} 页 · ${label}`, `Page ${note.page} · ${label}`));
      const cancel = button(t("取消", "Cancel"), "close", () => finish(false));
      const save = button(index < 0 ? t("添加批注", "Add note") : t("保存修改", "Save changes"), "check", () => finish(true));
      save.classList.add("is-primary");
      save.disabled = !input.value.trim();
      function finish(commit: boolean) {
        if (commit && !input.value.trim()) return;
        if (commit) {
          if (batch.inserted) Object.assign(batch, newBatch());
          working.comment = input.value.trim();
          if (index < 0) batch.notes.push(working);
          else batch.notes[index] = working;
        }
        batch.editing = undefined;
        closePanel();
        if (index >= 0) showList();
        else if (commit) feedback(t(`已添加批注 · 共 ${batch.notes.length} 条`, `Note added · ${batch.notes.length} total`));
      }
      input.oninput = () => { working.comment = input.value; save.disabled = !input.value.trim(); };
      input.onkeydown = event => {
        if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key === "Enter") {
          event.preventDefault();
          finish(true);
        }
      };
      row.append(el("small", "", batch.inserted ? t("这条将开始新一批", "Starts a new batch") : "⌘ / Ctrl ↵"), cancel, save);
      panel.append(title, anchor(note), input, row);
      update();
      input.focus({ preventScroll: true });
    }

    async function download() {
      const file = await pdfArchive(source, batch.notes, batch.id);
      const link = el("a");
      link.download = file.name;
      link.href = URL.createObjectURL(file);
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
    }

    function showList() {
      closePanel();
      panel.hidden = false;
      const head = el("div", "remu-review-row");
      head.append(el("strong", "", t(`本批批注 · ${batch.notes.length}`, `Review notes · ${batch.notes.length}`)));
      if (batch.notes.length) head.append(button(t("导出 JSON", "Export JSON"), "download", () => void download()));
      head.append(button(t("关闭", "Close"), "close", closePanel, true));
      panel.append(head);
      const list = el("div", "remu-review-list");
      if (!batch.notes.length) list.append(el("p", "", t("选择文字或框选图表，添加第一条批注。", "Select text or an area to add your first note.")));
      batch.notes.forEach((note, i) => {
        const card = el("article", "remu-review-card");
        const row = el("div", "remu-review-row");
        const locate = button(t(`第 ${note.page} 页`, `Page ${note.page}`), "eye", () => {
          closePanel();
          revealPdfSelection(viewer, note);
        });
        row.append(el("b", "", `A${i + 1}`), locate);
        if (!batch.inserted) {
          const remove = button(t("删除", "Delete"), "trash", () => {
            batch.notes.splice(i, 1);
            // Ordinals can now identify different crops than an earlier partial upload.
            batch.id = batchId();
            showList();
          }, true);
          row.append(button(t("编辑", "Edit"), "edit", () => edit(note, i), true), remove);
        }
        card.append(row, anchor(note), el("div", "remu-review-comment", note.comment));
        list.append(card);
      });
      panel.append(list);
      if (!batch.inserted && batch.notes.some(n => n.image)) {
        const check = el("input");
        check.type = "checkbox";
        check.checked = batch.attach;
        check.onchange = () => { batch.attach = check.checked; };
        const label = el("label");
        label.append(check, t("随草稿上传选区截图", "Upload crops with the draft"));
        panel.append(label);
      }
      panel.append(el("small", "", batch.inserted
        ? t("已放入输入框。添加批注可开始新一批。", "In the composer. Add a note to start a new batch.")
        : t("仅在本窗口暂存。加入草稿后，可补充总体规划再手动发送。", "Kept in this window. Add your plan in the draft before submitting.")));
      update();
    }

    const insert = async () => {
      if (send.disabled) return;
      const current = () => !signal.aborted && viewer.isConnected && !!task && this.activeId() === task;
      const changed = t("请切回打开这份 PDF 的任务后再试。", "Return to the task that opened this PDF.");
      if (!task || !current()) return feedback(changed);
      resetMode();
      closePanel();
      busy = true;
      update();
      try {
        const { text, files } = pdfDraft(source, batch.notes, batch.id, batch.attach, locale);
        await appendPdfDraft(document, text, files, current, task);
        batch.inserted = true;
        feedback(t("已放入草稿，补充总体规划后手动发送。", "Draft ready. Add your plan, then submit manually."));
      } catch (err) {
        if (signal.aborted) return;
        const reason = err instanceof Error ? err.message : "";
        if (reason === "attachments") {
          batch.attach = false;
          showList();
          feedback(t("请检查输入框附件，移除失败项。再次点击可只加入文字。", "Check attachments and remove failures. Retry without images."), true);
        } else feedback(reason === "changed" ? changed : t("输入框不可用，批注已保留。", "Composer unavailable. Notes kept."));
      } finally {
        busy = false;
        update();
      }
    };

    bar.onkeydown = event => event.stopPropagation();
    viewer.parentElement.addEventListener("keydown", event => {
      if (event.key !== "Escape" || event.isComposing || (!mode && panel.hidden)) return;
      event.stopPropagation();
      event.preventDefault();
      if (batch.editing) batch.editing = undefined;
      resetMode();
      closePanel();
    }, { signal, capture: true });
    closePanel();
    feedback("");
    if (batch.editing) edit(batch.editing.note, batch.editing.index);
    signal.addEventListener("abort", () => {
      window.clearTimeout(timer);
      selection.dispose();
      closePanel();
      bar.remove();
      if ((batch.notes.length && !batch.inserted) || batch.editing) this.batches.set(key, batch);
      else this.batches.delete(key);
    }, { once: true });
  }
}
