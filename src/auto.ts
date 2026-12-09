/**
 * Side-effect import, zero code:
 *   import 'rastro/auto'
 * Reads its config from window.RASTRO_CONFIG or from <meta name="rastro:endpoint" content="..."> and <meta name="rastro:app" content="...">.
 */
import { init } from './core';
import type { RastroConfig } from './types';

declare global {
  interface Window { RASTRO_CONFIG?: RastroConfig }
}

if (typeof window !== 'undefined') {
  const meta = (n: string) => document.querySelector<HTMLMetaElement>(`meta[name="rastro:${n}"]`)?.content || undefined;
  const cfg: RastroConfig = { endpoint: meta('endpoint'), appId: meta('app'), debug: meta('debug') === 'true', ...window.RASTRO_CONFIG };
  init(cfg);
}

export { getRastro } from './core';
