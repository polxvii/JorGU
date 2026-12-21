// Live streams JorGu has seen (review 2026-12-18: Live → "Your channels" missed streams running for days). "Your
// channels" comes from New, which reads only each channel's 5 newest uploads, so a 24/7 news stream never shows
// there. JorGu remembers every live stream it sees in a list (New, Trending, Search, Live in Thailand) with its
// channel, and the Live tab checks the ones from channels you follow again (videos.list, 1 unit per 50 ids).
// Video and channel ids are API data: kept 30 days from when last seen live (Developer Policies §III.E.4).
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type { VideoItem } from '../../../shared/ytTypes';
import { SEEN_MAX_AGE_MS } from './seenStore';

/** At most this many streams (newest kept): one videos.list call checks 50. */
export const LIVE_KNOWN_MAX = 50;

interface KnownLive {
  channelId: string;
  at: number;
}

interface LiveKnownState {
  ids: Record<string, KnownLive>;
  remember: (items: VideoItem[], now?: number) => void;
  /** Checked again and no longer live: forget them. */
  forget: (ids: string[]) => void;
}

function trim(rec: Record<string, KnownLive>, now: number): Record<string, KnownLive> {
  const fresh = Object.entries(rec).filter(([, v]) => now - v.at <= SEEN_MAX_AGE_MS);
  if (fresh.length > LIVE_KNOWN_MAX) fresh.sort((a, b) => b[1].at - a[1].at).splice(LIVE_KNOWN_MAX);
  return Object.fromEntries(fresh);
}

export const useLiveKnown = create<LiveKnownState>()(
  persist(
    (set) => ({
      ids: {},
      remember: (items, now = Date.now()) => {
        const live = items.filter((v) => v.live === 'live' && v.channelId);
        if (live.length === 0) return;
        set((s) => ({ ids: trim({ ...s.ids, ...Object.fromEntries(live.map((v) => [v.videoId, { channelId: v.channelId!, at: now }])) }, now) }));
      },
      forget: (gone) => {
        if (gone.length === 0) return;
        set((s) => {
          const ids = { ...s.ids };
          for (const id of gone) delete ids[id];
          return { ids };
        });
      },
    }),
    { name: 'jorgu:live-known', version: 1, storage: createJSONStorage(() => localStorage), partialize: ({ ids }) => ({ ids }) },
  ),
);

/** Remembered streams from the channels in `follow`, not already in `have`. */
export function knownLiveIds(follow: Set<string>, have: Set<string>, now = Date.now()): string[] {
  return Object.entries(trim(useLiveKnown.getState().ids, now))
    .filter(([id, k]) => follow.has(k.channelId) && !have.has(id))
    .map(([id]) => id);
}
