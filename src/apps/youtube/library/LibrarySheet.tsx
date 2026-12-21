// YouTube library sheet: paste a link, new from subscriptions, playlists, search, trending by category (§8.2–8.4, §8.9).
// Liked videos have no tab (user decision 2026-11-10) but stay in the library search.
// youtube.com itself can't be embedded (X-Frame-Options), so "YouTube" opens the real site in a new tab.
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { useSettings } from '../../../features/settings/settingsStore';
import { type LibraryTab, useUi } from '../../../features/settings/uiStore';
import { type MessageKey, useT } from '../../../i18n';
import { Icon } from '../../../shell/Icon';
import { Sheet } from '../../../shell/Sheet';
import type { Rect } from '../../../shell/geometry';
import { useAccount } from '../account/accountStore';
import { loadCategories, loadFeed, loadLive, loadMineLive, loadPopular } from '../account/library';
import { useHistory } from '../historyStore';
import { playFromList } from '../playActions';
import { channelPlays, isMuted, skipReason, useSeen } from '../seenStore';
import { ChannelsPanel } from './ChannelsPanel';
import { ConnectCard } from './ConnectCard';
import { PastePanel } from './PastePanel';
import { PlaylistsPanel } from './PlaylistsPanel';
import { SearchPanel } from './SearchPanel';
import { rankFeed } from './rankFeed';
import { withoutShortClips } from './shortClips';
import { useLoad } from './useLoad';
import { LoadFrame, VideoList } from './VideoList';
import type { Cached } from '../account/cache';
import type { CategoryItem, VideoItem } from '../../../../shared/ytTypes';

export const YOUTUBE_SITE = 'https://www.youtube.com/';

/** Order chosen by the user (2026-11-11). */
const TABS: { id: LibraryTab; label: MessageKey }[] = [
  { id: 'feed', label: 'library.tab.feed' },
  { id: 'playlists', label: 'library.tab.playlists' },
  { id: 'trending', label: 'library.tab.trending' },
  { id: 'live', label: 'library.tab.live' },
  { id: 'recent', label: 'library.tab.recent' },
  { id: 'search', label: 'library.tab.search' },
  { id: 'paste', label: 'library.tab.paste' },
];

/** Music first: the owner listens more than watches. Other categories keep YouTube's order. */
const PINNED = ['10'];
const ordered = (list: CategoryItem[]) => [
  ...PINNED.flatMap((id) => list.filter((c) => c.id === id)),
  ...list.filter((c) => !PINNED.includes(c.id)),
];

/**
 * New and Trending: short clips hidden (Settings → "Hide clips up to"); clips played in JorGu, hidden, or from a
 * channel turned off are left out (user 2026-11-15), and "N hidden · Show" brings them back for a look. `rank` (New):
 * channels played most first, at most 2 clips each at the top.
 */
function VideoPanel({ load, testId, empty, rank = false, header }: {
  load: (force: boolean) => Promise<Cached<VideoItem[]>>;
  testId: string;
  empty: MessageKey;
  rank?: boolean;
  header?: ReactNode;
}) {
  const t = useT();
  const close = useUi((s) => s.closeSheet);
  const upTo = useSettings((s) => s.youtube.hideUpTo);
  const hidePlayed = useSettings((s) => s.youtube.hidePlayed);
  const played = useSeen((s) => s.played);
  const hidden = useSeen((s) => s.hidden);
  const muted = useSeen((s) => s.muted);
  const [showAll, setShowAll] = useState(false);
  const state = useLoad(load);
  return (
    <LoadFrame state={state} empty={empty}>
      {(all, at) => {
        const long = withoutShortClips(all, upTo);
        const kept = long.filter((v) => !skipReason(v, { played, hidden, muted }, hidePlayed));
        const shown = showAll ? long : kept;
        const items = rank ? rankFeed(shown, channelPlays(played)) : shown;
        const off = long.length - kept.length;
        return (
          <>
            {header}
            {/* At the top, not under a long list (user 2026-12-21). */}
            {(off > 0 || showAll) && (
              <button
                type="button"
                data-testid={`${testId}-show-hidden`}
                onClick={() => setShowAll(!showAll)}
                className="min-h-12 rounded-xl bg-bg px-3 text-[14px] font-semibold text-text-dim"
              >
                {showAll ? t('library.hideAgain') : t('library.hiddenCount', { count: off })}
              </button>
            )}
            {items.length ? (
              <VideoList
                testId={testId}
                items={items}
                fetchedAt={at}
                hideButton
                onPlay={(i) => {
                  playFromList(items, i);
                  close();
                }}
              />
            ) : (
              <p className="py-6 text-center text-text-dim">{t(empty)}</p>
            )}
          </>
        );
      }}
    </LoadFrame>
  );
}

/** New from subscriptions, ranked; "Channels in New" switches channels off (user 2026-11-15). */
function FeedPanel() {
  const t = useT();
  const [channels, setChannels] = useState(false);
  const off = useSeen((s) => Object.keys(s.muted).length);
  if (channels) return <ChannelsPanel onBack={() => setChannels(false)} />;
  return (
    <VideoPanel
      load={loadFeed}
      testId="lib-feed"
      empty="library.feedEmpty"
      rank
      header={
        <button
          type="button"
          data-testid="lib-channels"
          onClick={() => setChannels(true)}
          className="flex min-h-12 items-center gap-2 rounded-xl bg-bg px-3 text-left text-[15px] font-semibold text-text"
        >
          <Icon name="user" size={20} />
          <span className="min-w-0 flex-1 truncate">{t('library.channels', { count: off })}</span>
          <Icon name="forward" size={20} />
        </button>
      }
    />
  );
}


/**
 * Live now (user 2026-12-16): your channels that are live (from New: no extra cost, read again after 10 min; channels
 * and clips you hid stay out), then live in Thailand, most watched first (one 100-unit search, kept 15 min, shown as
 * YouTube returns it). No "played" marks: a 24/7 stream keeps the same id.
 */
function LivePanel() {
  const t = useT();
  const close = useUi((s) => s.closeSheet);
  const lang = useSettings((s) => s.language);
  const hidden = useSeen((s) => s.hidden);
  const muted = useSeen((s) => s.muted);
  const mine = useLoad(loadMineLive);
  const loadTop = useCallback((force: boolean) => loadLive(lang, force), [lang]);
  const top = useLoad(loadTop);
  const list = (items: VideoItem[], at: number, testId: string, empty: MessageKey) =>
    items.length ? (
      <VideoList
        testId={testId}
        items={items}
        fetchedAt={at}
        marks={false}
        onPlay={(i) => {
          playFromList(items, i);
          close();
        }}
      />
    ) : (
      <p className="py-4 text-center text-text-dim">{t(empty)}</p>
    );
  return (
    <div className="flex flex-col gap-4">
      <LoadFrame state={mine} empty="library.live.mineEmpty" title={t('library.live.mine')} testId="lib-live-mine-section">
        {(all, at) =>
          list(
            all.filter((v) => v.live === 'live' && !hidden[v.videoId] && !isMuted(v, { muted })),
            at,
            'lib-live-mine',
            'library.live.mineEmpty',
          )
        }
      </LoadFrame>
      <p className="-mt-2 px-1 text-[13px] text-text-dim" data-testid="lib-live-mine-hint">
        {t('library.live.mineHint')}
      </p>
      <LoadFrame state={top} empty="library.live.topEmpty" title={t('library.live.top')} testId="lib-live-top-section">
        {(items, at) => list(items, at, 'lib-live-top', 'library.live.topEmpty')}
      </LoadFrame>
    </div>
  );
}

/** Videos played in JorGu on this device (no account needed). Tap = play from there on. */
function RecentPanel() {
  const t = useT();
  const close = useUi((s) => s.closeSheet);
  const entries = useHistory((s) => s.entries);
  const clear = useHistory((s) => s.clear);
  useEffect(() => useHistory.getState().prune(), []);
  if (entries.length === 0) return <p className="px-1 py-6 text-center text-text-dim" data-testid="lib-recent-empty">{t('library.recentEmpty')}</p>;
  const items: VideoItem[] = entries.map((e) => ({
    videoId: e.videoId,
    title: e.title ?? t('yt.untitled'),
    channel: e.channel ?? '',
    thumb: `https://i.ytimg.com/vi/${e.videoId}/mqdefault.jpg`,
  }));
  return (
    <div className="flex flex-col gap-2">
      <VideoList
        testId="lib-recent"
        marks={false}
        items={items}
        onPlay={(i) => {
          playFromList(items, i);
          close();
        }}
      />
      <button type="button" data-testid="lib-recent-clear" onClick={clear} className="min-h-12 rounded-xl bg-bg text-[15px] font-semibold text-danger">
        {t('library.recentClear')}
      </button>
    </div>
  );
}

/** Popular in Thailand with category chips; titles come from YouTube in the UI language (videoCategories.list). */
function TrendingPanel() {
  const t = useT();
  const lang = useSettings((s) => s.language);
  const category = useUi((s) => s.chartCategory);
  const setCategory = useUi((s) => s.setChartCategory);
  const loadCats = useCallback((force: boolean) => loadCategories(lang, force), [lang]);
  const cats = useLoad(loadCats);
  const loadChart = useCallback((force: boolean) => loadPopular(category, force), [category]);
  const chips = [{ id: '', title: t('library.allCategories') }, ...ordered(cats.data ?? [])];
  return (
    <div className="flex flex-col gap-2">
      <div role="radiogroup" aria-label={t('library.tab.trending')} data-testid="chart-categories" className="-mx-3 flex gap-1 overflow-x-auto px-3">
        {chips.map((c) => (
          <button
            key={c.id || 'all'}
            type="button"
            role="radio"
            aria-checked={c.id === category}
            data-value={c.id}
            onClick={() => setCategory(c.id)}
            className={`min-h-11 shrink-0 rounded-full px-4 text-[14px] font-semibold ${
              c.id === category ? 'bg-text text-bg' : 'bg-bg text-text'
            }`}
          >
            {c.title}
          </button>
        ))}
      </div>
      <VideoPanel key={category || 'all'} load={loadChart} testId="lib-trending" empty="library.chartEmpty" />
    </div>
  );
}

function Panel({ tab }: { tab: LibraryTab }) {
  switch (tab) {
    case 'paste':
      return <PastePanel />;
    case 'recent':
      return <RecentPanel />;
    case 'feed':
      return <FeedPanel />;
    case 'playlists':
      return <PlaylistsPanel />;
    case 'search':
      return <SearchPanel />;
    case 'trending':
      return <TrendingPanel />;
    case 'live':
      return <LivePanel />;
  }
}

export function LibrarySheet({ rect }: { rect: Rect }) {
  const t = useT();
  const setTab = useUi((s) => s.setLibraryTab);
  const status = useAccount((s) => s.status);
  // First open: New when connected, else Link (works without an account). After that, the last tab used.
  const tab = useUi((s) => s.libraryTab) ?? (status === 'connected' ? 'feed' : 'paste');
  const expired = useAccount((s) => s.expired);
  // Scroll only the tab row (scrollIntoView could also scroll the page).
  const activeRef = useCallback((el: HTMLButtonElement | null) => {
    const row = el?.parentElement;
    if (el && row) row.scrollLeft = Math.max(0, el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2);
  }, []);

  const needsAccount = tab !== 'paste' && tab !== 'recent';
  const gated = needsAccount && (status === 'disconnected' || status === 'unavailable');
  // After an expiry (REAUTH) cached lists keep working until the user reconnects (§8.1).
  const showPanel = !gated || (status === 'disconnected' && expired);

  return (
    <Sheet
      rect={rect}
      title={t('library.title')}
      testId="library-sheet"
      actions={
        <a
          href={YOUTUBE_SITE}
          target="_blank"
          rel="noopener"
          data-testid="open-youtube"
          className="flex h-12 shrink-0 items-center gap-1 rounded-xl bg-bg px-3 text-[15px] font-semibold text-text"
        >
          <Icon name="external" size={20} />
          {t('library.openSite')}
        </a>
      }
    >
      <div role="tablist" aria-label={t('library.title')} className="sticky top-0 z-10 -mx-3 flex gap-1 overflow-x-auto bg-surface px-3 pb-2">
        {TABS.map((x) => (
          <button
            key={x.id}
            ref={x.id === tab ? activeRef : undefined}
            type="button"
            role="tab"
            aria-selected={x.id === tab}
            data-testid={`lib-tab-${x.id}`}
            onClick={() => setTab(x.id)}
            className={`min-h-12 shrink-0 rounded-xl px-3 text-[15px] font-semibold ${x.id === tab ? 'bg-accent text-on-accent' : 'bg-bg text-text'}`}
          >
            {t(x.label)}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-3 pt-1">
        {gated && <ConnectCard />}
        {showPanel && <Panel key={tab} tab={tab} />}
      </div>
    </Sheet>
  );
}
