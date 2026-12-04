export const DEFAULT_RETURN_URL = '/';

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

const FORBIDDEN_CHARS = /[\\\x00-\x20\x7f]/;

const DOT_SEGMENT = /(^|\/)(\.|%2e){1,2}(\/|$)/i;

/**
 * @param url
 * @param baseUri
 */
export function toSafeReturnUrl(url: string | null | undefined, baseUri: string): string {
  if (typeof url !== 'string' || url.length === 0) {
    return DEFAULT_RETURN_URL;
  }
  if (!url.startsWith('/') || url.startsWith('//') || SCHEME.test(url) || FORBIDDEN_CHARS.test(url)) {
    return DEFAULT_RETURN_URL;
  }
  const path = url.split(/[?#]/, 1)[0];
  if (DOT_SEGMENT.test(path)) {
    return DEFAULT_RETURN_URL;
  }

  let base: URL;
  let resolved: URL;
  try {
    base = new URL(baseUri);
    if (!base.pathname.endsWith('/')) {
      base.pathname += '/';
    }
    resolved = new URL(url.substring(1), base);
  } catch {
    return DEFAULT_RETURN_URL;
  }

  if (resolved.origin !== base.origin || !(resolved.pathname + '/').startsWith(base.pathname)) {
    return DEFAULT_RETURN_URL;
  }

  const routePath = resolved.pathname.substring(base.pathname.length);
  if (routePath === 'login' || routePath.startsWith('login/')) {
    return DEFAULT_RETURN_URL;
  }

  return url;
}
