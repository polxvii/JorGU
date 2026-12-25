// M4 Map app (spec §7). Google Maps is a stub (helpers.ts): these tests check what JorGu asks Google for, never real maps.
import { expect, test, type Page } from '@playwright/test';
import { box, expectPlayerClear, openApp, startSimulatedPlayback, tapStrip } from './helpers';

test.use({ serviceWorkers: 'block' });
test.describe.configure({ timeout: 60_000 });

const HERE = { latitude: 13.7563, longitude: 100.5018 };
const stub = (page: Page) => page.evaluate(() => ({ ...window.__mapsStub!, listeners: undefined, fire: undefined }));
/** The blue route lines on the map (the route itself; its dark edge and slow / jam stretches are separate lines). */
const blue = (s: { shown: { strokeColor: string }[] }) => s.shown.filter((l) => l.strokeColor === '#1A73E8').length;

async function withLocation(page: Page) {
  await page.context().grantPermissions(['geolocation']);
  await page.context().setGeolocation(HERE);
}

test('one map for the whole session: swaps, single/split and full screen never create another (one billed load)', async ({ page }) => {
  await openApp(page);
  await expect.poll(async () => (await stub(page)).maps).toBe(1);
  expect((await stub(page)).mapId).toBe('e2e-map-id');
  // Day colours by default (user 2026-11-13), whatever the app's night mode.
  expect((await stub(page)).colorScheme).toBe('LIGHT');
  await page.getByTestId('dock-swap').click();
  await page.getByTestId('dock-layout').click();
  await page.getByTestId('dock-layout').click();
  await page.getByTestId('pane-fullscreen-0').click();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-surface="map"]')).toHaveAttribute('data-visible', '1');
  expect((await stub(page)).maps).toBe(1);
  await page.getByTestId('dock-settings').click();
  // Monthly free use less 1 %, today's share = what's left ÷ days left (user 2026-11-13).
  await expect(page.getByTestId('setting-map-usage-map')).toContainText('9,899 left this month (1 / 9,900) · today 1 / ');
  await expect(page.getByTestId('setting-map-usage-route')).toContainText('9,900 left');
  await expect(page.getByTestId('setting-map-usage-traffic')).toContainText('4,950 left this month');
});

test('follow, recenter, traffic, zoom', async ({ page }) => {
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await expect.poll(async () => (await stub(page)).panTo).toBeGreaterThan(0);
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'true');
  // Dragging the map pauses follow; Recenter brings it back.
  await page.evaluate(() => window.__mapsStub!.fire('dragstart'));
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('map-recenter').click();
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'true');
  // Traffic is on by default (user request); the button turns it off and on again.
  await expect.poll(async () => (await stub(page)).traffic).toBe(true);
  await expect(page.getByTestId('map-traffic')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('map-traffic').click();
  expect((await stub(page)).traffic).toBe(false);
  await page.getByTestId('map-traffic').click();
  expect((await stub(page)).traffic).toBe(true);
  await page.getByTestId('map-zoom-in').click();
  expect((await stub(page)).zoom).toBe(16);
});

test('Show route: drawn on the live map with the moving dot and traffic; JorGu never jumps to Google Maps', async ({ page }) => {
  await withLocation(page);
  // The card's Navigate link opens a new tab; answer it locally.
  await page.context().route(/^https:\/\/www\.google\.com\/maps\/dir\//, (r) => r.fulfill({ contentType: 'text/html', body: 'maps' }));
  let popups = 0;
  page.on('popup', () => popups++);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-sheet')).toHaveCount(0);
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('map-route-detail')).toContainText('km');
  // One map: the route line, the destination pin, the car dot and traffic together. No Embed view on top.
  await expect(page.getByTestId('map-embed')).toHaveCount(0);
  const s = await stub(page);
  expect(s).toMatchObject({ maps: 1, routes: 1, pins: 1, traffic: true, fitBounds: 0, zoom: 16 });
  expect(blue(s)).toBe(1);
  await expect(page.getByTestId('map-route-time')).toContainText('min');
  // Traffic-aware with choices: the Pro SKU (user 2026-11-13); one route here, so no chooser.
  expect(s.lastRoute).toMatchObject({ destination: 'Central World', routingPreference: 'TRAFFIC_AWARE', computeAlternativeRoutes: true, fields: ['durationMillis', 'distanceMeters', 'path', 'description'] });
  await expect(page.getByTestId('map-route-chooser')).toHaveCount(0);
  await expect(page.getByTestId('map-route-name')).toHaveText('via Phahonyothin Rd');
  expect(s.lastRoute).not.toHaveProperty('extraComputations'); // traffic on the line = Enterprise SKU
  // One solid blue line (user 2026-11-13); traffic on the road ahead is the side bar.
  expect(s.shown).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ strokeColor: '#1A73E8', strokeOpacity: 1, strokeWeight: 7, path: [{ lat: HERE.latitude, lng: HERE.longitude }, expect.anything()] }),
      // A dark edge, so the line stands out from the Traffic layer's colours on the same road.
      expect.objectContaining({ strokeColor: '#0B3B8C', strokeWeight: 11 }),
    ]),
  );
  // Traffic per section: one Compute Routes Pro request (traffic-aware, waypoints on our route with headings), never
  // "traffic on polylines" (Enterprise).
  await expect.poll(async () => (await stub(page)).trafficReqs).toBe(1);
  const tr = (await stub(page)).lastTraffic!;
  expect(tr).toMatchObject({ routingPreference: 'TRAFFIC_AWARE', travelMode: 'DRIVING', fields: ['legs'], origin: { heading: 44 } }); // the road's bearing (north-east at this latitude)
  expect(tr).not.toHaveProperty('extraComputations');
  expect((tr.intermediates as unknown[]).length).toBe(25);
  const barEl = page.getByTestId('map-traffic-bar');
  await expect(barEl).toBeVisible();
  await expect(barEl.locator('[data-level="jam"]')).toHaveCount(1);
  await expect(barEl.locator('[data-level="slow"]')).toHaveCount(1);
  // The whole route: the car's dot at the start (bottom), the destination at the top.
  await expect(barEl).toHaveAttribute('data-progress', '0.00');
  const dot = await box(page, '[data-testid="map-traffic-bar-car"]');
  const barBox = await box(page, '[data-testid="map-traffic-bar"]');
  expect(dot.y + dot.height).toBeGreaterThan(barBox.y + barBox.height - 12);
  // The same sections on the route line itself (user 2026-11-13): red where jammed, orange where slow, blue elsewhere.
  const painted = (await stub(page)).shown.filter((l) => l.strokeColor === '#D93025' || l.strokeColor === '#F29900');
  expect(painted.map((l) => l.strokeColor).sort()).toEqual(['#D93025', '#F29900']);
  for (const l of painted) expect(l.strokeWeight).toBe(7);
  // Beside the toolbar strip, clear of it and of the route box.
  const tb = await box(page, '[data-testid="map-traffic-bar"]');
  const st = await box(page, '[data-testid="map-strip"]');
  expect(tb.x + tb.width).toBeLessThanOrEqual(st.x);
  expect(st.x - (tb.x + tb.width)).toBeLessThan(20);
  const rbx = await box(page, '[data-testid="map-route"]');
  expect(tb.x + tb.width <= rbx.x || rbx.x + rbx.width <= tb.x || tb.y + tb.height <= rbx.y || rbx.y + rbx.height <= tb.y).toBe(true);
  // The time left counts the traffic: 7.4 km at 10 m/s = ~12 min free-flowing, plus the jam and the slow section.
  const mins = Number((await page.getByTestId('map-route-time').textContent())!.match(/\d+/)![0]);
  expect(mins).toBeGreaterThan(12);
  // Traffic off hides the bar (no request); on again within 5 minutes reuses what we have.
  await page.getByTestId('map-traffic').click();
  await expect(barEl).toHaveCount(0);
  expect((await stub(page)).shown.filter((l) => l.strokeColor === '#D93025' || l.strokeColor === '#F29900')).toHaveLength(0);
  await page.getByTestId('map-traffic').click();
  await expect(barEl).toBeVisible();
  expect((await stub(page)).trafficReqs).toBe(1);
  expect(popups).toBe(0);
  // Follows the car at driving zoom, the map turned so the road ahead points up (the stub route heads north-east)
  // and the car about 25 % up from the bottom: the camera centre is ahead of the car.
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Math.round((await stub(page)).heading)).toBe(44);
  const cam = (await stub(page)).center!;
  expect(cam.lat).toBeGreaterThan(HERE.latitude);
  expect(cam.lng).toBeGreaterThan(HERE.longitude);
  // The toolbar is a strip flush to the driver-side edge; the map sits beside it, not under it (user 2026-11-12).
  const surf = await box(page, '[data-testid="map-surface"]');
  const strip = await box(page, '[data-testid="map-strip"]');
  const canvasBox = await box(page, '[data-testid="map-canvas"]');
  expect(Math.round(strip.x + strip.width)).toBe(Math.round(surf.x + surf.width));
  expect(Math.round(canvasBox.x + canvasBox.width)).toBe(Math.round(strip.x));
  // Route buttons are in the map's toolbar (user 2026-11-12), not on the route box.
  const controls = page.getByTestId('map-controls');
  for (const id of ['map-route-overview', 'map-route-end']) await expect(controls.getByTestId(id)).toBeVisible();
  // Order (user 2026-11-13): traffic right after my location, Google Maps last; the arrows (user 2026-11-27) before it.
  // In a 600 px pane the last ones go under More.
  const order = await controls.locator('[data-testid^="map-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(order).toEqual(['map-navigate', 'map-recenter', 'map-traffic', 'map-zoom-in', 'map-zoom-out', 'map-route-overview', 'map-route-end', 'map-more']);
  await page.getByTestId('map-more').click();
  const more = await page.getByTestId('map-more-menu').locator('[data-testid^="map-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  expect(more).toEqual(['map-move-car', 'map-route-navigate']);
  await page.getByTestId('map-more').click();
  // Whole route: north up, fitted; ⌖ turns back to the road ahead.
  await page.getByTestId('map-route-overview').click();
  expect(await stub(page)).toMatchObject({ fitBounds: 1, heading: 0 });
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('map-recenter').click();
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => Math.round((await stub(page)).heading)).toBe(44);
  // Route box: time, distance, arrival only; bottom corner by default, beside the toolbar; a tap moves it to the top.
  const routeBox = page.getByTestId('map-route');
  await expect(routeBox).toHaveAttribute('data-at', 'bottom');
  await expect(routeBox.locator('button, a')).toHaveCount(0);
  const cb = await box(page, '[data-testid="map-controls"]');
  let rb = await box(page, '[data-testid="map-route"]');
  expect(rb.x + rb.width <= cb.x || cb.x + cb.width <= rb.x).toBe(true);
  // Bigger (user 2026-11-13) but still a corner box.
  expect(rb.height).toBeGreaterThanOrEqual(80);
  expect(rb.height).toBeLessThanOrEqual(90);
  const surface = await box(page, '[data-testid="map-surface"]');
  expect(rb.y + rb.height).toBeGreaterThan(surface.y + surface.height - 80);
  await routeBox.click();
  await expect(routeBox).toHaveAttribute('data-at', 'top');
  rb = await box(page, '[data-testid="map-route"]');
  // Flush with the top edge (user 2026-11-17); the tap showed the pane headers: the map's keeps beside the box.
  expect(Math.round(rb.y - surface.y)).toBe(8);
  const header = await page.locator('[data-chrome="pane-header"][data-pane="1"]').boundingBox();
  expect(header).not.toBeNull();
  expect(header!.x).toBeGreaterThanOrEqual(rb.x + rb.width);
  await routeBox.click();
  await expect(routeBox).toHaveAttribute('data-at', 'bottom');
  // The Where to? sheet has the same hand-off, with its full label.
  await page.getByTestId('map-navigate').click();
  expect(new URL((await page.getByTestId('map-sheet-navigate').getAttribute('href'))!).searchParams.get('destination')).toBe('Central World');
  await page.getByTestId('sheet-close').click();
  await expect(page.getByTestId('map-sheet')).toHaveCount(0);
  // Voice guidance: only the card's Navigate button hands the trip to Google Maps (under More in this pane).
  await page.getByTestId('map-more').click();
  const nav = page.getByTestId('map-route-navigate');
  const href = new URL((await nav.getAttribute('href'))!);
  expect(href.origin + href.pathname).toBe('https://www.google.com/maps/dir/');
  expect(href.searchParams.get('destination')).toBe('Central World');
  expect(href.searchParams.get('dir_action')).toBe('navigate');
  await expect(nav).toHaveAttribute('target', '_blank');
  await expect(nav).toHaveAttribute('rel', 'noopener');
  const popup = page.waitForEvent('popup');
  await nav.click();
  await (await popup).close();
  expect(popups).toBe(1);
  await page.getByTestId('map-route-end').click();
  await expect(page.getByTestId('map-route')).toHaveCount(0);
  expect(await stub(page)).toMatchObject({ lines: 0, pins: 0, routes: 1, maps: 1, heading: 0 });
  await expect(page.getByTestId('map-route-end')).toHaveCount(0);
  // Remembered as a recent destination; tapping it shows the route again.
  await page.getByTestId('map-navigate').click();
  await expect(page.getByTestId('map-recent')).toContainText('Central World');
  await page.getByTestId('map-recent-0').click();
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  expect(await stub(page)).toMatchObject({ routes: 2, pins: 1 });
  expect(blue(await stub(page))).toBe(1);
  expect(popups).toBe(1);
});

test('Show route before a location fix: waits, then draws once the first position arrives', async ({ page }) => {
  await page.context().grantPermissions(['geolocation']);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).maps).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  // No fix yet in some runs; either way it ends up drawn after a position is set.
  await page.context().setGeolocation(HERE);
  await page.getByTestId('map-recenter').click();
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  expect(await stub(page)).toMatchObject({ routes: 1, pins: 1 });
  expect(blue(await stub(page))).toBe(1);
});

test("the line can't be drawn (Routes refused, or the daily route limit): the route shows in the free view with a note", async ({ page }) => {
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.evaluate(() => (window.__mapsStub!.failRoutes = true));
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-embed')).toHaveAttribute('data-src', /\/maps\/embed\/v1\/directions\?.*destination=Central\+World/);
  await expect(page.getByTestId('map-route-detail')).toContainText('simple map');
  await expect(page.getByTestId('map-route-navigate')).toBeVisible();
  // Route limit used up: no Routes call at all.
  await page.evaluate(() => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).formatToParts(Date.now());
    const month = `${p.find((x) => x.type === 'year')!.value}-${p.find((x) => x.type === 'month')!.value}`;
    // Both route shares used up: traffic-aware (Pro) and the plain route (Essentials).
    const used = { map: 0, route: 9900, traffic: 4950 };
    localStorage.setItem('jorgu:mapUsage', JSON.stringify({ state: { month, used, day: '', today: { map: 0, route: 0, traffic: 0 }, refusedDay: null, refusedReason: null }, version: 2 }));
  });
  await page.reload();
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Siam Paragon');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-embed')).toHaveAttribute('data-src', /destination=Siam\+Paragon/);
  await expect(page.getByTestId('map-route-detail')).toContainText('Route limit reached');
  expect((await stub(page)).routes).toBe(0);
});

test('mid-trip, a new route that fails or never answers keeps the live line and the car followed (user 2026-12-01)', async ({ page }) => {
  // Was: the free Embed view took over, which stays where it was drawn ("the map stayed at the start").
  await page.clock.install();
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  const routeBox = page.getByTestId('map-route');
  await expect(routeBox).toHaveAttribute('data-status', 'ready');
  const newRoute = async (id: string) => {
    await page.getByTestId('map-navigate').click();
    await page.getByTestId(id).click();
    await page.getByTestId('sheet-close').click();
  };
  const followed = async (lat: number) => {
    await page.context().setGeolocation({ latitude: lat, longitude: HERE.longitude + (lat - HERE.latitude) });
    await expect.poll(async () => (await stub(page)).center!.lat).toBeGreaterThan(lat - 0.01);
  };

  // Refused (or no signal): the line stays on the live map, no Embed view, the time still shows.
  await page.evaluate(() => (window.__mapsStub!.failRoutes = true));
  await newRoute('map-avoid-tolls');
  // (Traffic-aware refused, then the plain route: two calls.)
  await expect.poll(async () => (await stub(page)).routes).toBe(3);
  await expect(routeBox).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('map-embed')).toHaveCount(0);
  await expect(page.getByTestId('map-route-time')).toContainText('min');
  expect(blue(await stub(page))).toBe(1);
  await followed(HERE.latitude + 0.02);

  // No answer: the time keeps showing while it waits, the car is still followed; after 15 s it counts as failed.
  await page.evaluate(() => {
    window.__mapsStub!.failRoutes = false;
    window.__mapsStub!.hangRoutes = true;
  });
  await newRoute('map-avoid-highways');
  await expect.poll(async () => (await stub(page)).routes).toBe(4);
  await expect(routeBox).toHaveAttribute('data-status', 'loading');
  await expect(page.getByTestId('map-route-time')).toContainText('min');
  await followed(HERE.latitude + 0.03);
  await page.clock.fastForward(16_000);
  await expect(routeBox).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('map-embed')).toHaveCount(0);
  expect(blue(await stub(page))).toBe(1);

  // Google answers again: the next new route is drawn as usual.
  await page.evaluate(() => (window.__mapsStub!.hangRoutes = false));
  await newRoute('map-avoid-tolls');
  await expect.poll(async () => (await stub(page)).routes).toBe(5);
  await expect(routeBox).toHaveAttribute('data-status', 'ready');
  const drawn = (await stub(page)).shown.find((l) => l.strokeColor === '#1A73E8')!.path;
  expect(drawn[0].lat).toBeCloseTo(HERE.latitude + 0.03, 5);
});

test('Settings → route on the simple map: the route shows in the free Embed view, no Routes call', async ({ page }) => {
  await withLocation(page);
  await openApp(page, { map: { routeLine: false, avoidTolls: true } });
  await expect.poll(async () => (await stub(page)).maps).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-embed')).toHaveAttribute('data-src', /\/maps\/embed\/v1\/directions\?.*destination=Central\+World.*&avoid=tolls/);
  expect(await stub(page)).toMatchObject({ routes: 0, maps: 1 });
  await page.getByTestId('map-route-end').click();
  await expect(page.getByTestId('map-embed')).toHaveCount(0);
});

test('avoid tolls / highways: sent with the route, drawn again when changed, remembered', async ({ page }) => {
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-avoid-tolls').click();
  await expect(page.getByTestId('map-avoid-tolls')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('map-sheet')).toContainText('Google Maps app');
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  let s = await stub(page);
  expect(s.routes).toBe(1);
  // Plain route modifiers: still the Essentials route SKU.
  expect(s.lastRoute).toMatchObject({ routingPreference: 'TRAFFIC_AWARE', routeModifiers: { avoidTolls: true, avoidHighways: false } });
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-avoid-highways').click();
  await expect.poll(async () => (await stub(page)).routes).toBe(2);
  s = await stub(page);
  expect(s.lastRoute).toMatchObject({ routeModifiers: { avoidTolls: true, avoidHighways: true } });
  expect(blue(s)).toBe(1);
  await page.reload();
  await page.getByTestId('map-navigate').click();
  await expect(page.getByTestId('map-avoid-tolls')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('map-avoid-highways')).toHaveAttribute('aria-pressed', 'true');
});

test('saved places: add one, show the route to it', async ({ page }) => {
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-add-place').click();
  await page.getByTestId('map-place-label').fill('Home');
  await page.getByTestId('map-place-query').fill('Sukhumvit 24');
  await page.getByTestId('map-place-save').click();
  const place = page.getByTestId('map-places').getByRole('button', { name: /Home/ });
  await expect(place).toContainText('Sukhumvit 24');
  await place.click();
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  expect((await stub(page)).lastRoute).toMatchObject({ destination: 'Sukhumvit 24' });
});

test('mode B (Settings → Simple): Embed map, no billed map load; Show route uses Embed directions', async ({ page }) => {
  await withLocation(page);
  let popups = 0;
  page.on('popup', () => popups++);
  await openApp(page, { map: { mode: 'embed' } });
  const embed = page.getByTestId('map-embed');
  await expect(embed).toHaveAttribute('data-src', /^https:\/\/www\.google\.com\/maps\/embed\/v1\/view\?key=e2e-fake-key/);
  await expect(embed).toHaveAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  expect(await page.evaluate(() => window.__mapsStub?.maps ?? 0)).toBe(0);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Siam Paragon');
  await page.getByTestId('map-dest-go').click();
  await expect(embed).toHaveAttribute('data-src', /\/maps\/embed\/v1\/directions\?.*destination=Siam\+Paragon/);
  expect(await page.evaluate(() => window.__mapsStub?.routes ?? 0)).toBe(0);
  expect(popups).toBe(0);
});

test('cost rule: at 9,920 map loads this month JorGu starts in mode B and says why', async ({ page }) => {
  await openApp(page);
  await page.evaluate(() => {
    const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).formatToParts(Date.now());
    const month = `${p.find((x) => x.type === 'year')!.value}-${p.find((x) => x.type === 'month')!.value}`;
    localStorage.setItem('jorgu:mapUsage', JSON.stringify({ state: { month, map: 9920, route: 0, refusedDay: null, refusedReason: null }, version: 1 }));
  });
  await page.reload();
  await expect(page.getByTestId('map-surface')).toHaveAttribute('data-mode', 'embed');
  await expect(page.getByTestId('map-notice')).toContainText('free limit');
  expect(await page.evaluate(() => window.__mapsStub?.maps ?? 0)).toBe(0);
});

test('Google refuses the key (gm_authFailure): falls back to mode B with a note', async ({ page }) => {
  await openApp(page);
  await expect.poll(async () => (await stub(page)).maps).toBe(1);
  await page.evaluate(() => (window as unknown as { gm_authFailure: () => void }).gm_authFailure());
  await expect(page.getByTestId('map-surface')).toHaveAttribute('data-mode', 'embed');
  await expect(page.getByTestId('map-notice')).toContainText('refused');
});

for (const vp of [{ width: 1024, height: 600 }, { width: 430, height: 860 }]) {
  test(`map full screen ${vp.width}x${vp.height}: a tap shows the map's own toolbar (with ✕), never over the route box`, async ({ page }) => {
    await withLocation(page);
    await page.setViewportSize(vp);
    await openApp(page);
    await expect.poll(async () => (await stub(page)).markers).toBe(1);
    await page.getByTestId('map-navigate').click();
    await page.getByTestId('map-dest-input').fill('Central World');
    await page.getByTestId('map-dest-go').click();
    await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
    const before = (await stub(page)).center;
    const paneH = (await box(page, '[data-surface="map"]')).height;
    await page.getByTestId('pane-fullscreen-1').click();
    const s = await box(page, '[data-surface="map"]');
    // A taller map puts the camera further ahead, so the car stays 25 % below the middle.
    if (s.height !== paneH) await expect.poll(async () => JSON.stringify((await stub(page)).center)).not.toBe(JSON.stringify(before));
    // User 2026-11-27 (car photo): the tap brought a bar of YouTube buttons over the map's toolbar. Now no floating
    // bar: the map's toolbar has ✕ (exit full screen), ⇄ and the app picker.
    await page.mouse.click(s.x + s.width / 2, s.y + s.height / 2);
    await expect(page.getByTestId('floating-bar')).toHaveCount(0);
    const apart = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
      a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y;
    await expect(page.getByTestId('map-controls').getByTestId('map-exit-fs')).toBeVisible();
    for (const routeAt of ['bottom', 'top']) {
      await expect(page.getByTestId('map-route')).toHaveAttribute('data-at', routeAt);
      expect(apart(await box(page, '[data-testid="map-route"]'), await box(page, '[data-testid="map-controls"]'))).toBe(true);
      if (routeAt === 'bottom') await page.getByTestId('map-route').click();
    }
    await tapStrip(page, 'map', 'map-exit-fs');
    await expect(page.locator('#jorgu-root')).toHaveAttribute('data-mode', 'split');
  });
}

test('short map pane (upright phone): buttons that do not fit are under More', async ({ page }) => {
  await withLocation(page);
  await page.setViewportSize({ width: 430, height: 860 });
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  await expect(page.getByTestId('map-more')).toBeVisible();
  await expect(page.getByTestId('map-route-end')).toHaveCount(0);
  // The YouTube pane above has its controls in rows under the video: a bigger video than beside a side strip
  // (430 - 72 = 358 px wide) (user 2026-11-13); ±10 s come as a pair.
  await expect(page.getByTestId('yt-transport')).toHaveAttribute('data-side', '0');
  expect((await box(page, '[data-player-rect]')).width).toBeGreaterThan(370);
  expect(await page.getByTestId('yt-back10').count()).toBe(await page.getByTestId('yt-forward10').count());
  await page.getByTestId('map-more').click();
  await expect(page.getByTestId('map-more-menu')).toBeVisible();
  await page.getByTestId('map-more-menu').getByTestId('map-route-end').click();
  await expect(page.getByTestId('map-route')).toHaveCount(0);
  await expect(page.getByTestId('map-more-menu')).toHaveCount(0);
});

test('a hidden Map surface hides the map itself too (no line of map around YouTube full screen)', async ({ page }) => {
  await openApp(page);
  await expect.poll(async () => (await stub(page)).maps).toBe(1);
  await expect(page.getByTestId('map-canvas')).toBeVisible();
  await page.getByTestId('pane-fullscreen-0').click();
  await expect(page.locator('[data-surface="map"]')).toHaveAttribute('data-visible', '0');
  expect(await page.getByTestId('map-canvas').evaluate((el) => getComputedStyle(el).visibility)).toBe('hidden');
});

test('map controls move away from the mini player; nothing covers it', async ({ page }) => {
  await openApp(page);
  await startSimulatedPlayback(page);
  await page.getByTestId('pane-fullscreen-1').click();
  await expectPlayerClear(page);
  // Clear of the mini player and of the floating bar (which sits on the side away from the mini player): here the
  // toolbar stays on the driver side, wrapped into columns above the mini player.
  const controls = await box(page, '[data-testid="map-controls"]');
  const mini = await box(page, '[data-player-rect]');
  expect(controls.y + controls.height <= mini.y || controls.x + controls.width <= mini.x).toBe(true);
  const s = await box(page, '[data-surface="map"]');
  await page.mouse.click(s.x + s.width / 3, s.y + s.height / 2);
  await expect(page.getByTestId('floating-bar')).toHaveCount(0);
  await expectPlayerClear(page);
  // Dragged off that edge (user 2026-11-27), the toolbar gets the whole height back.
  const g = await box(page, '[data-testid="mini-move"]');
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + 200, s.y + s.height / 2, { steps: 6 });
  await page.mouse.up();
  await expectPlayerClear(page);
  const after = await box(page, '[data-testid="map-controls"]');
  expect(after.height).toBeGreaterThan(controls.height);
  const m2 = await box(page, '[data-player-rect]');
  expect(after.x >= m2.x + m2.width || m2.x >= after.x + after.width || after.y >= m2.y + m2.height || m2.y >= after.y + after.height).toBe(true);
});

test('arrows move the place of the car on the map (user 2026-11-27); the middle button puts it back', async ({ page }) => {
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await expect.poll(async () => (await stub(page)).center?.lng).toBeCloseTo(HERE.longitude, 6);
  await tapStrip(page, 'map', 'map-move-car');
  await expect(page.getByTestId('map-pad')).toBeVisible();
  await expect(page.getByTestId('map-pad-center')).toBeDisabled();
  // ← puts the car left of the middle: the map's middle is east of the car.
  await page.getByTestId('map-pad-left').click();
  await page.getByTestId('map-pad-left').click();
  await expect(page.getByTestId('map-pad')).toHaveAttribute('data-shift', '-0.2,0');
  await expect.poll(async () => (await stub(page)).center!.lng).toBeGreaterThan(HERE.longitude + 0.0001);
  // ↑ puts it above the middle: the middle is south of the car.
  await page.getByTestId('map-pad-up').click();
  await expect.poll(async () => (await stub(page)).center!.lat).toBeLessThan(HERE.latitude - 0.0001);
  // Remembered with the settings; the map still follows the car there.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('jorgu:settings')!).state.map.carShift)).toEqual({ x: -0.2, y: -0.1 });
  // Up to 40 % each way.
  for (let i = 0; i < 2; i++) await page.getByTestId('map-pad-left').click();
  await expect(page.getByTestId('map-pad-left')).toBeDisabled();
  await expect(page.getByTestId('map-pad')).toHaveAttribute('data-shift', '-0.4,-0.1');
  // Nothing over the mini player.
  await startSimulatedPlayback(page);
  await expectPlayerClear(page);
  await page.getByTestId('map-pad-center').click();
  await expect(page.getByTestId('map-pad')).toHaveAttribute('data-shift', '0,0');
  await expect.poll(async () => (await stub(page)).center?.lng).toBeCloseTo(HERE.longitude, 6);
  await expect.poll(async () => (await stub(page)).center?.lat).toBeCloseTo(HERE.latitude, 6);
  // The toolbar button closes it again.
  await tapStrip(page, 'map', 'map-move-car');
  await expect(page.getByTestId('map-pad')).toHaveCount(0);
});

test('saved places: change their order with up / down', async ({ page }) => {
  const place = (id: string, label: string) => ({ id, label, query: label, source: 'manual' });
  await openApp(page, { map: { savedPlaces: [place('p1', 'Home'), place('p2', 'Office'), place('p3', 'Gym')] } });
  await page.getByTestId('map-navigate').click();
  const order = () => page.getByTestId('map-places').locator(':scope > li').evaluateAll((els) => els.map((e) => (e.textContent ?? '').match(/Home|Office|Gym/)?.[0]));
  expect(await order()).toEqual(['Home', 'Office', 'Gym']);
  await page.getByTestId('map-places-reorder').click();
  await page.getByTestId('map-place-move-p3-up').click();
  await page.getByTestId('map-place-move-p3-up').click();
  expect(await order()).toEqual(['Gym', 'Home', 'Office']);
  await expect(page.getByTestId('map-place-move-p3-up')).toBeDisabled();
  await page.getByTestId('map-places-reorder').click();
  // Back to normal rows: remove is there again; the order stays after a reload.
  await expect(page.getByTestId('map-places').getByRole('button', { name: /remove/i }).first()).toBeVisible();
  await page.reload();
  await page.getByTestId('map-navigate').click();
  expect(await order()).toEqual(['Gym', 'Home', 'Office']);
});

test('route choices: up to 3 with time in traffic, fastest first; pick one to drive it', async ({ page }) => {
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.evaluate(() => (window.__mapsStub!.alts = true));
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  const chooser = page.getByTestId('map-route-chooser');
  await expect(chooser).toBeVisible();
  // Fastest first (Google's order isn't), with its time in traffic and the road it takes.
  await expect(page.getByTestId('map-route-option-0')).toContainText('20 min');
  await expect(page.getByTestId('map-route-option-0')).toContainText('Fastest');
  await expect(page.getByTestId('map-route-option-0')).toContainText('via Phahonyothin Rd');
  await expect(page.getByTestId('map-route-option-1')).toContainText('25 min');
  await expect(page.getByTestId('map-route-option-2')).toContainText('28 min');
  await expect(page.getByTestId('map-route-option-0')).toHaveAttribute('aria-pressed', 'true');
  // All of them on screen, north up, the others grey; one Routes request; no traffic request while choosing.
  let s = await stub(page);
  expect(s).toMatchObject({ routes: 1, trafficReqs: 0, heading: 0 });
  expect(s.fitBounds).toBeGreaterThan(0);
  expect(s.shown.filter((l) => l.strokeColor === '#8A94A6')).toHaveLength(2);
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'false');
  // The chooser sits beside the route box, never over it or the toolbar.
  const cb = await box(page, '[data-testid="map-route-chooser"]');
  const rb = await box(page, '[data-testid="map-route"]');
  const st = await box(page, '[data-testid="map-strip"]');
  expect(cb.y + cb.height <= rb.y || rb.y + rb.height <= cb.y).toBe(true);
  expect(cb.x + cb.width).toBeLessThanOrEqual(st.x);
  // Pick the expressway: it's drawn, the others go, the car is followed, its traffic is fetched.
  await page.getByTestId('map-route-option-1').click();
  await expect(chooser).toHaveCount(0);
  // (The time then follows that route's own traffic sections.)
  await expect(page.getByTestId('map-route-name')).toHaveText('via Expressway');
  s = await stub(page);
  expect(s.shown.filter((l) => l.strokeColor === '#8A94A6')).toHaveLength(0);
  expect(s.shown.find((l) => l.strokeColor === '#1A73E8')!.path).toHaveLength(3);
  await expect(page.getByTestId('map-recenter')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(async () => (await stub(page)).trafficReqs).toBe(1);
  // "Other routes" right after zoom out (user 2026-11-18), then the whole route.
  const order = await page.getByTestId('map-controls').locator('[data-testid^="map-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')));
  const z = order.indexOf('map-zoom-out');
  expect(order.slice(z, z + 3)).toEqual(['map-zoom-out', 'map-route-alts', 'map-route-overview']);
  // "Other routes" in the toolbar opens the choices again; ✕ keeps the one being driven.
  await page.getByTestId('map-route-alts').click();
  await expect(page.getByTestId('map-route-option-1')).toHaveAttribute('aria-pressed', 'true');
  await page.getByTestId('map-route-chooser-close').click();
  await expect(chooser).toHaveCount(0);
  await expect(page.getByTestId('map-route-name')).toHaveText('via Expressway');
  expect((await stub(page)).trafficReqs).toBe(1);

  // Another route picked mid-trip (review 2026-11-25): the bar keeps what was driven (the dot doesn't drop to the
  // bottom, the jam driven through stays faded) and the new line starts at the car's place on it.
  const bar = page.getByTestId('map-traffic-bar');
  await page.context().setGeolocation({ latitude: HERE.latitude + 0.025, longitude: HERE.longitude });
  await expect(bar).toHaveAttribute('data-progress', '0.25');
  await page.getByTestId('map-route-alts').click();
  await page.getByTestId('map-route-option-0').click();
  await expect(page.getByTestId('map-route-name')).toHaveText('via Phahonyothin Rd');
  // 2.8 km driven + the rest of the diagonal from the car's place on it (~5.8 km): about a third.
  await expect(bar).toHaveAttribute('data-progress', /^0\.3[0-6]$/);
  await expect(bar.locator('[data-passed="1"][data-level="jam"]')).toHaveCount(1);
  const drawn = (await stub(page)).shown.find((l) => l.strokeColor === '#1A73E8')!.path as { lat: number; lng: number }[];
  expect(drawn[0].lat).toBeGreaterThan(HERE.latitude + 0.005);
});

test('speed (km/h) beside the route box, in its corner without a route (user 2026-11-13)', async ({ page }) => {
  // Browsers under test give no speed: add 12.5 m/s (45 km/h) to every fix.
  await page.addInitScript(() => {
    const g = navigator.geolocation;
    const watch = g.watchPosition.bind(g);
    g.watchPosition = (ok, err, o) =>
      watch(
        (p) =>
          ok({
            timestamp: p.timestamp,
            coords: { latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, altitude: null, altitudeAccuracy: null, heading: null, speed: 12.5 },
          } as GeolocationPosition),
        err,
        o,
      );
  });
  await withLocation(page);
  await openApp(page);
  const speed = page.getByTestId('map-speed');
  await expect(speed).toContainText('45');
  await expect(speed).toContainText('km/h');
  // No route: in the route box's corner (bottom, far from the toolbar strip).
  const surf = await box(page, '[data-testid="map-surface"]');
  let sp = await box(page, '[data-testid="map-speed"]');
  const strip = await box(page, '[data-testid="map-strip"]');
  expect(sp.x).toBeLessThan(surf.x + 20);
  expect(sp.y + sp.height).toBeGreaterThan(surf.y + surf.height - 20);
  expect(sp.x + sp.width).toBeLessThan(strip.x);
  // With a route: right beside the route box, same height, not in the toolbar.
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  const rb = await box(page, '[data-testid="map-route"]');
  sp = await box(page, '[data-testid="map-speed"]');
  expect(sp.x).toBeGreaterThanOrEqual(rb.x + rb.width);
  expect(sp.x - (rb.x + rb.width)).toBeLessThanOrEqual(10);
  expect(Math.round(sp.y)).toBe(Math.round(rb.y));
  expect(Math.round(sp.height)).toBe(Math.round(rb.height));
  await expect(page.getByTestId('map-controls').getByTestId('map-speed')).toHaveCount(0);
});

test('traffic bar: the blue car dot climbs the whole route; driven part faded, jams stay where they are', async ({ page }) => {
  await withLocation(page);
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-dest-input').fill('Central World');
  await page.getByTestId('map-dest-go').click();
  const bar = page.getByTestId('map-traffic-bar');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('data-progress', '0.00');
  const jamBefore = await box(page, '[data-testid="map-traffic-bar"] [data-level="jam"]');
  // Halfway along the (stub) route, north-east of the start.
  await page.context().setGeolocation({ latitude: HERE.latitude + 0.025, longitude: HERE.longitude + 0.025 });
  await expect(bar).toHaveAttribute('data-progress', '0.50');
  // Driven: the same colours, faded (user 2026-11-13); ahead: full colour.
  await expect(bar.locator('[data-passed="1"]').first()).toBeVisible();
  await expect(bar.locator('[data-passed="1"][data-level="jam"]')).toHaveCount(1);
  const b = await box(page, '[data-testid="map-traffic-bar"]');
  const dot = await box(page, '[data-testid="map-traffic-bar-car"]');
  expect(Math.abs(dot.y + dot.height / 2 - (b.y + b.height / 2))).toBeLessThan(6);
  // Google blue whatever the theme (the grey theme's accent hid it: user 2026-11-17).
  expect(await page.getByTestId('map-traffic-bar-car').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(26, 115, 232)');
  // The jam (section 2 of 26, behind us now) didn't move on the bar; it's faded now.
  const jamAfter = await box(page, '[data-testid="map-traffic-bar"] [data-level="jam"][data-passed="1"]');
  expect(Math.round(jamAfter.y)).toBe(Math.round(jamBefore.y));
  expect(Math.round(jamAfter.height)).toBe(Math.round(jamBefore.height));
  expect(await page.locator('[data-testid="map-traffic-bar"] [data-level="jam"][data-passed="1"]').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(227, 100, 92)');

  // A new route from here (Avoid tolls; also leaving the route or Refresh) starts at the car: the bar stays the whole
  // trip (user 2026-11-18): the dot doesn't drop to the bottom and the driven part keeps its colours.
  await page.getByTestId('map-navigate').click();
  await page.getByTestId('map-avoid-tolls').click();
  await page.getByTestId('sheet-close').click();
  await expect.poll(async () => (await stub(page)).routes).toBe(2);
  // Driven half the first line (~3.9 km), the new line from here is the stub's full 7.8 km: 1/3 of the trip.
  await expect(bar).toHaveAttribute('data-progress', '0.33');
  await expect(bar.locator('[data-passed="1"][data-level="jam"]')).toHaveCount(1);
  // The new line's traffic comes on top: its own jam ahead, the old one still behind.
  await expect.poll(async () => (await stub(page)).trafficReqs).toBe(2);
  await expect(bar.locator('[data-level="jam"]')).toHaveCount(2);
  await expect(bar.locator('[data-passed="1"][data-level="jam"]')).toHaveCount(1);
  await expect(bar).toHaveAttribute('data-progress', '0.33');
});


test('Paste in "Where to?" (user 2026-12-25): a map link goes to its exact spot by name; a short link is read by JorGu\'s server; no place = says so', async ({ page }) => {
  await withLocation(page);
  await page.context().grantPermissions(['geolocation', 'clipboard-read', 'clipboard-write']);
  // Short links: JorGu's server reads where they point (mocked here; tests/worker/mapsLink.test.ts covers the server).
  const asked: string[] = [];
  await page.route('**/api/maps/expand?*', (r) => {
    asked.push(new URL(r.request().url()).searchParams.get('url') ?? '');
    return r.fulfill({ json: { url: 'https://maps.google.com/?q=Terminal+21+Asok&ftid=0x1:0x2&entry=gps' } });
  });
  await page.context().route(/^https:\/\/www\.google\.com\/maps\/dir\//, (r) => r.fulfill({ contentType: 'text/html', body: 'maps' }));
  await openApp(page);
  await expect.poll(async () => (await stub(page)).markers).toBe(1);
  const clip = (s: string) => page.evaluate((t) => navigator.clipboard.writeText(t), s);

  // As LINE copies a shared place: some text and a Google Maps link with the place's own pin.
  await page.getByTestId('map-navigate').click();
  await clip('ร้านนี้นะ https://www.google.com/maps/place/Central+World/@13.7466,100.5393,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d13.746612!4d100.539321');
  await page.getByTestId('map-dest-paste').click();
  await expect(page.getByTestId('map-dest-input')).toHaveValue('Central World');
  await page.getByTestId('map-dest-go').click();
  await expect(page.getByTestId('map-route')).toHaveAttribute('data-status', 'ready');
  expect((await stub(page)).lastRoute).toMatchObject({ destination: { lat: 13.746612, lng: 100.539321 } });
  await expect(page.getByTestId('map-route')).toHaveAttribute('title', /^Central World · /);
  expect(asked).toEqual([]);
  // The sheet's route card: the name, and Navigate in Google Maps goes to the same spot.
  await page.getByTestId('map-navigate').click();
  await expect(page.getByTestId('map-sheet-route')).toContainText('Central World');
  expect(new URL((await page.getByTestId('map-sheet-navigate').getAttribute('href'))!).searchParams.get('destination')).toBe('13.746612,100.539321');

  // A short link (Share in the Google Maps app): read through JorGu's server, shown by name.
  await clip('https://maps.app.goo.gl/AbCd123?g_st=ic');
  await page.getByTestId('map-dest-paste').click();
  await expect(page.getByTestId('map-dest-input')).toHaveValue('Terminal 21 Asok');
  expect(asked).toEqual(['https://maps.app.goo.gl/AbCd123?g_st=ic']);
  await page.getByTestId('map-dest-go').click();
  await expect.poll(async () => (await stub(page)).lastRoute?.destination).toBe('Terminal 21 Asok');

  // Recent destinations show names; the Central World one keeps its exact spot.
  await page.getByTestId('map-navigate').click();
  await expect(page.getByTestId('map-recent-1')).toHaveText('Central World');
  await page.getByTestId('map-recent-1').click();
  await expect.poll(async () => (await stub(page)).lastRoute?.destination).toEqual({ lat: 13.746612, lng: 100.539321 });

  // A link with no place in it: says so beside the box, the sheet stays open.
  await page.getByTestId('map-navigate').click();
  await clip('https://www.facebook.com/somecafe');
  await page.getByTestId('map-dest-paste').click();
  await expect(page.getByTestId('map-dest-error')).toContainText("Couldn't find a place in this link");
  await expect(page.getByTestId('map-sheet')).toBeVisible();
});
