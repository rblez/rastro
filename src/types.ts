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
  /** Stable name: data-rastro-name > data-testid > id > name > aria-label > text */
  name: string;
  text?: string;
  id?: string;
  testId?: string;
  role?: string;
  inputType?: string;
  /** Short, stable CSS selector */
  selector: string;
  /** Closest React component (best effort, only with unminified names) */
  component?: string;
  href?: string;
  disabled?: boolean;
}

export interface RastroEvent {
  type: EventType;
  name?: string;
  ts: number;
  sessionId: string;
  anonymousId: string;
  userId?: string;
  url: string;
  path: string;
  referrer?: string;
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
