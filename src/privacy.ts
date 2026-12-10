/**
 * URL scrubbing. Every URL that leaves the SDK (url, path, referrer, href, error source and stack)
 * goes through here: the fragment is always dropped and the query string keeps only the
 * parameters in the allow-list (utm_* by default).
 */

export const DEFAULT_QUERY_ALLOWLIST = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content'];

/** Links whose target is a person: the address/number is removed, only the scheme or host stays. */
const CONTACT_SCHEME = /^(tel|mailto|sms|smsto|mms|callto|facetime|facetime-audio|whatsapp|viber|skype):/i;
const CONTACT_HOST = /^(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com|chat\.whatsapp\.com|t\.me|telegram\.me|m\.me)$/i;

function filterQuery(query: string, allow: readonly string[]): string {
  if (!query || !allow.length) return '';
  const kept: string[] = [];
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const key = pair.split('=')[0];
    let k = key;
    try { k = decodeURIComponent(key.replace(/\+/g, ' ')); } catch { /* keep raw */ }
    if (allow.includes(k)) kept.push(pair);
  }
  return kept.length ? `?${kept.join('&')}` : '';
}

/**
 * Returns the URL without fragment and with only allow-listed query params.
 * Relative URLs stay relative. Contact links (tel:, mailto:, wa.me…) lose the number/address.
 */
export function scrubUrl(raw: string | null | undefined, allow: readonly string[] = DEFAULT_QUERY_ALLOWLIST): string | undefined {
  if (raw == null) return undefined;
  let s = String(raw).trim();
  if (!s) return undefined;
  const scheme = CONTACT_SCHEME.exec(s);
  if (scheme) return `${scheme[1].toLowerCase()}:`;
  const hash = s.indexOf('#');
  if (hash >= 0) s = s.slice(0, hash);
  const q = s.indexOf('?');
  let base = q >= 0 ? s.slice(0, q) : s;
  const query = q >= 0 ? s.slice(q + 1) : '';
  const host = /^(?:[a-z][a-z0-9+.-]*:)?\/\/([^/?#:@]+(?::\d+)?@)?([^/?#:]+)/i.exec(base);
  if (host && CONTACT_HOST.test(host[2])) {
    // the path of wa.me/5355512345 or t.me/username identifies a person
    const m = /^((?:[a-z][a-z0-9+.-]*:)?\/\/)(?:[^/?#@]*@)?([^/?#]+)/i.exec(base)!;
    return `${m[1]}${m[2]}`;
  }
  // drop user:password@ in absolute URLs
  base = base.replace(/^((?:[a-z][a-z0-9+.-]*:)?\/\/)[^/?#@]*@/i, '$1');
  return base + filterQuery(query, allow);
}

/** Scrubs every URL found inside free text (error stacks, messages). */
export function scrubUrlsIn(text: string | null | undefined, allow: readonly string[] = DEFAULT_QUERY_ALLOWLIST): string | undefined {
  if (text == null) return undefined;
  return String(text)
    .replace(/\b(?:https?|wss?|file|blob):\/\/[^\s'"()<>]+/gi, (u) => {
      // keep the :line:col suffix that stack traces append after the URL
      const tail = /(:\d+){1,2}$/.exec(u);
      const url = tail ? u.slice(0, -tail[0].length) : u;
      return (scrubUrl(url, allow) ?? '') + (tail ? tail[0] : '');
    })
    .replace(/\b(?:tel|mailto|sms):[^\s'"()<>]+/gi, (u) => scrubUrl(u, allow) ?? '');
}

/** `?a=1&utm_source=x` -> `?utm_source=x`, or undefined when nothing is left. */
export function scrubSearch(search: string, allow: readonly string[] = DEFAULT_QUERY_ALLOWLIST): string | undefined {
  return filterQuery(search.replace(/^\?/, ''), allow) || undefined;
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /\+?\d[\d\s().-]{5,}\d/;

/** True when a developer identifier (id, data-testid, name) looks like it carries personal data. */
export function looksPersonal(s: string): boolean {
  return EMAIL.test(s) || PHONE.test(s) || /\s/.test(s.trim());
}
