/**
 * Single-instance CodexHost Node backend (`backend/index.mjs`) for reMU Studio UI.
 * Provides:
 * 1) Safe, atomic local text file read/write (`file.readText`, `file.writeText`) with optimistic
 *    concurrency conflict detection, plus a lazy authenticated loopback HTTP helper for large
 *    text files (> 1.35 MB up to 12 MB) so edits never trip the 2 MiB JSON-IPC frame limit.
 * 2) Local binary file read (`file.readBinary`) for absolute-path PDF previews that lack a
 *    CodexHost session download scope.
 */
import { randomBytes } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import {
  FileOpError,
  MAX_RPC_TEXT_BYTES,
  MAX_TEXT_FILE_BYTES,
  readLocalTextFile,
  resolveLocalFilePath,
  writeLocalTextFile,
  type TextFileEncoding,
} from "./file-ops.js";

interface BackendContext {
  readonly extensionId: string;
  readonly extensionDir: string;
  readonly dataDir: string;
  handle(method: string, handler: (params: unknown) => Promise<unknown> | unknown): void;
}

const MAX_BINARY_FILE_BYTES = 64 * 1024 * 1024;
const MAX_RPC_BINARY_BYTES = 1_000_000;

function isLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    return (
      (u.protocol === "http:" || u.protocol === "https:") &&
      (u.hostname === "127.0.0.1" || u.hostname === "localhost" || u.hostname === "::1")
    );
  } catch {
    return false;
  }
}

async function resolveLocalBinaryPath(rawPath: string, cwd?: string): Promise<string> {
  const candidate = resolveLocalFilePath(rawPath, cwd);
  const attempts = [candidate];
  const nfc = candidate.normalize("NFC");
  const nfd = candidate.normalize("NFD");
  if (nfc !== candidate) attempts.push(nfc);
  if (nfd !== candidate && nfd !== nfc) attempts.push(nfd);

  let real: string | undefined;
  let lastErr: unknown;
  for (const p of attempts) {
    try {
      real = await realpath(p);
      break;
    } catch (err) {
      lastErr = err;
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") throw err;
    }
  }
  if (!real) {
    const code = (lastErr as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") {
      throw new FileOpError("NOT_FOUND", `File not found: ${candidate}`);
    }
    throw lastErr instanceof Error ? lastErr : new FileOpError("STAT_FAILED", String(lastErr));
  }
  const info = await stat(real);
  if (!info.isFile()) {
    throw new FileOpError("NOT_A_FILE", "Target path is not a regular file.");
  }
  if (info.size > MAX_BINARY_FILE_BYTES) {
    throw new FileOpError("TOO_LARGE", `File exceeds ${Math.round(MAX_BINARY_FILE_BYTES / 1024 / 1024)} MB limit.`);
  }
  return real;
}

class LocalFileHttpServer {
  private server: http.Server | null = null;
  private port: number | null = null;
  private readonly token = randomBytes(16).toString("hex");
  private startPromise: Promise<{ origin: string; token: string }> | null = null;

  async ensureStarted(): Promise<{ origin: string; token: string }> {
    if (this.startPromise) return this.startPromise;
    this.startPromise = (async () => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res);
      });

      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          if (!addr || typeof addr !== "object") {
            reject(new Error("Failed to bind local file HTTP helper"));
            return;
          }
          this.server = server;
          this.port = addr.port;
          resolve();
        });
      });

      return { origin: `http://127.0.0.1:${this.port}`, token: this.token };
    })();

    this.startPromise.catch(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private setCors(req: IncomingMessage, res: ServerResponse): void {
    const origin = req.headers.origin;
    if (isLoopbackOrigin(origin) && origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Remu-Token");
    }
  }

  private async readJsonBody(req: IncomingMessage, maxBytes: number): Promise<unknown> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        throw new FileOpError("BODY_TOO_LARGE", "Request body exceeds size limit.");
      }
      chunks.push(buf);
    }
    const text = Buffer.concat(chunks, total).toString("utf8");
    return text ? JSON.parse(text) : {};
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    this.setCors(req, res);
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.method === "OPTIONS") {
      res.writeHead(204).end();
      return;
    }

    const url = new URL(req.url || "/", "http://127.0.0.1");

    if (
      req.method === "POST" &&
      (url.pathname === "/api/file/read" ||
        url.pathname === "/api/file/write" ||
        url.pathname === "/api/file/read-binary")
    ) {
      if (req.headers["x-remu-token"] !== this.token) {
        res.writeHead(403, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "Forbidden" }));
        return;
      }
      try {
        const body = (await this.readJsonBody(req, MAX_TEXT_FILE_BYTES + 256 * 1024)) as Record<
          string,
          unknown
        >;
        if (url.pathname === "/api/file/read") {
          const result = await readLocalTextFile(
            String(body.path ?? ""),
            typeof body.cwd === "string" ? body.cwd : undefined,
          );
          res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
          res.end(JSON.stringify(result));
          return;
        }
        if (url.pathname === "/api/file/read-binary") {
          const real = await resolveLocalBinaryPath(
            String(body.path ?? ""),
            typeof body.cwd === "string" ? body.cwd : undefined,
          );
          const bytes = await readFile(real);
          res.writeHead(200, {
            "Content-Type": "application/octet-stream",
            "Content-Length": bytes.byteLength,
            "Cache-Control": "no-store",
          });
          res.end(bytes);
          return;
        }
        const encoding: TextFileEncoding | undefined =
          body.encoding === "utf-8" || body.encoding === "utf-16le" || body.encoding === "utf-16be"
            ? body.encoding
            : undefined;
        const result = await writeLocalTextFile({
          path: String(body.path ?? ""),
          cwd: typeof body.cwd === "string" ? body.cwd : undefined,
          content: String(body.content ?? ""),
          expectedSha256: typeof body.expectedSha256 === "string" ? body.expectedSha256 : undefined,
          expectedMtimeMs: typeof body.expectedMtimeMs === "number" ? body.expectedMtimeMs : undefined,
          force: body.force === true,
          preserveBom: body.preserveBom === true,
          ...(encoding ? { encoding } : {}),
        });
        res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        res.end(JSON.stringify(result));
      } catch (err) {
        const code = err instanceof FileOpError ? err.code : "INTERNAL_ERROR";
        const message = err instanceof Error ? err.message : String(err);
        res
          .writeHead(code === "NOT_FOUND" ? 404 : 400, { "Content-Type": "application/json; charset=utf-8" })
          .end(JSON.stringify({ code, error: message }));
      }
      return;
    }

    res.writeHead(404).end();
  }

  async stop(): Promise<void> {
    const srv = this.server;
    this.server = null;
    this.port = null;
    this.startPromise = null;
    if (!srv) return;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      setTimeout(resolve, 300).unref();
    });
  }
}

export async function activate(ctx: BackendContext): Promise<() => Promise<void>> {
  const httpServer = new LocalFileHttpServer();

  ctx.handle("file.readText", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const filePath = typeof p.path === "string" ? p.path : "";
    const cwd = typeof p.cwd === "string" ? p.cwd : undefined;
    const result = await readLocalTextFile(filePath, cwd, MAX_TEXT_FILE_BYTES);
    if (Buffer.byteLength(result.content, "utf8") > MAX_RPC_TEXT_BYTES) {
      const info = await httpServer.ensureStarted();
      return {
        useHttp: true,
        httpOrigin: info.origin,
        token: info.token,
        absolutePath: result.absolutePath,
        size: result.size,
      };
    }
    return result;
  });

  ctx.handle("file.readBinary", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const filePath = typeof p.path === "string" ? p.path : "";
    const cwd = typeof p.cwd === "string" ? p.cwd : undefined;
    const real = await resolveLocalBinaryPath(filePath, cwd);
    const info = await stat(real);
    if (info.size > MAX_RPC_BINARY_BYTES) {
      const httpInfo = await httpServer.ensureStarted();
      return {
        useHttp: true,
        httpOrigin: httpInfo.origin,
        token: httpInfo.token,
        absolutePath: real,
        size: info.size,
      };
    }
    const bytes = await readFile(real);
    return {
      absolutePath: real,
      size: bytes.byteLength,
      base64: bytes.toString("base64"),
    };
  });

  ctx.handle("file.writeText", async (params) => {
    const p = (params && typeof params === "object" ? params : {}) as Record<string, unknown>;
    const encoding: TextFileEncoding | undefined =
      p.encoding === "utf-8" || p.encoding === "utf-16le" || p.encoding === "utf-16be"
        ? p.encoding
        : undefined;
    return await writeLocalTextFile({
      path: typeof p.path === "string" ? p.path : "",
      cwd: typeof p.cwd === "string" ? p.cwd : undefined,
      content: typeof p.content === "string" ? p.content : "",
      expectedSha256: typeof p.expectedSha256 === "string" ? p.expectedSha256 : undefined,
      expectedMtimeMs: typeof p.expectedMtimeMs === "number" ? p.expectedMtimeMs : undefined,
      force: p.force === true,
      preserveBom: p.preserveBom === true,
      ...(encoding ? { encoding } : {}),
    });
  });

  ctx.handle("file.httpInfo", async () => {
    return await httpServer.ensureStarted();
  });

  return async () => {
    await httpServer.stop();
  };
}
