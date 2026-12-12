/**
 * Safe, atomic local text file reading & writing helpers with optimistic concurrency checks
 * (SHA-256 + mtime) and binary-file protection.
 */
import { createHash, randomUUID } from "node:crypto";
import type { Stats } from "node:fs";
import { lstat, open, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MAX_TEXT_FILE_BYTES = 12 * 1024 * 1024;
export const MAX_RPC_BINARY_BYTES = 1_000_000;
export const MAX_RPC_TEXT_BYTES = 1_350_000; // Leaves ample headroom under CodexHost's 2 MiB JSON IPC cap.

export type TextFileEncoding = "utf-8" | "utf-16le" | "utf-16be";

export interface ReadTextResult {
  readonly absolutePath: string;
  readonly content: string;
  readonly mtimeMs: number;
  readonly size: number;
  readonly sha256: string;
  readonly eol: "LF" | "CRLF";
  readonly hasBom: boolean;
  readonly encoding: TextFileEncoding;
}

export interface WriteTextInput {
  readonly path: string;
  readonly cwd?: string;
  readonly content: string;
  readonly expectedSha256?: string;
  readonly expectedMtimeMs?: number;
  readonly force?: boolean;
  readonly preserveBom?: boolean;
  readonly encoding?: TextFileEncoding;
}

export type WriteTextResult =
  | {
      readonly ok: true;
      readonly absolutePath: string;
      readonly mtimeMs: number;
      readonly size: number;
      readonly sha256: string;
    }
  | { readonly ok: false; readonly conflict: true; readonly absolutePath: string; readonly missing: true }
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
  // An uncompressed PDF may contain only printable ASCII characters.
  if (Buffer.from(bytes.subarray(0, 5)).toString("latin1") === "%PDF-") return true;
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

export function normalizeWindowsDrivePrefix(rawPath: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32") return rawPath;
  // Markdown links & file URIs commonly spell Windows drive paths with a leading slash (`/C:/foo`).
  return rawPath.replace(/^\/+(?=[A-Za-z]:[/\\])/u, "");
}

export function resolveLocalFilePath(
  rawPath: string,
  cwd?: string,
  platform: NodeJS.Platform = process.platform,
): string {
  let trimmed = rawPath.trim();
  if (!trimmed) throw new FileOpError("INVALID_PATH", "File path is empty.");
  if (trimmed.includes("\0")) throw new FileOpError("INVALID_PATH", "File path contains NUL byte.");
  if (/^file:/iu.test(trimmed)) {
    try {
      trimmed = fileURLToPath(trimmed);
    } catch {
      throw new FileOpError("INVALID_PATH", `Invalid file URI: ${trimmed}`);
    }
  } else if (/^(?:https?|data|javascript):/iu.test(trimmed)) {
    throw new FileOpError("INVALID_PATH", "Only local filesystem paths are supported.");
  }

  let expanded = normalizeWindowsDrivePrefix(trimmed, platform);
  if (expanded === "~") {
    expanded = os.homedir();
  } else if (expanded.startsWith("~/") || expanded.startsWith("~\\")) {
    expanded = path.join(os.homedir(), expanded.slice(2));
  }

  const pathOps = platform === "win32" ? path.win32 : path.posix;
  if (pathOps.isAbsolute(expanded)) {
    return pathOps.normalize(expanded);
  }
  const cleanCwd = cwd ? normalizeWindowsDrivePrefix(cwd.trim(), platform) : "";
  if (cleanCwd && pathOps.isAbsolute(cleanCwd)) {
    return pathOps.resolve(cleanCwd, expanded);
  }
  throw new FileOpError("RELATIVE_PATH_NO_CWD", "Relative path requires an active workspace directory.");
}

async function statWithUnicodeFallback(
  candidatePath: string,
): Promise<{ readonly resolvedPath: string; readonly info: Stats }> {
  const attempts = [candidatePath];
  const nfc = candidatePath.normalize("NFC");
  const nfd = candidatePath.normalize("NFD");
  if (nfc !== candidatePath) attempts.push(nfc);
  if (nfd !== candidatePath && nfd !== nfc) attempts.push(nfd);

  let firstErr: unknown;
  for (const p of attempts) {
    try {
      const info = await stat(p);
      return { resolvedPath: p, info };
    } catch (err) {
      if (firstErr === undefined) firstErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") throw err;
    }
  }
  throw firstErr;
}

export function decodeTextBuffer(rawBytes: Uint8Array): {
  readonly content: string;
  readonly encoding: TextFileEncoding;
  readonly hasBom: boolean;
} {
  // UTF-16 LE BOM (FF FE) — common on Windows (PowerShell / Notepad / MSVC).
  if (rawBytes.length >= 2 && rawBytes[0] === 0xff && rawBytes[1] === 0xfe && rawBytes.length % 2 === 0) {
    const content = new TextDecoder("utf-16le", { fatal: false }).decode(rawBytes.subarray(2));
    return { content, encoding: "utf-16le", hasBom: true };
  }
  // UTF-16 BE BOM (FE FF).
  if (rawBytes.length >= 2 && rawBytes[0] === 0xfe && rawBytes[1] === 0xff && rawBytes.length % 2 === 0) {
    const content = new TextDecoder("utf-16be", { fatal: false }).decode(rawBytes.subarray(2));
    return { content, encoding: "utf-16be", hasBom: true };
  }
  if (isProbablyBinary(rawBytes)) {
    throw new FileOpError("BINARY_FILE", "Binary files cannot be edited in the text editor.");
  }
  const hasBom =
    rawBytes.length >= 3 && rawBytes[0] === 0xef && rawBytes[1] === 0xbb && rawBytes[2] === 0xbf;
  const textBytes = hasBom ? rawBytes.subarray(3) : rawBytes;
  const content = new TextDecoder("utf-8", { fatal: false }).decode(textBytes);
  return { content, encoding: "utf-8", hasBom };
}

export function encodeTextBuffer(
  content: string,
  encoding: TextFileEncoding = "utf-8",
  preserveBom = false,
): Buffer {
  if (encoding === "utf-16le") {
    const body = Buffer.from(content, "utf16le");
    return preserveBom ? Buffer.concat([Buffer.from([0xff, 0xfe]), body]) : body;
  }
  if (encoding === "utf-16be") {
    const body = Buffer.from(content, "utf16le");
    body.swap16();
    return preserveBom ? Buffer.concat([Buffer.from([0xfe, 0xff]), body]) : body;
  }
  const body = Buffer.from(content, "utf8");
  return preserveBom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body]) : body;
}

export async function readLocalTextFile(
  rawPath: string,
  cwd?: string,
  maxBytes = MAX_TEXT_FILE_BYTES,
): Promise<ReadTextResult> {
  const initialPath = resolveLocalFilePath(rawPath, cwd);
  let absolutePath = initialPath;
  let info;
  try {
    const found = await statWithUnicodeFallback(initialPath);
    absolutePath = found.resolvedPath;
    info = found.info;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new FileOpError("NOT_FOUND", `File not found: ${initialPath}`);
    }
    if (code === "EACCES") {
      throw new FileOpError("PERMISSION_DENIED", `Permission denied: ${initialPath}`);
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
  const { content, encoding, hasBom } = decodeTextBuffer(rawBytes);
  const eol: "LF" | "CRLF" = /\r\n/u.test(content) ? "CRLF" : "LF";

  return {
    absolutePath,
    content,
    mtimeMs: info.mtimeMs,
    size: rawBytes.byteLength,
    sha256: sha256Hex(rawBytes),
    eol,
    hasBom,
    encoding,
  };
}

/** Keep every response under the Host IPC cap, including JSON escaping and base64. */
export async function readTextForRpc(rawPath: string, cwd?: string) {
  const result = await readLocalTextFile(rawPath, cwd);
  if (Buffer.byteLength(JSON.stringify(result)) <= MAX_RPC_TEXT_BYTES) return result;
  const { content, ...metadata } = result;
  return { ...metadata, chunked: true };
}

export async function readBinaryChunk(rawPath: string, offset: number, cwd?: string) {
  const { resolvedPath, info } = await statWithUnicodeFallback(resolveLocalFilePath(rawPath, cwd));
  if (!info.isFile()) throw new FileOpError("NOT_A_FILE", "Target path is not a regular file.");
  if (info.size > 64 * 1024 * 1024) throw new FileOpError("TOO_LARGE", "File exceeds 64 MiB limit.");
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > info.size) {
    throw new FileOpError("INVALID_OFFSET", "Invalid file offset.");
  }
  const file = await open(resolvedPath, "r");
  try {
    const bytes = Buffer.alloc(Math.min(MAX_RPC_BINARY_BYTES, info.size - offset));
    const { bytesRead } = await file.read(bytes, 0, bytes.length, offset);
    const current = await file.stat();
    if (current.size !== info.size || current.mtimeMs !== info.mtimeMs || bytesRead !== bytes.length) {
      throw new FileOpError("FILE_CHANGED", "File changed during the read.");
    }
    return { size: info.size, mtimeMs: info.mtimeMs, base64: bytes.toString("base64") };
  } finally {
    await file.close();
  }
}

export async function writeLocalTextFile(input: WriteTextInput): Promise<WriteTextResult> {
  const absolutePath = resolveLocalFilePath(input.path, input.cwd);
  const encoding: TextFileEncoding =
    input.encoding === "utf-16le" || input.encoding === "utf-16be" ? input.encoding : "utf-8";
  const nextBytes = encodeTextBuffer(input.content, encoding, input.preserveBom === true);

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
  if (!input.force && (input.expectedSha256 || input.expectedMtimeMs !== undefined)) {
    if (!existed) return { ok: false, conflict: true, absolutePath, missing: true };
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
