// A destination is one string (route state, recent list, saved places): plain text for Google to look up, or
// "Label @lat,lng" when JorGu already knows the exact spot (from a pasted map link, a Plus Code or coordinates).
// The label is what the driver reads; the point is what the route goes to.
import type { LatLng } from './plusCode';

const WITH_POINT = /^(.*?)\s*@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)$/;
const COORDS = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;

export const validPoint = (p: LatLng) => Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

const fixed = (n: number) => String(Number(n.toFixed(6)));

/** "lat,lng" text (e.g. "13.7563, 100.5018") → the point, or null. */
export function parseCoords(text: string): LatLng | null {
  const m = COORDS.exec(text);
  if (!m) return null;
  const p = { lat: Number(m[1]), lng: Number(m[2]) };
  return validPoint(p) ? p : null;
}

export function makeDest(label: string, point?: LatLng | null): string {
  const l = label.replace(/\s+/g, ' ').trim();
  if (!point) return l;
  const at = `${fixed(point.lat)},${fixed(point.lng)}`;
  return `${l || at} @${at}`;
}

export function parseDest(dest: string): { label: string; point: LatLng | null } {
  const m = WITH_POINT.exec(dest.trim());
  if (m) {
    const point = { lat: Number(m[2]), lng: Number(m[3]) };
    if (validPoint(point)) return { label: m[1] || `${m[2]},${m[3]}`, point };
  }
  const point = parseCoords(dest);
  return { label: dest.trim(), point };
}

/** What the driver reads: the name, without the point. */
export const destLabel = (dest: string) => parseDest(dest).label;

/** For Google's URLs (Embed, Navigate): the point as "lat,lng" when known, else the text. */
export function destQuery(dest: string): string {
  const { label, point } = parseDest(dest);
  return point ? `${fixed(point.lat)},${fixed(point.lng)}` : label;
}

/** For the Routes API: the point when known (exact), else the text for Google to look up. */
export function destTarget(dest: string): LatLng | string {
  const { label, point } = parseDest(dest);
  return point ?? label;
}
