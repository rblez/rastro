import type { RastroEvent } from './types';

export interface TransportOptions {
  endpoint?: string;
  appId?: string;
  headers?: Record<string, string>;
  batchSize: number;
  flushInterval: number;
  debug?: boolean;
}

declare const __VERSION__: string;
const SDK = { name: 'rastro-js', version: typeof __VERSION__ !== 'undefined' ? __VERSION__ : '0.0.0' };
const MAX_QUEUE = 1000;
const STORE_KEY = 'rastro:pending';

/** Batched queue with retries and reliable delivery on tab close (sendBeacon). */
export class Transport {
  private queue: RastroEvent[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private sending = false;
  private failures = 0;

  constructor(private o: TransportOptions) {
    this.restore();
    if (o.endpoint) this.timer = setInterval(() => void this.flush(), o.flushInterval);
  }

  push(e: RastroEvent) {
    this.queue.push(e);
    if (this.queue.length > MAX_QUEUE) this.queue.splice(0, this.queue.length - MAX_QUEUE);
    if (this.queue.length >= this.o.batchSize) void this.flush();
  }

  size() {
    return this.queue.length;
  }

  private body(events: RastroEvent[]) {
    return JSON.stringify({ appId: this.o.appId, sentAt: Date.now(), sdk: SDK, events });
  }

  async flush(): Promise<void> {
    if (!this.o.endpoint || this.sending || !this.queue.length) return;
    const batch = this.queue.splice(0, this.o.batchSize);
    this.sending = true;
    try {
      const res = await fetch(this.o.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...this.o.headers },
        body: this.body(batch),
        keepalive: true,
      });
      if (!res.ok && res.status >= 500) throw new Error(`HTTP ${res.status}`);
      this.failures = 0;
    } catch (err) {
      this.failures++;
      this.queue.unshift(...batch); // retry on the next cycle
      if (this.o.debug) console.warn('[rastro] send failed, will retry', err);
    } finally {
      this.sending = false;
    }
  }

  /** For pagehide / visibilitychange: no await, survives page unload. */
  flushOnExit() {
    if (!this.o.endpoint || !this.queue.length) return;
    const batch = this.queue.splice(0);
    const data = this.body(batch);
    const ok =
      typeof navigator !== 'undefined' &&
      typeof navigator.sendBeacon === 'function' &&
      navigator.sendBeacon(this.o.endpoint, new Blob([data], { type: 'application/json' }));
    if (!ok) {
      try {
        sessionStorage.setItem(STORE_KEY, JSON.stringify(batch.slice(-200)));
      } catch {
        /* storage unavailable */
      }
    }
  }

  private restore() {
    try {
      const raw = sessionStorage.getItem(STORE_KEY);
      if (raw) {
        this.queue.push(...JSON.parse(raw));
        sessionStorage.removeItem(STORE_KEY);
      }
    } catch {
      /* storage unavailable */
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }
}
