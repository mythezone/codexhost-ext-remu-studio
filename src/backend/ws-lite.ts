/**
 * Lightweight, zero-dependency RFC 6455 WebSocket Client & Server for Node 20+.
 * - Client connects directly to Chrome's loopback DevTools Protocol (`ws://127.0.0.1:...`).
 * - Server upgrades loopback viewer connections for low-latency binary CDP screencast frames
 *   and bidirectional input/state events without pulling `ws` or `playwright-core` into the bundle.
 */
import { createHash, randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import http, { type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 64 * 1024 * 1024; // 64 MiB (handles full-page screenshots / large AX trees)

export interface WsLike extends EventEmitter {
  readonly readyState: number;
  send(data: string | Buffer): void;
  ping(): void;
  close(code?: number, reason?: string): void;
}

export class LiteWebSocket extends EventEmitter implements WsLike {
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  readyState: number = LiteWebSocket.OPEN;
  private buffer: Buffer = Buffer.alloc(0);
  private fragOpcode: number | null = null;
  private fragChunks: Buffer[] = [];
  private fragBytes = 0;

  constructor(
    private readonly socket: Duplex,
    private readonly isClient: boolean,
    initialData?: Buffer,
  ) {
    super();

    socket.on("data", (chunk: Buffer) => {
      this.onData(chunk);
    });
    socket.on("error", (err) => {
      if (this.readyState !== LiteWebSocket.CLOSED) {
        this.emit("error", err);
      }
      this.finishClose(1006, err.message);
    });
    socket.on("close", () => {
      this.finishClose(1006, "");
    });
    socket.on("end", () => {
      this.finishClose(1000, "");
    });

    if (initialData && initialData.byteLength > 0) {
      queueMicrotask(() => this.onData(initialData));
    }
  }

  send(data: string | Buffer): void {
    if (this.readyState !== LiteWebSocket.OPEN) return;
    if (typeof data === "string") {
      this.writeFrame(0x1, Buffer.from(data, "utf8"));
    } else {
      this.writeFrame(0x2, data);
    }
  }

  ping(payload: Buffer = Buffer.alloc(0)): void {
    if (this.readyState !== LiteWebSocket.OPEN) return;
    this.writeFrame(0x9, payload);
  }

  pong(payload: Buffer = Buffer.alloc(0)): void {
    if (this.readyState !== LiteWebSocket.OPEN) return;
    this.writeFrame(0xa, payload);
  }

  close(code = 1000, reason = ""): void {
    if (this.readyState >= LiteWebSocket.CLOSING) return;
    this.readyState = LiteWebSocket.CLOSING;
    try {
      const reasonBuf = Buffer.from(reason, "utf8").subarray(0, 120);
      const body = Buffer.alloc(2 + reasonBuf.byteLength);
      body.writeUInt16BE(code, 0);
      reasonBuf.copy(body, 2);
      this.writeFrame(0x8, body);
    } catch {
      // Ignore write error during teardown.
    }
    try {
      this.socket.end();
    } catch {
      // Ignore.
    }
    setTimeout(() => {
      try {
        this.socket.destroy();
      } catch {
        // Ignore.
      }
      this.finishClose(code, reason);
    }, 120).unref();
  }

  private finishClose(code: number, reason: string): void {
    if (this.readyState === LiteWebSocket.CLOSED) return;
    this.readyState = LiteWebSocket.CLOSED;
    this.buffer = Buffer.alloc(0);
    this.fragChunks = [];
    this.fragBytes = 0;
    this.fragOpcode = null;
    this.emit("close", code, reason);
  }

  private writeFrame(opcode: number, payload: Buffer): void {
    const len = payload.byteLength;
    const masked = this.isClient;
    let headerLen = 2;
    if (len >= 126 && len <= 65535) headerLen += 2;
    else if (len > 65535) headerLen += 8;
    if (masked) headerLen += 4;

    const frame = Buffer.allocUnsafe(headerLen + len);
    frame[0] = 0x80 | (opcode & 0x0f); // FIN=1

    let offset = 2;
    const maskBit = masked ? 0x80 : 0x00;
    if (len < 126) {
      frame[1] = maskBit | len;
    } else if (len <= 65535) {
      frame[1] = maskBit | 126;
      frame.writeUInt16BE(len, 2);
      offset = 4;
    } else {
      frame[1] = maskBit | 127;
      frame.writeBigUInt64BE(BigInt(len), 2);
      offset = 10;
    }

    if (masked) {
      const maskKey = randomBytes(4);
      maskKey.copy(frame, offset);
      offset += 4;
      for (let i = 0; i < len; i += 1) {
        frame[offset + i] = payload[i]! ^ maskKey[i & 3]!;
      }
    } else {
      payload.copy(frame, offset);
    }

    try {
      if (!this.socket.destroyed) {
        this.socket.write(frame);
      }
    } catch {
      // Handled by socket error/close listeners.
    }
  }

  private onData(chunk: Buffer): void {
    if (this.readyState === LiteWebSocket.CLOSED) return;
    this.buffer = this.buffer.byteLength === 0 ? chunk : Buffer.concat([this.buffer, chunk]);

    while (this.buffer.byteLength >= 2) {
      const b0 = this.buffer[0]!;
      const b1 = this.buffer[1]!;
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.byteLength < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.byteLength < 10) return;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(MAX_FRAME_BYTES)) {
          this.close(1009, "Message too big");
          return;
        }
        payloadLen = Number(big);
        offset = 10;
      }

      if (payloadLen > MAX_FRAME_BYTES) {
        this.close(1009, "Message too big");
        return;
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (this.buffer.byteLength < totalLen) return;

      let payload: Buffer;
      if (masked) {
        const maskKey = this.buffer.subarray(offset, offset + 4);
        offset += 4;
        payload = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i += 1) {
          payload[i] = this.buffer[offset + i]! ^ maskKey[i & 3]!;
        }
      } else {
        payload = Buffer.from(this.buffer.subarray(offset, offset + payloadLen));
      }

      this.buffer = this.buffer.subarray(totalLen);

      // Control frames (may be interleaved inside fragmented data frames)
      if (opcode === 0x8) {
        const code = payload.byteLength >= 2 ? payload.readUInt16BE(0) : 1000;
        const reason = payload.byteLength > 2 ? payload.subarray(2).toString("utf8") : "";
        if (this.readyState === LiteWebSocket.OPEN) {
          this.close(code, reason);
        } else {
          this.finishClose(code, reason);
        }
        return;
      }
      if (opcode === 0x9) {
        this.pong(payload);
        continue;
      }
      if (opcode === 0xa) {
        this.emit("pong", payload);
        continue;
      }

      // Data frames (text=0x1, binary=0x2, continuation=0x0)
      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          this.dispatchMessage(opcode, payload);
        } else {
          this.fragOpcode = opcode;
          this.fragChunks = [payload];
          this.fragBytes = payload.byteLength;
        }
      } else if (opcode === 0x0 && this.fragOpcode !== null) {
        this.fragBytes += payload.byteLength;
        if (this.fragBytes > MAX_FRAME_BYTES) {
          this.close(1009, "Fragmented message too big");
          return;
        }
        this.fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(this.fragChunks, this.fragBytes);
          const op = this.fragOpcode;
          this.fragOpcode = null;
          this.fragChunks = [];
          this.fragBytes = 0;
          this.dispatchMessage(op, full);
        }
      }
    }
  }

  private dispatchMessage(opcode: number, payload: Buffer): void {
    if (opcode === 0x1) {
      this.emit("message", payload.toString("utf8"), false);
    } else {
      this.emit("message", payload, true);
    }
  }
}

export function computeWebSocketAccept(key: string): string {
  return createHash("sha1").update(`${key}${WS_GUID}`).digest("base64");
}

/** Upgrade an incoming `http.Server` `'upgrade'` request into a `LiteWebSocket`. */
export function upgradeWebSocket(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
): LiteWebSocket | null {
  const upgrade = String(req.headers.upgrade ?? "").toLowerCase();
  const key = req.headers["sec-websocket-key"];
  if (upgrade !== "websocket" || typeof key !== "string" || !key.trim()) {
    socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return null;
  }
  const accept = computeWebSocketAccept(key.trim());
  const responseHeaders = [
    "HTTP/1.1 101 Switching Protocols",
    "Upgrade: websocket",
    "Connection: Upgrade",
    `Sec-WebSocket-Accept: ${accept}`,
    "\r\n",
  ].join("\r\n");
  socket.write(responseHeaders);
  return new LiteWebSocket(socket, false, head);
}

/** Open an outbound RFC 6455 WebSocket client connection to a loopback `ws://` URL (e.g. Chrome CDP). */
export function connectWebSocket(wsUrl: string, timeoutMs = 8000): Promise<LiteWebSocket> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(wsUrl);
    } catch (err) {
      reject(err);
      return;
    }
    if (parsed.protocol !== "ws:") {
      reject(new Error(`Only ws:// loopback endpoints are supported (got ${parsed.protocol})`));
      return;
    }

    const key = randomBytes(16).toString("base64");
    const expectedAccept = computeWebSocketAccept(key);
    let settled = false;

    const req = http.request({
      hostname: parsed.hostname,
      port: parsed.port || 80,
      path: `${parsed.pathname}${parsed.search}`,
      method: "GET",
      headers: {
        Connection: "Upgrade",
        Upgrade: "websocket",
        "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": key,
      },
    });

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new Error(`WebSocket connect timeout (${wsUrl})`));
    }, timeoutMs);
    timer.unref();

    req.on("upgrade", (res, socket, head) => {
      if (settled) {
        socket.destroy();
        return;
      }
      clearTimeout(timer);
      const gotAccept = res.headers["sec-websocket-accept"];
      if (gotAccept !== expectedAccept) {
        settled = true;
        socket.destroy();
        reject(new Error("WebSocket handshake failed: invalid Sec-WebSocket-Accept"));
        return;
      }
      settled = true;
      resolve(new LiteWebSocket(socket, true, head));
    });

    req.on("response", (res) => {
      if (settled) return;
      clearTimeout(timer);
      settled = true;
      res.resume();
      reject(new Error(`WebSocket upgrade rejected with HTTP ${res.statusCode ?? 0}`));
    });

    req.on("error", (err) => {
      if (settled) return;
      clearTimeout(timer);
      settled = true;
      reject(err);
    });

    req.end();
  });
}
