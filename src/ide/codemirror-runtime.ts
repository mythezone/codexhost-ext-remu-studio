/**
 * Offline CodeMirror 6 IDE Runtime (`ide/codemirror.mjs`).
 * Bundled as a standalone same-origin extension module loaded on-demand by Workspace IDE,
 * keeping `web/index.mjs` lightweight and requiring zero external network access.
 */
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { cpp } from "@codemirror/lang-cpp";
import { css } from "@codemirror/lang-css";
import { go } from "@codemirror/lang-go";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { json } from "@codemirror/lang-json";
import { markdown } from "@codemirror/lang-markdown";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { xml } from "@codemirror/lang-xml";
import { yaml } from "@codemirror/lang-yaml";
import {
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  foldKeymap,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import { oneDark } from "@codemirror/theme-one-dark";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";

export interface IdeCursorPosition {
  readonly line: number;
  readonly col: number;
  readonly selChars: number;
  readonly totalLines: number;
}

export interface IdeEditorMountOptions {
  readonly parent: HTMLElement;
  readonly doc: string;
  readonly filename: string;
  readonly isDark: boolean;
  readonly wordWrap: boolean;
  readonly readOnly?: boolean;
  readonly onChange: (value: string) => void;
  readonly onCursorChange?: (pos: IdeCursorPosition) => void;
  readonly onSave?: () => void;
}

export interface IdeEditorHandle {
  getValue(): string;
  setValue(nextDoc: string): void;
  setTheme(isDark: boolean): void;
  setWordWrap(wrap: boolean): void;
  setLanguage(filename: string): void;
  setReadOnly(readOnly: boolean): void;
  goToLine(lineNumber: number, col?: number): void;
  openSearch(): void;
  focus(): void;
  dispose(): void;
}

function getExtension(filename: string): string {
  const base = filename.split(/[\\/]/u).pop()?.toLowerCase() ?? "";
  if (base === "dockerfile" || base.startsWith("dockerfile.")) return "dockerfile";
  if (base === "makefile") return "makefile";
  const idx = base.lastIndexOf(".");
  return idx >= 0 ? base.slice(idx + 1) : "";
}

export function detectLanguageLabel(filename: string): string {
  const ext = getExtension(filename);
  switch (ext) {
    case "ts":
    case "mts":
    case "cts":
      return "TypeScript";
    case "tsx":
      return "TSX";
    case "js":
    case "mjs":
    case "cjs":
      return "JavaScript";
    case "jsx":
      return "JSX";
    case "py":
    case "pyw":
    case "pyi":
      return "Python";
    case "json":
    case "jsonc":
    case "jsonl":
      return "JSON";
    case "md":
    case "mdx":
    case "markdown":
      return "Markdown";
    case "html":
    case "htm":
    case "vue":
    case "svelte":
      return "HTML";
    case "css":
    case "scss":
    case "less":
      return "CSS";
    case "rs":
      return "Rust";
    case "yml":
    case "yaml":
      return "YAML";
    case "xml":
    case "svg":
    case "plist":
      return "XML";
    case "sql":
      return "SQL";
    case "c":
    case "h":
      return "C";
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp":
    case "mm":
      return "C++";
    case "go":
      return "Go";
    case "toml":
      return "TOML";
    case "sh":
    case "bash":
    case "zsh":
      return "Shell";
    default:
      return "Plain Text";
  }
}

function languageExtensionFor(filename: string): Extension {
  const ext = getExtension(filename);
  switch (ext) {
    case "ts":
    case "mts":
    case "cts":
      return javascript({ typescript: true, jsx: false });
    case "tsx":
      return javascript({ typescript: true, jsx: true });
    case "js":
    case "mjs":
    case "cjs":
      return javascript({ typescript: false, jsx: false });
    case "jsx":
      return javascript({ typescript: false, jsx: true });
    case "py":
    case "pyw":
    case "pyi":
      return python();
    case "json":
    case "jsonc":
    case "jsonl":
      return json();
    case "md":
    case "mdx":
    case "markdown":
      return markdown();
    case "html":
    case "htm":
    case "vue":
    case "svelte":
      return html();
    case "css":
    case "scss":
    case "less":
      return css();
    case "rs":
      return rust();
    case "yml":
    case "yaml":
      return yaml();
    case "xml":
    case "svg":
    case "plist":
      return xml();
    case "sql":
      return sql();
    case "c":
    case "h":
    case "cc":
    case "cpp":
    case "cxx":
    case "hpp":
    case "mm":
      return cpp();
    case "go":
      return go();
    default:
      return [];
  }
}

const studioBaseTheme = EditorView.theme({
  "&": {
    height: "100%",
    fontSize: "12.5px",
    fontFamily:
      'ui-monospace, "JetBrains Mono", "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace',
  },
  ".cm-scroller": {
    overflow: "auto",
    lineHeight: "1.58",
  },
  ".cm-content": {
    padding: "10px 0 36px",
  },
  ".cm-gutters": {
    borderRight: "1px solid var(--remu-border, rgba(128,128,128,0.18))",
    minWidth: "42px",
  },
  ".cm-lineNumbers .cm-gutterElement": {
    padding: "0 8px 0 6px",
    fontSize: "11px",
  },
  "&.cm-focused": {
    outline: "none",
  },
  ".cm-panels": {
    backgroundColor: "var(--remu-surface, #f8fafc)",
    color: "var(--remu-ink, #0f172a)",
    borderBottom: "1px solid var(--remu-border, rgba(128,128,128,0.22))",
  },
  ".cm-search input, .cm-search button": {
    borderRadius: "5px",
    fontSize: "11.5px",
  },
});

const studioLightTheme = EditorView.theme(
  {
    "&": {
      backgroundColor: "var(--remu-surface, #ffffff)",
      color: "var(--remu-ink, #1e293b)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--remu-canvas, #f8fafc)",
      color: "var(--remu-ink-muted, #94a3b8)",
    },
    ".cm-activeLine": {
      backgroundColor: "rgba(37, 99, 235, 0.055)",
    },
    ".cm-activeLineGutter": {
      backgroundColor: "rgba(37, 99, 235, 0.08)",
      color: "var(--remu-ink, #0f172a)",
    },
  },
  { dark: false },
);

const studioDarkOverride = EditorView.theme(
  {
    "&": {
      backgroundColor: "var(--remu-canvas, #131720)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--remu-sidebar, #10141c)",
    },
    ".cm-panels": {
      backgroundColor: "#1b202b",
      color: "#e2e8f0",
    },
  },
  { dark: true },
);

function themeExtensionsFor(isDark: boolean): Extension {
  return isDark
    ? [oneDark, studioDarkOverride]
    : [studioLightTheme, syntaxHighlighting(defaultHighlightStyle, { fallback: true })];
}

export function mountCodeMirrorEditor(opts: IdeEditorMountOptions): IdeEditorHandle {
  const themeCompartment = new Compartment();
  const langCompartment = new Compartment();
  const wrapCompartment = new Compartment();
  const readOnlyCompartment = new Compartment();

  let suppressChange = false;

  const emitCursor = (state: EditorState): void => {
    if (!opts.onCursorChange) return;
    const sel = state.selection.main;
    const lineObj = state.doc.lineAt(sel.head);
    opts.onCursorChange({
      line: lineObj.number,
      col: sel.head - lineObj.from + 1,
      selChars: Math.abs(sel.to - sel.from),
      totalLines: state.doc.lines,
    });
  };

  const view = new EditorView({
    parent: opts.parent,
    state: EditorState.create({
      doc: opts.doc,
      extensions: [
        studioBaseTheme,
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightSpecialChars(),
        history(),
        foldGutter(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        rectangularSelection(),
        crosshairCursor(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        search({ top: true }),
        keymap.of([
          {
            key: "Mod-s",
            preventDefault: true,
            run: () => {
              opts.onSave?.();
              return true;
            },
          },
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...foldKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        themeCompartment.of(themeExtensionsFor(opts.isDark)),
        langCompartment.of(languageExtensionFor(opts.filename)),
        wrapCompartment.of(opts.wordWrap ? EditorView.lineWrapping : []),
        readOnlyCompartment.of(EditorState.readOnly.of(Boolean(opts.readOnly))),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !suppressChange) {
            opts.onChange(update.state.doc.toString());
          }
          if (update.selectionSet || update.docChanged) {
            emitCursor(update.state);
          }
        }),
      ],
    }),
  });

  emitCursor(view.state);

  return {
    getValue: () => view.state.doc.toString(),
    setValue: (nextDoc: string) => {
      const current = view.state.doc.toString();
      if (current === nextDoc) return;
      suppressChange = true;
      try {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: nextDoc },
        });
      } finally {
        suppressChange = false;
      }
      emitCursor(view.state);
    },
    setTheme: (isDark: boolean) => {
      view.dispatch({ effects: themeCompartment.reconfigure(themeExtensionsFor(isDark)) });
    },
    setWordWrap: (wrap: boolean) => {
      view.dispatch({
        effects: wrapCompartment.reconfigure(wrap ? EditorView.lineWrapping : []),
      });
    },
    setLanguage: (filename: string) => {
      view.dispatch({
        effects: langCompartment.reconfigure(languageExtensionFor(filename)),
      });
    },
    setReadOnly: (readOnly: boolean) => {
      view.dispatch({
        effects: readOnlyCompartment.reconfigure(EditorState.readOnly.of(readOnly)),
      });
    },
    goToLine: (lineNumber: number, col = 1) => {
      const clampedLine = Math.max(1, Math.min(view.state.doc.lines, lineNumber));
      const lineObj = view.state.doc.line(clampedLine);
      const pos = Math.min(lineObj.to, lineObj.from + Math.max(0, col - 1));
      view.dispatch({
        selection: { anchor: pos },
        effects: EditorView.scrollIntoView(pos, { y: "center" }),
      });
      view.focus();
    },
    openSearch: () => {
      openSearchPanel(view);
    },
    focus: () => view.focus(),
    dispose: () => view.destroy(),
  };
}
