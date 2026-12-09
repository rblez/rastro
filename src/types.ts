export type EventType =
  | 'page_view'
  | 'screen_view'
  | 'click'
  | 'rage_click'
  | 'input'
  | 'change'
  | 'submit'
  | 'focus'
  | 'blur'
  | 'element_seen'
  | 'error'
  | 'web_vital'
  | 'custom'
  | 'identify';

export interface ElementInfo {
  /** Semantic kind: button, link, input, textarea, select, checkbox, radio, switch, tab, ... */
  kind: string;
  tag: string;
  /**
   * Stable name: data-rastro-name > data-testid > id > name > `kind:selector`.
   * With `captureText: true`, aria-label/label/placeholder/title and the visible text are tried before the selector.
   */
  name: string;
  /** Visible text. Only with `captureText: true`. */
  text?: string;
  id?: string;
  testId?: string;
  role?: string;
  inputType?: string;
  /** Short, stable CSS selector */
  selector: string;
  /** Closest React component (best effort, only with unminified names) */
  component?: string;
  /** Link target without fragment and with only allow-listed query params; tel:/mailto:/wa.me without the number or address. */
  href?: string;
  disabled?: boolean;
}

export interface RastroEvent {
  /** Unique per event (UUID). Delivery is at-least-once: receivers dedupe on it. Always set by the SDK. */
  id?: string;
  type: EventType;
  name?: string;
  ts: number;
  sessionId: string;
  anonymousId: string;
  userId?: string;
  /** origin + path, no query or fragment. */
  url: string;
  path: string;
  /** Scrubbed like every URL: no fragment, only allow-listed query params. */
  referrer?: string;
  /** document.title. Only with `captureText: true` (titles often carry names or order data). */
  title?: string;
  element?: ElementInfo;
  props?: Record<string, unknown>;
  context?: Record<string, unknown>;
}

export interface RastroConfig {
  /** URL that receives event batches (POST JSON). If omitted, only onEvent is called. */
  endpoint?: string;
  /** App/project identifier, sent with every batch. */
  appId?: string;
  /** Extra fetch headers (not used by sendBeacon). */
  headers?: Record<string, string>;
  /** Autocapture switches. All true by default except `seen`. */
  autocapture?: {
    clicks?: boolean;
    inputs?: boolean;
    forms?: boolean;
    focus?: boolean;
    pageViews?: boolean;
    /** Emits element_seen the first time an interactive element enters the viewport. */
    seen?: boolean;
    errors?: boolean;
    vitals?: boolean;
    rageClicks?: boolean;
  };
  /** Capture input values (never password/card/email/phone). Default false: length only. */
  captureInputValues?: boolean;
  /**
   * Read text written on the page: element text, aria-label, label, placeholder, title attribute,
   * document.title and the text of selected <option>s. Default false: names come from
   * data-rastro-name, data-testid, id, name or the selector.
   */
  captureText?: boolean;
  /**
   * Query params allowed to leave the browser in url/referrer/href/page_view search/error sources.
   * Everything else, and every #fragment, is removed. Default: utm_source, utm_medium, utm_campaign,
   * utm_term, utm_content. Pass [] to drop every query param.
   */
  allowedQueryParams?: string[];
  /** Max events kept in localStorage until the server confirms them. Default 500. */
  maxStoredEvents?: number;
  /** Extra CSS selectors that count as interactive. */
  extraSelectors?: string[];
  /** Events per batch before sending. Default 20. */
  batchSize?: number;
  /** ms between sends. Default 5000. */
  flushInterval?: number;
  /** Fraction of sessions sampled, 0–1. Default 1. */
  sampleRate?: number;
  /** Respect Do Not Track. Default true. */
  respectDoNotTrack?: boolean;
  debug?: boolean;
  /** Hook for every event; return null to drop it, or a modified event. */
  beforeSend?: (e: RastroEvent) => RastroEvent | null;
  onEvent?: (e: RastroEvent) => void;
}
