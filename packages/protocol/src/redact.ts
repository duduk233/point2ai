/**
 * Annotations are pasted into third-party AI tools, so credentials that happen to sit in the
 * page must not travel along. Locating code never depends on these values.
 */
export const REDACTED = '…';

const SENSITIVE_NAME_RE =
  /token|secret|passw|passcode|pwd|credential|csrf|xsrf|session|signature|api[-_]?key|access[-_]?key|private[-_]?key|nonce|jwt|(?:^|[-_.])(?:auth|sid|sig|otp|pin|ssn|cvv|cvc|code|ticket)(?:$|[-_.])/i;

/** Values that are credentials whatever they are called. */
const CREDENTIAL_VALUE_RE =
  /\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]*)?|\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)[-_][\w-]{8,}|\bsk-[A-Za-z0-9]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}|\bxox[abeoprs]-[\w-]{10,}|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bAIza[\w-]{30,}/g;

/** Long mixed strings are keys or signatures; UUIDs are ordinary ids and stay useful. */
function looksOpaque(value: string): boolean {
  return (
    /^[\w+/=.~-]{24,}$/.test(value) &&
    /\d/.test(value) &&
    /[a-z]/i.test(value) &&
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function isSensitiveName(name: string): boolean {
  return SENSITIVE_NAME_RE.test(name);
}

export function redactText(text: string): string {
  return text.replace(CREDENTIAL_VALUE_RE, REDACTED);
}

function redactQuery(query: string): string {
  return query
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) return pair;
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      return value && (isSensitiveName(name) || looksOpaque(value))
        ? `${name}=${REDACTED}`
        : pair;
    })
    .join('&');
}

/** Works on absolute and relative URLs alike and keeps everything that is not a credential. */
export function redactUrl(url: string): string {
  const [, base = '', query, hash] = /^([^?#]*)(?:\?([^#]*))?(?:#([\s\S]*))?$/.exec(url) ?? [];
  let out = base.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1');
  if (query !== undefined) out += `?${redactQuery(query)}`;
  if (hash !== undefined) {
    // OAuth implicit flows and hash routers both put `name=value` pairs here.
    const at = hash.indexOf('?');
    out +=
      at === -1
        ? `#${hash.includes('=') ? redactQuery(hash) : hash}`
        : `#${hash.slice(0, at)}?${redactQuery(hash.slice(at + 1))}`;
  }
  return redactText(out);
}

const TAG_RE = /<([a-z][^\s/>]*)((?:\s+[^\s=>"'/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)+)(\s*\/?)>/gi;
const ATTR_RE = /(\s+)([^\s=>"'/]+)(\s*=\s*)("[^"]*"|'[^']*'|[^\s"'>]+)/g;
const URL_ATTR_RE = /^(?:href|src|action|formaction|poster|data-(?:href|src|url))$/i;
const BUTTON_TYPE_RE = /\stype\s*=\s*["']?(?:submit|button|reset)\b/i;

/** Drops what users typed and what servers embedded, keeps structure, classes and labels. */
export function redactHtml(html: string): string {
  const cleaned = html
    .replace(/(<textarea\b[^>]*>)[\s\S]*?(<\/textarea>)/gi, `$1${REDACTED}$2`)
    .replace(TAG_RE, (_tag, name: string, attrs: string, end: string) => {
      const holdsUserInput = /^input$/i.test(name) && !BUTTON_TYPE_RE.test(attrs);
      const sensitiveMeta =
        /^meta$/i.test(name) && isSensitiveName(/\sname\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1] ?? '');
      const safeAttrs = attrs.replace(
        ATTR_RE,
        (_attr, space: string, key: string, eq: string, raw: string) => {
          const quote = /^["']/.test(raw) ? raw[0]! : '';
          const value = quote ? raw.slice(1, -1) : raw;
          let next = value;
          if (/^value$/i.test(key) ? holdsUserInput : isSensitiveName(key)) {
            next = value && REDACTED;
          } else if (sensitiveMeta && /^content$/i.test(key)) {
            next = REDACTED;
          } else if (URL_ATTR_RE.test(key)) {
            next = redactUrl(value.replace(/&amp;/g, '&')).replace(/&/g, '&amp;');
          }
          return `${space}${key}${eq}${quote}${next}${quote}`;
        },
      );
      return `<${name}${safeAttrs}${end}>`;
    });
  return redactText(cleaned);
}
