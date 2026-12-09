# Rastro wire protocol (v1)

Every Rastro SDK, in any language, sends the same payload, so one backend receives events from web, mobile and servers alike.

## Transport

`POST {endpoint}` with `Content-Type: application/json`. The server answers any `2xx` to accept. SDKs retry on network errors and `5xx`, and drop the batch on `4xx`.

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
| `type` | string | yes | See event types below |
| `name` | string | no | Custom event name, element name, vital name… |
| `ts` | integer | yes | Unix time in milliseconds |
| `sessionId` | string | yes | Client SDKs rotate it after 30 min idle; servers may use a request or job id |
| `anonymousId` | string | yes | Stable per device/install; servers may use a fixed id or the user id |
| `userId` | string | no | Set after `identify` |
| `url` / `path` | string | web: yes | Screen or route name on native, endpoint on servers |
| `referrer`, `title` | string | no | |
| `element` | object | no | Interactive element, see below |
| `props` | object | no | Free-form properties; super properties from `register` are merged here |
| `context` | object | no | `os`, `osVersion`, `device`, `appVersion`, `locale`, `runtime`… |

### Event types

`page_view` (web) · `screen_view` (native) · `click` · `rage_click` · `input` · `change` · `submit` · `focus` · `blur` · `element_seen` · `error` · `web_vital` · `custom` · `identify`

### Element

`kind` (button, link, input, textarea, select, checkbox, radio, switch, tab…), `tag`, `name` (stable), `text`, `id`, `testId`, `role`, `inputType`, `selector`, `component`, `href` (no query string), `disabled`.

## Privacy rules every SDK follows

1. Never send what the user types; send its length only, unless the app opts in.
2. Even with opt-in, never send passwords, card numbers, emails, phones, or fields named like `password`, `contraseña`, `token`, `cvv`, `api_key`, `otp`, `pin`.
3. Strip query strings from links.
4. Honour opt-out and, on the web, Do Not Track.

The JSON Schema is in [`schema/event.schema.json`](./schema/event.schema.json).
