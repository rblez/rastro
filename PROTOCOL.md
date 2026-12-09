# Rastro wire protocol (v1)

Every Rastro SDK, in any language, sends the same payload, so one backend receives events from web, mobile and servers alike.

## Transport

`POST {endpoint}`. The body is always JSON, but the `Content-Type` varies:

- `application/json` for normal sends (`fetch`, server SDKs).
- `text/plain;charset=UTF-8` for the web SDK's exit send with `navigator.sendBeacon`. It is a CORS-safelisted type, so the beacon needs no preflight; with `application/json` Chromium sends the beacon in credentials mode and blocks it against `access-control-allow-origin: *`.

**Servers must parse the body as JSON whatever the `Content-Type` says** (e.g. `JSON.parse(await req.text())`). Cross-origin receivers answer `access-control-allow-origin: *` and, for the `fetch` preflight, `access-control-allow-headers: content-type` (plus any custom header the app sets).

The server answers any `2xx` to accept. SDKs retry on network errors and `5xx`, and drop the batch on `4xx`.

Delivery is **at-least-once**. The web SDK keeps every event in `localStorage` until a `fetch` is answered, and re-sends events after a beacon (which is never confirmed), when the browser comes back online and on the next page load. Each event carries a unique `id`; **servers dedupe on it**.

```json
{
  "appId": "my-app",
  "sentAt": 1765300000000,
  "sdk": { "name": "rastro-python", "version": "0.1.0" },
  "events": [ /* Event */ ]
}
```

## Event

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | string | recommended | Unique per event (the web SDK sends a UUID v4). Dedupe key for at-least-once delivery |
| `type` | string | yes | See event types below |
| `name` | string | no | Custom event name, element name, vital name… |
| `ts` | integer | yes | Unix time in milliseconds |
| `sessionId` | string | yes | Client SDKs rotate it after 30 min idle; servers may use a request or job id |
| `anonymousId` | string | yes | Stable per device/install; servers may use a fixed id or the user id |
| `userId` | string | no | Set after `identify` |
| `url` / `path` | string | web: yes | Screen or route name on native, endpoint on servers. Never a query string or fragment |
| `referrer` | string | no | Scrubbed like every URL (see privacy rules) |
| `title` | string | no | Web: `document.title`, only when the app enables `captureText` |
| `element` | object | no | Interactive element, see below |
| `props` | object | no | Free-form properties; super properties from `register` are merged here |
| `context` | object | no | `os`, `osVersion`, `device`, `appVersion`, `locale`, `runtime`… |

### Event types

`page_view` (web) · `screen_view` (native) · `click` · `rage_click` · `input` · `change` · `submit` · `focus` · `blur` · `element_seen` · `error` · `web_vital` · `custom` · `identify`

### Element

`kind` (button, link, input, textarea, select, checkbox, radio, switch, tab…), `tag`, `name` (stable), `text` (only with `captureText`), `id`, `testId`, `role`, `inputType`, `selector`, `component`, `href` (scrubbed, see below), `disabled`.

## Privacy rules every SDK follows

1. Never send what the user types; send its length only, unless the app opts in.
2. Even with opt-in, never send passwords, card numbers, emails, phones, or fields named like `password`, `contraseña`, `token`, `cvv`, `api_key`, `otp`, `pin`.
3. No URL (`url`, `path`, `referrer`, `href`, page search, error source and stack) carries a fragment, or a query param outside the allow-list (`utm_source`, `utm_medium`, `utm_campaign`, `utm_term`, `utm_content` by default).
4. Contact links lose the person: `tel:+53…` → `tel:`, `mailto:a@b` → `mailto:`, `https://wa.me/53…` → `https://wa.me`.
5. Don't read text shown on screen (element text, labels, placeholders, titles, option text) unless the app opts in (`captureText`); names come from developer-set identifiers or the selector, and identifiers that look like an email or phone are skipped.
6. Honour opt-out and, on the web, Do Not Track.

The JSON Schema is in [`schema/event.schema.json`](./schema/event.schema.json).
