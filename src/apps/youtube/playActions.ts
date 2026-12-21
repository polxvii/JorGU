// Queue + player actions shared by the paste panel and the library lists. Called straight from a tap so the
// first play keeps its user activation (spec §8.5).
import type { VideoItem } from '../../../shared/ytTypes';
import { useSettings } from '../../features/settings/settingsStore';
import { playIndex } from './player';
import type { ContinueWith } from '../../features/settings/types';
import { type QueueItem, makeItem, useQueue } from './queueStore';

type Playable = Pick<VideoItem, 'videoId'> & Partial<Pick<VideoItem, 'title' | 'channel'>> & { start?: number };

const toItem = (v: Playable): QueueItem =>
  makeItem(v.videoId, { ...(v.title ? { title: v.title } : {}), ...(v.channel ? { channel: v.channel } : {}), ...(v.start ? { start: v.start } : {}) });

const autoAdd = () => useSettings.getState().youtube.continueWith === 'list';

/**
 * Plays now; whatever was queued after the current video stays queued after this one. With "Myself" the clip doesn't
 * stay in the queue: the next tap takes its place (queueStore.playTapped).
 */
export function playVideo(v: Playable): void {
  const q = useQueue.getState();
  const item = toItem(v);
  if (!autoAdd()) {
    q.playTapped(item);
    playIndex(useQueue.getState().index, { auto: false });
  } else if (q.items.length === 0) {
    q.playNow([item]);
    playIndex(0, { auto: false });
  } else {
    q.addNext(item);
    playIndex(useQueue.getState().index + 1, { auto: false });
  }
}

/** How many of a list's following videos auto-continue queues. */
export const AUTO_CONTINUE_MAX = 50;

/**
 * Tap in a list (New, Trending, search, Recently): plays it now. Then, by Settings → When the queue ends: 'list' =
 * the rest of that list; 'off' = stop. Manually queued (+) videos still come first; a tap in another list replaces
 * the auto part.
 */
export function playFromList(list: Playable[], index: number): void {
  const v = list[index];
  if (!v) return;
  playVideo(v);
  const rest = autoAdd() ? list.slice(index + 1, index + 1 + AUTO_CONTINUE_MAX) : [];
  useQueue.getState().setAutoTail(rest.map(toItem));
}

export function queueVideos(list: Playable[]): void {
  useQueue.getState().addToEnd(list.map(toItem));
}

/** Tap in a playlist: "Automatically" = the playlist from there on (replaces the queue); "Myself" = only that clip. */
export function playFromPlaylist(list: Playable[], index: number): void {
  if (!list[index]) return;
  if (autoAdd()) playList(list, index);
  else playVideo(list[index]);
}

/**
 * Settings and queue switch. Turning to "Myself" also drops the clips a list already added after the current one
 * (user 2026-12-21: they kept playing after the switch).
 */
export function setAutoAdd(v: ContinueWith): void {
  useSettings.getState().setContinueWith(v);
  if (v === 'off') useQueue.getState().setAutoTail([]);
}

/** Replaces the queue with a list (a playlist, Play all) and starts at `start`. */
export function playList(list: Playable[], start = 0): void {
  if (list.length === 0) return;
  useQueue.getState().playNow(list.map(toItem), start);
  playIndex(useQueue.getState().index, { auto: false });
}
