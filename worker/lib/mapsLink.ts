// GET /api/maps/expand?url= (spec §7.3, user 2026-12-25): where a short Google Maps link points (maps.app.goo.gl, what
// the Maps app's Share gives; it holds no place by itself). The user's own exception to "official APIs only": one GET
// to Google's short-link host, and only the redirect's Location is read. The page body is never read or passed on,
// nothing from the caller (cookies, auth) is forwarded, and only Google's short-link hosts are ever fetched (no SSRF).
import { HttpError } from './http';

export const MAX_HOPS = 3;
export const TIMEOUT_MS = 5000;
const USER_AGENT = 'Mozilla/5.0 (compatible; JorGu/1.0)';
const MAPS_HOST = /^(?:www\.|maps\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

type Fetcher = typeof fetch;

/** maps.app.goo.gl/… or goo.gl/maps/…, https on the default port, no user info. */
export function isShortMapsLink(u: URL): boolean {
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  return host === 'maps.app.goo.gl' || (host === 'goo.gl' && u.pathname.startsWith('/maps/'));
}

/** A Google Maps page link (what a short link turns into). Never fetched: the app reads the place from it. */
export function isMapsUrl(u: URL): boolean {
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  return MAPS_HOST.test(host) && (host.startsWith('maps.') || u.pathname.startsWith('/maps'));
}

export async function expandMapsLink(target: string, doFetch: Fetcher = fetch, timeoutMs = TIMEOUT_MS): Promise<string> {
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    throw new HttpError(400, 'BAD_URL');
  }
  if (!isShortMapsLink(url)) throw new HttpError(400, 'NOT_A_SHORT_LINK');
  const signal = AbortSignal.timeout(timeoutMs);
  for (let hop = 0; hop < MAX_HOPS; hop++) {
    let res: Response;
    try {
      res = await doFetch(url.href, {
        method: 'GET',
        redirect: 'manual',
        signal,
        // A fresh header set: nothing from the caller's request is forwarded.
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*;q=0.8' },
      });
    } catch {
      throw new HttpError(502, 'UNREACHABLE');
    }
    // The redirect only: never read the body.
    await res.body?.cancel().catch(() => undefined);
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) throw new HttpError(502, 'NO_REDIRECT', { status: res.status });
    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      throw new HttpError(502, 'BAD_REDIRECT');
    }
    // A consent page on the way: where it would go next is in its "continue" parameter (not fetched).
    if (next.hostname.toLowerCase() === 'consent.google.com') {
      try {
        next = new URL(next.searchParams.get('continue') ?? '');
      } catch {
        throw new HttpError(502, 'NOT_A_MAP');
      }
    }
    if (isMapsUrl(next)) return next.href;
    if (!isShortMapsLink(next)) throw new HttpError(502, 'NOT_A_MAP');
    url = next;
  }
  throw new HttpError(502, 'REDIRECTS');
}
