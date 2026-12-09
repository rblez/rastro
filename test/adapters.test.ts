import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { _reset, getRastro } from '../src/core';
import { RastroPlugin, useRastro } from '../src/vue';

afterEach(() => _reset());

test('vue plugin installs the global instance and provides it', () => {
  const provided: Record<string, unknown> = {};
  const app = { config: { globalProperties: {} as Record<string, unknown> }, provide: (k: string, v: unknown) => { provided[k] = v; } };
  RastroPlugin.install(app, { autocapture: { vitals: false } });
  expect(app.config.globalProperties.$rastro).toBe(getRastro());
  expect(provided.rastro).toBe(getRastro());
  expect(useRastro()).toBe(getRastro());
});

test('script-tag build reads data attributes and exposes window.rastro', () => {
  const code = readFileSync(resolve(process.cwd(), 'dist/rastro.global.js'), 'utf8');
  const s = document.createElement('script');
  s.dataset.app = 'php-site';
  Object.defineProperty(document, 'currentScript', { value: s, configurable: true });
  const events: unknown[] = [];
  (window as any).RASTRO_CONFIG = { onEvent: (e: unknown) => events.push(e), autocapture: { vitals: false } };
  new Function(code)();
  expect(typeof (window as any).rastro.track).toBe('function');
  (window as any).rastro.track('hello');
  expect(events.some((e: any) => e.type === 'custom' && e.name === 'hello')).toBe(true);
  (window as any).rastro.destroy();
});
