// What the driver pasted or typed in "Where to?" (user 2026-12-25: "support all of it"), turned into a destination
// (destination.ts) with no billed call:
// - plain text / an address: passed on as typed, Google looks it up
// - coordinates "13.7563, 100.5018"
// - a Plus Code: full ("7P52QH5V+X2") decoded here; short ("QH5V+X2") placed near the car; with a place after it
//   ("QH5V+X2 Chiang Mai") passed on for Google to look up
// - a Google Maps link (google.com/maps/place/…, ?q=…, /dir/…, maps.google.com/?q=…) or an Apple Maps link
// - a short Google Maps link (maps.app.goo.gl/…, what Share gives): the Worker reads where it points (one redirect,
//   no page content) — the user's exception to "official APIs only" (spec §7.3, 2026-12-25)
// Text around a link (as LINE copies a shared place) is ignored.
import { makeDest, parseCoords, parseDest } from './destination';
import { type LatLng, decodeFull, parsePlusCode, recoverNearest } from './plusCode';

const URL_IN_TEXT = /https?:\/\/[^\s<>"']+/i;
const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$/;
const PIN = /!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)/;
const AT = /@(-?\d{1,2}\.\d+),(-?\d{1,3}\.\d+)/;

export type PlaceResult = { dest: string } | { error: 'link' };
/** Short link → the long link it points to (null: couldn't tell). */
export type Expand = (shortUrl: string) => Promise<string | null>;

export function extractUrl(text: string): URL | null {
  const m = URL_IN_TEXT.exec(text);
  if (!m) return null;
  try {
    return new URL(m[0].replace(/[).,;]+$/, ''));
  } catch {
    return null;
  }
}

export function isShortMapsLink(u: URL): boolean {
  const host = u.hostname.toLowerCase();
  return host === 'maps.app.goo.gl' || (host === 'goo.gl' && u.pathname.startsWith('/maps/'));
}

const segment = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, ' ')).trim();
  } catch {
    return s.trim();
  }
};

const point = (m: RegExpExecArray | null): LatLng | null => {
  if (!m) return null;
  const p = { lat: Number(m[1]), lng: Number(m[2]) };
  return Number.isFinite(p.lat) && Number.isFinite(p.lng) ? p : null;
};

/** A long map link → destination, or null when it isn't one / names no place. */
export function parseMapsUrl(u: URL): string | null {
  const host = u.hostname.toLowerCase();
  const param = (...names: string[]) => names.map((n) => u.searchParams.get(n)?.trim()).find((v) => v) ?? '';
  if (host === 'maps.apple.com') {
    const name = param('q', 'daddr', 'address');
    const at = parseCoords(param('ll', 'sll'));
    if (!name && !at) return null;
    return parseCoords(name) ? makeDest('', parseCoords(name)) : makeDest(name, at);
  }
  if (!GOOGLE_HOST.test(host) || (!host.startsWith('maps.') && !u.pathname.startsWith('/maps'))) return null;
  const segs = u.pathname.split('/').filter(Boolean).map(segment);
  const after = (word: string) => {
    const i = segs.indexOf(word);
    const s = i >= 0 ? segs[i + 1] : undefined;
    return s && !s.startsWith('@') && !s.startsWith('data=') ? s : '';
  };
  const place = after('place');
  let name = place || after('search');
  if (!name && segs.includes('dir')) {
    const stops = segs.slice(segs.indexOf('dir') + 1).filter((s) => !s.startsWith('@') && !s.startsWith('data='));
    name = stops[stops.length - 1] ?? '';
  }
  if (!name) name = param('q', 'query', 'destination', 'daddr');
  // Where exactly: the place's own pin (!3d…!4d…) > coordinates given as the name > the view centred on a place.
  let at = point(PIN.exec(u.href)) ?? parseCoords(name);
  if (!at && (place || !name)) at = point(AT.exec(u.pathname)) ?? parseCoords(param('ll', 'center'));
  if (!name && !at) return null;
  return makeDest(parseCoords(name) ? '' : name, at);
}

/** Typed or pasted text that isn't a link. `here`: the car (or the map's default centre) for short Plus Codes. */
export function parsePlainText(text: string, here: LatLng): string {
  const t = text.replace(/\s+/g, ' ').trim();
  // Already a point: coordinates, or a destination saved earlier ("Label @lat,lng").
  if (parseDest(t).point) return t;
  const [first, ...rest] = t.split(/[\s,]+/);
  const code = parsePlusCode(first);
  if (code?.full) {
    const at = decodeFull(code.code);
    return at ? makeDest(t, at) : t;
  }
  if (code && rest.length === 0) {
    const at = recoverNearest(code.code, here);
    return at ? makeDest(code.code, at) : t;
  }
  return t;
}

export async function resolvePlaceInput(text: string, here: LatLng, expand: Expand): Promise<PlaceResult> {
  const t = text.trim();
  let url = extractUrl(t);
  if (!url) return { dest: parsePlainText(t, here) };
  if (isShortMapsLink(url)) {
    const long = await expand(url.href).catch(() => null);
    if (!long) return { error: 'link' };
    try {
      url = new URL(long);
    } catch {
      return { error: 'link' };
    }
  }
  const dest = parseMapsUrl(url);
  return dest ? { dest } : { error: 'link' };
}

/** The Worker's short-link reader (GET /api/maps/expand). */
export const expandShortLink: Expand = async (shortUrl) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10_000);
  try {
    const res = await fetch(`/api/maps/expand?url=${encodeURIComponent(shortUrl)}`, { signal: ctl.signal, credentials: 'same-origin' });
    if (!res.ok) return null;
    const body = (await res.json()) as { url?: unknown };
    return typeof body.url === 'string' ? body.url : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
};
