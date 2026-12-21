// Library data (spec §8.2) through the IndexedDB cache. Client TTLs per the §8.2 table; all ≤ 24 h.
import type { CategoryItem, ChannelItem, FeedResponse, PlaylistItem, VideoItem } from '../../../../shared/ytTypes';
import { useHistory } from '../historyStore';
import { knownLiveIds, LIVE_KNOWN_MAX, useLiveKnown } from '../liveKnown';
import { useQueue } from '../queueStore';
import { isChannelId, useSeen } from '../seenStore';
import { useAccount } from './accountStore';
import { api } from './api';
import { type Cached, cached, peek, put } from './cache';
import { type LibraryEntry, normalize } from './libraryIndex';

const MIN = 60_000;
const HOUR = 60 * MIN;
export const TTL = {
  feed: 30 * MIN,
  playlists: HOUR,
  playlistItems: HOUR,
  liked: HOUR,
  popular: HOUR,
  categories: 24 * HOUR,
  subscriptions: 24 * HOUR,
  search: 24 * HOUR,
  video: 6 * HOUR,
  /** Live in Thailand (one 100-unit search): 15 min (user 2026-12-16). */
  live: 15 * MIN,
  /** New, when the Live tab reads which of your channels are live: at most 10 min old. */
  liveFeed: 10 * MIN,
};

const list =
  <T>(path: string) =>
  () =>
    api<{ items: T[] }>(path).then((r) => r.items);

/** A video list that may hold live streams: remember them for Live → "Your channels" (liveKnown.ts). */
const videos = (path: string) => () =>
  list<VideoItem>(path)().then((items) => {
    useLiveKnown.getState().remember(items);
    return items;
  });

/**
 * New from subscriptions. Muted channels (by id) are left out by the Worker, so others take their 40 places; the
 * ones still subscribed come back and are refreshed (kept past 30 days, §III.E.4). Changing mutes doesn't refetch:
 * the list hides them at once, the Worker skips them from the next refresh.
 */
export const loadFeed = (force = false, ttl: number = TTL.feed): Promise<Cached<VideoItem[]>> =>
  cached(
    'feed',
    ttl,
    async () => {
      const exclude = Object.keys(useSeen.getState().muted).filter(isChannelId).slice(0, 100);
      const r = await api<FeedResponse>(`/api/yt/feed${exclude.length ? `?exclude=${exclude.join(',')}` : ''}`);
      if (r.muted?.length) useSeen.getState().touch(r.muted);
      useLiveKnown.getState().remember(r.items);
      return r.items;
    },
    { force },
  );

/** Every subscribed channel (alphabetical, up to 250; 1 unit per 50) for the channel list in New. */
export const loadSubscriptions = (force = false): Promise<Cached<ChannelItem[]>> =>
  cached('subscriptions', TTL.subscriptions, list<ChannelItem>('/api/yt/subscriptions'), { force });

export const loadPlaylists = (force = false): Promise<Cached<PlaylistItem[]>> =>
  cached('playlists', TTL.playlists, list<PlaylistItem>('/api/yt/playlists'), { force });

export const loadPlaylistItems = (id: string, force = false): Promise<Cached<VideoItem[]>> =>
  cached(`pl:${id}`, TTL.playlistItems, list<VideoItem>(`/api/yt/playlist-items?id=${encodeURIComponent(id)}`), { force });

export const loadLiked = (force = false): Promise<Cached<VideoItem[]>> => cached('liked', TTL.liked, list<VideoItem>('/api/yt/liked'), { force });

/** Popular in Thailand; `category` '' = all categories. */
export const loadPopular = (category: string, force = false): Promise<Cached<VideoItem[]>> =>
  cached(`popular:${category || 'all'}`, TTL.popular, videos(`/api/yt/popular${category ? `?category=${category}` : ''}`), { force });

/** Live in Thailand now, most watched first (Worker: search.list eventType=live). */
export const loadLive = (lang: string, force = false): Promise<Cached<VideoItem[]>> =>
  cached(`live:${lang}`, TTL.live, videos(`/api/yt/live?lang=${lang}`), { force });

/**
 * Live → "Your channels": live streams in New (at most 10 min old), plus streams JorGu has seen live before from
 * channels you follow, checked again (videos.list, 1 unit; review 2026-12-18: New misses streams running for days).
 * Those no longer live are forgotten.
 */
export async function loadMineLive(force = false): Promise<Cached<VideoItem[]>> {
  const feed = await loadFeed(force, TTL.liveFeed);
  const subs = await loadSubscriptions().then(
    (r) => r.data,
    () => null,
  );
  const ids = subs
    ? knownLiveIds(new Set(subs.map((c) => c.channelId)), new Set(feed.data.filter((v) => v.live === 'live').map((v) => v.videoId))).slice(0, LIVE_KNOWN_MAX)
    : [];
  if (ids.length === 0) return feed;
  const known = await cached(
    `live-known:${[...ids].sort().join(',')}`,
    TTL.liveFeed,
    async () => {
      const items = await list<VideoItem>(`/api/yt/videos?ids=${ids.join(',')}`)();
      const still = new Set(items.filter((v) => v.live === 'live').map((v) => v.videoId));
      useLiveKnown.getState().forget(ids.filter((id) => !still.has(id)));
      return items.filter((v) => still.has(v.videoId));
    },
    { force },
  ).catch(() => null);
  if (!known) return feed;
  const have = new Set(feed.data.map((v) => v.videoId));
  return {
    data: [...feed.data, ...known.data.filter((v) => !have.has(v.videoId))],
    at: Math.min(feed.at, known.at),
    stale: feed.stale || known.stale,
  };
}

export const loadCategories = (lang: string, force = false): Promise<Cached<CategoryItem[]>> =>
  cached(`categories:${lang}`, TTL.categories, list<CategoryItem>(`/api/yt/categories?lang=${lang}`), { force });

export const loadSearch = (q: string, lang: string): Promise<Cached<VideoItem[]>> =>
  cached(`search:${lang}:${normalize(q)}`, TTL.search, videos(`/api/yt/search?q=${encodeURIComponent(q)}&lang=${lang}`));

/** Everything the library index can see now, from the cache only (no network). */
export async function libraryEntries(): Promise<LibraryEntry[]> {
  const out: LibraryEntry[] = [];
  for (const v of (await peek<VideoItem[]>('liked'))?.v ?? []) out.push({ ...v, source: '' });
  for (const p of (await peek<PlaylistItem[]>('playlists'))?.v ?? []) {
    for (const v of (await peek<VideoItem[]>(`pl:${p.id}`))?.v ?? []) out.push({ ...v, source: p.title });
  }
  return out;
}

let warming: Promise<void> | null = null;

/** Loads liked videos and every playlist's items into the cache (nothing is refetched within its TTL). 1 unit/page. */
export function warmLibrary(): Promise<void> {
  warming ??= (async () => {
    try {
      await loadLiked().catch(() => undefined);
      const pls = await loadPlaylists().catch(() => null);
      const queue = [...(pls?.data ?? [])];
      const worker = async () => {
        for (let p = queue.shift(); p; p = queue.shift()) await loadPlaylistItems(p.id).catch(() => undefined);
      };
      await Promise.all([worker(), worker(), worker()]);
    } finally {
      warming = null;
    }
  })();
  return warming;
}

function applyMeta(v: VideoItem): void {
  useQueue.getState().updateMeta(v.videoId, { title: v.title, channel: v.channel });
  useHistory.getState().updateMeta(v.videoId, { title: v.title, channel: v.channel });
}

/** Titles for queue items added by link (§8.2 videos.list, cached 6 h). Needs a connected account. */
export async function fillTitles(ids: string[]): Promise<void> {
  const missing: string[] = [];
  for (const id of new Set(ids)) {
    const hit = await peek<VideoItem>(`v:${id}`);
    if (hit && Date.now() - hit.t < TTL.video) applyMeta(hit.v);
    else missing.push(id);
  }
  if (missing.length === 0 || useAccount.getState().status !== 'connected') return;
  const r = await api<{ items: VideoItem[] }>(`/api/yt/videos?ids=${missing.slice(0, 50).join(',')}`).catch(() => null);
  for (const v of r?.items ?? []) {
    await put(`v:${v.videoId}`, v);
    applyMeta(v);
  }
}

export function untitledQueueIds(): string[] {
  return useQueue
    .getState()
    .items.filter((it) => !it.title)
    .map((it) => it.videoId);
}
