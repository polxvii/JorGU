// Review fixes 2026-12-18: Live → "Your channels" remembers streams seen live; one request per cache key at a time.
import { beforeEach, describe, expect, it } from 'vitest';
import type { VideoItem } from '../../shared/ytTypes';
import { cached } from '../../src/apps/youtube/account/cache';
import { LIVE_KNOWN_MAX, knownLiveIds, useLiveKnown } from '../../src/apps/youtube/liveKnown';
import { SEEN_MAX_AGE_MS } from '../../src/apps/youtube/seenStore';

const v = (videoId: string, channelId: string, live?: 'live' | 'upcoming'): VideoItem => ({
  videoId,
  title: videoId,
  channel: channelId,
  channelId,
  thumb: '',
  ...(live ? { live } : {}),
});

describe('live streams JorGu has seen', () => {
  beforeEach(() => useLiveKnown.setState({ ids: {} }));

  it('keeps live ones with a channel; only channels you follow, not already listed', () => {
    useLiveKnown.getState().remember([v('news247', 'UCnews', 'live'), v('clip', 'UCnews'), v('soon', 'UCnews', 'upcoming'), v('other', 'UCother', 'live')]);
    expect(Object.keys(useLiveKnown.getState().ids).sort()).toEqual(['news247', 'other']);
    expect(knownLiveIds(new Set(['UCnews']), new Set())).toEqual(['news247']);
    expect(knownLiveIds(new Set(['UCnews']), new Set(['news247']))).toEqual([]);
  });

  it('forgets streams no longer live, after 30 days, and past the newest LIVE_KNOWN_MAX', () => {
    const now = Date.now();
    useLiveKnown.getState().remember([v('old', 'UCa', 'live')], now - SEEN_MAX_AGE_MS - 1);
    useLiveKnown.getState().remember([v('a', 'UCa', 'live'), v('b', 'UCa', 'live')], now);
    expect(knownLiveIds(new Set(['UCa']), new Set(), now).sort()).toEqual(['a', 'b']);
    useLiveKnown.getState().forget(['a']);
    expect(knownLiveIds(new Set(['UCa']), new Set(), now)).toEqual(['b']);
    useLiveKnown.getState().remember(Array.from({ length: LIVE_KNOWN_MAX + 5 }, (_, i) => v(`s${i}`, 'UCa', 'live')), now + 1);
    expect(Object.keys(useLiveKnown.getState().ids)).toHaveLength(LIVE_KNOWN_MAX);
  });
});

describe('cached()', () => {
  it('a second caller while the first request is on its way shares it (no second 100-unit search)', async () => {
    let calls = 0;
    const load = () =>
      new Promise<string[]>((resolve) => {
        calls += 1;
        setTimeout(() => resolve(['x']), 20);
      });
    const [a, b] = await Promise.all([cached('t:live', 60_000, load), cached('t:live', 60_000, load)]);
    expect(calls).toBe(1);
    expect(a.data).toEqual(['x']);
    expect(b.data).toEqual(['x']);
    // Once it's back, a forced refresh asks again.
    await cached('t:live', 60_000, load, { force: true });
    expect(calls).toBe(2);
  });
});
