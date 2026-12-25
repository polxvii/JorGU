// Plus Codes (Open Location Code, https://plus.codes): what Google Maps shows for a dropped pin, e.g. "QH5V+X2" or
// "7P52QH5V+X2". Worked out here from the published algorithm (no API, no cost). Written from the spec, not copied.

const ALPHABET = '23456789CFGHJMPQRVWX';
const SEPARATOR_AT = 8;
const PAIR_CHARS = 10;
const GRID_ROWS = 5;
const GRID_COLS = 4;

export type LatLng = { lat: number; lng: number };

/** "7P52QH5V+X2", "QH5V+X2" (short), with or without a place after it ("QH5V+X2 Bangkok"). */
const CODE = /^([23456789CFGHJMPQRVWX]{2,8})\+([23456789CFGHJMPQRVWX]{0,7})$/i;

export type PlusCode = { code: string; full: boolean };

/** A Plus Code token (no locality), or null. Short codes keep an even number of digits before "+". */
export function parsePlusCode(token: string): PlusCode | null {
  const m = CODE.exec(token.trim());
  if (!m) return null;
  const [, head, tail] = m;
  if (head.length % 2 !== 0 || tail.length === 1) return null;
  const full = head.length === SEPARATOR_AT;
  if (!full && tail.length < 2) return null;
  return { code: `${head}+${tail}`.toUpperCase(), full };
}

/** Centre of a full code's area. */
export function decodeFull(code: string): LatLng | null {
  const c = code.toUpperCase().replace('+', '');
  if (c.length < SEPARATOR_AT || /[^23456789CFGHJMPQRVWX]/.test(c)) return null;
  let lat = -90;
  let lng = -180;
  let place = 20;
  let latSize = 20;
  let lngSize = 20;
  const pairs = Math.min(c.length, PAIR_CHARS);
  for (let i = 0; i + 1 < pairs; i += 2) {
    lat += ALPHABET.indexOf(c[i]) * place;
    lng += ALPHABET.indexOf(c[i + 1]) * place;
    latSize = lngSize = place;
    place /= 20;
  }
  // Past ten digits each one splits the cell into a 4 × 5 grid.
  for (let i = PAIR_CHARS; i < c.length; i++) {
    const d = ALPHABET.indexOf(c[i]);
    latSize /= GRID_ROWS;
    lngSize /= GRID_COLS;
    lat += Math.floor(d / GRID_COLS) * latSize;
    lng += (d % GRID_COLS) * lngSize;
  }
  return { lat: lat + latSize / 2, lng: lng + lngSize / 2 };
}

/** The first `n` digits (even) of the code for a point: what a short code leaves out. */
export function encodePrefix(lat: number, lng: number, n: number): string {
  let la = Math.min(Math.max(lat, -90), 90 - 1e-9) + 90;
  let lo = (((lng + 180) % 360) + 360) % 360;
  let place = 20;
  let out = '';
  for (let i = 0; i < n; i += 2) {
    const a = Math.min(19, Math.floor(la / place));
    const b = Math.min(19, Math.floor(lo / place));
    out += ALPHABET[a] + ALPHABET[b];
    la -= a * place;
    lo -= b * place;
    place /= 20;
  }
  return out;
}

/** A short code is the nearest place with that code to `ref` (the car): its centre. */
export function recoverNearest(short: string, ref: LatLng): LatLng | null {
  const code = short.toUpperCase();
  const at = code.indexOf('+');
  if (at < 2 || at >= SEPARATOR_AT) return at === SEPARATOR_AT ? decodeFull(code) : null;
  const missing = SEPARATOR_AT - at;
  const resolution = Math.pow(20, 2 - missing / 2);
  const half = resolution / 2;
  const centre = decodeFull(encodePrefix(ref.lat, ref.lng, missing) + code);
  if (!centre) return null;
  let { lat, lng } = centre;
  // The ref may sit near the edge of its cell: the nearest match can be in the next cell over.
  if (ref.lat + half < lat && lat - resolution >= -90) lat -= resolution;
  else if (ref.lat - half > lat && lat + resolution <= 90) lat += resolution;
  if (ref.lng + half < lng) lng -= resolution;
  else if (ref.lng - half > lng) lng += resolution;
  return { lat, lng };
}
