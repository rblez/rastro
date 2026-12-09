import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { _reset, init } from '../src/core';
import type { RastroEvent } from '../src/types';

const OUTBOX = 'rastro:outbox';
let events: RastroEvent[] = [];
const base = () => ({ onEvent: (e: RastroEvent) => events.push(e), autocapture: { vitals: false } });
const wait = (ms = 10) => new Promise((r) => setTimeout(r, ms));
const click = (el: Element) => el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
const outbox = (): RastroEvent[] => JSON.parse(localStorage.getItem(OUTBOX) || '[]');

beforeEach(() => {
  events = [];
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '';
  document.title = '';
  history.replaceState({}, '', '/');
});
afterEach(() => {
  _reset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(document, 'referrer', { value: '', configurable: true });
  delete (navigator as any).sendBeacon;
});

// ---------------------------------------------------------------- 1. query strings
describe('1. query strings and fragments', () => {
  test('page_view search keeps only utm_*; referrer loses query and fragment', () => {
    history.replaceState({}, '', '/checkout?token=TKN-SECRET-123&utm_source=ig&utm_medium=bio#access_token=FRAG-SECRET');
    Object.defineProperty(document, 'referrer', { value: 'https://ref.example/p?email=ana%40mail.com&utm_campaign=bf#x=FRAG2', configurable: true });
    init(base());
    const pv = events.find((e) => e.type === 'page_view')!;
    expect(pv.props?.search).toBe('?utm_source=ig&utm_medium=bio');
    expect(pv.referrer).toBe('https://ref.example/p?utm_campaign=bf');
    expect(pv.url).toBe('http://localhost:3000/checkout');
    const json = JSON.stringify(events);
    for (const s of ['TKN-SECRET-123', 'FRAG-SECRET', 'ana%40mail.com', 'FRAG2']) expect(json).not.toContain(s);
  });

  test('allowedQueryParams: [] drops utm too', () => {
    history.replaceState({}, '', '/x?utm_source=ig&token=T');
    init({ ...base(), allowedQueryParams: [] });
    expect(events[0].props?.search).toBeUndefined();
  });

  test('href keeps utm_* only; error source and stack lose query and fragment', () => {
    document.body.innerHTML = '<a href="/pago?token=TKN-HREF&utm_source=mail#otp=999">x</a>';
    init(base());
    click(document.querySelector('a')!);
    expect(events.find((e) => e.type === 'click')?.element?.href).toBe('/pago?utm_source=mail');

    const err = new Error('boom at https://cdn.test/app.js?sig=SIG-SECRET');
    err.stack = 'Error: boom\n    at f (https://cdn.test/app.js?sig=SIG-SECRET#frag:10:5)\n    at g (https://cdn.test/vendor.js?v=1:2:3)';
    window.dispatchEvent(new ErrorEvent('error', { message: err.message, filename: 'https://cdn.test/app.js?sig=SIG-SECRET', lineno: 10, colno: 5, error: err }));
    const e = events.find((x) => x.type === 'error')!;
    expect(e.props?.source).toBe('https://cdn.test/app.js');
    expect(e.props?.stack).toContain('https://cdn.test/app.js:10:5');
    expect(e.props?.stack).toContain('https://cdn.test/vendor.js:2:3');
    expect(JSON.stringify(events)).not.toContain('SIG-SECRET');
    expect(JSON.stringify(events)).not.toContain('TKN-HREF');
  });
});

// ---------------------------------------------------------------- 2. personal data
describe('2. personal data', () => {
  test('captureText is off by default: no text, label, placeholder, title or document.title', () => {
    vi.useFakeTimers();
    document.title = 'Pedido de Juan Pérez';
    document.body.innerHTML = `
      <button aria-label="Llamar a Juan Pérez" title="Juan Pérez">Juan Pérez · +53 5555 1234</button>
      <button data-testid="buy-cta">Comprar para Juan Pérez</button>
      <label for="f1">Teléfono de Juan Pérez</label><input id="f1" placeholder="Juan Pérez">`;
    init(base());
    const [b1, b2] = Array.from(document.querySelectorAll('button'));
    click(b1);
    click(b2);
    const input = document.querySelector('input')!;
    input.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    vi.advanceTimersByTime(10);
    vi.useRealTimers();
    const clicks = events.filter((e) => e.type === 'click');
    expect(clicks[0].name).toMatch(/^button:/);
    expect(clicks[0].element?.text).toBeUndefined();
    expect(clicks[1].name).toBe('buy-cta');
    expect(events.find((e) => e.type === 'focus')?.name).toBe('f1');
    const json = JSON.stringify(events);
    expect(json).not.toContain('Juan');
    expect(json).not.toContain('5555');
  });

  test('captureText: true restores text-based names', () => {
    document.body.innerHTML = '<button>Pagar ahora</button>';
    init({ ...base(), captureText: true });
    click(document.querySelector('button')!);
    const c = events.find((e) => e.type === 'click')!;
    expect(c.name).toBe('Pagar ahora');
    expect(c.element?.text).toBe('Pagar ahora');
  });

  test('tel:, mailto: and wa.me links never carry the number or the address', () => {
    document.body.innerHTML = `
      <a href="tel:+5355551234">a</a><a href="mailto:juan.perez@mail.com?subject=Pedido">b</a>
      <a href="https://wa.me/5355551234?text=Hola">c</a><a href="https://api.whatsapp.com/send?phone=5355551234">d</a>`;
    init(base());
    document.querySelectorAll('a').forEach(click);
    const hrefs = events.filter((e) => e.type === 'click').map((e) => e.element?.href);
    expect(hrefs).toEqual(['tel:', 'mailto:', 'https://wa.me', 'https://api.whatsapp.com']);
    const json = JSON.stringify(events);
    expect(json).not.toContain('5555');
    expect(json).not.toContain('juan.perez');
  });

  test('ids and data-testid that look like emails or phones stay out of name and selector', () => {
    document.body.innerHTML = '<div id="cliente-juan@mail.com"><button data-testid="call +53 5555 1234">x</button></div>';
    init(base());
    click(document.querySelector('button')!);
    const c = events.find((e) => e.type === 'click')!;
    expect(c.element?.testId).toBeUndefined();
    const json = JSON.stringify(events);
    expect(json).not.toContain('juan@mail.com');
    expect(json).not.toContain('5555');
  });

  test('<select> sends the index, not the option text', () => {
    document.body.innerHTML = '<select name="comprador"><option>Ana López</option><option>Juan Pérez</option></select>';
    init(base());
    const sel = document.querySelector('select')!;
    sel.selectedIndex = 1;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    const ch = events.find((e) => e.type === 'change')!;
    expect(ch.props).toEqual({ index: 1 });
    expect(JSON.stringify(events)).not.toContain('Juan');
  });
});

// ---------------------------------------------------------------- 3. exit delivery
describe('3. sendBeacon on exit', () => {
  test('beacon body is text/plain (CORS-safelisted) and still JSON', async () => {
    const beacon = vi.fn().mockReturnValue(true);
    Object.defineProperty(navigator, 'sendBeacon', { value: beacon, configurable: true });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200 }));
    const r = init({ endpoint: 'https://collector.test/e', autocapture: { vitals: false, pageViews: false } });
    r.track('cerrar');
    r.destroy();
    expect(beacon).toHaveBeenCalledTimes(1);
    const blob: Blob = beacon.mock.calls[0][1];
    expect(blob.type.split(';')[0]).toBe('text/plain');
    const body = JSON.parse(await blob.text());
    expect(body.events[0].name).toBe('cerrar');
  });
});

// ---------------------------------------------------------------- 4. offline
describe('4. offline: persisted outbox, ids, confirmed deletes', () => {
  test('events survive a "successful" beacon while offline and are re-sent on next open, deduped by id', async () => {
    // sendBeacon says true but the network is gone: the request is lost
    Object.defineProperty(navigator, 'sendBeacon', { value: vi.fn().mockReturnValue(true), configurable: true });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const r1 = init({ endpoint: 'https://collector.test/e', autocapture: { vitals: false, pageViews: false } });
    r1.track('sin_red');
    await r1.flush();
    r1.destroy();
    _reset();
    const saved = outbox();
    expect(saved.map((e) => e.name)).toContain('sin_red');
    const id = saved.find((e) => e.name === 'sin_red')!.id;
    expect(id).toMatch(/^[0-9a-f-]{36}$/);

    // reopen with network
    const ok = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal('fetch', ok);
    init({ endpoint: 'https://collector.test/e', autocapture: { vitals: false, pageViews: false } });
    await wait();
    const sent: RastroEvent[] = ok.mock.calls.flatMap((c) => JSON.parse(c[1].body).events);
    expect(sent.find((e) => e.name === 'sin_red')?.id).toBe(id);
    expect(outbox()).toHaveLength(0);
  });

  test('a failed send (5xx) keeps the events; the "online" event retries them', async () => {
    const f = vi.fn().mockResolvedValueOnce({ ok: false, status: 503 }).mockResolvedValue({ ok: true, status: 204 });
    vi.stubGlobal('fetch', f);
    const r = init({ endpoint: 'https://collector.test/e', autocapture: { vitals: false, pageViews: false } });
    r.track('reintento');
    await r.flush();
    expect(outbox().map((e) => e.name)).toContain('reintento');
    window.dispatchEvent(new Event('online'));
    await wait();
    expect(f).toHaveBeenCalledTimes(2);
    expect(outbox()).toHaveLength(0);
  });

  test('outbox is size-capped (oldest dropped) and every event has a unique id', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    const r = init({ endpoint: 'https://collector.test/e', batchSize: 100, maxStoredEvents: 5, autocapture: { vitals: false, pageViews: false } });
    for (let i = 0; i < 20; i++) r.track(`e${i}`);
    r.destroy();
    const saved = outbox();
    expect(saved.map((e) => e.name)).toEqual(['e15', 'e16', 'e17', 'e18', 'e19']);
    expect(new Set(saved.map((e) => e.id)).size).toBe(5);
  });

  test('schema declares the event id', () => {
    const schema = JSON.parse(readFileSync(resolve(process.cwd(), 'schema/event.schema.json'), 'utf8'));
    expect(schema.$defs.event.properties.id).toBeTruthy();
  });
});
