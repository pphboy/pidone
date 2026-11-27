import { constants } from "node:fs";
import { mkdir, open, rename, unlink, lstat } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";

const FILE_SIZE = 10 * 1024 * 1024;
const TAIL_SIZE = 128 * 1024;
const QUEUE_LIMIT = 2 * 1024 * 1024;
const SNAPSHOT_LIMIT = 8;

type Part = { handle: FileHandle; size: number };

/** Process output mirror. All file mutations and snapshot acquisition are serialized. */
export class ServiceLogs {
  private chain: Promise<void> = Promise.resolve();
  private queued = 0;
  private failed = false;
  private snapshots = 0;
  private currentSize = 0;
  private readonly dir: string;
  private restore?: () => void;

  constructor(dataDir: string, private readonly fileSize = FILE_SIZE) {
    this.dir = join(dataDir, "logs");
  }
  private path(index: number) { return join(this.dir, index ? `pidone.log.${index}` : "pidone.log"); }
  private async safeOpen(index: number, flags: number) {
    const handle = await open(this.path(index), flags | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
    try {
      if (!(await handle.stat()).isFile()) throw new Error("Not a regular log file");
      return handle;
    } catch (error) { await handle.close(); throw error; }
  }
  async init() {
    try {
      await mkdir(this.dir, { recursive: true, mode: 0o700 });
      if (!(await lstat(this.dir)).isDirectory()) throw new Error("Invalid log directory");
      const file = await this.safeOpen(0, constants.O_CREAT | constants.O_WRONLY | constants.O_APPEND);
      try { this.currentSize = (await file.stat()).size; } finally { await file.close(); }
      if (this.currentSize > this.fileSize) throw new Error("Invalid log size");
    } catch (error) { this.failed = true; throw error; }
  }
  private serialize<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.chain.then(fn);
    this.chain = result.then(() => {}, () => {});
    return result;
  }
  append(data: Buffer) {
    if (this.failed || !data.length) return;
    if (data.length > QUEUE_LIMIT - this.queued) { this.failed = true; return; }
    const copy = Buffer.from(data);
    this.queued += copy.length;
    void this.serialize(async () => {
      try {
        if (this.failed) return;
        let offset = 0;
        while (offset < copy.length) {
          if (this.currentSize === this.fileSize) await this.rotate();
          const length = Math.min(copy.length - offset, this.fileSize - this.currentSize);
          const file = await this.safeOpen(0, constants.O_WRONLY | constants.O_APPEND);
          try {
            let written = 0;
            while (written < length) {
              const result = await file.write(copy, offset + written, length - written);
              if (!result.bytesWritten) throw new Error("Short log write");
              written += result.bytesWritten;
              this.currentSize += result.bytesWritten;
            }
          } finally { await file.close(); }
          offset += length;
        }
      } catch { this.failed = true; } finally { this.queued -= copy.length; }
    });
  }
  private async rotate() {
    await unlink(this.path(4)).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    for (let i = 3; i >= 0; i--) {
      await rename(this.path(i), this.path(i + 1)).catch((error: NodeJS.ErrnoException) => { if (error.code !== "ENOENT") throw error; });
    }
    const file = await this.safeOpen(0, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY);
    await file.close();
    this.currentSize = 0;
  }
  install() {
    const stdout = process.stdout.write;
    const stderr = process.stderr.write;
    const wrap = (original: typeof stdout, stream: NodeJS.WriteStream) => {
      const logs = this;
      return function (this: NodeJS.WriteStream, chunk: any, ...args: any[]) {
        const result = (original as any).call(stream, chunk, ...args);
        try {
          const encoding = typeof args[0] === "string" ? args[0] as BufferEncoding : "utf8";
          const length = typeof chunk === "string" ? Buffer.byteLength(chunk, encoding) : chunk.byteLength;
          if (length > QUEUE_LIMIT - logs.queued) logs.failed = true;
          else logs.append(typeof chunk === "string" ? Buffer.from(chunk, encoding) : chunk);
        } catch { logs.failed = true; }
        return result;
      } as typeof stdout;
    };
    const out = wrap(stdout, process.stdout);
    const err = wrap(stderr, process.stderr);
    process.stdout.write = out;
    process.stderr.write = err;
    this.restore = () => {
      if (process.stdout.write === out) process.stdout.write = stdout;
      if (process.stderr.write === err) process.stderr.write = stderr;
    };
  }
  async close() { this.restore?.(); await this.chain; }
  async snapshot() {
    return this.serialize(async () => {
      if (this.snapshots >= SNAPSHOT_LIMIT) throw new Error("Too many log snapshots");
      const parts: Part[] = [];
      try {
        for (let i = 4; i >= 0; i--) {
          let handle: FileHandle;
          try { handle = await this.safeOpen(i, constants.O_RDONLY); }
          catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") continue; throw error; }
          try { parts.push({ handle, size: (await handle.stat()).size }); } catch (error) { await handle.close(); throw error; }
        }
      } catch (error) { await Promise.all(parts.map(p => p.handle.close())); throw error; }
      this.snapshots++;
      let released = false;
      const release = async () => {
        if (released) return;
        released = true;
        try { await Promise.all(parts.map(p => p.handle.close())); } finally { this.snapshots--; }
      };
      return { parts, size: parts.reduce((n, p) => n + p.size, 0), incomplete: this.failed, release };
    });
  }
  async tail() { return (await this.tailWithStatus()).text; }
  async tailWithStatus() {
    const snapshot = await this.snapshot();
    try {
      let skip = Math.max(0, snapshot.size - TAIL_SIZE);
      const chunks: Buffer[] = [];
      for (const part of snapshot.parts) {
        const start = Math.min(skip, part.size); skip -= start;
        const length = part.size - start;
        if (!length) continue;
        const buffer = Buffer.allocUnsafe(length);
        let read = 0;
        while (read < length) {
          const result = await part.handle.read(buffer, read, length - read, start + read);
          if (!result.bytesRead) throw new Error("Short log read");
          read += result.bytesRead;
        }
        chunks.push(buffer);
      }
      const bytes = Buffer.concat(chunks);
      let start = 0;
      if (snapshot.size > TAIL_SIZE) {
        while (start < bytes.length && (bytes[start]! & 0xc0) === 0x80) start++;
      }
      return { text: bytes.subarray(start).toString("utf8"), incomplete: snapshot.incomplete };
    } finally { await snapshot.release(); }
  }
  stream(snapshot: Awaited<ReturnType<ServiceLogs["snapshot"]>>) {
    async function* generate() {
      try {
        for (const part of snapshot.parts) {
          let position = 0;
          while (position < part.size) {
            const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, part.size - position));
            const { bytesRead } = await part.handle.read(buffer, 0, buffer.length, position);
            if (!bytesRead) throw new Error("Short log read");
            position += bytesRead;
            yield buffer.subarray(0, bytesRead);
          }
        }
      } finally { await snapshot.release(); }
    }
    const stream = Readable.from(generate());
    stream.once("close", () => { void snapshot.release(); });
    return stream;
  }
}
