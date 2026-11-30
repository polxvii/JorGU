// Route overview geometry (spec §7.4): how far along the route line the car is, and how much is left. Pure functions,
// no Google data beyond the current route (kept in memory for this session only: Terms §3.2.3(a)).
export interface LL {
  lat: number;
  lng: number;
}

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversine(a: LL, b: LL): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function pathLength(path: LL[]): number {
  let d = 0;
  for (let i = 1; i < path.length; i++) d += haversine(path[i - 1], path[i]);
  return d;
}

/** Nearest point on the path: distance from it (m) and distance along the path up to it (m). */
export function projectOnPath(p: LL, path: LL[]): { off: number; along: number } {
  if (path.length === 0) return { off: Infinity, along: 0 };
  if (path.length === 1) return { off: haversine(p, path[0]), along: 0 };
  let best = { off: Infinity, along: 0 };
  for (const s of segmentProjections(p, path)) if (s.off < best.off) best = s;
  return { off: best.off, along: best.along };
}

/** Another pass of the route this much further than the nearest one may be where the car is (the road's other side). */
export const SAME_ROAD_M = 40;

/**
 * Where the car is along the path, staying with the stretch it's on. A route that uses the same road twice (out to a
 * U-turn and back, user 2026-11-18: the car's dot fell back down the traffic bar) has two places near the car, and the
 * nearest can be the other side of the road. Each run of segments near the car is one pass. With the car's `course`
 * (GPS, when moving), passes going the other way are left out, so a U-turn earlier than planned, or a `hint` from long
 * ago (JorGu was in the background), can't keep the car on the wrong side (review 2026-11-25). Then the pass nearest
 * to `hint` (metres along at the last fix) wins; without a hint, the nearest one.
 */
export function projectNear(p: LL, path: LL[], hint: number | null, course: number | null = null): { off: number; along: number } {
  if (path.length < 2 || (hint === null && course === null)) return projectOnPath(p, path);
  const segs = segmentProjections(p, path);
  let min = Infinity;
  for (const s of segs) min = Math.min(min, s.off);
  // Segment k runs from path[k] to path[k + 1].
  const fits = (k: number) => course === null || Math.abs(turn(bearing(path[k], path[k + 1]), course)) <= 90;
  interface Pass {
    off: number;
    along: number;
    fits: boolean;
  }
  const passes: Pass[] = [];
  let pass: Pass | null = null;
  for (let k = 0; k < segs.length; k++) {
    const s = segs[k];
    if (s.off > min + SAME_ROAD_M) {
      pass = null;
      continue;
    }
    const f = fits(k);
    if (!pass) {
      pass = { off: s.off, along: s.along, fits: f };
      passes.push(pass);
    } else if ((f && !pass.fits) || (f === pass.fits && s.off < pass.off)) {
      // Within a pass: its nearest point going the car's way, else its nearest point.
      pass.off = s.off;
      pass.along = s.along;
      pass.fits = f;
    }
  }
  const going = passes.filter((x) => x.fits);
  const pool = going.length ? going : passes;
  let best = pool[0];
  if (!best) return projectOnPath(p, path);
  for (const x of pool) {
    const better = hint !== null ? Math.abs(x.along - hint) < Math.abs(best.along - hint) : x.off < best.off;
    if (better) best = x;
  }
  return { off: best.off, along: best.along };
}

/** The nearest point on each segment of the path: distance from it and distance along the path. */
function segmentProjections(p: LL, path: LL[]): { off: number; along: number }[] {
  const out: { off: number; along: number }[] = [];
  let walked = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    // Local flat projection (fine for segments of a road route).
    const kx = Math.cos(rad((a.lat + b.lat) / 2)) * rad(1) * R;
    const ky = rad(1) * R;
    const bx = (b.lng - a.lng) * kx;
    const by = (b.lat - a.lat) * ky;
    const px = (p.lng - a.lng) * kx;
    const py = (p.lat - a.lat) * ky;
    const len2 = bx * bx + by * by;
    const t = len2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / len2)) : 0;
    const off = Math.hypot(px - t * bx, py - t * by);
    const seg = haversine(a, b);
    out.push({ off, along: walked + t * seg });
    walked += seg;
  }
  return out;
}

// ---------- navigation camera (user request 2026-11-12: route ahead at the top, car low on the screen) ----------

const deg = (r: number) => (r * 180) / Math.PI;

/** Compass bearing from a to b, 0–360°. */
export function bearing(a: LL, b: LL): number {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** The point `meters` from p in direction `heading`. */
export function offsetPoint(p: LL, heading: number, meters: number): LL {
  const d = meters / R;
  const h = rad(heading);
  const lat1 = rad(p.lat);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(h));
  const lng2 = rad(p.lng) + Math.atan2(Math.sin(h) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: deg(lat2), lng: ((deg(lng2) + 540) % 360) - 180 };
}

/** The point `along` metres down the path (clamped to its ends). */
export function pointAlong(path: LL[], along: number): LL {
  if (path.length === 0) return { lat: 0, lng: 0 };
  let walked = 0;
  for (let i = 1; i < path.length; i++) {
    const seg = haversine(path[i - 1], path[i]);
    if (walked + seg >= along && seg > 0) {
      const t = Math.max(0, (along - walked) / seg);
      return { lat: path[i - 1].lat + t * (path[i].lat - path[i - 1].lat), lng: path[i - 1].lng + t * (path[i].lng - path[i - 1].lng) };
    }
    walked += seg;
  }
  return path[path.length - 1];
}

/** How far ahead on the line the road's direction is read (camera heading). */
export const AHEAD_M = 60;

/**
 * Direction of the road ahead: from the car's spot on the line (projectNear, with its `hint` and `course`) to `ahead`
 * m further. Null when off the line.
 */
export function aheadBearing(p: LL, path: LL[], ahead = AHEAD_M, hint: number | null = null, course: number | null = null): number | null {
  if (path.length < 2) return null;
  const { off, along } = projectNear(p, path, hint, course);
  if (off > OFF_ROUTE_M) return null;
  const from = pointAlong(path, along);
  const to = pointAlong(path, along + ahead);
  return haversine(from, to) < 5 ? null : bearing(from, to);
}

/** Metres per CSS pixel on a Google map (256-px tiles) at this latitude and zoom. */
export const metersPerPixel = (lat: number, zoom: number) => (156543.03392 * Math.cos(rad(lat))) / 2 ** zoom;

/** Map centre that shows the car `belowCenterPx` below the middle of a map rotated to `heading`. */
export function cameraCenter(car: LL, heading: number, zoom: number, belowCenterPx: number, rightOfCenterPx = 0): LL {
  // On screen the map's middle is up-and-left of the car by (below, right) px; up on screen is `heading`.
  const px = Math.hypot(belowCenterPx, rightOfCenterPx);
  if (px === 0) return car;
  const dir = heading + (Math.atan2(-rightOfCenterPx, belowCenterPx) * 180) / Math.PI;
  return offsetPoint(car, dir, px * metersPerPixel(car.lat, zoom));
}

/** Shortest turn from a to b, in degrees (-180…180). */
export const turn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

export const OFF_ROUTE_M = 200;
export const RECOMPUTE_MIN_MS = 60_000;

/**
 * Leaving the route (user 2026-11-30: re-routing took too long; it waited for 200 m off the line and a minute since
 * the last route). Now: more than 50 m off (plus the GPS's own uncertainty, up to 50 m more) for 3 s, then a new
 * route from the car, at most every 20 s. Kept from wasting the free route requests (320 a day): fixes vaguer than
 * 100 m don't count, nor does standing near where the line starts (a new route from there would be the same one),
 * and after 3 new routes in 5 minutes they come at most once a minute.
 */
export const REROUTE = {
  offM: 50,
  accuracyAllowanceM: 50,
  vagueM: 100,
  holdMs: 3000,
  startM: 150,
  minGapMs: 20_000,
  busyCount: 3,
  busyWindowMs: 300_000,
  busyGapMs: 60_000,
} as const;

/**
 * Distance from the stretch of route around the car's place on it (150 m back to 800 m ahead of `along`): a wrong
 * turn onto a road that passes near a later part of the route still counts as off it. No place yet: the whole route.
 */
export function offStretch(p: LL, path: LL[], along: number | null): number {
  if (along === null) return projectOnPath(p, path).off;
  const lo = along - 150;
  const hi = along + 800;
  let best = Infinity;
  let walked = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const seg = haversine(a, b);
    const from = walked;
    walked += seg;
    if (seg === 0 || walked < lo || from > hi) continue;
    // The part of this segment inside the stretch, then the nearest point on that part (local flat projection).
    const t0 = Math.max(0, (lo - from) / seg);
    const t1 = Math.min(1, (hi - from) / seg);
    const kx = Math.cos(rad((a.lat + b.lat) / 2)) * rad(1) * R;
    const ky = rad(1) * R;
    const bx = (b.lng - a.lng) * kx;
    const by = (b.lat - a.lat) * ky;
    const px = (p.lng - a.lng) * kx;
    const py = (p.lat - a.lat) * ky;
    const t = Math.max(t0, Math.min(t1, (px * bx + py * by) / (bx * bx + by * by)));
    best = Math.min(best, Math.hypot(px - t * bx, py - t * by));
  }
  return best === Infinity ? projectOnPath(p, path).off : best;
}

/**
 * One GPS fix against the route: `since` is when the car first looked off it (carried from fix to fix), `go` says
 * to ask for a new route now. `recent`: times of the last new routes after leaving it.
 */
export function rerouteCheck(i: {
  off: number;
  accuracy: number;
  at: number;
  since: number | null;
  now: number;
  computedAt: number;
  fromStart: number;
  recent: number[];
}): { since: number | null; go: boolean } {
  if (!(i.accuracy <= REROUTE.vagueM)) return { since: i.since, go: false };
  if (i.off <= REROUTE.offM + Math.min(i.accuracy, REROUTE.accuracyAllowanceM)) return { since: null, go: false };
  const since = i.since ?? i.at;
  if (i.at - since < REROUTE.holdMs || i.fromStart < REROUTE.startM) return { since, go: false };
  const busy = i.recent.filter((t) => i.now - t < REROUTE.busyWindowMs).length >= REROUTE.busyCount;
  if (i.now - i.computedAt < (busy ? REROUTE.busyGapMs : REROUTE.minGapMs)) return { since, go: false };
  return { since: null, go: true };
}

/** Distance and time left, scaled from the route's own duration (traffic-unaware: Essentials SKU). */
export function progress(p: LL, path: LL[], distanceMeters: number, durationMillis: number) {
  const { off, along } = projectOnPath(p, path);
  return { off, offRoute: off > OFF_ROUTE_M, ...remaining(along, path, distanceMeters, durationMillis) };
}

/** Distance and time left from `along` metres down the path. */
export function remaining(along: number, path: LL[], distanceMeters: number, durationMillis: number) {
  const total = pathLength(path) || distanceMeters || 1;
  const leftRatio = Math.max(0, Math.min(1, 1 - along / total));
  return { metersLeft: Math.round(distanceMeters * leftRatio), millisLeft: Math.round(durationMillis * leftRatio) };
}
