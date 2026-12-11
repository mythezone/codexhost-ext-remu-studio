/**
 * Shared browser-safe types for reMU Agent Browser (cross-project persistent Chrome/CDP engine,
 * built-in MCP Server + HTTP/CLI bridge, visual Cookies/Profile manager, JS dialogs,
 * file chooser, and Downloads manager).
 */

export type BrowserDialogType = "alert" | "confirm" | "prompt" | "beforeunload";

export interface BrowserTabInfo {
  readonly id: string;
  readonly targetId: string;
  readonly url: string;
  readonly title: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly isPopup: boolean;
  readonly openerTabId?: string;
  readonly agentControlled: boolean;
  readonly agentLastAction?: string;
  readonly agentLastActionAt?: number;
}

export interface BrowserDialogInfo {
  readonly id: string;
  readonly tabId: string;
  readonly type: BrowserDialogType;
  readonly message: string;
  readonly defaultPrompt: string;
  readonly url: string;
  readonly openedAt: number;
}

export interface BrowserFileChooserInfo {
  readonly id: string;
  readonly tabId: string;
  readonly mode: "selectSingle" | "selectMultiple";
  readonly frameId?: string;
  readonly backendNodeId?: number;
  readonly openedAt: number;
}

export type BrowserDownloadState =
  | "pending_confirm"
  | "in_progress"
  | "completed"
  | "canceled";

export interface BrowserDownloadItem {
  readonly guid: string;
  readonly tabId?: string;
  readonly url: string;
  readonly suggestedFilename: string;
  readonly savedPath?: string;
  readonly downloadDir: string;
  readonly state: BrowserDownloadState;
  readonly receivedBytes: number;
  readonly totalBytes: number;
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly error?: string;
}

export interface BrowserCookieItem {
  readonly name: string;
  readonly value: string;
  readonly domain: string;
  readonly path: string;
  readonly expires: number;
  readonly size?: number;
  readonly httpOnly: boolean;
  readonly secure: boolean;
  readonly session: boolean;
  readonly sameSite?: "Strict" | "Lax" | "None";
}

export interface BrowserProfileInfo {
  readonly id: string;
  readonly name: string;
  readonly dir: string;
  readonly active: boolean;
}

export interface BrowserConsoleEntry {
  readonly level: "log" | "info" | "warn" | "error" | "debug";
  readonly text: string;
  readonly url?: string;
  readonly line?: number;
  readonly timestamp: number;
}

export interface BrowserNetworkEntry {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly resourceType?: string;
  readonly status?: number;
  readonly mimeType?: string;
  readonly failed?: boolean;
  readonly errorText?: string;
  readonly timestamp: number;
}

export interface BrowserAgentActivity {
  readonly active: boolean;
  readonly tabId?: string;
  readonly action?: string;
  readonly source?: "mcp" | "cli" | "http";
  readonly updatedAt: number;
}

export interface BrowserStatusSnapshot {
  readonly running: boolean;
  readonly launching: boolean;
  readonly error?: string;
  readonly executablePath?: string;
  readonly activeProfile: string;
  readonly profiles: readonly BrowserProfileInfo[];
  readonly cdpPort: number | null;
  readonly cdpUrl: string | null;
  readonly cdpWsUrl: string | null;
  readonly bridgeOrigin: string | null;
  readonly bridgeWsUrl: string | null;
  readonly bridgeToken: string | null;
  readonly mcpUrl: string | null;
  readonly mcpStdioScript: string | null;
  readonly cliScript: string | null;
  readonly downloadDir: string;
  readonly confirmDownloads: boolean;
  readonly tabs: readonly BrowserTabInfo[];
  readonly activeTabId: string | null;
  readonly pendingDialog: BrowserDialogInfo | null;
  readonly pendingFileChooser: BrowserFileChooserInfo | null;
  readonly downloads: readonly BrowserDownloadItem[];
  readonly agentActivity: BrowserAgentActivity | null;
}

export interface BrowserMcpConfigSnippets {
  readonly cdpUrl: string | null;
  readonly mcpHttpUrl: string | null;
  readonly mcpStdioScript: string | null;
  readonly cliScript: string | null;
  readonly codexToml: string;
  readonly claudeJson: string;
  readonly playwrightMcpJson: string;
  readonly chromeDevtoolsMcpJson: string;
  readonly cliQuickRef: string;
}

export interface BrowserStorageState {
  readonly cookies: ReadonlyArray<{
    readonly name: string;
    readonly value: string;
    readonly domain: string;
    readonly path: string;
    readonly expires: number;
    readonly httpOnly: boolean;
    readonly secure: boolean;
    readonly sameSite?: "Strict" | "Lax" | "None";
  }>;
  readonly origins: ReadonlyArray<{
    readonly origin: string;
    readonly localStorage: ReadonlyArray<{ readonly name: string; readonly value: string }>;
  }>;
}

export interface BrowserSnapshotNode {
  readonly ref: string;
  readonly role: string;
  readonly name: string;
  readonly value?: string;
  readonly checked?: boolean;
  readonly disabled?: boolean;
  readonly focused?: boolean;
  readonly level?: number;
  readonly depth: number;
  readonly backendDOMNodeId?: number;
}

export interface BrowserPageSnapshot {
  readonly tabId: string;
  readonly url: string;
  readonly title: string;
  readonly text: string;
  readonly nodeCount: number;
  readonly pendingDialog: BrowserDialogInfo | null;
  readonly recentDownloads: readonly BrowserDownloadItem[];
}

export type BrowserInputEvent =
  | {
      readonly kind: "mouse";
      readonly action: "down" | "up" | "move";
      readonly x: number;
      readonly y: number;
      readonly button: "none" | "left" | "middle" | "right";
      readonly clickCount: number;
      readonly modifiers: number;
    }
  | {
      readonly kind: "wheel";
      readonly x: number;
      readonly y: number;
      readonly deltaX: number;
      readonly deltaY: number;
      readonly modifiers: number;
    }
  | {
      readonly kind: "key";
      readonly action: "down" | "up";
      readonly key: string;
      readonly code: string;
      readonly keyCode: number;
      readonly modifiers: number;
      readonly text?: string;
    }
  | {
      readonly kind: "text";
      readonly text: string;
    };
