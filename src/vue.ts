/**
 * Vue 3 plugin. No Vue import needed, so it adds nothing to your bundle.
 *
 *   import { RastroPlugin } from 'rastro/vue'
 *   createApp(App).use(RastroPlugin, { endpoint: 'https://api.example.com/events', appId: 'my-app' })
 *
 * Then `this.$rastro` (Options API) or `useRastro()` (Composition API).
 */
import { init, getRastro, type Rastro } from './core';
import type { RastroConfig } from './types';

interface VueAppLike {
  config: { globalProperties: Record<string, unknown> };
  provide: (key: string, value: unknown) => void;
}

export const RastroPlugin = {
  install(app: VueAppLike, config: RastroConfig = {}) {
    const r = init(config);
    app.config.globalProperties.$rastro = r;
    app.provide('rastro', r);
  },
};

/** Returns the global Rastro instance; call after app.use(RastroPlugin). */
export function useRastro(): Rastro {
  const r = getRastro();
  if (!r) throw new Error('[rastro] call app.use(RastroPlugin, config) first');
  return r;
}
