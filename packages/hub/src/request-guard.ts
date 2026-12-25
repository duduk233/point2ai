import type { IncomingMessage } from 'node:http';
import net from 'node:net';

const HUB_ALLOWED_ORIGINS = [
  /^chrome-extension:\/\/.+$/,
  /^edge-extension:\/\/.+$/,
  /^http:\/\/127\.0\.0\.1(:\d+)?$/,
  /^http:\/\/localhost(:\d+)?$/,
];

/** Content types a page can send cross-origin without triggering a CORS preflight. */
const PREFLIGHT_FREE_CONTENT_TYPES = new Set([
  'text/plain',
  'multipart/form-data',
  'application/x-www-form-urlencoded',
]);

export interface RequestRejection {
  statusCode: 403 | 415;
  error: string;
}

export function isAllowedHubOrigin(origin: string | undefined): origin is string {
  if (!origin) return false;
  return HUB_ALLOWED_ORIGINS.some((re) => re.test(origin));
}

function parseHostname(authority: string | undefined): string | null {
  if (!authority) return null;
  try {
    return new URL(`http://${authority}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * DNS rebinding makes a public domain resolve to 127.0.0.1, so the browser treats the
 * Hub as same-origin and sends no Origin on reads. The Host header still names that
 * domain. IP literals cannot be rebound, so they are always acceptable.
 */
function isTrustedHost(authority: string | undefined, bindHost: string): boolean {
  const hostname = parseHostname(authority);
  if (!hostname) return false;
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) return true;
  if (net.isIP(hostname.replace(/^\[|\]$/g, '')) !== 0) return true;
  return hostname === bindHost.toLowerCase();
}

function rejectPreflightFreeBody(req: IncomingMessage): RequestRejection | null {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return null;
  const type = req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase();
  if (type && PREFLIGHT_FREE_CONTENT_TYPES.has(type)) {
    return { statusCode: 415, error: 'Content-Type must be application/json' };
  }
  return null;
}

/**
 * Gate for the standalone Hub. CORS headers only stop a page from *reading* a response;
 * the request itself would still be executed, so untrusted callers are refused up front.
 * Requests without an Origin (CLI, MCP, curl) stay allowed.
 */
export function rejectUntrustedHubRequest(
  req: IncomingMessage,
  bindHost: string,
): RequestRejection | null {
  if (!isTrustedHost(req.headers.host, bindHost)) {
    return { statusCode: 403, error: 'Host not allowed' };
  }
  const origin = req.headers.origin;
  if (origin !== undefined) {
    if (!isAllowedHubOrigin(origin)) {
      return { statusCode: 403, error: 'Origin not allowed' };
    }
  } else if (
    req.headers['sec-fetch-site'] === 'cross-site' &&
    (req.url ?? '/').startsWith('/api/')
  ) {
    return { statusCode: 403, error: 'Cross-site request not allowed' };
  }
  return rejectPreflightFreeBody(req);
}

/**
 * Gate for routes mounted on a host application's own web server. That server may be
 * reached through a remote authority, so only the same-origin relationship is enforced.
 */
export function rejectCrossSiteRequest(req: IncomingMessage): RequestRejection | null {
  if (req.headers['sec-fetch-site'] === 'cross-site') {
    return { statusCode: 403, error: 'Cross-site request not allowed' };
  }
  const origin = req.headers.origin;
  if (origin !== undefined && /^https?:\/\//i.test(origin) && req.headers.host) {
    let originHost: string | null = null;
    let requestHost: string | null = null;
    try {
      const originUrl = new URL(origin);
      originHost = originUrl.host;
      requestHost = new URL(`${originUrl.protocol}//${req.headers.host}`).host;
    } catch {
      // Unparsable authority falls through to the rejection below.
    }
    if (!originHost || originHost !== requestHost) {
      return { statusCode: 403, error: 'Origin not allowed' };
    }
  }
  return rejectPreflightFreeBody(req);
}
