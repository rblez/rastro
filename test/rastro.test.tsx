import { render, fireEvent, act } from '@testing-library/react';
import { useState } from 'react';
import { RastroProvider, useRastro } from '../src/react';
import { _reset, init } from '../src/core';
import { isSensitive } from '../src/element';
import type { RastroEvent } from '../src/types';

let events: RastroEvent[] = [];
const cfg = () => ({ onEvent: (e: RastroEvent) => events.push(e), autocapture: { vitals: false } });

beforeEach(() => {
  events = [];
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = '';
  vi.useRealTimers();
});
afterEach(() => _reset());

function CheckoutButton() {
  const { track } = useRastro();
  return <button onClick={() => track('pago_iniciado', { plan: 'pro' })}>Pagar ahora</button>;
}

function ClickableCard() {
  const [n, setN] = useState(0);
  return <div className="card" onClick={() => setN(n + 1)}><span>Producto {n}</span></div>;
}

test('emits page_view on init', () => {
  init(cfg());
  expect(events[0].type).toBe('page_view');
  expect(events[0].sessionId).toBeTruthy();
  expect(events[0].anonymousId).toBeTruthy();
});

test('captures button clicks with name, text and React component (captureText on)', () => {
  const { getByText } = render(<RastroProvider {...cfg()} captureText><CheckoutButton /></RastroProvider>);
  fireEvent.click(getByText('Pagar ahora'));
  const click = events.find((e) => e.type === 'click')!;
  expect(click.element?.kind).toBe('button');
  expect(click.name).toBe('Pagar ahora');
  expect(click.element?.component).toBe('CheckoutButton');
  expect(events.find((e) => e.type === 'custom')?.name).toBe('pago_iniciado');
});

test('detects divs with a React onClick even when they are not <button>', () => {
  const { getByText } = render(<RastroProvider {...cfg()}><ClickableCard /></RastroProvider>);
  fireEvent.click(getByText('Producto 0'));
  const click = events.find((e) => e.type === 'click')!;
  expect(click).toBeTruthy();
  expect(click.element?.kind).toBe('clickable');
  expect(click.element?.component).toBe('ClickableCard');
});

test('ignores clicks on non-interactive elements and inside data-rastro-ignore', () => {
  const { getByText } = render(
    <RastroProvider {...cfg()}>
      <p>texto suelto</p>
      <div data-rastro-ignore><button>Secreto</button></div>
    </RastroProvider>,
  );
  fireEvent.click(getByText('texto suelto'));
  fireEvent.click(getByText('Secreto'));
  expect(events.filter((e) => e.type === 'click')).toHaveLength(0);
});

test('inputs: never sends the value by default, only length, and batches typing', () => {
  vi.useFakeTimers();
  const { getByLabelText } = render(
    <RastroProvider {...cfg()}>
      <label htmlFor="nombre">Nombre</label><input id="nombre" />
    </RastroProvider>,
  );
  const input = getByLabelText('Nombre');
  fireEvent.input(input, { target: { value: 'R' } });
  fireEvent.input(input, { target: { value: 'Ray' } });
  act(() => { vi.advanceTimersByTime(1100); });
  const ins = events.filter((e) => e.type === 'input');
  expect(ins).toHaveLength(1);
  expect(ins[0].props?.length).toBe(3);
  expect(ins[0].props?.value).toBeUndefined();
  expect(ins[0].element?.name).toBe('nombre');
});

test('password never sends its value even with captureInputValues on', () => {
  vi.useFakeTimers();
  const { container } = render(
    <RastroProvider {...cfg()} captureInputValues>
      <input type="password" name="clave" />
      <input name="ciudad" />
    </RastroProvider>,
  );
  const [pw, city] = Array.from(container.querySelectorAll('input'));
  fireEvent.input(pw, { target: { value: 'hunter2' } });
  fireEvent.input(city, { target: { value: 'Habana' } });
  act(() => { vi.advanceTimersByTime(1100); });
  const ins = events.filter((e) => e.type === 'input');
  expect(ins.find((e) => e.name === 'clave')?.props?.value).toBeUndefined();
  expect(ins.find((e) => e.name === 'ciudad')?.props?.value).toBe('Habana');
});

test('select, checkbox and textarea (captureText on)', () => {
  vi.useFakeTimers();
  const { container } = render(
    <RastroProvider {...cfg()} captureText>
      <select name="moneda" defaultValue="usd"><option value="usd">USD</option><option value="cup">CUP</option></select>
      <input type="checkbox" name="acepto" />
      <textarea aria-label="Comentario" />
    </RastroProvider>,
  );
  const sel = container.querySelector('select')!;
  fireEvent.change(sel, { target: { value: 'cup' } });
  fireEvent.click(container.querySelector('input[type=checkbox]')!);
  fireEvent.input(container.querySelector('textarea')!, { target: { value: 'hola' } });
  act(() => { vi.advanceTimersByTime(1100); });
  expect(events.find((e) => e.type === 'change' && e.name === 'moneda')?.props?.selected).toBe('CUP');
  expect(events.find((e) => e.type === 'change' && e.name === 'acepto')?.props?.checked).toBe(true);
  expect(events.find((e) => e.type === 'input' && e.element?.kind === 'textarea')?.name).toBe('Comentario');
});

test('form submit with field counts', () => {
  const { container } = render(
    <RastroProvider {...cfg()}>
      <form name="registro" onSubmit={(e) => e.preventDefault()}>
        <input name="a" defaultValue="x" /><input name="b" /><button type="submit">Enviar</button>
      </form>
    </RastroProvider>,
  );
  fireEvent.submit(container.querySelector('form')!);
  const s = events.find((e) => e.type === 'submit')!;
  expect(s.name).toBe('registro');
  expect(s.props).toMatchObject({ fields: 2, empty: 1 });
});

test('rage click: 3 fast clicks on the same button', () => {
  const { getByText } = render(<RastroProvider {...cfg()}><button>No va</button></RastroProvider>);
  const b = getByText('No va');
  fireEvent.click(b); fireEvent.click(b); fireEvent.click(b);
  expect(events.filter((e) => e.type === 'rage_click')).toHaveLength(1);
});

test('SPA: pushState emits page_view', async () => {
  init(cfg());
  history.pushState({}, '', '/tienda/zapatos');
  await Promise.resolve();
  const pv = events.filter((e) => e.type === 'page_view');
  expect(pv.at(-1)?.path).toBe('/tienda/zapatos');
});

test('masks Spanish and English sensitive field names', () => {
  const { container } = render(<div><input name="contraseña" /><input name="api_key" /><input name="shipping_city" /></div>);
  const [a, b, c] = Array.from(container.querySelectorAll('input'));
  expect(isSensitive(a)).toBe(true);
  expect(isSensitive(b)).toBe(true);
  expect(isSensitive(c)).toBe(false);
});

test('ARIA roles and links (query string stripped)', () => {
  const { getByText } = render(
    <RastroProvider {...cfg()}>
      <div role="tab">Precios</div>
      <a href="/pago?token=abc">Ir a pagar</a>
    </RastroProvider>,
  );
  fireEvent.click(getByText('Precios'));
  fireEvent.click(getByText('Ir a pagar'));
  const [tab, link] = events.filter((e) => e.type === 'click');
  expect(tab.element?.kind).toBe('tab');
  expect(link.element?.href).toBe('/pago');
});

test('beforeSend can filter and identify adds userId', () => {
  init({ ...cfg(), beforeSend: (e) => (e.type === 'focus' ? null : e) });
  const r = init();
  r.identify('u_42', { plan: 'pro' });
  r.track('algo');
  expect(events.at(-1)?.userId).toBe('u_42');
});

test('sends batches to the endpoint with fetch', async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal('fetch', fetchMock);
  const r = init({ endpoint: 'https://x.test/e', appId: 'demo', batchSize: 2, autocapture: { vitals: false } });
  r.track('uno');
  await r.flush();
  expect(fetchMock).toHaveBeenCalled();
  const body = JSON.parse(fetchMock.mock.calls[0][1].body);
  expect(body.appId).toBe('demo');
  expect(body.events.length).toBeGreaterThan(0);
  vi.unstubAllGlobals();
});

test('retries when the server fails', async () => {
  const fetchMock = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ ok: true, status: 200 });
  vi.stubGlobal('fetch', fetchMock);
  const r = init({ endpoint: 'https://x.test/e', batchSize: 50, autocapture: { vitals: false, pageViews: false } });
  r.track('a');
  await r.flush();
  await r.flush();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body).events[0].name).toBe('a');
  vi.unstubAllGlobals();
});
