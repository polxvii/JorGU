import { expect, type Page } from '@playwright/test';

declare global {
  interface Window {
    __jorguFrameLoads?: Record<string, number>;
    __mapsStub?: { maps: number; panTo: number; zoom: number; traffic: boolean; routes: number; lines: number; markers: number; pins: number; fitBounds: number; failRoutes: boolean; hangRoutes: boolean; shown: { strokeWeight: number; strokeColor: string; strokeOpacity: number; path: { lat: number; lng: number }[] }[]; heading: number; cameraMoves: number; colorScheme: string | null; center: { lat: number; lng: number } | null; mapId: string | null; lastRoute: Record<string, unknown> | null; trafficReqs: number; lastTraffic: Record<string, unknown> | null; alts: boolean; fire: (ev: string) => void };
    __jorgu?: {
      setPlaying: (playing: boolean) => void;
      yt: () => { hasPlayer: boolean; state: number | null; time: number; duration: number; rate: number | null; iframeLoads: number; visibleRatio: number };
      seekNearEnd: (seconds?: number) => void;
      playerEvent: (kind: 'error' | 'ended', code?: number) => void;
      stopPartWay: () => void;
      pause: () => void;
      queue: () => { items: { videoId: string; title?: string; channel?: string; auto?: boolean }[]; index: number };
      map: () => { hasMap: boolean; mode: string; lines: number };
    };
  }
}

export const SETTINGS_KEY = 'jorgu:settings';
/** = SETTINGS_VERSION in src/features/settings/settingsStore.ts. */
export const SEED_SETTINGS_VERSION = 3;

/**
 * Stand-in for the Maps JavaScript API (served at maps.googleapis.com/maps/api/js) and the Embed API, so no test
 * loads real Google Maps or spends a billed event. window.__mapsStub records what the app did.
 */
export const MAPS_STUB_JS = `(function () {
  var S = (window.__mapsStub = { maps: 0, panTo: 0, zoom: 15, traffic: false, routes: 0, lines: 0, markers: 0, pins: 0, fitBounds: 0, failRoutes: false, hangRoutes: false, shown: [], trafficReqs: 0, lastTraffic: null, alts: false, heading: 0, cameraMoves: 0, listeners: {}, center: null, colorScheme: null, mapId: null, lastRoute: null });
  function GMap(el, o) { S.maps++; S.center = o.center; S.zoom = o.zoom; S.colorScheme = o.colorScheme; S.mapId = o.mapId; el.setAttribute('data-stub-map', '1'); }
  GMap.prototype.setCenter = function (c) { S.center = c; };
  GMap.prototype.panTo = function (c) { S.center = c; S.panTo++; };
  GMap.prototype.setZoom = function (z) { S.zoom = z; };
  GMap.prototype.getZoom = function () { return S.zoom; };
  GMap.prototype.addListener = function (ev, fn) { (S.listeners[ev] = S.listeners[ev] || []).push(fn); return { remove: function () {} }; };
  GMap.prototype.fitBounds = function () { S.fitBounds++; };
  GMap.prototype.moveCamera = function (o) { if (o.center) S.center = o.center; if (o.heading !== undefined) S.heading = o.heading; S.cameraMoves++; };
  GMap.prototype.getHeading = function () { return S.heading; };
  // pins = destination pins currently on the map.
  function Marker(o) { S.markers++; this._pin = !!(o.content && o.content.className === 'jg-map-dest'); this.position = o.position; this.map = o.map; }
  Object.defineProperty(Marker.prototype, 'map', {
    get: function () { return this._map || null; },
    set: function (m) { if (this._pin) S.pins += (m ? 1 : 0) - (this._map ? 1 : 0); this._map = m; },
  });
  // Route lines; S.shown = the ones on the map now (style and path).
  var allLines = [];
  function showLines() {
    S.shown = allLines.filter(function (l) { return l._map; }).map(function (l) {
      return { strokeWeight: l._o.strokeWeight, strokeColor: l._o.strokeColor, strokeOpacity: l._o.strokeOpacity, path: l._o.path || [] };
    });
    S.lines = S.shown.length;
  }
  function Line(o) { this._o = Object.assign({}, o); this._map = o.map || null; delete this._o.map; allLines.push(this); showLines(); }
  Line.prototype.setMap = function (m) { this._map = m; showLines(); };
  Line.prototype.setPath = function (p) { this._o.path = p; showLines(); };
  function Traffic() {}
  Traffic.prototype.setMap = function (m) { S.traffic = !!m; };
  function Bounds() {}
  Bounds.prototype.extend = function () {};
  // Traffic per section (Compute Routes Pro): legs between the waypoints; section 2 is jammed (3x), section 3 slow.
  function dist(a, b) { var k = 111320, x = (b.lng - a.lng) * k * Math.cos(a.lat * Math.PI / 180), y = (b.lat - a.lat) * k; return Math.sqrt(x * x + y * y); }
  var Route = { computeRoutes: function (req) {
    if (req.intermediates) {
      S.trafficReqs++; S.lastTraffic = req;
      var pts = [req.origin].concat(req.intermediates.map(function (w) { return w.location; }), [req.destination]);
      var legs = [];
      for (var i = 1; i < pts.length; i++) {
        var d = dist(pts[i - 1], pts[i]), st = d / 10 * 1000, f = i === 2 ? 3 : i === 3 ? 1.5 : 1;
        legs.push({ distanceMeters: Math.round(d), staticDurationMillis: st, durationMillis: st * f });
      }
      return Promise.resolve({ routes: [{ legs: legs }] });
    }
    S.routes++; S.lastRoute = req;
    if (S.failRoutes) return Promise.reject(new Error('Routes API not allowed'));
    // No answer at all (a stalled connection).
    if (S.hangRoutes) return new Promise(function () {});
    var o = req.origin;
    var main = { durationMillis: 1200000, distanceMeters: 12000, description: 'Phahonyothin Rd',
      path: [{ lat: o.lat, lng: o.lng }, { lat: o.lat + 0.05, lng: o.lng + 0.05 }] };
    // S.alts: Google offers choices (traffic-aware + computeAlternativeRoutes), not in fastest-first order.
    if (S.alts && req.computeAlternativeRoutes) return Promise.resolve({ routes: [
      { durationMillis: 1500000, distanceMeters: 9000, description: 'Expressway', path: [{ lat: o.lat, lng: o.lng }, { lat: o.lat + 0.05, lng: o.lng }, { lat: o.lat + 0.05, lng: o.lng + 0.05 }] },
      main,
      { durationMillis: 1680000, distanceMeters: 11000, description: 'Rama IV Rd', path: [{ lat: o.lat, lng: o.lng }, { lat: o.lat, lng: o.lng + 0.05 }, { lat: o.lat + 0.05, lng: o.lng + 0.05 }] },
    ] });
    return Promise.resolve({ routes: [main] });
  } };
  var libs = { maps: { Map: GMap, TrafficLayer: Traffic, Polyline: Line }, marker: { AdvancedMarkerElement: Marker }, routes: { Route: Route },
    core: { LatLngBounds: Bounds, ColorScheme: { LIGHT: 'LIGHT', DARK: 'DARK' } } };
  window.google = { maps: { importLibrary: function (n) { return Promise.resolve(libs[n]); } } };
  S.fire = function (ev) { (S.listeners[ev] || []).forEach(function (f) { f(); }); };
  var cb = new URL(document.currentScript.src).searchParams.get('callback');
  setTimeout(function () { if (cb && window[cb]) window[cb](); }, 0);
})();`;

const stubbed = new WeakSet<Page>();

export async function stubMaps(page: Page): Promise<void> {
  if (stubbed.has(page)) return;
  stubbed.add(page);
  await page.route(/^https:\/\/maps\.googleapis\.com\/maps\/api\/js/, (route) =>
    route.fulfill({ contentType: 'application/javascript', body: MAPS_STUB_JS }),
  );
  await page.route(/^https:\/\/www\.google\.com\/maps\/embed\//, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>embed stub</title><p id="embed">embed stub</p>' }),
  );
}

/** Clean app with optional persisted settings (zustand persist format). Google Maps is always stubbed. */
export async function openApp(page: Page, settings?: Record<string, unknown>): Promise<void> {
  await stubMaps(page);
  await page.goto('/');
  await page.evaluate(
    async ([key, s, v]) => {
      for (const db of ['jorgu-cache', 'jorgu-web']) {
        await new Promise((done) => {
          const req = indexedDB.deleteDatabase(db);
          req.onsuccess = req.onerror = req.onblocked = () => done(null);
        });
      }
      localStorage.clear();
      localStorage.setItem('jorgu:e2e', '1');
      // Seeded as the current settings version, so migrations don't rewrite what a test asks for.
      if (s) localStorage.setItem(key as string, JSON.stringify({ state: s, version: v }));
    },
    [SETTINGS_KEY, settings ?? null, SEED_SETTINGS_VERSION] as const,
  );
  await page.reload();
  // The YouTube surface only mounts once it has a pane or plays; the surface layer is always there.
  await expect(page.locator('#jorgu-root [data-layer="surfaces"]')).toHaveCount(1);
  await page.waitForFunction(() => !!window.__jorgu);
}

/**
 * A responsive test site: "mobile" layout at ≤ 600 px, "desktop" above; a random token proves it didn't reload;
 * a button counts taps (proves taps land through the CSS scale).
 */
export const TEST_SITE_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Test site</title>
<style>body{margin:0;font:16px sans-serif;background:#fff;color:#111} button{width:220px;height:64px;font-size:18px}</style>
</head><body><p id="layout"></p><p id="token"></p><button id="tap">Tap me</button><p id="count">0</p>
<a id="next" href="?page=2">Next page</a><p id="page"></p>
<script>
document.getElementById('page').textContent = location.search;
var n = 0;
document.getElementById('token').textContent = Math.random().toString(36).slice(2);
document.getElementById('tap').onclick = function () { n += 1; document.getElementById('count').textContent = String(n); };
function measure() {
  var mobile = matchMedia('(max-width: 600px)').matches;
  document.body.dataset.layout = mobile ? 'mobile' : 'desktop';
  document.body.dataset.width = String(innerWidth);
  document.getElementById('layout').textContent = (mobile ? 'mobile ' : 'desktop ') + innerWidth;
}
measure(); addEventListener('resize', measure);
</script></body></html>`;

export interface WebMock {
  checks: string[];
}

/**
 * Serves https://*.test/ sites and answers /api/frame-check: `blocked` hosts are blocked, `unknownHosts` fail the
 * check (like a Worker that can't reach them), everything else is allowed. Needs `serviceWorkers: 'block'`.
 */
export async function mockWeb(page: Page, opts: { blocked?: string[]; unknownHosts?: string[] } = {}): Promise<WebMock> {
  const m: WebMock = { checks: [] };
  await page.route('**/api/frame-check?*', (route) => {
    const target = new URL(route.request().url()).searchParams.get('url') ?? '';
    m.checks.push(target);
    const host = new URL(target).hostname;
    if (opts.unknownHosts?.includes(host)) return route.fulfill({ status: 503, contentType: 'application/json', body: '{"code":"NOT_CONFIGURED"}' });
    const status = opts.blocked?.includes(host) ? 'blocked' : 'allowed';
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ status, finalUrl: target, reason: 'test' }) });
  });
  await page.route(/^https:\/\/[a-z0-9.-]+\.test\//, (route) => route.fulfill({ contentType: 'text/html', body: TEST_SITE_HTML }));
  return m;
}

export async function waitForFrames(page: Page, names: string[]): Promise<void> {
  await expect
    .poll(async () => frameLoads(page).then((l) => names.every((n) => (l[n] ?? 0) >= 1)), { timeout: 10_000 })
    .toBe(true);
}

export function frameLoads(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => ({ ...(window.__jorguFrameLoads ?? {}) }));
}

/** Asserts no iframe reloaded since `before` (§6.3). */
export async function expectNoReloads(page: Page, before: Record<string, number>): Promise<void> {
  const after = await frameLoads(page);
  for (const [name, n] of Object.entries(before)) expect(after[name], `iframe ${name} reloaded`).toBe(n);
}

export async function box(page: Page, selector: string) {
  const b = await page.locator(selector).boundingBox();
  if (!b) throw new Error(`no box for ${selector}`);
  return b;
}

/** Tap an empty spot of the Dock to reveal auto-hidden pane headers. */
export async function revealHeaders(page: Page): Promise<void> {
  const dock = page.locator('[data-chrome="dock"]');
  if (await dock.count()) {
    const b = (await dock.boundingBox())!;
    // An empty corner of the Dock (its buttons nearly fill it now it's as slim as the toolbars).
    await page.mouse.click(b.x + 3, b.y + b.height - 3);
  }
}

export interface OverlapReport {
  checked: boolean;
  size?: [number, number];
  problems: string[];
}

/**
 * §3.9: nothing may overlap the YouTube player. Geometric check of every visible [data-chrome] element plus
 * a hit-test grid over the player rectangle.
 */
export function overlapReport(page: Page): Promise<OverlapReport> {
  return page.evaluate(() => {
    const player = document.querySelector<HTMLElement>('[data-player-rect]');
    const surface = player?.closest<HTMLElement>('[data-surface]');
    if (!player || !surface || getComputedStyle(surface).visibility === 'hidden') return { checked: false, problems: [] };
    const r = player.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return { checked: false, problems: [] };
    const problems: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('[data-chrome]')) {
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const b = el.getBoundingClientRect();
      if (b.width === 0 || b.height === 0) continue;
      if (b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom) {
        problems.push(`chrome "${el.dataset.chrome}" overlaps player`);
      }
    }
    for (let i = 0; i <= 6; i++) {
      for (let j = 0; j <= 4; j++) {
        const x = r.left + 2 + ((r.width - 4) * i) / 6;
        const y = r.top + 2 + ((r.height - 4) * j) / 4;
        const top = document.elementFromPoint(x, y);
        if (!top || !(top === player || player.contains(top))) {
          problems.push(`hit (${Math.round(x)},${Math.round(y)}) → ${top ? top.tagName + (top.getAttribute('data-chrome') ?? '') : 'nothing'}`);
        }
      }
    }
    return { checked: true, size: [Math.round(r.width), Math.round(r.height)] as [number, number], problems };
  });
}

export async function expectPlayerClear(page: Page): Promise<OverlapReport> {
  const rep = await overlapReport(page);
  expect(rep.problems, JSON.stringify(rep)).toEqual([]);
  if (rep.checked) {
    expect(rep.size![0]).toBeGreaterThanOrEqual(356);
    expect(rep.size![1]).toBeGreaterThanOrEqual(200);
  }
  return rep;
}

/** Taps a button of a toolbar strip (`map`, `web`), through More when it's in there. */
export async function tapStrip(page: Page, prefix: string, testId: string): Promise<void> {
  const inStrip = page.getByTestId(`${prefix}-controls`).getByTestId(testId);
  if (await inStrip.count()) return inStrip.click();
  await page.getByTestId(`${prefix}-more`).click();
  await page.getByTestId(`${prefix}-more-menu`).getByTestId(testId).click();
}

/** Layout-only tests: mark YouTube as playing without loading a real video (test hook). */
export async function startSimulatedPlayback(page: Page): Promise<void> {
  await page.evaluate(() => window.__jorgu!.setPlaying(true));
}
