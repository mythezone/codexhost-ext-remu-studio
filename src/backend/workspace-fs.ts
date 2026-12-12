/**
 * Safe Workspace File System operations for the built-in CodeMirror 6 IDE.
 * All paths are strictly contained within the active workspace root directory
 * to prevent path traversal, and text file creation uses exclusive `wx` writes
 * so existing files are never silently overwritten.
 */
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  FileOpError,
  MAX_RPC_BINARY_BYTES,
  isProbablyBinary,
  readLocalTextFile,
  resolveLocalFilePath,
  type ReadTextResult,
} from "./file-ops.js";

const execFileAsync = promisify(execFile);

const NOISE_DIRS = new Set([
  ".git",
  "node_modules",
  ".next",
  ".nuxt",
  "dist",
  "dist-release",
  "build",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".cache",
  ".turbo",
  ".parcel-cache",
]);

const IMAGE_MIMES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ico: "image/x-icon",
};

const MAX_DIR_ENTRIES = 600;
const MAX_SEARCH_FILES = 1600;
const MAX_SEARCH_FILE_BYTES = 512 * 1024;
const MAX_IMAGE_PREVIEW_BYTES = 4 * 1024 * 1024;

export interface WorkspaceDirEntry {
  readonly name: string;
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly isDir: boolean;
  readonly size: number;
  readonly mtimeMs: number;
  readonly ext: string;
  readonly isNoise: boolean;
}

export interface WorkspaceSearchMatch {
  readonly relativePath: string;
  readonly absolutePath: string;
  readonly line: number;
  readonly col: number;
  readonly preview: string;
}

function toPosixRel(rel: string): string {
  return rel.split(path.sep).join("/");
}

/**
 * Resolves and verifies that a target path stays strictly inside `rootReal`.
 */
export async function resolveInsideWorkspace(
  rawRoot: string,
  rawRelativePath = "",
  allowRoot = false,
): Promise<{ readonly rootReal: string; readonly absolutePath: string; readonly relativePath: string }> {
  const rootAbs = resolveLocalFilePath(rawRoot);
  let rootReal: string;
  try {
    rootReal = await realpath(rootAbs);
  } catch {
    throw new FileOpError("NOT_FOUND", `Workspace root not found: ${rootAbs}`);
  }
  const rootStat = await stat(rootReal).catch(() => null);
  if (!rootStat?.isDirectory()) {
    throw new FileOpError("NOT_DIRECTORY", `Workspace root is not a directory: ${rootReal}`);
  }

  const cleanRel = rawRelativePath
    .replace(/\\/gu, "/")
    .replace(/^\/+/u, "")
    .trim();

  if (!cleanRel || cleanRel === ".") {
    if (!allowRoot) {
      throw new FileOpError("INVALID_PATH", "Target path cannot be empty or the workspace root.");
    }
    return { rootReal, absolutePath: rootReal, relativePath: "" };
  }
  if (cleanRel.includes("\0")) {
    throw new FileOpError("INVALID_PATH", "Path contains invalid NUL character.");
  }

  const candidate = path.resolve(rootReal, cleanRel);
  const relCheck = path.relative(rootReal, candidate);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    throw new FileOpError("PATH_ESCAPE", "Path escapes the workspace root directory.");
  }
  if (!relCheck && !allowRoot) {
    throw new FileOpError("INVALID_PATH", "Target path cannot be the workspace root.");
  }

  // Also verify existing nearest ancestor realpath stays inside rootReal (blocks symlink escapes).
  let probe = candidate;
  while (probe !== rootReal && !existsSync(probe)) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  if (existsSync(probe)) {
    const probeReal = await realpath(probe).catch(() => probe);
    const realRel = path.relative(rootReal, probeReal);
    if (realRel.startsWith("..") || path.isAbsolute(realRel)) {
      throw new FileOpError("PATH_ESCAPE", "Symlink target escapes the workspace root directory.");
    }
  }

  return {
    rootReal,
    absolutePath: candidate,
    relativePath: toPosixRel(relCheck),
  };
}

/** Resolve a Markdown target against its document, including in secondary project roots. */
export async function resolveWorkspaceLink(root: string, documentPath: string, href: string) {
  const target = decodeURIComponent(href.split(/[?#]/u, 1)[0]).replace(/\\/gu, "/").trim();
  if (!target || target.startsWith("/") || target.startsWith("~") || /[:\u0000-\u001f]/u.test(target)) {
    throw new FileOpError("INVALID_PATH", "Expected a relative file link.");
  }
  const dir = path.posix.dirname(documentPath.replace(/\\/gu, "/"));
  const entry = await resolveInsideWorkspace(root, path.posix.join(dir, target));
  if (!(await stat(entry.absolutePath)).isFile()) {
    throw new FileOpError("NOT_A_FILE", "Target is not a regular file.");
  }
  return entry;
}

export async function listWorkspaceDir(
  rawRoot: string,
  relDir = "",
): Promise<{ readonly root: string; readonly dir: string; readonly entries: WorkspaceDirEntry[] }> {
  const { rootReal, absolutePath, relativePath } = await resolveInsideWorkspace(rawRoot, relDir, true);
  const dirents = await readdir(absolutePath, { withFileTypes: true });

  const entries: WorkspaceDirEntry[] = [];
  for (const d of dirents) {
    if (entries.length >= MAX_DIR_ENTRIES) break;
    const name = d.name;
    const full = path.join(absolutePath, name);
    const rel = relativePath ? `${relativePath}/${name}` : name;
    let isDir = d.isDirectory();
    let size = 0;
    let mtimeMs = 0;
    try {
      const info = d.isSymbolicLink() ? await stat(full).catch(() => lstat(full)) : await lstat(full);
      isDir = info.isDirectory();
      size = isDir ? 0 : info.size;
      mtimeMs = Math.round(info.mtimeMs);
    } catch {
      continue;
    }
    const dotIdx = !isDir ? name.lastIndexOf(".") : -1;
    const ext = dotIdx > 0 ? name.slice(dotIdx + 1).toLowerCase() : "";
    entries.push({
      name,
      relativePath: rel,
      absolutePath: full,
      isDir,
      size,
      mtimeMs,
      ext,
      isNoise: isDir && NOISE_DIRS.has(name),
    });
  }

  entries.sort((a, b) => {
    if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
    if (a.isNoise !== b.isNoise) return a.isNoise ? 1 : -1;
    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });

  return { root: rootReal, dir: relativePath, entries };
}

export async function createWorkspaceTextFile(
  rawRoot: string,
  relativePath: string,
  initialContent = "",
): Promise<ReadTextResult & { readonly relativePath: string }> {
  const cleanRel = relativePath.trim();
  if (!cleanRel || cleanRel.endsWith("/") || cleanRel.endsWith("\\")) {
    throw new FileOpError("INVALID_PATH", "Please enter a valid file name.");
  }
  const { absolutePath, relativePath: normalizedRel } = await resolveInsideWorkspace(
    rawRoot,
    cleanRel,
    false,
  );
  if (existsSync(absolutePath)) {
    throw new FileOpError("ALREADY_EXISTS", `File already exists: ${normalizedRel}`);
  }
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, initialContent, { encoding: "utf8", flag: "wx" });
  const read = await readLocalTextFile(absolutePath);
  return { ...read, relativePath: normalizedRel };
}

export async function createWorkspaceDir(
  rawRoot: string,
  relativePath: string,
): Promise<{ readonly absolutePath: string; readonly relativePath: string }> {
  const { absolutePath, relativePath: normalizedRel } = await resolveInsideWorkspace(
    rawRoot,
    relativePath,
    false,
  );
  if (existsSync(absolutePath)) {
    throw new FileOpError("ALREADY_EXISTS", `Folder already exists: ${normalizedRel}`);
  }
  await mkdir(absolutePath, { recursive: true });
  return { absolutePath, relativePath: normalizedRel };
}

export async function renameWorkspaceEntry(
  rawRoot: string,
  fromRelPath: string,
  toRelPath: string,
): Promise<{ readonly fromPath: string; readonly toPath: string; readonly relativePath: string }> {
  const from = await resolveInsideWorkspace(rawRoot, fromRelPath, false);
  const to = await resolveInsideWorkspace(rawRoot, toRelPath, false);
  if (!existsSync(from.absolutePath)) {
    throw new FileOpError("NOT_FOUND", `Source path not found: ${from.relativePath}`);
  }
  if (from.absolutePath === to.absolutePath) {
    return { fromPath: from.absolutePath, toPath: to.absolutePath, relativePath: to.relativePath };
  }
  if (existsSync(to.absolutePath)) {
    throw new FileOpError("ALREADY_EXISTS", `Target already exists: ${to.relativePath}`);
  }
  await mkdir(path.dirname(to.absolutePath), { recursive: true });
  await rename(from.absolutePath, to.absolutePath);
  return { fromPath: from.absolutePath, toPath: to.absolutePath, relativePath: to.relativePath };
}

export async function deleteWorkspaceEntry(
  rawRoot: string,
  relPath: string,
): Promise<{ readonly deletedPath: string; readonly relativePath: string }> {
  const target = await resolveInsideWorkspace(rawRoot, relPath, false);
  if (!existsSync(target.absolutePath)) {
    throw new FileOpError("NOT_FOUND", `Path not found: ${target.relativePath}`);
  }
  await rm(target.absolutePath, { recursive: true, force: false });
  return { deletedPath: target.absolutePath, relativePath: target.relativePath };
}

export async function searchWorkspaceFiles(
  rawRoot: string,
  rawQuery: string,
  limit = 60,
): Promise<WorkspaceDirEntry[]> {
  const { rootReal } = await resolveInsideWorkspace(rawRoot, "", true);
  const needle = rawQuery.trim().toLowerCase();
  const maxResults = Math.max(1, Math.min(200, limit));
  const matches: WorkspaceDirEntry[] = [];
  const queue: string[] = [""];
  let visited = 0;

  while (queue.length > 0 && matches.length < maxResults && visited < MAX_SEARCH_FILES) {
    const relDir = queue.shift()!;
    const fullDir = relDir ? path.join(rootReal, relDir) : rootReal;
    let dirents;
    try {
      dirents = await readdir(fullDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const d of dirents) {
      visited += 1;
      if (visited > MAX_SEARCH_FILES) break;
      const name = d.name;
      if (d.isDirectory()) {
        if (!NOISE_DIRS.has(name) && !name.startsWith(".remu-build-")) {
          queue.push(relDir ? `${relDir}/${name}` : name);
        }
        continue;
      }
      if (!d.isFile()) continue;
      const rel = relDir ? `${relDir}/${name}` : name;
      if (!needle || rel.toLowerCase().includes(needle)) {
        const dotIdx = name.lastIndexOf(".");
        matches.push({
          name,
          relativePath: rel,
          absolutePath: path.join(rootReal, rel),
          isDir: false,
          size: 0,
          mtimeMs: 0,
          ext: dotIdx > 0 ? name.slice(dotIdx + 1).toLowerCase() : "",
          isNoise: false,
        });
        if (matches.length >= maxResults) break;
      }
    }
  }

  return matches;
}

export async function searchWorkspaceText(
  rawRoot: string,
  rawQuery: string,
  opts?: { readonly caseSensitive?: boolean; readonly limit?: number },
): Promise<WorkspaceSearchMatch[]> {
  const query = rawQuery.trim();
  if (!query) return [];
  const { rootReal } = await resolveInsideWorkspace(rawRoot, "", true);
  const caseSensitive = Boolean(opts?.caseSensitive);
  const needle = caseSensitive ? query : query.toLowerCase();
  const maxMatches = Math.max(1, Math.min(200, opts?.limit ?? 80));

  const files = await searchWorkspaceFiles(rootReal, "", MAX_SEARCH_FILES);
  const results: WorkspaceSearchMatch[] = [];

  for (const f of files) {
    if (results.length >= maxMatches) break;
    if (IMAGE_MIMES[f.ext] || f.ext === "pdf" || f.ext === "zip" || f.ext === "wasm" || f.ext === "map") {
      continue;
    }
    let info;
    try {
      info = await stat(f.absolutePath);
    } catch {
      continue;
    }
    if (!info.isFile() || info.size === 0 || info.size > MAX_SEARCH_FILE_BYTES) continue;
    let buf: Buffer;
    try {
      buf = await readFile(f.absolutePath);
    } catch {
      continue;
    }
    if (isProbablyBinary(buf)) continue;
    const text = buf.toString("utf8");
    const lines = text.split(/\r?\n/u);
    for (let i = 0; i < lines.length && results.length < maxMatches; i += 1) {
      const rawLine = lines[i];
      const hay = caseSensitive ? rawLine : rawLine.toLowerCase();
      const idx = hay.indexOf(needle);
      if (idx >= 0) {
        results.push({
          relativePath: f.relativePath,
          absolutePath: f.absolutePath,
          line: i + 1,
          col: idx + 1,
          preview: rawLine.trim().slice(0, 160),
        });
      }
    }
  }

  return results;
}

export async function readWorkspaceImagePreview(
  rawRoot: string,
  relPath: string,
): Promise<
  | { readonly dataUrl: string; readonly size: number; readonly mime: string }
  | { readonly absolutePath: string; readonly size: number; readonly mtimeMs: number; readonly mime: string }
> {
  const { absolutePath } = await resolveInsideWorkspace(rawRoot, relPath, false);
  const ext = path.extname(absolutePath).slice(1).toLowerCase();
  const mime = IMAGE_MIMES[ext];
  if (!mime) {
    throw new FileOpError("UNSUPPORTED_IMAGE", `Unsupported image type: .${ext}`);
  }
  const info = await stat(absolutePath);
  if (info.size > MAX_IMAGE_PREVIEW_BYTES) {
    throw new FileOpError("TOO_LARGE", `Image exceeds 4 MiB preview limit (${info.size} bytes).`);
  }
  if (info.size > MAX_RPC_BINARY_BYTES) {
    return { absolutePath, size: info.size, mtimeMs: info.mtimeMs, mime };
  }
  const buf = await readFile(absolutePath);
  return {
    dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
    size: buf.byteLength,
    mime,
  };
}

export async function revealWorkspacePath(targetPath: string): Promise<void> {
  const abs = resolveLocalFilePath(targetPath);
  if (!existsSync(abs)) {
    throw new FileOpError("NOT_FOUND", `Path not found: ${abs}`);
  }
  if (process.platform === "darwin") {
    await execFileAsync("open", ["-R", abs]);
  } else if (process.platform === "win32") {
    await execFileAsync("explorer.exe", [`/select,${abs}`]);
  } else {
    const info = await stat(abs).catch(() => null);
    await execFileAsync("xdg-open", [info?.isDirectory() ? abs : path.dirname(abs)]);
  }
}

export async function validateLocalDir(
  rawPath: string,
): Promise<{ readonly absolutePath: string; readonly name: string }> {
  const abs = resolveLocalFilePath(rawPath);
  let resolved: string;
  try {
    resolved = await realpath(abs);
  } catch {
    throw new FileOpError("NOT_FOUND", `Directory not found: ${abs}`);
  }
  const info = await stat(resolved).catch(() => null);
  if (!info?.isDirectory()) {
    throw new FileOpError("NOT_DIRECTORY", `Not a directory: ${resolved}`);
  }
  return {
    absolutePath: resolved,
    name: path.basename(resolved) || resolved,
  };
}

export interface LocalSubdirListResult {
  readonly ok: true;
  readonly currentDir: string;
  readonly parentDir: string | null;
  readonly homeDir: string;
  readonly dirs: readonly { readonly name: string; readonly path: string }[];
}

export async function listLocalSubdirectories(
  rawDir?: string,
  includeHidden = false,
): Promise<LocalSubdirListResult> {
  const homeDir = os.homedir();
  const target = rawDir && rawDir.trim() ? resolveLocalFilePath(rawDir) : homeDir;
  let resolved: string;
  try {
    resolved = await realpath(target);
  } catch {
    throw new FileOpError("NOT_FOUND", `Directory not found: ${target}`);
  }
  const info = await stat(resolved).catch(() => null);
  if (!info?.isDirectory()) {
    throw new FileOpError("NOT_DIRECTORY", `Not a directory: ${resolved}`);
  }

  const dirents = await readdir(resolved, { withFileTypes: true });
  const dirs: Array<{ name: string; path: string }> = [];
  for (const d of dirents) {
    if (!includeHidden && d.name.startsWith(".")) continue;
    const full = path.join(resolved, d.name);
    let isDir = d.isDirectory();
    if (!isDir && d.isSymbolicLink()) {
      const targetStat = await stat(full).catch(() => null);
      isDir = Boolean(targetStat?.isDirectory());
    }
    if (!isDir) continue;
    dirs.push({ name: d.name, path: full });
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  const parent = path.dirname(resolved);
  return {
    ok: true,
    currentDir: resolved,
    parentDir: parent && parent !== resolved ? parent : null,
    homeDir,
    dirs: dirs.slice(0, 400),
  };
}

export type LocalDirPickerJobState =
  | { readonly status: "pending" }
  | { readonly status: "done"; readonly path: string; readonly name: string }
  | { readonly status: "cancelled" }
  | { readonly status: "error"; readonly error: string };

interface ActivePickerJob {
  readonly id: string;
  state: LocalDirPickerJobState;
  child: ChildProcess | null;
  timeoutTimer: ReturnType<typeof setTimeout> | null;
  cleanupTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Non-blocking OS folder picker job manager.
 *
 * CodexHost's extension backend enforces a strict 10-second RPC timeout and SIGKILLs
 * the entire backend worker if any handler exceeds 10s. Running `osascript` /
 * `FolderBrowserDialog` synchronously inside an RPC handler would SIGKILL the backend
 * whenever the user spends >10s choosing a folder. Instead, `start()` spawns the picker
 * and returns a `jobId` in <20ms while the UI polls `poll(jobId)` until resolved.
 */
export class LocalDirPickerManager {
  private readonly jobs = new Map<string, ActivePickerJob>();

  start(prompt = "Select a local folder to add to this project", defaultPath?: string): {
    readonly ok: true;
    readonly jobId: string;
  } {
    // Cancel any stale pending picker so multiple dialogs never stack on screen.
    for (const job of this.jobs.values()) {
      if (job.state.status === "pending") {
        this.finishJob(job, { status: "cancelled" });
      }
    }

    const id = randomUUID();
    const job: ActivePickerJob = {
      id,
      state: { status: "pending" },
      child: null,
      timeoutTimer: null,
      cleanupTimer: null,
    };
    this.jobs.set(id, job);

    let safeDefault: string | undefined;
    if (defaultPath && defaultPath.trim()) {
      const candidate = resolveLocalFilePath(defaultPath);
      if (existsSync(candidate)) safeDefault = candidate;
    }

    const runSpawn = (cmd: string, args: string[], fallback?: () => void): void => {
      let stdout = "";
      let stderr = "";
      let child: ChildProcess;
      try {
        child = spawn(cmd, args, {
          stdio: ["ignore", "pipe", "pipe"],
          windowsHide: true,
        });
      } catch (err) {
        if (fallback) {
          fallback();
          return;
        }
        this.finishJob(job, {
          status: "error",
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      job.child = child;
      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.once("error", (err: NodeJS.ErrnoException) => {
        if (err?.code === "ENOENT" && fallback) {
          fallback();
          return;
        }
        this.finishJob(job, {
          status: "error",
          error: err?.message || `Failed to launch ${cmd}`,
        });
      });
      child.once("close", async (code) => {
        if (job.state.status !== "pending") return;
        const rawOut = stdout.trim().replace(/[/\\]+$/u, "");
        if (code === 0 && rawOut) {
          try {
            const validated = await validateLocalDir(rawOut);
            this.finishJob(job, {
              status: "done",
              path: validated.absolutePath,
              name: validated.name,
            });
          } catch (err) {
            this.finishJob(job, {
              status: "error",
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return;
        }
        const errText = stderr.trim();
        if (
          code === 0 ||
          /-128\b/u.test(errText) ||
          /user cancel/iu.test(errText) ||
          !errText
        ) {
          this.finishJob(job, { status: "cancelled" });
        } else {
          this.finishJob(job, { status: "error", error: errText });
        }
      });
    };

    const safePrompt = prompt.replace(/["\\]/gu, " ").trim() || "Select folder";
    if (process.platform === "darwin") {
      const locClause = safeDefault
        ? ` default location POSIX file "${safeDefault.replace(/["\\]/gu, "")}"`
        : "";
      runSpawn("osascript", [
        "-e",
        "activate",
        "-e",
        `POSIX path of (choose folder with prompt "${safePrompt}"${locClause})`,
      ]);
    } else if (process.platform === "win32") {
      const escapedDefault = safeDefault ? safeDefault.replace(/'/gu, "''") : "";
      const script = [
        "Add-Type -AssemblyName System.Windows.Forms;",
        "$f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; $f.TopLevel = $true;",
        "$d = New-Object System.Windows.Forms.FolderBrowserDialog;",
        "$d.ShowNewFolderButton = $true;",
        ...(escapedDefault ? [`$d.SelectedPath = '${escapedDefault}';`] : []),
        "if ($d.ShowDialog($f) -eq 'OK') { Write-Output $d.SelectedPath }",
      ].join(" ");
      runSpawn("powershell.exe", ["-NoProfile", "-STA", "-Command", script]);
    } else {
      runSpawn(
        "zenity",
        ["--file-selection", "--directory", `--title=${safePrompt}`],
        () => {
          runSpawn("kdialog", ["--getexistingdirectory", safeDefault || os.homedir()]);
        },
      );
    }

    // Safety cap: reap abandoned picker processes after 5 minutes.
    job.timeoutTimer = setTimeout(() => {
      if (job.state.status === "pending") {
        this.finishJob(job, { status: "cancelled" });
      }
    }, 5 * 60_000);
    job.timeoutTimer.unref();

    return { ok: true, jobId: id };
  }

  poll(jobId: string): LocalDirPickerJobState {
    const job = this.jobs.get(jobId);
    if (!job) return { status: "cancelled" };
    return job.state;
  }

  cancel(jobId: string): void {
    const job = this.jobs.get(jobId);
    if (!job) return;
    this.finishJob(job, { status: "cancelled" });
  }

  dispose(): void {
    for (const job of this.jobs.values()) {
      this.finishJob(job, { status: "cancelled" });
      if (job.cleanupTimer) clearTimeout(job.cleanupTimer);
    }
    this.jobs.clear();
  }

  private finishJob(job: ActivePickerJob, nextState: LocalDirPickerJobState): void {
    if (job.timeoutTimer) {
      clearTimeout(job.timeoutTimer);
      job.timeoutTimer = null;
    }
    if (job.child && job.child.exitCode === null && !job.child.killed) {
      try {
        job.child.kill("SIGTERM");
      } catch {
        // Ignore kill failures.
      }
    }
    job.child = null;
    if (job.state.status === "pending") {
      job.state = nextState;
    }
    if (!job.cleanupTimer) {
      job.cleanupTimer = setTimeout(() => {
        this.jobs.delete(job.id);
      }, 60_000);
      job.cleanupTimer.unref();
    }
  }
}
