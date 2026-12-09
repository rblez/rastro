import { DEFAULT_QUERY_ALLOWLIST, looksPersonal, scrubUrl } from './privacy';
import type { ElementInfo } from './types';

export interface DescribeOptions {
  /** Read visible text, aria-label, label, placeholder and title. Default false. */
  captureText?: boolean;
  /** Query params kept in href. Default utm_*. */
  allowedQueryParams?: readonly string[];
}

const IGNORE_ATTR = 'data-rastro-ignore';
const NAME_ATTR = 'data-rastro-name';

const INTERACTIVE_ROLES = new Set([
  'button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox',
  'menuitemradio', 'option', 'combobox', 'listbox', 'slider', 'spinbutton', 'textbox',
  'searchbox', 'treeitem', 'gridcell',
]);

export const BASE_SELECTOR = [
  'button', 'a[href]', 'input', 'textarea', 'select', 'option', 'summary', 'label[for]',
  '[contenteditable=""]', '[contenteditable="true"]',
  ...Array.from(INTERACTIVE_ROLES).map((r) => `[role="${r}"]`),
  `[${NAME_ATTR}]`,
].join(',');

const SENSITIVE_TYPES = new Set(['password', 'email', 'tel', 'hidden']);
const SENSITIVE_AUTOCOMPLETE = /cc-|card|password|one-time-code|email|tel/i;
const SENSITIVE_NAME = /pass|contrase|card|tarjeta|cvv|cvc|ssn|secret|token|apikey|api_key|iban|clave|otp|\bpin\b|cedula|dni|passport|pasaporte/i;

/** Reads React props from a DOM node (React 17+ stores them in __reactProps$xxxx). */
function reactProps(el: Element): Record<string, unknown> | undefined {
  for (const k in el) {
    if (k.startsWith('__reactProps$')) return (el as any)[k];
  }
  return undefined;
}

function reactFiber(el: Element): any {
  for (const k in el) {
    if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) return (el as any)[k];
  }
  return undefined;
}

/** Name of the closest React component that is not an HTML tag. */
export function componentName(el: Element): string | undefined {
  let f = reactFiber(el);
  let hops = 0;
  while (f && hops < 25) {
    const t = f.type;
    if (t && typeof t !== 'string') {
      const n = t.displayName || t.name || t.render?.displayName || t.render?.name;
      if (n && n.length > 2) return n;
    }
    f = f.return;
    hops++;
  }
  return undefined;
}

function hasReactHandler(el: Element): boolean {
  const p = reactProps(el);
  return !!p && (typeof p.onClick === 'function' || typeof p.onMouseDown === 'function' || typeof p.onPointerDown === 'function');
}

export function isIgnored(el: Element): boolean {
  return !!el.closest(`[${IGNORE_ATTR}]`);
}

export function isInteractive(el: Element, extra?: string): boolean {
  if (el.matches(BASE_SELECTOR)) return true;
  if (extra && el.matches(extra)) return true;
  if (hasReactHandler(el)) return true;
  const ti = el.getAttribute('tabindex');
  if (ti !== null && ti !== '-1') return true;
  return false;
}

/** Walks up from the target to the closest interactive element (max 10 levels). */
export function findInteractive(target: EventTarget | null, extra?: string): Element | null {
  let el = target instanceof Element ? target : (target as Node | null)?.parentElement ?? null;
  let depth = 0;
  while (el && depth < 10 && el !== document.body) {
    if (isInteractive(el, extra)) return el;
    el = el.parentElement;
    depth++;
  }
  return null;
}

export function kindOf(el: Element): string {
  const tag = el.tagName.toLowerCase();
  const role = el.getAttribute('role');
  if (tag === 'input') {
    const t = ((el as HTMLInputElement).type || 'text').toLowerCase();
    if (['button', 'submit', 'reset', 'image'].includes(t)) return 'button';
    if (['checkbox', 'radio', 'range', 'file', 'color', 'date', 'datetime-local', 'time', 'month', 'week'].includes(t)) return t;
    return 'input';
  }
  if (tag === 'a') return 'link';
  if (tag === 'button' || tag === 'textarea' || tag === 'select' || tag === 'option' || tag === 'summary' || tag === 'label') return tag;
  if (role) return role;
  if ((el as HTMLElement).isContentEditable) return 'editable';
  return 'clickable';
}

export function isSensitive(el: Element): boolean {
  const i = el as HTMLInputElement;
  if (SENSITIVE_TYPES.has((i.type || '').toLowerCase())) return true;
  if (SENSITIVE_AUTOCOMPLETE.test(el.getAttribute('autocomplete') || '')) return true;
  if (SENSITIVE_NAME.test(`${i.name || ''} ${el.id || ''}`)) return true;
  return el.hasAttribute('data-rastro-mask');
}

function clean(s: string | null | undefined, max = 60): string | undefined {
  if (!s) return undefined;
  const t = s.replace(/\s+/g, ' ').trim();
  return t ? (t.length > max ? t.slice(0, max) + '…' : t) : undefined;
}

function textOf(el: Element): string | undefined {
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return undefined; // never read a field's value as text
  if (isSensitive(el)) return undefined;
  return clean((el as HTMLElement).innerText ?? el.textContent);
}

function labelOf(el: Element): string | undefined {
  const aria = el.getAttribute('aria-label');
  if (aria) return clean(aria);
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = by.split(/\s+/).map((id) => document.getElementById(id)?.textContent || '').join(' ');
    if (clean(t)) return clean(t);
  }
  if (el.id) {
    const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l) return clean(l.textContent);
  }
  const wrap = el.closest('label');
  if (wrap) return clean(wrap.textContent);
  return clean(el.getAttribute('placeholder')) || clean(el.getAttribute('title'));
}

const DYNAMIC_ID = /^(:r|radix-|headlessui-|mui-|react-select-)|\d{4,}|[a-f0-9]{8,}/i;

/** id usable as a stable name: not auto-generated and not carrying an email/phone. */
function stableId(id: string | null | undefined): string | undefined {
  return id && !DYNAMIC_ID.test(id) && !looksPersonal(id) ? id : undefined;
}

/** Developer-set identifier (data-testid, name attr) that does not look like personal data. */
function safeAttr(v: string | null | undefined): string | undefined {
  return v && !looksPersonal(v) ? v : undefined;
}

export function selectorOf(el: Element): string {
  const parts: string[] = [];
  let cur: Element | null = el;
  let depth = 0;
  while (cur && cur !== document.documentElement && depth < 5) {
    const tag = cur.tagName.toLowerCase();
    const rn = cur.getAttribute(NAME_ATTR);
    const tid = safeAttr(cur.getAttribute('data-testid'));
    if (rn || tid) { parts.unshift(`${tag}[${rn ? NAME_ATTR : 'data-testid'}="${rn || tid}"]`); break; }
    const sid = stableId(cur.id);
    if (sid) { parts.unshift(`#${CSS.escape(sid)}`); break; }
    let part = tag;
    const parent: Element | null = cur.parentElement;
    if (parent) {
      const same = Array.from(parent.children).filter((c) => c.tagName === cur!.tagName);
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(cur) + 1})`;
    }
    parts.unshift(part);
    cur = parent;
    depth++;
  }
  return parts.join(' > ');
}

export function describe(el: Element, opts: DescribeOptions = {}): ElementInfo {
  const tag = el.tagName.toLowerCase();
  const kind = kindOf(el);
  const text = opts.captureText ? textOf(el) : undefined;
  const label = opts.captureText ? labelOf(el) : undefined;
  const id = stableId(el.id);
  const testId = safeAttr(el.getAttribute('data-testid'));
  const nameAttr = safeAttr(el.getAttribute('name'));
  const selector = selectorOf(el);
  // With captureText off the name only comes from developer-set identifiers or the selector,
  // never from what is written on the page (it can be a buyer's name, a phone, an order…).
  const name = el.getAttribute(NAME_ATTR) || testId || id || nameAttr || label || text || `${kind}:${selector}`;
  const info: ElementInfo = { kind, tag, name, selector };
  if (text) info.text = text;
  if (id) info.id = id;
  if (testId) info.testId = testId;
  const role = el.getAttribute('role');
  if (role) info.role = role;
  if (tag === 'input') info.inputType = (el as HTMLInputElement).type;
  if (tag === 'a') {
    const href = scrubUrl((el as HTMLAnchorElement).getAttribute('href'), opts.allowedQueryParams ?? DEFAULT_QUERY_ALLOWLIST);
    if (href) info.href = href;
  }
  if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') info.disabled = true;
  const comp = componentName(el);
  if (comp) info.component = comp;
  return info;
}
