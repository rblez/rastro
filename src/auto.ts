/**
 * Import de efecto secundario, cero código:
 *   import 'rastro/auto'
 * Lee la configuración de window.RASTRO_CONFIG o de <meta name="rastro:endpoint" content="..."> y <meta name="rastro:app" content="...">.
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
