export type EventType =
  | 'page_view'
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
  /** Tipo semántico: button, link, input, textarea, select, checkbox, radio, switch, tab, ... */
  kind: string;
  tag: string;
  /** Nombre estable: data-rastro-name > data-testid > id > name > aria-label > texto */
  name: string;
  text?: string;
  id?: string;
  testId?: string;
  role?: string;
  inputType?: string;
  /** Selector CSS corto y estable */
  selector: string;
  /** Componente React más cercano (best effort, solo con nombres no minificados) */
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
}

export interface RastroConfig {
  /** URL donde se envían los lotes de eventos (POST JSON). Si falta, solo se llama a onEvent. */
  endpoint?: string;
  /** Identificador de la app/proyecto, va en cada lote. */
  appId?: string;
  /** Cabeceras extra para fetch (no se usan con sendBeacon). */
  headers?: Record<string, string>;
  /** Captura automática. Por defecto todo true salvo `seen`. */
  autocapture?: {
    clicks?: boolean;
    inputs?: boolean;
    forms?: boolean;
    focus?: boolean;
    pageViews?: boolean;
    /** Emite element_seen la primera vez que un elemento interactivo entra en pantalla. */
    seen?: boolean;
    errors?: boolean;
    vitals?: boolean;
    rageClicks?: boolean;
  };
  /** Guardar valores de inputs (nunca password/tarjeta/email/tel). Por defecto false: solo longitud. */
  captureInputValues?: boolean;
  /** Selectores CSS extra que cuentan como interactivos. */
  extraSelectors?: string[];
  /** Eventos por lote antes de enviar. Default 20. */
  batchSize?: number;
  /** ms entre envíos. Default 5000. */
  flushInterval?: number;
  /** Porcentaje de sesiones muestreadas 0–1. Default 1. */
  sampleRate?: number;
  /** Respetar Do Not Track. Default true. */
  respectDoNotTrack?: boolean;
  debug?: boolean;
  /** Hook para cada evento; devuelve null para descartarlo o un evento modificado. */
  beforeSend?: (e: RastroEvent) => RastroEvent | null;
  onEvent?: (e: RastroEvent) => void;
}
