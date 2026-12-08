# reMU Studio UI (`remu-studio`)

An iCodexHost (reMU)-inspired visual studio and multi-tasking workspace extension for **CodexHost** (Desktop Shell & Web).

## Highlights

- **Three Switchable Visual Themes**: *Editorial Studio* (warm paper & ink), *Ambient Fluid* (liquid glass & aura), and *Tactical Instrument* (industrial hairlines), tuned for both Light and Dark modes.
- **Custom Project, Conversation & Host Styling (iPad Parity)**:
  - 48 curated vector icons across 6 categories, 16 adaptive Light/Dark colors, 4 icon coloring modes, 7 card border styles (including animated `flowingRainbow`), and 20+ stickers.
  - Distinct icon shapes: rounded-rectangle (`squircle`) for Projects, `22×22` circles for Conversations.
  - 8 circular SVG working avatar animations for active threads + a distinct amber/violet dual-satellite relay orbit animation when a parent thread is waiting on running sub-threads.
  - Compact outward-flared connected Host Tabs in the left sidebar with horizontal wheel/drag panning and iCodexHost-compatible custom host icons, aliases, and colors.
- **Three-Tier Connected Browser Tabs & VS Code-Style Splits**:
  - Row 1 **Project Tabs** → Row 2 **Conversation Tabs** → Row 3 **Sub-Thread Tabs**, with outward-flared active tabs and full-width layout so opening the right sidebar splits only the conversation body underneath.
  - Right-click context menus on every tier to browse/add project conversations or sub-threads, rename via CodexHost's native rename dialog (CJK IME safe), customize styles, pop out to floating windows, or split.
  - Drag tabs to reorder, move across panes, or split horizontally/vertically/grid with resizable sashes.
- **Sidebar Project Task Packs (`任务包`)**:
  - Create customizable folder-like containers under any project (`New Task Pack…`), drag conversations in/out, start new chats directly inside a pack, and retain full native CodexHost row features (working animations, rename, sub-threads, context menus).
- **Smart Sub-Thread Folding & Pinnable Floating Windows**:
  - Folds sub-threads behind right-aligned numeric badges; clicking a sub-thread focuses its Tab if already open, or opens a draggable/resizable floating window with always-on-top Pin & Picture-in-Picture support.
- **Offline EmbedPDF Viewer & Inline Text Editor (CodexHost 0.38+ Ready)**:
  - Replaces default PDF previews with bundled same-origin offline **EmbedPDF v3** (PDFium WASM via Shadow DOM, zero external CDN requests, search, thumbnails, outline, annotations, signatures, theme sync).
  - Adds an inline text/code/Markdown/plain-text editor (`Edit` / `⌘E`) with line numbers, Find & Replace, `⌘S` atomic write, and optimistic concurrency conflict detection.
- **Horizontal Quota Orb Dock**:
  - Docks CodexHost 0.38+'s right-edge floating quota orb horizontally into the conversation footer bar alongside status pills and GitLab Connect, while preserving the native account quotas details popover anchored directly above the footer.

## Installation

### Option 1: Install ZIP directly in CodexHost (Recommended for sharing)

1. Download `remu-studio.zip` from the [GitHub Releases](https://github.com/mythezone/codexhost-ext-remu-studio/releases) page.
2. In CodexHost, open **Plugins** → **Install from ZIP** (or drag-and-drop `remu-studio.zip`) and enable **reMU Studio UI**.

### Option 2: Build & Install Locally from Source

```bash
npm install
npm run install:local
```

## Development

```bash
npm run typecheck   # TypeScript type-check
npm test            # Run unit tests
npm run pack        # Build dist/ and package dist-release/remu-studio.zip
```

## License

[MIT](LICENSE)
