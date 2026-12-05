// Text bigger than one request answer travels in pieces: the reader asks again with the
// returned offset until `done`.
import { randomBytes } from "node:crypto";
import { CHUNK } from "../shared/protocol";

export { CHUNK };

export interface Chunk {
  chunk: string;
  /** Where the next piece starts. */
  offset: number;
  total: number;
  done: boolean;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

export function sliceChunk(text: string, offset: number): Chunk {
  const start = Math.max(0, Math.min(offset, text.length));
  let end = Math.min(text.length, start + CHUNK);
  // A surrogate pair is two UTF-16 units: a piece never ends between them.
  if (end < text.length && isHighSurrogate(text.charCodeAt(end - 1))) end--;
  return { chunk: text.slice(start, end), offset: end, total: text.length, done: end >= text.length };
}

const IDLE_MS = 60_000;
/** Base64 of a 50 MB zip, with room to spare. */
const DEFAULT_CAP = 70 * 1024 * 1024;

/** Collects an upload sent in parts (e.g. an imported zip as base64). */
export class UploadBuffer {
  private buffers = new Map<string, { parts: string[]; size: number; at: number }>();

  constructor(private readonly cap = DEFAULT_CAP) {}

  begin(): string {
    this.sweep();
    const id = randomBytes(8).toString("hex");
    this.buffers.set(id, { parts: [], size: 0, at: Date.now() });
    return id;
  }

  append(id: string, part: string): void {
    const buffer = this.get(id);
    if (buffer.size + part.length > this.cap) {
      this.buffers.delete(id);
      throw new Error("The upload is too big");
    }
    buffer.parts.push(part);
    buffer.size += part.length;
    buffer.at = Date.now();
  }

  take(id: string): string {
    const buffer = this.get(id);
    this.buffers.delete(id);
    return buffer.parts.join("");
  }

  private get(id: string) {
    const buffer = this.buffers.get(id);
    if (!buffer) throw new Error(`No upload ${id}`);
    return buffer;
  }

  private sweep(): void {
    const now = Date.now();
    for (const [id, buffer] of this.buffers) if (now - buffer.at > IDLE_MS) this.buffers.delete(id);
  }
}

/**
 * Entries kept for a while (`ttlMs`) and within a size budget (`maxSize`, in characters): when a new one
 * does not fit, the oldest go first. One entry bigger than the whole budget is kept alone.
 */
export class BoundedCache<V> {
  private items = new Map<string, { value: V; size: number; at: number }>();
  private total = 0;

  constructor(private readonly options: { ttlMs: number; maxSize: number; now: () => number }) {}

  /** What the entries hold together, in characters. */
  get size(): number {
    return this.total;
  }

  get(key: string): V | undefined {
    this.sweep();
    return this.items.get(key)?.value;
  }

  /** When `key` was stored, or undefined. */
  storedAt(key: string): number | undefined {
    return this.items.get(key)?.at;
  }

  set(key: string, value: V, size: number): void {
    this.delete(key);
    this.sweep();
    for (const [oldest] of this.items) {
      if (this.total + size <= this.options.maxSize) break;
      this.delete(oldest);
    }
    this.items.set(key, { value, size, at: this.options.now() });
    this.total += size;
  }

  delete(key: string): void {
    const found = this.items.get(key);
    if (!found) return;
    this.items.delete(key);
    this.total -= found.size;
  }

  private sweep(): void {
    const now = this.options.now();
    for (const [key, entry] of this.items) if (now - entry.at > this.options.ttlMs) this.delete(key);
  }
}

/** A piece of one transfer: `transfer` names the snapshot every piece of one read comes from. */
export type TransferPiece<M> = Chunk & { transfer: string } & M;

/**
 * Chunked reads, each over a snapshot of its own (re-review C6). Offset 0 makes the snapshot and names it;
 * every later piece is cut from that same snapshot, so two loads (or two exports) at once never share or
 * replace each other's text. A piece of a snapshot that is gone comes back empty with another name, and the
 * reader starts over: it is never served from a different render.
 */
export class Transfers<M extends object> {
  private readonly cache: BoundedCache<{ text: string; meta: M }>;

  constructor(options: { ttlMs: number; maxSize: number; now: () => number }, private readonly gone: M) {
    this.cache = new BoundedCache(options);
  }

  async piece(transfer: string | undefined, offset: number, start: () => Promise<{ text: string; meta: M }>): Promise<TransferPiece<M>> {
    let id = offset === 0 ? undefined : transfer;
    let snapshot = id === undefined ? undefined : this.cache.get(id);
    if (offset !== 0 && !snapshot) return { chunk: "", offset: 0, total: 0, done: false, transfer: "", ...this.gone };
    if (!snapshot || id === undefined) {
      snapshot = await start();
      id = randomBytes(8).toString("hex");
      this.cache.set(id, snapshot, snapshot.text.length);
    }
    const part = sliceChunk(snapshot.text, offset);
    if (part.done) this.cache.delete(id);
    return { ...part, transfer: id, ...snapshot.meta };
  }
}
