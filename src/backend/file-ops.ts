/**
 * Safe, atomic local text file reading & writing helpers with optimistic concurrency checks
 * (SHA-256 + mtime) and binary-file protection.
 */
import { createHash, randomUUID } from "node:crypto";
import { lstat, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export const MAX_TEXT_FILE_BYTES = 12 * 1024 * 1024;
export const MAX_RPC_TEXT_BYTES = 1_350_000; // Leaves ample headroom under CodexHost's 2 MiB JSON IPC cap.

export interface ReadTextResult {
  readonly absolutePath: string;
  readonly content: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly sha256: string;
  readonly eol: "LF" | "CRLF";
  readonly hasBom: boolean;
}

export interface WriteTextInput {
  readonly path: string;
  readonly cwd?: string;
  readonly content: string;
  readonly expectedSha256?: string;
  readonly expectedMtimeMs?: number;
  readonly force?: boolean;
  readonly preserveBom?: boolean;
}

export type WriteTextResult =
  | {
      readonly ok: true;
      readonly absolutePath: string;
      readonly mtimeMs: number;
      readonly size: number;
      readonly sha256: string;
    }
  | {
      readonly ok: false;
      readonly conflict: true;
      readonly absolutePath: string;
      readonly currentSha256: string;
      readonly currentMtimeMs: number;
      readonly currentSize: number;
    };

export class FileOpError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "FileOpError";
  }
}

const WINDOWS_RENAME_RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

async function renameWithWindowsRetry(srcPath: string, dstPath: string): Promise<void> {
  const maxAttempts = process.platform === "win32" ? 6 : 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await rename(srcPath, dstPath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code ?? "";
      if (attempt >= maxAttempts || !WINDOWS_RENAME_RETRY_CODES.has(code)) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, attempt * 35));
    }
  }
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function isProbablyBinary(bytes: Uint8Array): boolean {
  const sampleLen = Math.min(bytes.length, 8192);
  let suspicious = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = bytes[i];
    if (b === 0) return true;
    // Count non-whitespace ASCII control bytes.
    if (b < 7 || (b > 14 && b < 32)) suspicious += 1;
  }
  return sampleLen > 0 && suspicious / sampleLen > 0.3;
}

export function resolveLocalFilePath(rawPath: string, cwd?: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) throw new FileOpError("INVALID_PATH", "File path is empty.");
  if (trimmed.includes("\0")) throw new FileOpError("INVALID_PATH", "File path contains NUL byte.");
  if (/^(?:https?|file|data|javascript):/iu.test(trimmed)) {
    throw new FileOpError("INVALID_PATH", "Only local filesystem paths are supported.");
  }

  let expanded = trimmed;
  if (expanded === "~") {
    expanded = os.homedir();
  } else if (expanded.startsWith("~/") || expanded.startsWith("~\\")) {
    expanded = path.join(os.homedir(), expanded.slice(2));
  }

  if (path.isAbsolute(expanded)) {
    return path.normalize(expanded);
  }
  if (cwd && path.isAbsolute(cwd.trim())) {
    return path.resolve(cwd.trim(), expanded);
  }
  throw new FileOpError("RELATIVE_PATH_NO_CWD", "Relative path requires an active workspace directory.");
}

export async function readLocalTextFile(
  rawPath: string,
  cwd?: string,
  maxBytes = MAX_TEXT_FILE_BYTES,
): Promise<ReadTextResult> {
  const absolutePath = resolveLocalFilePath(rawPath, cwd);
  let info;
  try {
    info = await stat(absolutePath);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new FileOpError("NOT_FOUND", `File not found: ${absolutePath}`);
    }
    if (code === "EACCES") {
      throw new FileOpError("PERMISSION_DENIED", `Permission denied: ${absolutePath}`);
    }
    throw new FileOpError("STAT_FAILED", err instanceof Error ? err.message : String(err));
  }

  if (!info.isFile()) {
    throw new FileOpError("NOT_A_FILE", `Path is not a regular file: ${absolutePath}`);
  }
  if (info.size > maxBytes) {
    throw new FileOpError(
      "FILE_TOO_LARGE",
      `File (${(info.size / (1024 * 1024)).toFixed(2)} MB) exceeds editable limit (${(maxBytes / (1024 * 1024)).toFixed(1)} MB).`,
    );
  }

  const rawBytes = await readFile(absolutePath);
  if (isProbablyBinary(rawBytes)) {
    throw new FileOpError("BINARY_FILE", "Binary files cannot be edited in the text editor.");
  }

  const hasBom =
    rawBytes.length >= 3 && rawBytes[0] === 0xef && rawBytes[1] === 0xbb && rawBytes[2] === 0xbf;
  const textBytes = hasBom ? rawBytes.subarray(3) : rawBytes;
  const content = new TextDecoder("utf-8", { fatal: false }).decode(textBytes);
  const eol: "LF" | "CRLF" = /\r\n/u.test(content) ? "CRLF" : "LF";

  return {
    absolutePath,
    content,
    mtimeMs: info.mtimeMs,
    size: rawBytes.byteLength,
    sha256: sha256Hex(rawBytes),
    eol,
    hasBom,
  };
}

export async function writeLocalTextFile(input: WriteTextInput): Promise<WriteTextResult> {
  const absolutePath = resolveLocalFilePath(input.path, input.cwd);
  const encodedBody = Buffer.from(input.content, "utf8");
  const nextBytes = input.preserveBom
    ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), encodedBody])
    : encodedBody;

  if (nextBytes.byteLength > MAX_TEXT_FILE_BYTES) {
    throw new FileOpError(
      "FILE_TOO_LARGE",
      `Content exceeds maximum save size (${(MAX_TEXT_FILE_BYTES / (1024 * 1024)).toFixed(1)} MB).`,
    );
  }

  let existingMode = 0o644;
  let targetWritePath = absolutePath;
  let existed = false;

  try {
    const linkStat = await lstat(absolutePath);
    existed = true;
    if (linkStat.isSymbolicLink()) {
      targetWritePath = await realpath(absolutePath);
      const realStat = await stat(targetWritePath);
      if (!realStat.isFile()) {
        throw new FileOpError("NOT_A_FILE", `Symlink target is not a file: ${absolutePath}`);
      }
      existingMode = realStat.mode & 0o777;
    } else if (!linkStat.isFile()) {
      throw new FileOpError("NOT_A_FILE", `Target path is not a regular file: ${absolutePath}`);
    } else {
      existingMode = linkStat.mode & 0o777;
    }
  } catch (err) {
    if (err instanceof FileOpError) throw err;
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code !== "ENOENT") {
      throw new FileOpError("STAT_FAILED", err instanceof Error ? err.message : String(err));
    }
  }

  // Optimistic concurrency guard: never silently overwrite concurrent edits by an Agent or external IDE.
  if (existed && !input.force && (input.expectedSha256 || input.expectedMtimeMs !== undefined)) {
    const [curStat, curBytes] = await Promise.all([stat(targetWritePath), readFile(targetWritePath)]);
    const curSha = sha256Hex(curBytes);
    const shaChanged = Boolean(input.expectedSha256 && curSha !== input.expectedSha256);
    const mtimeChanged =
      !input.expectedSha256 &&
      input.expectedMtimeMs !== undefined &&
      Math.abs(curStat.mtimeMs - input.expectedMtimeMs) > 2;
    if (shaChanged || mtimeChanged) {
      return {
        ok: false,
        conflict: true,
        absolutePath,
        currentSha256: curSha,
        currentMtimeMs: curStat.mtimeMs,
        currentSize: curBytes.byteLength,
      };
    }
  }

  // Atomic sibling temp file + rename in the resolved target directory.
  const dir = path.dirname(targetWritePath);
  const tmpPath = path.join(dir, `.remu-edit-${randomUUID()}.tmp`);
  try {
    await writeFile(tmpPath, nextBytes, { mode: existingMode });
    await renameWithWindowsRetry(tmpPath, targetWritePath);
  } catch (err) {
    await unlink(tmpPath).catch(() => undefined);
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "EACCES" || code === "EROFS") {
      throw new FileOpError("PERMISSION_DENIED", `Cannot write file (permission denied): ${absolutePath}`);
    }
    throw new FileOpError("WRITE_FAILED", err instanceof Error ? err.message : String(err));
  }

  const savedStat = await stat(targetWritePath);
  return {
    ok: true,
    absolutePath,
    mtimeMs: savedStat.mtimeMs,
    size: nextBytes.byteLength,
    sha256: sha256Hex(nextBytes),
  };
}
