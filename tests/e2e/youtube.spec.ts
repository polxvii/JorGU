// Real YouTube IFrame player (network required). Spec §8.5, §3.9, M2 acceptance criteria.
import { expect, test, type Page } from '@playwright/test';
import { box, expectPlayerClear, openApp, revealHeaders, tapStrip } from './helpers';

// Google's own IFrame API sample video, plus a second embeddable video for queue tests.
const VIDEO_A = 'M7lc1UVf-VE';
const VIDEO_B = 'aqz-KE-bpKQ';

test.describe.configure({ mode: 'serial', timeout: 120_000 });

const yt = (page: Page) => page.evaluate(() => window.__jorgu!.yt());
const PLAYING = 1;
const BUFFERING = 3;

async function openPaste(page: Page) {
  const empty = page.getByTestId('yt-empty-paste');
  if (await empty.isVisible()) await empty.click();
  else await page.getByTestId('yt-library').click();
  await page.getByTestId('lib-tab-paste').click();
}

async function pasteAndPlay(page: Page, link: string) {
  await openPaste(page);
  await page.getByTestId('paste-input').fill(link);
  await page.getByTestId('paste-play').click();
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  // The iframe's first `load` event can land after PLAYING; reload checks compare against this baseline.
  await expect.poll(async () => (await yt(page)).iframeLoads, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
}

async function expectStillPlaying(page: Page, before: { time: number; iframeLoads: number }) {
  await expect.poll(async () => (await yt(page)).time, { timeout: 15_000 }).toBeGreaterThan(before.time + 0.5);
  const now = await yt(page);
  expect([PLAYING, BUFFERING]).toContain(now.state);
  expect(now.iframeLoads, 'player iframe reloaded').toBe(before.iframeLoads);
  await expect(page.locator('iframe[data-jorgu="youtube-player"]')).toHaveCount(1);
}

test('paste a youtu.be link → plays; Referer is sent; no CSP errors', async ({ page }) => {
  const appErrors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && m.location().url.startsWith('http://localhost')) appErrors.push(m.text().slice(0, 200));
  });
  const referers: (string | null)[] = [];
  page.on('request', async (r) => {
    if (r.url().startsWith('https://www.youtube.com/embed/')) referers.push(await r.headerValue('referer'));
  });

  await openApp(page);
  await pasteAndPlay(page, `https://youtu.be/${VIDEO_A}?si=test`);
  expect(referers.length).toBeGreaterThan(0);
  expect(referers[0]).toMatch(/^http:\/\/localhost:4173\//);
  expect(appErrors).toEqual([]);
  await expectPlayerClear(page);
  const meta = await page.evaluate(() => navigator.mediaSession?.metadata?.artwork?.[0]?.src ?? null);
  expect(meta).toContain(VIDEO_A);
});

test('playback continues through swap, layout toggle, divider drag, full screen, ⇄, and Back', async ({ page }) => {
  await openApp(page);
  await pasteAndPlay(page, `https://www.youtube.com/watch?v=${VIDEO_A}`);
  let s = await yt(page);

  await page.getByTestId('dock-swap').click();
  await expectStillPlaying(page, s);
  await expectPlayerClear(page);

  s = await yt(page);
  const d = await box(page, '[data-testid="divider"]');
  await page.mouse.move(d.x + d.width / 2, d.y + 300);
  await page.mouse.down();
  await page.mouse.move(d.x - 120, d.y + 300, { steps: 6 });
  await page.mouse.up();
  await expectStillPlaying(page, s);

  s = await yt(page);
  await page.getByTestId('dock-layout').click(); // single: focused pane shown; YouTube may become the mini player
  await expectStillPlaying(page, s);
  await expectPlayerClear(page);
  await page.getByTestId('dock-layout').click();

  s = await yt(page);
  await page.getByTestId('pane-fullscreen-0').click(); // Map full screen (YouTube is pane 1 after the swap)
  await expect(page.locator('#jorgu-root')).toHaveAttribute('data-yt', 'mini');
  await expectStillPlaying(page, s);
  await expectPlayerClear(page);

  s = await yt(page);
  await tapStrip(page, 'map', 'map-switch-fs');
  await expect(page.locator('#jorgu-root')).toHaveAttribute('data-yt', 'fullscreen');
  await expectStillPlaying(page, s);
  await expectPlayerClear(page);

  s = await yt(page);
  await page.goBack();
  await expect(page.locator('#jorgu-root')).toHaveAttribute('data-mode', 'split');
  await expectStillPlaying(page, s);
});

test('speed button: 1× → 1.5× → 2×, saved, and re-applied after auto-advance', async ({ page }) => {
  await openApp(page);
  await pasteAndPlay(page, VIDEO_A);
  const speed = page.getByTestId('yt-speed');
  await speed.click();
  await expect(speed).toHaveAttribute('data-rate', '1.5');
  await speed.click();
  await expect(speed).toHaveAttribute('data-rate', '2');
  await expect.poll(async () => (await yt(page)).rate).toBe(2);

  // Queue a second video and jump near the end: auto-advance starts it at 2×.
  await openPaste(page);
  await page.getByTestId('paste-input').fill(`https://youtu.be/${VIDEO_B}`);
  await page.getByTestId('paste-queue').click();
  await page.evaluate(() => window.__jorgu!.seekNearEnd(1.5));
  await expect.poll(async () => page.evaluate(() => window.__jorgu!.queue().index), { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  await expect.poll(async () => (await yt(page)).rate, { timeout: 10_000 }).toBe(2);

  await page.reload();
  await expect(page.getByTestId('yt-speed')).toHaveAttribute('data-rate', '2');
});

test('bad video: toast shown beside the player, no endless skipping', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('yt-empty-paste').click();
  await page.getByTestId('paste-input').fill('https://youtu.be/aaaaaaaaaaa');
  await page.getByTestId('paste-play').click();
  await expect(page.getByTestId('toast')).toBeVisible({ timeout: 45_000 });
  await expectPlayerClear(page);
  expect((await yt(page)).state).not.toBe(PLAYING);
});

test('a clip that stops part-way carries on from where it was, not the next clip (user 2026-12-16)', async ({ page }) => {
  await openApp(page);
  await pasteAndPlay(page, VIDEO_A);
  await openPaste(page);
  await page.getByTestId('paste-input').fill(`https://youtu.be/${VIDEO_B}`);
  await page.getByTestId('paste-queue').click();
  const index = () => page.evaluate(() => window.__jorgu!.queue().index);
  await expect.poll(async () => (await yt(page)).time, { timeout: 30_000 }).toBeGreaterThan(4);

  // "Ended" part-way while the clip in fact goes on (as after an ad): it keeps playing, the buttons show it.
  await page.evaluate(() => window.__jorgu!.playerEvent('ended'));
  await expect(page.getByTestId('yt-toggle')).toHaveAttribute('aria-label', 'Pause', { timeout: 10_000 });
  expect(await index()).toBe(0);
  await expect.poll(async () => (await yt(page)).state, { timeout: 10_000 }).toBe(PLAYING);
  // (A clip's real end moving on: the "stopped part-way" test below, and resume.test.ts.)
  await expect.poll(async () => (await yt(page)).time, { timeout: 30_000 }).toBeGreaterThan(8);

  // A dropped stream part-way (the player's error 5): a note beside the player, then the same clip from about there.
  await page.evaluate(() => window.__jorgu!.playerEvent('error', 5));
  await expect(page.getByTestId('toast')).toContainText('Carrying on from where it stopped');
  await expectPlayerClear(page);
  // The made-up error leaves the real player playing: wait out the resume's delay (resume.ts RESUME.delayMs).
  await page.waitForTimeout(3000);
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  expect(await index()).toBe(0);
  expect((await yt(page)).time).toBeGreaterThan(5);

  // Stopped again at the same spot: YouTube's own cut-off, not the connection (car log 2026-12-24: exactly 60.0 s, and
  // again after a reload in the same player). It carries on in a new player: a new iframe, still one, same place.
  const rect = await box(page, 'iframe[data-jorgu="youtube-player"]');
  const FRAME = 'iframe[data-jorgu="youtube-player"]';
  await page.evaluate((sel) => Object.assign(document.querySelector(sel)!, { __old: true }), FRAME);
  await page.evaluate(() => window.__jorgu!.playerEvent('error', 5));
  await expect
    .poll(() => page.evaluate((sel) => { const el = document.querySelector(sel); return !!el && !('__old' in el); }, FRAME), { timeout: 30_000 })
    .toBe(true);
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  await expect(page.locator('iframe[data-jorgu="youtube-player"]')).toHaveCount(1);
  expect(await box(page, 'iframe[data-jorgu="youtube-player"]')).toEqual(rect);
  expect(await index()).toBe(0);
  await expectPlayerClear(page);

  // Stopped there in the new player too: it stops and says so, with a link to YouTube; no skip, no more tries by itself.
  await page.evaluate(() => window.__jorgu!.playerEvent('error', 5));
  await expect(page.getByTestId('toast')).toContainText('stopped this clip at 1 minute');
  await expect(page.getByTestId('toast').locator('a')).toHaveAttribute('href', new RegExp(`watch\\?v=${VIDEO_A}&t=\\d+s`));
  await page.waitForTimeout(4000);
  expect(await index()).toBe(0);

  // Settings → YouTube player log: what the player said, to read off a screenshot from the car. (The made-up error
  // leaves the real player running here; what counts is that nothing was loaded again after the cut-off.)
  await page.getByTestId('dock-settings').click();
  const log = page.getByTestId('player-log');
  await log.locator('summary').click();
  await expect(log).toContainText('error 5');
  await expect(log).toContainText('resume 1/3');
  await expect(log).toContainText(/resume 2\/3 from \d+s in a new player/);
  await expect(log).toContainText('new player');
  await expect(log).toContainText('cut-off');
  // Where it was shown, for the car-screen-only cut-off (2026-12-18): page size, player size, visible.
  await expect(log).toContainText(/view \d+x\d+ dpr [\d.]+ zoom [\d.?]+ player \d+x\d+ visible/);
  const text = (await log.locator('pre').textContent()) ?? '';
  expect(text).not.toContain('resume 3/3');
  expect(text.slice(text.indexOf('cut-off'))).not.toContain(' load ');
  await page.getByTestId('sheet-close').click();

  // ▶ tries again (in a new player), from where it stopped (each try steps back 2 s), not from 0.
  await page.getByTestId('yt-toggle').click();
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  expect((await yt(page)).time).toBeGreaterThan(2);
  expect(await index()).toBe(0);
  await expect(page.locator('iframe[data-jorgu="youtube-player"]')).toHaveCount(1);
  await expectPlayerClear(page);
});

test('stopped part-way: Pause meanwhile stays paused, Play carries on there; a clip\'s real end moves on (review 2026-12-18)', async ({ page }) => {
  const ZOO = 'jNQXAC9IVRw'; // 19 s: ends well before the test browser's own ~40 s cut-off
  await openApp(page);
  await pasteAndPlay(page, VIDEO_A);
  await openPaste(page);
  await page.getByTestId('paste-input').fill(`https://youtu.be/${ZOO}`);
  await page.getByTestId('paste-queue').click();
  const index = () => page.evaluate(() => window.__jorgu!.queue().index);
  await expect.poll(async () => (await yt(page)).time, { timeout: 30_000 }).toBeGreaterThan(8);

  // The player says "ended" part-way and really stops; the steering wheel's pause comes during the check.
  await page.evaluate(() => window.__jorgu!.stopPartWay());
  await page.evaluate(() => window.__jorgu!.pause());
  await page.waitForTimeout(3500);
  expect(await index()).toBe(0);
  expect((await yt(page)).state).not.toBe(PLAYING);
  await expect(page.getByTestId('yt-toggle')).toHaveAttribute('aria-label', 'Play');

  // Play carries on from where it stopped (not from 0, not the next clip).
  await page.getByTestId('yt-toggle').click();
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  expect(await index()).toBe(0);
  expect((await yt(page)).time).toBeGreaterThan(5);

  // Stopped part-way again and left alone: after the check it carries on there by itself.
  await expect.poll(async () => (await yt(page)).time, { timeout: 30_000 }).toBeGreaterThan(12);
  await page.evaluate(() => window.__jorgu!.stopPartWay());
  await expect(page.getByTestId('toast')).toContainText('Carrying on from where it stopped', { timeout: 10_000 });
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  expect(await index()).toBe(0);
  expect((await yt(page)).time).toBeGreaterThan(8);

  // The next clip plays to its real end: on to what follows (here the end of the queue), no "carrying on".
  await page.getByTestId('yt-next').click();
  await expect.poll(index).toBe(1);
  await expect.poll(async () => (await yt(page)).state, { timeout: 45_000 }).toBe(PLAYING);
  await expect.poll(async () => (await yt(page)).state, { timeout: 60_000 }).toBe(0);
  await page.waitForTimeout(3000);
  expect(await index()).toBe(1);
  await page.getByTestId('dock-settings').click();
  const log = page.getByTestId('player-log');
  await log.locator('summary').click();
  const text = (await log.locator('pre').textContent()) ?? '';
  expect(text).toContain('pause while waiting');
  const zoo = text.slice(text.lastIndexOf(`load ${ZOO}`));
  expect(zoo).toContain('ended');
  expect(zoo).not.toContain('resume');
});

test('invalid and playlist-only links are explained, not played', async ({ page }) => {
  await openApp(page);
  await page.getByTestId('yt-empty-paste').click();
  await page.getByTestId('paste-input').fill('https://example.com/nope');
  await page.getByTestId('paste-play').click();
  await expect(page.getByTestId('paste-error')).toBeVisible();
  await page.getByTestId('paste-input').fill('https://www.youtube.com/playlist?list=PLx0sYbCqOb8TBPRdmBHs5Iftvv9TPboYG');
  await page.getByTestId('paste-play').click();
  await expect(page.getByTestId('paste-error')).toBeVisible();
  await revealHeaders(page);
});

// Played clips are remembered (user 2026-11-15); the end of the queue just stops (the Mix was removed 2026-11-16).
const ENDED = 0;

test('played clips are remembered; the end of the queue stops', async ({ page }) => {
  await openApp(page);
  await pasteAndPlay(page, VIDEO_A);
  const played = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('jorgu:seen') ?? '{"state":{"played":{}}}').state.played));
  await expect.poll(played).toContain(VIDEO_A);
  await page.evaluate(() => window.__jorgu!.seekNearEnd(1.5));
  await expect.poll(async () => (await yt(page)).state, { timeout: 30_000 }).toBe(ENDED);
  expect((await page.evaluate(() => window.__jorgu!.queue())).items).toHaveLength(1);
  await expect(page.getByTestId('toast')).toHaveCount(0);
});
