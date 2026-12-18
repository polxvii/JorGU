// Singleton YouTube player controller (spec §8.5, §3.9).
// The IFrame API iframe lives inside one host element that is never re-parented; the layout engine only moves
// that host with CSS. Automatic playback (queue advance, error skip) only starts while the player is visible.
import { create } from 'zustand';
import { useSettings } from '../../features/settings/settingsStore';
import { useUi } from '../../features/settings/uiStore';
import { type YTPlayer, YT_STATE, loadIframeApi } from './iframeApi';
import { useHistory } from './historyStore';
import { type QueueItem, currentItem, nextIndex, prevIndex, useQueue } from './queueStore';
import { RESUME, afterError, endedEarly, resumeAt, stuckAgain } from './resume';
import { useSeen } from './seenStore';
import { applicableRate, nextSpeed } from './speed';

export type PlayerStatus = 'idle' | 'loading' | 'unstarted' | 'cued' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';

export interface PlayerUi {
  status: PlayerStatus;
  videoId: string | null;
  rate: number;
  rates: number[];
  /** Browser blocked autoplay: the user must tap the video itself. */
  needsTap: boolean;
  /** A video ended while the player was not visible; the next one waits. */
  pendingNext: boolean;
  muted: boolean;
  /** Last player events, oldest first (Settings → YouTube player log): what stopped a clip in the car. */
  log: string[];
}

export const usePlayerUi = create<PlayerUi>()(() => ({
  status: 'idle',
  videoId: null,
  rate: 1,
  rates: [],
  needsTap: false,
  pendingNext: false,
  muted: false,
  log: [],
}));

let player: YTPlayer | null = null;
let creating: Promise<YTPlayer> | null = null;
let host: HTMLElement | null = null;
let visibleRatio = 0;
let observer: IntersectionObserver | null = null;
let applyRateOnPlay = true;
let programmaticRate = NaN;
let consecutiveErrors = 0;
let iframeLoads = 0;
/** Video already written to Recently for the current play. */
let recordedId = '';
/**
 * A clip that stopped part-way carries on from where it was (resume.ts): tries for this clip, its last known time
 * (sampled every second while playing), where a resume waits while the player isn't visible, and pending timers.
 */
let resumeTries = 0;
let lastTime = 0;
/** Where this clip last stopped part-way (-1: not yet): stopping there again means YouTube won't let it go on. */
let lastStop = -1;
let pendingAt: number | null = null;
let resumeTimer = 0;
let endTimer = 0;

const setUi = (patch: Partial<PlayerUi>) => usePlayerUi.setState(patch);

const STATE_NAME: Record<number, string> = { [-1]: 'unstarted', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'cued' };
const LOG_MAX = 30;

/** One line in the player log: clock time, what happened, where the clip was (seconds / length). Video ids only. */
function note(what: string): void {
  let where = '';
  try {
    if (player) where = ` ${player.getCurrentTime().toFixed(1)}/${Math.round(player.getDuration())}s`;
  } catch {
    /* player not ready */
  }
  const line = `${new Date().toTimeString().slice(0, 8)} ${what}${where}`;
  setUi({ log: [...usePlayerUi.getState().log, line].slice(-LOG_MAX) });
}

/**
 * Where the clip is being shown, for the 1-minute cut-off that only happens in AsCar on the car screen: page size,
 * zoom, player size, whether the page counts as visible and focused.
 */
function noteView(): void {
  const r = host?.getBoundingClientRect();
  const zoom = window.visualViewport ? window.visualViewport.scale.toFixed(2) : '?';
  note(
    `view ${innerWidth}x${innerHeight} dpr ${devicePixelRatio} zoom ${zoom} player ${Math.round(r?.width ?? 0)}x${Math.round(r?.height ?? 0)} ` +
      `${document.visibilityState}${document.hasFocus() ? '' : ' no-focus'} shown ${Math.round(visibleRatio * 100)}%`,
  );
}

/** §3.9: automatic playback only while the player is visible and more than half of it is on screen. */
export function canAutoPlay(): boolean {
  return (
    document.visibilityState === 'visible' &&
    useUi.getState().youtube.mode !== 'hidden' &&
    visibleRatio >= 0.5
  );
}

export function attachHost(el: HTMLElement | null): void {
  if (!el || el === host) return;
  host = el;
  observer?.disconnect();
  observer = new IntersectionObserver(
    (entries) => {
      visibleRatio = entries[entries.length - 1]?.intersectionRatio ?? 0;
      resumePendingIfVisible();
    },
    { threshold: [0, 0.25, 0.5, 0.75, 1] },
  );
  observer.observe(el);
}

function ensurePlayer(): Promise<YTPlayer> {
  if (player) return Promise.resolve(player);
  if (creating) return creating;
  creating = (async () => {
    const YT = await loadIframeApi();
    if (!host) throw new Error('YouTube host element missing');
    const target = document.createElement('div');
    host.appendChild(target);
    return await new Promise<YTPlayer>((resolve) => {
      const p = new YT.Player(target, {
        width: '100%',
        height: '100%',
        playerVars: { playsinline: 1, rel: 0, enablejsapi: 1, origin: location.origin },
        events: {
          onReady: () => {
            player = p;
            const iframe = p.getIframe();
            iframe.dataset.jorgu = 'youtube-player';
            iframe.addEventListener('load', () => {
              iframeLoads += 1;
            });
            let lastTick = Date.now();
            window.setInterval(() => {
              const now = Date.now();
              // The page's timers stopped for a while (phone locked, app in the background): worth seeing in the log.
              if (now - lastTick > 3000) note(`page paused ${Math.round((now - lastTick) / 1000)}s`);
              lastTick = now;
              if (usePlayerUi.getState().status !== 'playing') return;
              const t = p.getCurrentTime();
              if (t > 0) lastTime = t;
            }, 1000);
            resolve(p);
          },
          onStateChange: (e) => onState(e.data),
          onError: (e) => onError(e.data),
          onPlaybackRateChange: (e) => onRateChange(e.data),
          onAutoplayBlocked: () => setUi({ needsTap: true }),
        },
      });
    });
  })();
  creating.catch(() => {
    creating = null;
    setUi({ status: 'error' });
  });
  return creating;
}

function updateMediaSession(item: QueueItem | null): void {
  if (!('mediaSession' in navigator) || !item) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: item.title ?? 'YouTube',
      artist: item.channel ?? '',
      artwork: [{ src: `https://i.ytimg.com/vi/${item.videoId}/hqdefault.jpg`, sizes: '480x360', type: 'image/jpeg' }],
    });
  } catch {
    /* MediaMetadata unsupported */
  }
}

/**
 * Plays queue item `index`. `auto` = not started by a tap (queue advance, error skip, resume). `at` = carry on the
 * same clip from there (resume.ts): it keeps the clip's tries and its place in Recently.
 */
export function playIndex(index: number, opts: { auto: boolean; at?: number }): void {
  const q = useQueue.getState();
  const item = q.items[index];
  if (!item) return;
  clearTimeout(resumeTimer);
  clearTimeout(endTimer);
  q.jump(index);
  if (opts.auto && !canAutoPlay()) {
    pendingAt = opts.at ?? null;
    setUi({ pendingNext: true });
    return;
  }
  pendingAt = null;
  if (opts.at === undefined) {
    recordedId = '';
    resumeTries = 0;
    lastTime = 0;
    lastStop = -1;
  }
  const start = opts.at ?? item.start ?? 0;
  note(`load ${item.videoId} @${Math.floor(start)}`);
  noteView();
  setUi({ videoId: item.videoId, status: 'loading', pendingNext: false });
  applyRateOnPlay = true;
  updateMediaSession(item);
  // Synchronous when the player already exists, so a tap's user activation is still valid.
  if (player) player.loadVideoById(item.videoId, start);
  else void ensurePlayer().then((p) => p.loadVideoById(item.videoId, start));
}

/** Creates the player early with the current queue item cued (no playback), so the first tap plays instantly. */
export function preparePlayer(): void {
  const item = currentItem(useQueue.getState());
  if (!item || player || creating) return;
  setUi({ videoId: item.videoId, status: 'loading' });
  void ensurePlayer().then((p) => {
    if (usePlayerUi.getState().status === 'loading') p.cueVideoById(item.videoId, item.start ?? 0);
  });
}

function advance(manual: boolean): void {
  const q = useQueue.getState();
  const n = nextIndex(q, manual);
  if (n === null) {
    setUi({ status: 'ended' });
    return;
  }
  playIndex(n, { auto: !manual });
}

function resumePendingIfVisible(): void {
  if (!usePlayerUi.getState().pendingNext || !canAutoPlay()) return;
  playIndex(useQueue.getState().index, pendingAt !== null ? { auto: true, at: pendingAt } : { auto: true });
}

/** The clip stopped part-way: say so, then play it again from where it was (after `delay` ms). */
function resume(at: number, delay: number): void {
  const index = useQueue.getState().index;
  const id = usePlayerUi.getState().videoId;
  if (stuckAgain(lastStop, at)) {
    // Stopped at the same spot again: YouTube's own cut-off (about 1 minute in some browsers), not the connection.
    // Stop and say so; no skip, the next clip would stop the same way.
    clearTimeout(resumeTimer);
    note(`cut-off (stopped at ${Math.floor(lastStop)}s, then ${Math.floor(at)}s)`);
    noteView();
    setUi({ status: 'error' });
    useUi.getState().setYoutube({ playing: false });
    useUi.getState().showToast({
      message: 'toast.ytCutOff',
      action: { label: 'toast.openInYouTube', href: `https://www.youtube.com/watch?v=${id ?? ''}&t=${Math.floor(at)}s` },
    });
    return;
  }
  lastStop = at;
  resumeTries += 1;
  note(`resume ${resumeTries}/${RESUME.maxTries} from ${Math.floor(at)}s`);
  noteView();
  useUi.getState().showToast({ message: 'toast.resuming' });
  clearTimeout(resumeTimer);
  resumeTimer = window.setTimeout(() => {
    // Another clip was picked meanwhile: leave it.
    if (usePlayerUi.getState().videoId !== id || useQueue.getState().index !== index) return;
    playIndex(index, { auto: true, at: resumeAt(at) });
  }, delay);
}

function applySavedRate(): void {
  if (!player) return;
  const rates = player.getAvailablePlaybackRates?.() ?? [];
  const wanted = applicableRate(useSettings.getState().youtube.playbackRate, rates);
  setUi({ rates });
  if (Math.abs(player.getPlaybackRate() - wanted) > 0.001) {
    programmaticRate = wanted;
    player.setPlaybackRate(wanted);
  }
  setUi({ rate: wanted });
}

function onState(state: number): void {
  const ui = useUi.getState();
  note(STATE_NAME[state] ?? `state ${state}`);
  // The player's own volume control can mute too; keep our button in step.
  if (player) setUi({ muted: player.isMuted() });
  switch (state) {
    case YT_STATE.PLAYING:
      consecutiveErrors = 0;
      setUi({ status: 'playing', needsTap: false });
      {
        const item = currentItem(useQueue.getState());
        if (item && item.videoId !== recordedId) {
          recordedId = item.videoId;
          // A pasted link may have no title yet: the player knows it.
          const data = player?.getVideoData?.();
          const title = item.title ?? (data?.video_id === item.videoId ? data.title : undefined);
          const channel = item.channel ?? (data?.video_id === item.videoId ? data.author : undefined);
          if (!item.title && title) useQueue.getState().updateMeta(item.videoId, { title, ...(channel ? { channel } : {}) });
          useHistory.getState().record({ videoId: item.videoId, title, channel });
          // Played in JorGu: New and Trending leave it out for 30 days (user 2026-11-15).
          useSeen.getState().markPlayed(item.videoId, channel);
        }
      }
      ui.setYoutube({ playing: true });
      if (applyRateOnPlay) {
        applyRateOnPlay = false;
        applySavedRate();
      }
      break;
    case YT_STATE.BUFFERING:
      setUi({ status: 'buffering' });
      break;
    case YT_STATE.PAUSED:
      setUi({ status: 'paused' });
      ui.setYoutube({ playing: false });
      break;
    case YT_STATE.CUED:
      setUi({ status: 'cued' });
      ui.setYoutube({ playing: false });
      break;
    case YT_STATE.ENDED: {
      setUi({ status: 'ended' });
      ui.setYoutube({ playing: false });
      const now = player?.getCurrentTime() ?? 0;
      const at = now > 0 ? now : lastTime;
      if (player && endedEarly(at, player.getDuration()) && resumeTries < RESUME.maxTries) {
        // Not the clip's end: look again in a moment; if it's still stopped there, carry on from there.
        const id = usePlayerUi.getState().videoId;
        clearTimeout(endTimer);
        endTimer = window.setTimeout(() => {
          if (!player || usePlayerUi.getState().videoId !== id) return;
          const s = player.getPlayerState();
          if (s !== YT_STATE.ENDED) return onState(s);
          resume(at, 0);
        }, RESUME.confirmMs);
        break;
      }
      advance(false);
      break;
    }
    default:
      setUi({ status: 'unstarted' });
  }
}

function onError(code: number): void {
  const ui = useUi.getState();
  note(`error ${code}`);
  const videoId = usePlayerUi.getState().videoId ?? '';
  ui.setYoutube({ playing: false });
  const action = afterError(code, videoId !== '' && recordedId === videoId, resumeTries);
  if (action === 'resume') {
    setUi({ status: 'error' });
    resume(Math.max(lastTime, player?.getCurrentTime() ?? 0), RESUME.delayMs);
    return;
  }
  if (action === 'stop') {
    // Missing Referer = a Referrer-Policy bug (§3.9). Never retry in a loop.
    console.error('YouTube player error 153: request had no HTTP Referer / client identification');
    setUi({ status: 'error' });
    ui.showToast({ message: 'toast.blocked153' });
    return;
  }
  if (code === 101 || code === 150) {
    ui.showToast({
      message: 'toast.skippedEmbed',
      action: { label: 'toast.openInYouTube', href: `https://www.youtube.com/watch?v=${videoId}` },
    });
  } else if (code === 100) {
    ui.showToast({ message: 'toast.removed' });
  } else {
    ui.showToast({ message: 'toast.cantPlay' });
  }
  consecutiveErrors += 1;
  setUi({ status: 'error' });
  if (consecutiveErrors < useQueue.getState().items.length) advance(false);
}

function onRateChange(rate: number): void {
  setUi({ rate });
  if (Math.abs(rate - programmaticRate) < 0.001) {
    programmaticRate = NaN;
    return;
  }
  // Changed in YouTube's own menu: remember it.
  useSettings.getState().setPlaybackRate(rate);
}

// ---------- controls used by the transport row, mini handle, full-screen controls, and media keys ----------

export function togglePlay(): void {
  const s = usePlayerUi.getState().status;
  if (player && (s === 'playing' || s === 'buffering')) {
    player.pauseVideo();
    return;
  }
  if (player && (s === 'paused' || s === 'cued')) {
    player.playVideo();
    return;
  }
  const q = useQueue.getState();
  if (q.items.length) playIndex(s === 'ended' ? (nextIndex(q, true) ?? q.index) : q.index, { auto: false });
}

export function play(): void {
  if (player && usePlayerUi.getState().status !== 'playing') togglePlay();
}

export function pause(): void {
  if (player && usePlayerUi.getState().status === 'playing') player.pauseVideo();
}

export function next(): void {
  advance(true);
}

export function previous(): void {
  if (player && player.getCurrentTime() > 3) {
    player.seekTo(0, true);
    return;
  }
  const p = prevIndex(useQueue.getState());
  if (p !== null) playIndex(p, { auto: false });
  else player?.seekTo(0, true);
}

/** One tap: 1× → 1.5× → 2× → 1× (user request). The choice is saved and re-applied to every video. */
export function cycleSpeed(): void {
  const saved = useSettings.getState().youtube.playbackRate;
  const rates = player?.getAvailablePlaybackRates?.() ?? [];
  const nextRate = nextSpeed(saved, rates);
  useSettings.getState().setPlaybackRate(nextRate);
  setUi({ rate: nextRate });
  if (player) {
    programmaticRate = nextRate;
    player.setPlaybackRate(nextRate);
  }
}

/** Set an exact speed (Settings). */
export function setSpeed(rate: number): void {
  useSettings.getState().setPlaybackRate(rate);
  setUi({ rate });
  if (player) {
    const r = applicableRate(rate, player.getAvailablePlaybackRates?.() ?? []);
    programmaticRate = r;
    player.setPlaybackRate(r);
  }
}

/** Jump back or ahead (user request: ±10 s). Stays inside the video. */
export function seekBy(seconds: number): void {
  if (!player) return;
  const duration = player.getDuration() || 0;
  const to = Math.max(0, player.getCurrentTime() + seconds);
  player.seekTo(duration > 0 ? Math.min(to, Math.max(0, duration - 1)) : to, true);
}

/** Mute/unmute YouTube, e.g. to hear a video in the Web pane. (iPhone ignores volume levels; mute works.) */
export function toggleMute(): void {
  if (!player) return;
  if (player.isMuted()) player.unMute();
  else player.mute();
  setUi({ muted: !usePlayerUi.getState().muted });
}

/** Read-only hooks for E2E tests. */
export function debugState() {
  return {
    hasPlayer: !!player,
    state: player?.getPlayerState() ?? null,
    time: player?.getCurrentTime() ?? 0,
    duration: player?.getDuration() ?? 0,
    rate: player?.getPlaybackRate() ?? null,
    iframeLoads,
    visibleRatio,
  };
}

/** As if the player reported an error (code) or "ended" right now, wherever the clip is. */
export function debugPlayerEvent(kind: 'error' | 'ended', code = 5): void {
  if (kind === 'error') onError(code);
  else onState(YT_STATE.ENDED);
}

export function debugSeekNearEnd(secondsBeforeEnd = 2): void {
  if (player) player.seekTo(Math.max(0, player.getDuration() - secondsBeforeEnd), true);
}

// Re-check pending advance when the page or the YouTube surface becomes visible.
document.addEventListener('visibilitychange', () => {
  if (player) note(`page ${document.visibilityState}`);
  resumePendingIfVisible();
});
useUi.subscribe((s, prev) => {
  if (s.youtube.mode !== prev.youtube.mode) resumePendingIfVisible();
});
