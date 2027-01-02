import type { Writable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import type { ResultRow, SearchEvent } from '@pc-scout/core';

type Frame = { sequence: number; data: Buffer; terminal: boolean };
const TTL_MS = 10 * 60_000;
const DRAIN_MS = 30_000;

/** Storage has already seen the original event. Replay the state needed by the
 * web reducer, without pinning every raw observation for the next ten minutes. */
class SearchSession {
  private frames = new Map<string, Frame>();
  private previews = new Set<string>();
  private clients = new Map<Writable, (frame: Frame) => void>();
  private sequence = 0;
  private limit = 500;
  private closed = false;
  private ranked?: { token: string; size: number; total: number; blocks: Buffer[] };

  // Freeze compact, ordered JSON before terminal emission. Never retain mutable adapter objects.
  retain(rows: readonly ResultRow[], size: number): string | undefined {
    if (this.closed || this.done || this.ranked || !Number.isInteger(size) || size < 1 || size > 50) return;
    const blocks: Buffer[] = [];
    let bytes = 0;
    for (let i = 0; i < rows.length; i += size) {
      const block = Buffer.from(JSON.stringify(rows.slice(i, i + size)));
      bytes += block.length;
      if (block.length > 4 * 1024 * 1024 || bytes > 32 * 1024 * 1024) return;
      blocks.push(block);
    }
    this.bytes += bytes;
    this.ranked = { token: randomUUID(), size, total: rows.length, blocks };
    return this.ranked.token;
  }

  page(token: string, index: number) {
    const ranked = this.ranked;
    if (!this.done || this.closed || !this.frames.has('search.completed') || !this.frames.has('results.snapshot') ||
        !ranked || ranked.token !== token || !Number.isSafeInteger(index) || index < 0) return;
    const block = ranked.blocks[index];
    if (!block) return;
    return { token, index, total: ranked.total, size: ranked.size, rows: JSON.parse(block.toString()) as ResultRow[] };
  }
  done = false;
  bytes = 0;

  constructor(readonly owner: string, private maxStreams: number, private completed: () => void) {}

  get full() { return this.clients.size >= this.maxStreams; }
  get idle() { return this.done && !this.clients.size; }

  private drop(key: string): void {
    const previous = this.frames.get(key);
    if (!previous) return;
    this.bytes -= previous.data.length;
    this.frames.delete(key);
  }

  push(event: SearchEvent): void {
    if (this.closed || this.done) return;
    let key: string = event.type;
    if (event.type === 'search.started') this.limit = event.query.limit ?? 500;
    if (event.type === 'provider.status') key += ':' + event.status.providerId;
    if (event.type === 'results.batch') {
      if (!event.matchedIds?.length || this.previews.size >= this.limit) return;
      const matched = new Set(event.matchedIds);
      const listings = [];
      for (const row of event.listings) {
        if (this.previews.size >= this.limit) break;
        if (!matched.has(row.id) || this.previews.has(row.id)) continue;
        this.previews.add(row.id);
        listings.push(row);
      }
      if (!listings.length) return;
      event = { ...event, listings, matchedIds: listings.map(row => row.id) };
      key += ':' + this.sequence;
    }
    if (event.type === 'results.snapshot') {
      for (const k of this.frames.keys()) if (k.startsWith('results.batch:')) this.drop(k);
      this.previews.clear();
    }

    // Encode once across all consumers. Reinsertion keeps surviving frames in order.
    const data = Buffer.from(`data: ${JSON.stringify(event)}\n\n`);
    this.done = event.type === 'search.completed' || event.type === 'search.error';
    const frame = { sequence: ++this.sequence, data, terminal: this.done };
    this.drop(key);
    this.frames.set(key, frame);
    this.bytes += data.length;
    for (const send of this.clients.values()) send(frame);
    if (this.done) this.completed();
  }

  /** A blocked writer remembers only its cursor. On drain it catches up from
   * the same compact replay as a late reader, including the entire snapshot. */
  stream(output: Writable): void {
    if (this.closed || this.full) { output.destroy(); return; }
    let cursor = 0;
    let timer: NodeJS.Timeout | undefined;
    const detach = () => {
      clearTimeout(timer);
      output.off('drain', resume);
      output.off('close', detach);
      output.off('finish', detach);
      output.off('error', detach);
      this.clients.delete(output);
    };
    const send = (frame: Frame) => {
      if (timer || frame.sequence <= cursor) return;
      cursor = frame.sequence;
      try {
        if (output.write(frame.data) === false) {
          timer = setTimeout(() => output.destroy(), DRAIN_MS).unref();
          if (!frame.terminal) output.once('drain', resume);
        }
        if (frame.terminal) output.end();
      } catch {
        output.destroy();
        detach();
      }
    };
    const resume = () => {
      clearTimeout(timer);
      timer = undefined;
      for (const frame of this.frames.values()) {
        if (!this.clients.has(output) || timer) break;
        send(frame);
      }
    };
    output.once('close', detach);
    output.once('finish', detach);
    output.once('error', detach);
    this.clients.set(output, send);
    resume();
  }

  close(): void {
    this.closed = true;
    this.frames.clear();
    delete this.ranked;
    this.previews.clear();
    for (const output of this.clients.keys()) output.destroy();
    this.clients.clear();
  }
}

/** Per server, scoped to the initiating browser. Never evict a running search
 * or interrupt a reader to make room for a new request. */
export class SearchStore {
  private sessions = new Map<string, { session: SearchSession; expiry: NodeJS.Timeout }>();
  private readonly limits;

  constructor(options: Partial<{ maxActive: number; maxSessions: number; maxStreams: number; maxReplayBytes: number }> = {}) {
    this.limits = { maxActive: 4, maxSessions: 32, maxStreams: 4, maxReplayBytes: 64 * 1024 * 1024, ...options };
  }

  get(id: string, owner = ''): SearchSession | undefined {
    const session = this.sessions.get(id)?.session;
    return session?.owner === owner ? session : undefined;
  }

  create(id: string, owner = ''): SearchSession | undefined {
    if (this.sessions.has(id)) return;
    let active = 0;
    for (const { session } of this.sessions.values()) if (!session.done) active++;
    if (active >= this.limits.maxActive) return;
    this.trim(this.limits.maxSessions - 1);
    if (this.sessions.size >= this.limits.maxSessions) return;
    const session = new SearchSession(owner, this.limits.maxStreams, () => this.trim(this.limits.maxSessions, id));
    const expiry = setTimeout(() => this.remove(id), TTL_MS).unref();
    this.sessions.set(id, { session, expiry });
    return session;
  }

  // Byte target for idle replays. Always allow the latest completion to be
  // retrieved, even when one unusually large grouped snapshot exceeds it.
  private trim(count: number, keep?: string): void {
    let bytes = 0;
    for (const { session } of this.sessions.values()) bytes += session.bytes;
    for (const [id, { session }] of this.sessions) {
      if (this.sessions.size <= count && bytes <= this.limits.maxReplayBytes) break;
      if (id === keep || !session.idle) continue;
      bytes -= session.bytes;
      this.remove(id);
    }
  }

  private remove(id: string): void {
    const entry = this.sessions.get(id);
    if (!entry) return;
    clearTimeout(entry.expiry);
    entry.session.close();
    this.sessions.delete(id);
  }

  close(): void {
    for (const id of this.sessions.keys()) this.remove(id);
  }
}
