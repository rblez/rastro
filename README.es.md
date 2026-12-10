# rastro

[English](./README.md) · **Español**

Analítica y telemetría automática para cualquier stack, empezando por React. Un import y queda medido cada botón, enlace, input, textarea, select, checkbox, radio, rol ARIA (tab, menuitem, switch, combobox…) y hasta los `div` con `onClick` de React. ~8 KB gzip, sin dependencias.

## Instalar

```bash
npm i rastro
```

## Uso

### Opción 1: Provider (recomendado)

```tsx
import { RastroProvider } from 'rastro/react';

createRoot(el).render(
  <RastroProvider endpoint="https://api.example.com/events" appId="my-app">
    <App />
  </RastroProvider>,
);
```

### Opción 2: cero código

```tsx
import 'rastro/auto';
```

```html
<meta name="rastro:endpoint" content="https://api.example.com/events" />
<meta name="rastro:app" content="my-app" />
```

o `window.RASTRO_CONFIG = { endpoint, appId }` antes del import.

### Eventos propios

```tsx
import { useRastro, useTrackMount } from 'rastro/react';

const { track, identify, register } = useRastro();
identify('user_42', { plan: 'pro' });
register({ version: '2.3.0' });          // va en todos los eventos
track('pago_iniciado', { total: 4.99 });
useTrackMount('checkout_visto');
```

## Funciona en todas partes

Un solo formato de eventos ([PROTOCOL.md](./PROTOCOL.md)): un único backend recibe eventos de cualquier stack.

| Stack | Cómo |
|---|---|
| React, Next.js, Remix | `rastro/react` (`RastroProvider`) |
| Vue, Nuxt | `rastro/vue` (`app.use(RastroPlugin, config)`) |
| Svelte, SvelteKit, Angular, Solid, Qwik, Astro, JS puro | `import { init } from 'rastro'` una vez al arrancar; la captura se basa en el DOM, así que sirve con cualquier framework |
| Cualquier web renderizada en servidor (PHP, Laravel, WordPress, Django, Rails, .NET, plantillas Go) | Una etiqueta `<script>`, ver abajo |
| Python (Django, FastAPI, Flask, workers) | [`sdks/python`](./sdks/python) |
| Go (incluye middleware net/http) | [`sdks/go`](./sdks/go) |
| Cualquier otro lenguaje | Envía el JSON de [PROTOCOL.md](./PROTOCOL.md); valida con [`schema/event.schema.json`](./schema/event.schema.json) |

### Etiqueta script

```html
<script src="https://unpkg.com/rastro/dist/rastro.global.js"
        data-endpoint="https://api.example.com/events" data-app="my-app" defer></script>
<script>
  // opcional: rastro.identify('user_42'); rastro.track('registro');
</script>
```

### Vue

```ts
import { RastroPlugin } from 'rastro/vue';
createApp(App).use(RastroPlugin, { endpoint: 'https://api.example.com/events', appId: 'my-app' }).mount('#app');
```

### Svelte / Angular / cualquier otro

```ts
// main.ts
import { init } from 'rastro';
init({ endpoint: 'https://api.example.com/events', appId: 'my-app' });
```

## Qué captura solo

| Evento | Cuándo |
|---|---|
| `page_view` | Carga y cada cambio de ruta (pushState, replaceState, popstate, hash) |
| `click` | Cualquier elemento interactivo, con coordenadas |
| `rage_click` | 3 clicks en el mismo elemento en < 800 ms |
| `input` | Una señal por ráfaga de tecleo (1 s), con longitud |
| `change` | select, checkbox, radio, range, file, date… |
| `focus` / `blur` | Campos de formulario, con tiempo dentro (`dwellMs`) |
| `submit` | Formularios: campos, vacíos, inválidos |
| `element_seen` | Primera vez que un interactivo entra en pantalla (`autocapture.seen: true`) |
| `error` | `window.onerror` y promesas rechazadas, con stack |
| `web_vital` | LCP, CLS, INP, FCP, TTFB |

Cada evento lleva un `id` único y `element`: `kind`, `name`, `selector` estable, `component` (componente React más cercano), `testId`, `role`, `href` (limpio, ver Privacidad) y, solo con `captureText: true`, `text`.

## Privacidad

- Nunca envía lo que el usuario escribe: solo longitud. `captureInputValues: true` lo activa, pero password, email, teléfono, tarjeta y campos con nombre tipo `password`/`contraseña`/`token`/`cvv`/`api_key` siempre quedan fuera.
- Ninguna URL sale del navegador con fragmento ni con parámetros fuera de la lista permitida: `url`, `path`, `referrer`, el `search` de `page_view`, el `href` de los enlaces y el `source`/`stack` de los errores. Por defecto solo se conservan `utm_source`, `utm_medium`, `utm_campaign`, `utm_term` y `utm_content`; se cambia con `allowedQueryParams` (`[]` los quita todos).
- Por defecto no se lee el texto de la página (`captureText: false`): ni el texto de los elementos, ni `aria-label`, `<label>`, `placeholder`, el atributo `title`, `document.title` o el texto de las `<option>` (un cambio de `<select>` envía su `index`). El nombre sale de `data-rastro-name`, `data-testid`, `id`, `name` o del selector. Actívalo con `captureText: true` si tu interfaz no muestra datos personales.
- Los enlaces `tel:`, `mailto:`, `sms:` y de WhatsApp/Telegram (`wa.me`, `api.whatsapp.com`, `t.me`) se envían como `tel:`, `mailto:`, `https://wa.me`…, nunca con el número ni el correo.
- Los `id`, `data-testid` y `name` que parecen un correo o un teléfono no se usan en nombres ni selectores.
- `data-rastro-ignore` en un elemento lo excluye a él y a todo lo de dentro.
- `data-rastro-mask` fuerza tratar un campo como sensible.
- Respeta Do Not Track; `optOut()` / `optIn()` para tu banner de cookies.

## Nombres estables

Orden: `data-rastro-name` > `data-testid` > `id` > `name` > `tipo:selector`. Con `captureText: true`, `aria-label`/label/placeholder/title y el texto visible van antes del selector. Se descartan los IDs autogenerados (`:r1:`, `radix-…`) y los valores que parecen un correo o un teléfono.

```tsx
<button data-rastro-name="cta_hero">Empieza gratis</button>
```

## Opciones

| Opción | Default | |
|---|---|---|
| `endpoint` | — | POST JSON `{ appId, sentAt, events[] }` |
| `appId` | — | |
| `headers` | — | Solo en fetch (sendBeacon no admite cabeceras) |
| `autocapture` | todo `true` salvo `seen` | Apaga piezas: `{ focus: false }` |
| `captureInputValues` | `false` | También envía el texto de la `<option>` elegida |
| `captureText` | `false` | Leer texto del elemento, aria-label, label, placeholder, title, `document.title` y texto de `<option>` |
| `allowedQueryParams` | `utm_*` | Parámetros de query que pueden salir del navegador; `[]` para ninguno |
| `maxStoredEvents` | 500 | Eventos sin confirmar guardados en `localStorage` (máx. 256 KB; se descartan los más viejos) |
| `extraSelectors` | — | Más selectores interactivos |
| `batchSize` / `flushInterval` | 20 / 5000 ms | |
| `sampleRate` | 1 | 0–1, por sesión |
| `respectDoNotTrack` | `true` | |
| `beforeSend(e)` | — | Devuelve `null` para descartar |
| `onEvent(e)` | — | Para mandar también a otra herramienta |
| `debug` | `false` | Log en consola |

La entrega es al menos una vez:

- Cada evento lleva un `id` (UUID) y se guarda en una bandeja de salida en `localStorage` con límite de tamaño. Solo se borra cuando el servidor responde al `fetch` (2xx, o 4xx = rechazado para siempre).
- Los lotes salen con `fetch` + `keepalive` (`Content-Type: application/json`) y se reintentan ante errores de red y 5xx.
- Al ocultar o cerrar la pestaña, lo pendiente sale con `sendBeacon` como `text/plain` (tipo permitido por CORS, así un receptor en otro origen con `access-control-allow-origin: *` lo recibe; Chromium bloquea un beacon `application/json`). Un beacon nunca se confirma (devuelve `true` incluso sin red), así que esos eventos se quedan en la bandeja.
- Lo que quede se reenvía al volver la conexión (`online`) y al abrir de nuevo la página. **El receptor debe deduplicar por `event.id`** (el Worker de abajo lo hace con `INSERT OR IGNORE`).

Sesión nueva tras 30 min sin actividad. SSR-safe (Next.js, Remix).

## Recibir los eventos (ejemplo Cloudflare Worker + D1)

```sql
CREATE TABLE events (id TEXT PRIMARY KEY, app TEXT, type TEXT, name TEXT, path TEXT, session TEXT, ts INTEGER, data TEXT);
```

```ts
export default {
  async fetch(req: Request, env: { DB: D1Database }) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (req.method !== 'POST') return new Response('ok');
    // fetch envía application/json y sendBeacon text/plain: lee el cuerpo como JSON en ambos casos
    const { appId, events } = JSON.parse(await req.text());
    // entrega al menos una vez: la clave primaria en id descarta repetidos
    await env.DB.batch(events.map((e: any) =>
      env.DB.prepare('INSERT OR IGNORE INTO events (id, app, type, name, path, session, ts, data) VALUES (?,?,?,?,?,?,?,?)')
        .bind(e.id ?? crypto.randomUUID(), appId, e.type, e.name ?? null, e.path, e.sessionId, e.ts, JSON.stringify(e))));
    return new Response(null, { status: 204, headers: cors });
  },
};
```

## Desarrollo

```bash
npm test          # vitest + jsdom
npm run build     # ESM + CJS + tipos
npm run test:e2e  # Chromium real (playwright-core): beacon al cerrar + bandeja sin conexión, página y receptor en orígenes distintos
```

## Licencia

MIT
