import type { RastroEvent } from './types';

export interface TransportOptions {
  endpoint?: string;
  appId?: string;
  headers?: Record<string, string>;
  batchSize: number;
  flushInterval: number;
  /** Max events kept in localStorage until the server confirms them. */
  maxStored?: number;
  debug?: boolean;
  /** Id generator for events restored without one. */
  uid?: () => string;
}

declare const __VERSION__: string;
const SDK = { name: 'rastro-js', version: typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0' };
const MAX_QUEUE = 1000;
/** localStorage outbox: every event stays here until a fetch gets a 2xx/4xx answer for it. */
export const STORE_KEY = 'rastro:outbox';
/** sessionStorage key used by 0.1.x; read once and migrated. */
const LEGACY_KEY = 'rastro:pending';
const DEFAULT_MAX_STORED = 500;
const MAX_STORED_BYTES = 256 * 1024;
/** sendBeacon/keepalive share a 64 KiB budget per page; stay under it per request. */
const MAX_BEACON_BYTES = 60 * 1024;
const PERSIST_DELAY = 200;

const ls = (): Storage | undefined => {
  try { return typeof localStorage !== 'undefined' ? localStorage : undefined; } catch { return undefined; }
};

/**
 * Batched queue with at-least-once delivery:
 * - every event carries an `id` and is written to a localStorage outbox (size-capped);
 * - it leaves the outbox only when the server answers the fetch (2xx, or 4xx = rejected for good);
 * - on tab close the tail goes out with sendBeacon as text/plain (CORS-safelisted, no preflight),
 *   but stays in the outbox because a beacon is never confirmed (it returns true even offline);
 * - whatever is left is sent again when the browser comes back online and on the next page load.
 * Receivers dedupe on `event.id`.
 */
export class Transport {
  private queue: RastroEvent[] = [];
  private inflight = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private persistTimer: ReturnType<typeof setTimeout> | undefined;
  private sending = false;
  private failures = 0;
  private toAdd: RastroEvent[] = [];
  private toRemove = new Set<string>();
  private onOnline = () => this.retry();

  constructor(private o: TransportOptions) {
    if (!o.endpoint) return;
    this.queue.push(...this.restore());
    this.timer = setInterval(() => void this.flush(), o.flushInterval);
    if (typeof window !== 'undefined') window.addEventListener('online', this.onOnline);
    if (this.queue.length) setTimeout(() => void this.flush(), 0);
  }

  push(e: RastroEvent) {
    if (!e.id) e.id = this.newId();
    if (!this.o.endpoint) return;
    this.queue.push(e);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    this.toAdd.push(e);
    this.schedulePersist();
    if (this.queue.length >= this.o.batchSize) void this.flush();
  }

  size() {
    return this.queue.length;
  }

  /** Events waiting in localStorage for a server confirmation. */
  stored(): RastroEvent[] {
    this.persist();
    return this.read();
  }

  private newId() {
    return this.o.uid ? this.o.uid() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  private body(events: RastroEvent[]) {
    return JSON.stringify({ appId: this.o.appId, sentAt: Date.now(), sdk: SDK, events });
  }

  async flush(): Promise<void> {
    if (!this.o.endpoint || this.sending || !this.queue.length) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return; // the 'online' listener retries
    const batch = this.queue.splice(0, this.o.batchSize);
    batch.forEach((e) => this.inflight.add(e.id!));
    this.persist(); // on disk before it touches the network
    this.sending = true;
    let ok = false;
    try {
      const res = await fetch(this.o.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.o.headers },
        body: this.body(batch),
        keepalive: true,
      });
      if (!res.ok && res.status >= 500) throw new Error(`HTTP ${res.status}`);
      // 2xx: delivered. 4xx: the server rejected it for good (protocol says drop).
      this.ack(batch);
      this.failures = 0;
      ok = true;
    } catch (err) {
      this.failures++;
      this.queue.unshift(...batch); // retry on the next cycle; still in the outbox
      if (this.o.debug) console.warn('[rastro] send failed, will retry', err);
    } finally {
      batch.forEach((e) => this.inflight.delete(e.id!));
      this.sending = false;
    }
    if (ok && this.queue.length >= this.o.batchSize) await this.flush();
  }

  /** For pagehide / visibilitychange: no await, survives page unload. */
  flushOnExit() {
    if (!this.o.endpoint) return;
    if (this.queue.length) {
      const batch = this.queue.splice(0);
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const sent = !offline && this.beacon(batch);
      // Not sent at all: keep them queued in case the page stays alive.
      // Sent: a beacon is never confirmed, so they stay in the outbox and are re-sent
      // (deduped by id) on the next load or when the connection comes back.
      if (!sent) this.queue.unshift(...batch);
    }
    this.persist();
  }

  private beacon(batch: RastroEvent[]): boolean {
    if (typeof navigator === 'undefined' || typeof navigator.sendBeacon !== 'function') return false;
    // text/plain is a CORS-safelisted type: no preflight and no credentials mode, so a
    // cross-origin receiver with `access-control-allow-origin: *` gets it in Chromium.
    // (application/json makes Chromium block the beacon.) The body is still JSON.
    const chunks: RastroEvent[][] = [];
    let cur: RastroEvent[] = [];
    let size = 200;
    for (const e of batch) {
      const n = JSON.stringify(e).length + 1;
      if (cur.length && size + n > MAX_BEACON_BYTES) { chunks.push(cur); cur = []; size = 200; }
      cur.push(e);
      size += n;
    }
    if (cur.length) chunks.push(cur);
    let all = true;
    for (const c of chunks) {
      try {
        if (!navigator.sendBeacon(this.o.endpoint!, new Blob([this.body(c)], { type: 'text/plain;charset=UTF-8' }))) all = false;
      } catch {
        all = false;
      }
    }
    return all;
  }

  /** Re-queues every stored event not already queued or in flight, then sends. */
  retry() {
    if (!this.o.endpoint) return;
    this.persist();
    const have = new Set([...this.queue.map((e) => e.id), ...this.inflight]);
    for (const e of this.read()) if (e.id && !have.has(e.id)) this.queue.push(e);
    void this.flush();
  }

  private ack(batch: RastroEvent[]) {
    for (const e of batch) if (e.id) this.toRemove.add(e.id);
    this.persist();
  }

  // ---------- localStorage outbox ----------

  private read(): RastroEvent[] {
    try {
      const raw = ls()?.getItem(STORE_KEY);
      const v = raw ? JSON.parse(raw) : [];
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }

  private schedulePersist() {
    if (this.persistTimer === undefined) this.persistTimer = setTimeout(() => this.persist(), PERSIST_DELAY);
  }

  /** Read-modify-write so tabs sharing the outbox don't erase each other's events. */
  private persist() {
    if (this.persistTimer !== undefined) { clearTimeout(this.persistTimer); this.persistTimer = undefined; }
    if (!this.toAdd.length && !this.toRemove.size) return;
    const store = ls();
    const add = this.toAdd;
    const remove = this.toRemove;
    this.toAdd = [];
    this.toRemove = new Set();
    if (!store) return;
    const list = this.read().filter((e) => e.id && !remove.has(e.id));
    const ids = new Set(list.map((e) => e.id));
    for (const e of add) if (!remove.has(e.id!) && !ids.has(e.id)) { list.push(e); ids.add(e.id); }
    const max = this.o.maxStored ?? DEFAULT_MAX_STORED;
    if (list.length > max) list.splice(0, list.length - max); // drop the oldest
    let json = JSON.stringify(list);
    while (json.length > MAX_STORED_BYTES && list.length) {
      list.splice(0, Math.max(1, Math.ceil(list.length / 10)));
      json = JSON.stringify(list);
    }
    try {
      if (list.length) store.setItem(STORE_KEY, json);
      else store.removeItem(STORE_KEY);
    } catch {
      // quota: keep the newest half
      try { store.setItem(STORE_KEY, JSON.stringify(list.slice(Math.floor(list.length / 2)))); } catch { /* give up */ }
    }
  }

  private restore(): RastroEvent[] {
    const out = this.read();
    try {
      const raw = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(LEGACY_KEY) : null;
      if (raw) {
        const legacy: RastroEvent[] = JSON.parse(raw);
        sessionStorage.removeItem(LEGACY_KEY);
        for (const e of legacy) { if (!e.id) e.id = this.newId(); out.push(e); this.toAdd.push(e); }
        this.persist();
      }
    } catch {
      /* storage unavailable */
    }
    for (const e of out) if (!e.id) { e.id = this.newId(); this.toAdd.push(e); }
    return out;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (typeof window !== 'undefined') window.removeEventListener('online', this.onOnline);
    this.persist();
  }
}
