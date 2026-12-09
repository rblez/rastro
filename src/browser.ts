/**
 * Script-tag build for any server-rendered stack (PHP, Laravel, Django, Rails, .NET, Go templates, plain HTML):
 *
 *   <script src="https://unpkg.com/rastro/dist/rastro.global.js"
 *           data-endpoint="https://api.example.com/events" data-app="my-app" defer></script>
 *
 * Exposes window.rastro with track / identify / register / optOut / optIn.
 */
import { init } from './core';
import type { RastroConfig } from './types';

const script = typeof document !== 'undefined' ? (document.currentScript as HTMLScriptElement | null) : null;
const d = script?.dataset ?? {};
const cfg: RastroConfig = {
  endpoint: d.endpoint,
  appId: d.app,
  debug: d.debug === 'true',
  autocapture: d.seen === 'true' ? { seen: true } : undefined,
  ...(typeof window !== 'undefined' ? (window as any).RASTRO_CONFIG : undefined),
};
const r = typeof window !== 'undefined' ? init(cfg) : undefined;
if (typeof window !== 'undefined') (window as any).rastro = r;
