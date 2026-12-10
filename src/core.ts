import { BASE_SELECTOR, describe, findInteractive, isIgnored, isSensitive, kindOf } from './element';
import { DEFAULT_QUERY_ALLOWLIST, looksPersonal, scrubSearch, scrubUrl, scrubUrlsIn } from './privacy';
import { Transport } from './transport';
import type { ElementInfo, EventType, RastroConfig, RastroEvent } from './types';
import { observeVitals } from './vitals';

const isBrowser = () => typeof window !== 'undefined' && typeof document !== 'undefined';

export function uid(): string {
  if (typeof crypto !== 'undefined') {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    if (typeof crypto.getRandomValues === 'function') {
      // RFC 4122 v4 from getRandomValues (randomUUID needs a secure context)
      const b = crypto.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
      return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
    }
  }
  return Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + Date.now().toString(36);
}

function stored(storage: Storage | undefined, key: string): string {
  try {
    const v = storage?.getItem(key);
    if (v) return v;
    const n = uid();
    storage?.setItem(key, n);
    return n;
  } catch {
    return uid();
  }
}

const SESSION_IDLE_MS = 30 * 60 * 1000;

export class Rastro {
  readonly config: Required<Pick<RastroConfig, 'batchSize' | 'flushInterval' | 'sampleRate'>> & RastroConfig;
  private transport: Transport;
  private cleanups: Array<() => void> = [];
  private anonymousId = '';
  private sessionId = '';
  private lastActivity = Date.now();
  private userId?: string;
  private superProps: Record<string, unknown> = {};
  private enabled = true;
  private inputTimers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  private focusStart = new WeakMap<Element, number>();
  private clicks: { el: Element; t: number }[] = [];
  private seen = new WeakSet<Element>();
  private lastPath = '';
  private allow: readonly string[];

  constructor(config: RastroConfig = {}) {
    this.config = { batchSize: 20, flushInterval: 5000, sampleRate: 1, respectDoNotTrack: true, ...config };
    this.allow = config.allowedQueryParams ?? DEFAULT_QUERY_ALLOWLIST;
    this.transport = new Transport({
      maxStored: config.maxStoredEvents,
      uid,
      endpoint: config.endpoint,
      appId: config.appId,
      headers: config.headers,
      batchSize: this.config.batchSize,
      flushInterval: this.config.flushInterval,
      debug: config.debug,
    });
    if (!isBrowser()) {
      this.enabled = false;
      return;
    }
    this.anonymousId = stored(window.localStorage, 'rastro:aid');
    this.sessionId = stored(window.sessionStorage, 'rastro:sid');
    const dnt = navigator.doNotTrack === '1' || (window as any).doNotTrack === '1';
    if ((this.config.respectDoNotTrack && dnt) || Math.random() >= this.config.sampleRate) this.enabled = false;
    if (this.enabled) this.start();
  }

  // ---------- public API ----------

  track(name: string, props?: Record<string, unknown>) {
    this.emit('custom', { name, props });
  }

  identify(userId: string, traits?: Record<string, unknown>) {
    this.userId = userId;
    this.emit('identify', { name: userId, props: traits });
  }

  /** Properties attached to every event (plan, version, store…). */
  register(props: Record<string, unknown>) {
    Object.assign(this.superProps, props);
  }

  page(props?: Record<string, unknown>) {
    this.lastPath = location.pathname + location.search;
    // only allow-listed params (utm_* by default) leave the browser
    this.emit('page_view', { props: { ...props, search: scrubSearch(location.search, this.allow) } });
  }

  optOut() {
    this.enabled = false;
    try { localStorage.setItem('rastro:optout', '1'); } catch { /* */ }
  }

  optIn() {
    try { localStorage.removeItem('rastro:optout'); } catch { /* */ }
    if (!this.enabled) { this.enabled = true; this.start(); }
  }

  flush() {
    return this.transport.flush();
  }

  destroy() {
    this.transport.flushOnExit();
    this.transport.stop();
    this.cleanups.forEach((c) => c());
    this.cleanups = [];
  }

  // ---------- internals ----------

  private start() {
    try { if (localStorage.getItem('rastro:optout') === '1') { this.enabled = false; return; } } catch { /* */ }
    const a = { clicks: true, inputs: true, forms: true, focus: true, pageViews: true, seen: false, errors: true, vitals: true, rageClicks: true, ...this.config.autocapture };
    const extra = this.config.extraSelectors?.join(',') || undefined;
    const on = <K extends keyof DocumentEventMap>(type: K, fn: (e: DocumentEventMap[K]) => void) => {
      document.addEventListener(type, fn as EventListener, { capture: true, passive: true });
      this.cleanups.push(() => document.removeEventListener(type, fn as EventListener, { capture: true }));
    };

    if (a.clicks) on('click', (e) => this.onClick(e, extra, a.rageClicks));
    if (a.inputs) {
      on('input', (e) => this.onInput(e));
      on('change', (e) => this.onChange(e));
    }
    if (a.forms) on('submit', (e) => this.onSubmit(e));
    if (a.focus) {
      on('focusin', (e) => this.onFocus(e));
      on('focusout', (e) => this.onBlur(e));
    }
    if (a.pageViews) this.watchHistory();
    if (a.errors) this.watchErrors();
    if (a.vitals) this.cleanups.push(observeVitals((name, value) => this.emit('web_vital', { name, props: { value } })));
    if (a.seen) this.watchSeen(extra);

    const exit = () => { if (document.visibilityState === 'hidden') this.transport.flushOnExit(); };
    document.addEventListener('visibilitychange', exit);
    window.addEventListener('pagehide', exit as any);
    this.cleanups.push(() => {
      document.removeEventListener('visibilitychange', exit);
      window.removeEventListener('pagehide', exit as any);
    });
  }

  private emit(type: EventType, extra: Partial<RastroEvent> = {}) {
    if (!this.enabled || !isBrowser()) return;
    const now = Date.now();
    if (now - this.lastActivity > SESSION_IDLE_MS) {
      this.sessionId = uid();
      try { sessionStorage.setItem('rastro:sid', this.sessionId); } catch { /* */ }
    }
    this.lastActivity = now;
    let ev: RastroEvent | null = {
      id: uid(),
      type,
      ts: now,
      sessionId: this.sessionId,
      anonymousId: this.anonymousId,
      userId: this.userId,
      url: location.origin + location.pathname,
      path: location.pathname,
      referrer: scrubUrl(document.referrer, this.allow),
      title: this.config.captureText ? document.title || undefined : undefined,
      ...extra,
      props: Object.keys(this.superProps).length || extra.props ? { ...this.superProps, ...extra.props } : undefined,
    };
    if (this.config.beforeSend) ev = this.config.beforeSend(ev);
    if (!ev) return;
    if (!ev.id) ev.id = uid();
    if (this.config.debug) console.debug('[rastro]', ev.type, ev.name ?? ev.element?.name ?? '', ev);
    this.config.onEvent?.(ev);
    this.transport.push(ev);
  }

  private describe(el: Element): ElementInfo {
    return describe(el, { captureText: this.config.captureText, allowedQueryParams: this.allow });
  }

  private onClick(e: MouseEvent, extra: string | undefined, rage: boolean) {
    const el = findInteractive(e.target, extra);
    if (!el || isIgnored(el)) return;
    const info = this.describe(el);
    this.emit('click', { name: info.name, element: info, props: { x: Math.round(e.clientX), y: Math.round(e.clientY) } });
    if (!rage) return;
    const now = Date.now();
    this.clicks = this.clicks.filter((c) => now - c.t < 800);
    this.clicks.push({ el, t: now });
    if (this.clicks.filter((c) => c.el === el).length === 3) {
      this.emit('rage_click', { name: info.name, element: info });
    }
  }

  private fieldProps(el: Element): Record<string, unknown> {
    const kind = kindOf(el);
    const sensitive = isSensitive(el);
    const f = el as HTMLInputElement;
    if (kind === 'checkbox' || kind === 'radio' || kind === 'switch') return { checked: f.checked ?? el.getAttribute('aria-checked') === 'true' };
    if (el.tagName === 'SELECT') {
      const s = el as HTMLSelectElement;
      const selected = Array.from(s.selectedOptions).map((o) => o.text.trim());
      if (sensitive) return { count: selected.length };
      // option text can be a customer, an address or a phone: only with captureText / captureInputValues
      if (!this.config.captureText && !this.config.captureInputValues) return s.multiple ? { count: selected.length, index: s.selectedIndex } : { index: s.selectedIndex };
      return { selected: s.multiple ? selected : selected[0], index: s.selectedIndex };
    }
    if (kind === 'file') return { files: f.files?.length ?? 0 };
    const value = (el as HTMLElement).isContentEditable ? el.textContent ?? '' : f.value ?? '';
    const p: Record<string, unknown> = { length: value.length, empty: value.length === 0 };
    if (this.config.captureInputValues && !sensitive) p.value = value.slice(0, 200);
    return p;
  }

  private onInput(e: Event) {
    const el = e.target as Element | null;
    if (!el || !(el instanceof Element) || isIgnored(el)) return;
    const k = kindOf(el);
    if (!['input', 'textarea', 'editable', 'range', 'textbox', 'searchbox', 'combobox'].includes(k)) return;
    clearTimeout(this.inputTimers.get(el));
    // one signal per typing burst
    this.inputTimers.set(el, setTimeout(() => {
      const info = this.describe(el);
      this.emit('input', { name: info.name, element: info, props: this.fieldProps(el) });
    }, 1000));
  }

  private onChange(e: Event) {
    const el = e.target as Element | null;
    if (!el || !(el instanceof Element) || isIgnored(el)) return;
    const k = kindOf(el);
    if (['input', 'textarea'].includes(k)) return; // already covered by input
    const info = this.describe(el);
    this.emit('change', { name: info.name, element: info, props: this.fieldProps(el) });
  }

  private onSubmit(e: Event) {
    const form = e.target as HTMLFormElement;
    if (!(form instanceof HTMLFormElement) || isIgnored(form)) return;
    const fields = Array.from(form.elements).filter((x) => x.matches('input,textarea,select'));
    const empty = fields.filter((x) => !(x as HTMLInputElement).value).length;
    const invalid = fields.filter((x) => (x as HTMLInputElement).validity && !(x as HTMLInputElement).validity.valid).length;
    const d = this.describe(form);
    const formName = form.getAttribute('name');
    const name = form.getAttribute('data-rastro-name') || (formName && !looksPersonal(formName) ? formName : null) || d.id || (this.config.captureText ? form.getAttribute('aria-label') : null) || 'form';
    this.emit('submit', { name, element: { ...d, kind: 'form', name }, props: { fields: fields.length, empty, invalid } });
  }

  private onFocus(e: FocusEvent) {
    const el = e.target as Element;
    if (!(el instanceof Element) || !el.matches('input,textarea,select,[contenteditable],[role="textbox"],[role="combobox"]') || isIgnored(el)) return;
    this.focusStart.set(el, Date.now());
    const info = this.describe(el);
    this.emit('focus', { name: info.name, element: info });
  }

  private onBlur(e: FocusEvent) {
    const el = e.target as Element;
    const t = el instanceof Element ? this.focusStart.get(el) : undefined;
    if (!t || isIgnored(el)) return;
    this.focusStart.delete(el);
    const info = this.describe(el);
    const p = this.fieldProps(el);
    delete p.value;
    this.emit('blur', { name: info.name, element: info, props: { ...p, dwellMs: Date.now() - t } });
  }

  private watchHistory() {
    const fire = () => {
      const p = location.pathname + location.search;
      if (p !== this.lastPath) this.page();
    };
    const wrap = (k: 'pushState' | 'replaceState') => {
      const orig = history[k];
      history[k] = function (this: History, ...args: any[]) {
        const r = orig.apply(this, args as any);
        queueMicrotask(fire);
        return r;
      } as any;
      this.cleanups.push(() => { history[k] = orig; });
    };
    wrap('pushState');
    wrap('replaceState');
    window.addEventListener('popstate', fire);
    window.addEventListener('hashchange', fire);
    this.cleanups.push(() => {
      window.removeEventListener('popstate', fire);
      window.removeEventListener('hashchange', fire);
    });
    this.page();
  }

  private watchErrors() {
    const onErr = (e: ErrorEvent) => {
      this.emit('error', { name: scrubUrlsIn(String(e.message), this.allow)!.slice(0, 200), props: { source: scrubUrl(e.filename, this.allow), line: e.lineno, col: e.colno, stack: scrubUrlsIn(e.error?.stack, this.allow)?.slice(0, 1500) } });
    };
    const onRej = (e: PromiseRejectionEvent) => {
      const r: any = e.reason;
      this.emit('error', { name: scrubUrlsIn(String(r?.message ?? r), this.allow)!.slice(0, 200), props: { kind: 'unhandledrejection', stack: scrubUrlsIn(r?.stack, this.allow)?.slice(0, 1500) } });
    };
    window.addEventListener('error', onErr);
    window.addEventListener('unhandledrejection', onRej);
    this.cleanups.push(() => {
      window.removeEventListener('error', onErr);
      window.removeEventListener('unhandledrejection', onRej);
    });
  }

  /** Inventory: reports the first time each interactive element becomes visible. */
  private watchSeen(extra?: string) {
    if (typeof IntersectionObserver === 'undefined' || typeof MutationObserver === 'undefined') return;
    const sel = extra ? `${BASE_SELECTOR},${extra}` : BASE_SELECTOR;
    const io = new IntersectionObserver((entries) => {
      for (const en of entries) {
        if (!en.isIntersecting || this.seen.has(en.target)) continue;
        this.seen.add(en.target);
        io.unobserve(en.target);
        const info = this.describe(en.target);
        this.emit('element_seen', { name: info.name, element: info });
      }
    }, { threshold: 0.5 });
    const scan = (root: ParentNode) => {
      root.querySelectorAll(sel).forEach((el) => { if (!this.seen.has(el) && !isIgnored(el)) io.observe(el); });
    };
    scan(document);
    const mo = new MutationObserver((muts) => {
      for (const m of muts) m.addedNodes.forEach((n) => {
        if (n instanceof Element) {
          if (n.matches(sel)) io.observe(n);
          scan(n);
        }
      });
    });
    mo.observe(document.body, { childList: true, subtree: true });
    this.cleanups.push(() => { io.disconnect(); mo.disconnect(); });
  }
}

let instance: Rastro | undefined;

/** Creates the global instance once. Repeated calls return the same one. */
export function init(config?: RastroConfig): Rastro {
  if (!instance) instance = new Rastro(config);
  return instance;
}

export function getRastro(): Rastro | undefined {
  return instance;
}

/** Tests only. */
export function _reset() {
  instance?.destroy();
  instance = undefined;
}
