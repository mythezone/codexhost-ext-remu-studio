// CH routes paste through its draft editor, including attachment limits, uploads and undo.
// Never write the Lexical DOM, touch the system clipboard or simulate a submit shortcut.
function paste(editor: HTMLElement, transfer: DataTransfer): boolean {
  return !editor.dispatchEvent(new ClipboardEvent("paste", {
    clipboardData: transfer, bubbles: true, cancelable: true,
  }));
}

function attachmentItem(card: HTMLElement, name: string) {
  const escaped = CSS.escape(name);
  const image = card.querySelector(`[role="group"] img[alt="${escaped}"]`);
  return image?.closest("button")?.parentElement ??
    card.querySelector(`[role="group"] div[title="${escaped}"]`);
}

function attachmentState(card: HTMLElement, name: string): "missing" | "uploading" | "ready" {
  const item = attachmentItem(card, name);
  if (!item) return "missing";
  if (item.querySelector('button[class*="failed"], button[class*="retry"]')) throw new Error("attachments");
  return item.querySelector('[role="status"], [class*="spinner"]') ? "uploading" : "ready";
}

/** Append a review to the originating task only. File names are stable per batch for retries. */
export async function appendPdfDraft(
  doc: Document,
  text: string,
  files: File[],
  isCurrent: () => boolean,
  sessionId: string,
): Promise<void> {
  if (!sessionId || !isCurrent()) throw new Error("changed");
  const candidates = doc.querySelectorAll<HTMLElement>(
    '[data-conversation-variant="main"][data-conversation-session] [data-composer-card] [data-composer-input][contenteditable="true"]',
  );
  const editor = Array.from(candidates).find((el) =>
    el.closest<HTMLElement>("[data-conversation-session]")?.dataset.conversationSession === sessionId &&
    !el.closest('[inert], [data-split-focused="false"]') && el.getClientRects().length > 0,
  );
  const card = editor?.closest<HTMLElement>("[data-composer-card]");
  if (!editor || !card || !text.trim()) throw new Error("composer");
  const check = (): void => {
    if (!isCurrent() || !editor.isConnected ||
        editor.closest<HTMLElement>("[data-conversation-session]")?.dataset.conversationSession !== sessionId ||
        editor.closest('[data-split-focused="false"]')) throw new Error("changed");
    if (!editor.isContentEditable || editor.hasAttribute("data-composer-composing")) throw new Error("composer");
  };
  check();
  if (files.length) {
    const picker = card.querySelector<HTMLInputElement>('input[type="file"]');
    if (!picker || picker.disabled) throw new Error("attachments");
    const transfer = new DataTransfer();
    for (const file of files) {
      if (attachmentState(card, file.name) === "missing") transfer.items.add(file);
    }
    if (transfer.files.length && !paste(editor, transfer)) throw new Error("attachments");
    // A consumed paste is not proof of intake. CH can reject the batch or fail a later upload.
    try {
      const started = performance.now();
      for (;;) {
        check();
        const states = files.map((file) => attachmentState(card, file.name));
        if (states.every((state) => state === "ready")) break;
        if (performance.now() - started > (states.includes("missing") ? 1500 : 60000)) throw new Error("attachments");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    } catch (error) {
      // CH may accept only some images. Roll back just this paste in the same composer.
      check();
      for (const file of transfer.files) {
        attachmentItem(card, file.name)
          ?.querySelector<HTMLButtonElement>('button[type="button"][class*="_remove_"]')?.click();
      }
      throw error;
    }
  }

  check();
  editor.focus({ preventScroll: true });
  const selection = doc.getSelection();
  if (doc.activeElement !== editor || !selection) throw new Error("composer");
  // Lexical tracks its own selection. Collapse inside the last paragraph, even when the
  // user selected text earlier, and publish the selection before dispatching paste.
  const tail = editor.lastElementChild ?? editor;
  selection.collapse(tail, tail.childNodes.length);
  doc.dispatchEvent(new Event("selectionchange"));
  check();
  const before = editor.textContent;
  const transfer = new DataTransfer();
  transfer.setData("text/plain", (before ? "\n\n" : "") + text);
  if (!paste(editor, transfer)) throw new Error("composer");
  await Promise.resolve();
  if (editor.textContent === before) throw new Error("composer");
}
