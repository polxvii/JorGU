// Location feed watchdog (geo.ts; user 2026-12-01: the map stayed where the trip started until JorGu was restarted).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Watch = { ok: PositionCallback; err: PositionErrorCallback; id: number };

let watches: Watch[];
let cleared: number[];
let listeners: Record<string, () => void>;
let visibility: 'visible' | 'hidden';

const fix = (lat: number) =>
  ({ coords: { latitude: lat, longitude: 100.5, speed: 10, heading: 0, accuracy: 5 }, timestamp: Date.now() }) as unknown as GeolocationPosition;
const denied = { code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 } as GeolocationPositionError;
const last = () => watches[watches.length - 1];

async function load() {
  const geo = await import('../../src/apps/map/geo');
  geo.useGeo.getState().start();
  return geo;
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  watches = [];
  cleared = [];
  listeners = {};
  visibility = 'visible';
  let n = 0;
  vi.stubGlobal('navigator', {
    geolocation: {
      watchPosition: (ok: PositionCallback, err: PositionErrorCallback) => {
        watches.push({ ok, err, id: ++n });
        return n;
      },
      clearWatch: (id: number) => cleared.push(id),
      getCurrentPosition: () => {},
    },
  });
  vi.stubGlobal('document', {
    get visibilityState() {
      return visibility;
    },
    addEventListener: (type: string, f: () => void) => (listeners[type] = f),
  });
  vi.stubGlobal('window', { addEventListener: (type: string, f: () => void) => (listeners[type] = f) });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('location watchdog', () => {
  it('a watch that goes quiet is started again; positions keep coming from the new one', async () => {
    const { useGeo, GEO_RESTART_MS } = await load();
    expect(watches).toHaveLength(1);
    last().ok(fix(13.7));
    vi.advanceTimersByTime(GEO_RESTART_MS - 1000);
    expect(watches).toHaveLength(1);
    vi.advanceTimersByTime(6000);
    expect(watches).toHaveLength(2);
    expect(cleared).toEqual([1]);
    last().ok(fix(13.8));
    expect(useGeo.getState().pos?.lat).toBe(13.8);
  });

  it('a feed that keeps sending is left alone', async () => {
    await load();
    for (let s = 0; s < 60; s++) {
      last().ok(fix(13.7 + s / 1000));
      vi.advanceTimersByTime(1000);
    }
    expect(watches).toHaveLength(1);
    expect(cleared).toEqual([]);
  });

  it('an old position is marked stale (grey dot, no speed) until a new fix comes', async () => {
    const { useGeo, GEO_STALE_MS } = await load();
    last().ok(fix(13.7));
    vi.advanceTimersByTime(GEO_STALE_MS - 1000);
    expect(useGeo.getState().stale).toBe(false);
    vi.advanceTimersByTime(6000);
    expect(useGeo.getState().stale).toBe(true);
    last().ok(fix(13.71));
    expect(useGeo.getState().stale).toBe(false);
  });

  it('not while JorGu is in the background; back on screen, the watch starts again at once', async () => {
    const { GEO_WAKE_MS } = await load();
    last().ok(fix(13.7));
    visibility = 'hidden';
    vi.advanceTimersByTime(120_000);
    expect(watches).toHaveLength(1);
    visibility = 'visible';
    listeners.visibilitychange();
    expect(watches).toHaveLength(2);
    // Back quickly with fixes still fresh: kept.
    last().ok(fix(13.71));
    vi.advanceTimersByTime(GEO_WAKE_MS - 1000);
    listeners.pageshow();
    expect(watches).toHaveLength(2);
  });

  it('after a denial it waits for a tap (retry), which starts a new watch, not a single fix', async () => {
    const { useGeo } = await load();
    last().err(denied);
    expect(useGeo.getState().error).toBe('denied');
    vi.advanceTimersByTime(120_000);
    expect(watches).toHaveLength(1);
    useGeo.getState().retry();
    expect(watches).toHaveLength(2);
    last().ok(fix(13.7));
    expect(useGeo.getState().error).toBeNull();
    last().ok(fix(13.72));
    expect(useGeo.getState().pos?.lat).toBe(13.72);
  });
});
