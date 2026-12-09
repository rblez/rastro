# rastro

**English** · [Español](./README.es.md)

Zero-config analytics and telemetry for every stack, React first. One import and every button, link, input, textarea, select, checkbox, radio, ARIA widget (tab, menuitem, switch, combobox…) and even React `div`s with an `onClick` are tracked. Privacy-first, ~6 KB gzip, no dependencies.

## Install

```bash
npm i rastro
```

## Usage

### Option 1: Provider (recommended)

```tsx
import { RastroProvider } from 'rastro/react';

createRoot(el).render(
  <RastroProvider endpoint="https://api.example.com/events" appId="my-app">
    <App />
  </RastroProvider>,
);
```

### Option 2: zero code

```tsx
import 'rastro/auto';
```

```html
<meta name="rastro:endpoint" content="https://api.example.com/events" />
<meta name="rastro:app" content="my-app" />
```

or set `window.RASTRO_CONFIG = { endpoint, appId }` before the import.

### Custom events

```tsx
import { useRastro, useTrackMount } from 'rastro/react';

const { track, identify, register } = useRastro();
identify('user_42', { plan: 'pro' });
register({ version: '2.3.0' });          // attached to every event
track('checkout_started', { total: 4.99 });
useTrackMount('checkout_viewed');
```

## Works everywhere

One event format ([PROTOCOL.md](./PROTOCOL.md)), so a single backend receives events from every stack.

| Stack | How |
|---|---|
| React, Next.js, Remix | `rastro/react` (`RastroProvider`) |
| Vue, Nuxt | `rastro/vue` (`app.use(RastroPlugin, config)`) |
| Svelte, SvelteKit, Angular, Solid, Qwik, Astro, vanilla JS | `import { init } from 'rastro'` once at startup; autocapture is DOM-based, so it works with any framework |
| Any server-rendered site (PHP, Laravel, WordPress, Django, Rails, .NET, Go templates) | One `<script>` tag, see below |
| Python (Django, FastAPI, Flask, workers) | [`sdks/python`](./sdks/python) |
| Go (net/http middleware included) | [`sdks/go`](./sdks/go) |
| Any other language | POST the JSON in [PROTOCOL.md](./PROTOCOL.md); validate with [`schema/event.schema.json`](./schema/event.schema.json) |

### Script tag

```html
<script src="https://unpkg.com/rastro/dist/rastro.global.js"
        data-endpoint="https://api.example.com/events" data-app="my-app" defer></script>
<script>
  // optional: rastro.identify('user_42'); rastro.track('signup');
</script>
```

### Vue

```ts
import { RastroPlugin } from 'rastro/vue';
createApp(App).use(RastroPlugin, { endpoint: 'https://api.example.com/events', appId: 'my-app' }).mount('#app');
```

### Svelte / Angular / anything else

```ts
// main.ts
import { init } from 'rastro';
init({ endpoint: 'https://api.example.com/events', appId: 'my-app' });
```

## What it captures automatically

| Event | When |
|---|---|
| `page_view` | Initial load and every route change (pushState, replaceState, popstate, hash) |
| `click` | Any interactive element, with coordinates |
| `rage_click` | 3 clicks on the same element within 800 ms |
| `input` | One signal per typing burst (1 s), with length |
| `change` | select, checkbox, radio, range, file, date… |
| `focus` / `blur` | Form fields, with time spent (`dwellMs`) |
| `submit` | Forms: field, empty and invalid counts |
| `element_seen` | First time an interactive element enters the viewport (`autocapture.seen: true`) |
| `error` | `window.onerror` and unhandled rejections, with stack |
| `web_vital` | LCP, CLS, INP, FCP, TTFB |

Every event carries `element`: `kind`, `name`, `text`, a stable `selector`, `component` (closest React component), `testId`, `role`, and `href` without its query string.

## Privacy

- Never sends what users type: only its length. `captureInputValues: true` turns values on, but password, email, phone and card fields, and fields named like `password`/`contraseña`/`token`/`cvv`/`api_key`, are always excluded.
- Links are sent without their query string (it may carry tokens).
- `data-rastro-ignore` on an element excludes it and everything inside it.
- `data-rastro-mask` forces a field to be treated as sensitive.
- Respects Do Not Track; `optOut()` / `optIn()` for your cookie banner.

## Stable names

Priority: `data-rastro-name` > `data-testid` > `id` > `name` > `aria-label`/label > text. Auto-generated IDs (`:r1:`, `radix-…`) are skipped.

```tsx
<button data-rastro-name="cta_hero">Start free</button>
```

## Options

| Option | Default | |
|---|---|---|
| `endpoint` | — | POST JSON `{ appId, sentAt, events[] }` |
| `appId` | — | |
| `headers` | — | fetch only (sendBeacon can't send headers) |
| `autocapture` | all `true` except `seen` | Turn pieces off: `{ focus: false }` |
| `captureInputValues` | `false` | |
| `extraSelectors` | — | More selectors that count as interactive |
| `batchSize` / `flushInterval` | 20 / 5000 ms | |
| `sampleRate` | 1 | 0–1, per session |
| `respectDoNotTrack` | `true` | |
| `beforeSend(e)` | — | Return `null` to drop |
| `onEvent(e)` | — | Forward to another tool too |
| `debug` | `false` | Console logging |

Delivery: batched `fetch` with `keepalive`, retry on failure, `sendBeacon` when the tab closes. A new session starts after 30 min of inactivity. SSR-safe (Next.js, Remix).

## Receiving events (Cloudflare Worker + D1 example)

```ts
export default {
  async fetch(req: Request, env: { DB: D1Database }) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return new Response('ok');
    const { appId, events } = await req.json<any>();
    await env.DB.batch(events.map((e: any) =>
      env.DB.prepare('INSERT INTO events (app, type, name, path, session, ts, data) VALUES (?,?,?,?,?,?,?)')
        .bind(appId, e.type, e.name ?? null, e.path, e.sessionId, e.ts, JSON.stringify(e))));
    return new Response(null, { status: 204, headers: cors });
  },
};
```

## Development

```bash
npm test        # vitest + jsdom
npm run build   # ESM + CJS + types
```

## License

MIT
