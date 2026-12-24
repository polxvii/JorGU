// Singleton YouTube player controller (spec §8.5, §3.9).
// The IFrame API iframe lives inside one host element that is never re-parented; the layout engine only moves
// that host with CSS. Automatic playback (queue advance, error skip) only starts while the player is visible.
import { create } from 'zustand';
import { useSettings } from '../../features/settings/settingsStore';
import { useUi } from '../../features/settings/uiStore';
import { type YTPlayer, YT_STATE, loadIframeApi } from './iframeApi';
import { useHistory } from './historyStore';
import { type QueueItem, currentItem, nextIndex, prevIndex, useQueue } from './queueStore';
import { RESUME, afterEnded, afterError, atCutOff, resumeAt, stuckAgain } from './resume';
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
  /** Where JorGu will carry on in a clip that stopped part-way (seconds), while it waits; null otherwise. */
  heldAt: number | null;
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
  heldAt: null,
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
/**
 * Where JorGu will carry on in a clip that stopped part-way: its queue item (by key: the queue can change meanwhile)
 * and the time to start from. Set while a resume waits (error delay, the "ended" check, player not visible, or paused
 * by the user meanwhile); any start clears it. Play, Pause, ±10 s and Previous act on it (review 2026-12-18).
 */
let hold: Hold | null = null;
let resumeTimer = 0;
let endTimer = 0;
/** Seconds played steadily since the last resume (RESUME.steadyS gives the clip its tries back). */
let steadyS = 0;
/** The clip playing is a live stream, sampled while playing (the player's flag, checked 2026-12-21). */
let liveNow = false;
/** The player's 1-second sampler (one per player). */
let ticker = 0;
/** New players tried for this clip at YouTube's cut-off (RESUME.freshMax by themselves). */
let freshTries = 0;
/** When the player started buffering (0: not buffering): stuck at the cut-off point = stopped. */
let bufferingSince = 0;
/** This clip hit the cut-off and JorGu stopped: later errors from the old play are only logged. */
let cutOff = false;

/** `fresh`: carry on in a new player (YouTube's cut-off; a reload in the same player stops at the same spot). */
type Hold = { key: string; at: number; fresh?: boolean };

const setUi = (patch: Partial<PlayerUi>) => usePlayerUi.setState(patch);

function setHold(h: Hold | null): void {
  hold = h;
  setUi({ heldAt: h ? h.at : null });
}

function cancelWaits(): void {
  clearTimeout(resumeTimer);
  clearTimeout(endTimer);
  resumeTimer = 0;
  endTimer = 0;
}

/** The held clip's place in the queue now (it moves when clips before it are removed), or -1 if it's gone. */
function heldIndex(): number {
  const key = hold?.key;
  return key ? useQueue.getState().items.findIndex((it) => it.key === key) : -1;
}

/** Carry on in the held clip now (a tap: Play, the header button). False when there's nothing to carry on. */
function playHeld(): boolean {
  const i = heldIndex();
  if (!hold || i < 0) return false;
  startHeld(i, hold.at, false);
  return true;
}

/** Start the held clip at `at`: in a new player when that's what the hold says. */
function startHeld(index: number, at: number, auto: boolean): void {
  if (hold?.fresh) freshPlayer(index, at, auto);
  else playIndex(index, { auto, at });
}

/**
 * Carry on in a brand-new player: a new iframe in the same host (nothing moved or restyled; the host stays where the
 * layout put it). YouTube's 1-minute cut-off comes and goes in the car, and a reload in the same player stops at the
 * same spot (log 2026-12-24); a new player gets a new try. The old player is destroyed first.
 */
function freshPlayer(index: number, at: number, auto: boolean): void {
  const item = useQueue.getState().items[index];
  if (!item) return;
  if (auto && !canAutoPlay()) {
    cancelWaits();
    useQueue.getState().jump(index);
    setHold({ key: item.key, at, fresh: true });
    setUi({ pendingNext: true });
    return;
  }
  const old = player;
  let frame: HTMLIFrameElement | null = null;
  try {
    frame = old?.getIframe() ?? null;
  } catch {
    /* not ready */
  }
  player = null;
  creating = null;
  clearInterval(ticker);
  try {
    old?.destroy();
  } catch {
    /* already gone */
  }
  frame?.remove();
  note('new player');
  playIndex(index, { auto, at });
}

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
            if (usePlayerUi.getState().muted) p.mute();
            clearInterval(ticker);
            ticker = window.setInterval(() => {
              const now = Date.now();
              // The page's timers stopped for a while (phone locked, app in the background): worth seeing in the log.
              if (now - lastTick > 3000) note(`page paused ${Math.round((now - lastTick) / 1000)}s`);
              lastTick = now;
              const status = usePlayerUi.getState().status;
              // Buffering for good at the 1-minute point: YouTube's cut-off. Act now, not when error 5 comes 15 s later.
              if (status === 'buffering' && bufferingSince && now - bufferingSince >= RESUME.cutOffStallMs && !resumeTimer && !cutOff) {
                const t = p.getCurrentTime();
                if (atCutOff(t) && resumeTries < RESUME.maxTries) {
                  bufferingSince = 0;
                  note(`stalled at ${t.toFixed(1)}s`);
                  setUi({ status: 'error' });
                  useUi.getState().setYoutube({ playing: false });
                  resume(Math.max(t, lastTime), 0);
                  return;
                }
              }
              if (status !== 'playing') return;
              const t = p.getCurrentTime();
              if (t > 0) lastTime = t;
              liveNow = p.getVideoData?.()?.isLive === true;
              // A minute of steady play after a drop: the next drop gets a full set of tries again.
              if (resumeTries > 0 && ++steadyS >= RESUME.steadyS) {
                note(`steady ${RESUME.steadyS}s: tries reset`);
                resumeTries = 0;
                lastStop = -1;
                steadyS = 0;
              }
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
  cancelWaits();
  q.jump(index);
  if (opts.auto && !canAutoPlay()) {
    setHold(opts.at !== undefined ? { key: item.key, at: opts.at } : null);
    setUi({ pendingNext: true });
    return;
  }
  setHold(null);
  steadyS = 0;
  bufferingSince = 0;
  cutOff = false;
  if (opts.at === undefined) {
    recordedId = '';
    resumeTries = 0;
    lastTime = 0;
    lastStop = -1;
    liveNow = false;
    freshTries = 0;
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
  // The held clip, wherever it is now; if it was removed meanwhile, whatever is current, from its start.
  const i = heldIndex();
  if (hold && i >= 0) startHeld(i, hold.at, true);
  else playIndex(useQueue.getState().index, { auto: true });
}

/** Header "Play next" / "Carry on" (it waited while the player wasn't visible): a tap starts it now. */
export function playPending(): void {
  if (!playHeld()) playIndex(useQueue.getState().index, { auto: false });
}

/** The clip stopped part-way: say so, then play it again from where it was (after `delay` ms). */
function resume(at: number, delay: number): void {
  const item = currentItem(useQueue.getState());
  const id = usePlayerUi.getState().videoId;
  // One stop, one try: an error and an early "ended" for the same drop don't both count (review 2026-12-18).
  if (resumeTimer && item && hold?.key === item.key) return;
  clearTimeout(endTimer);
  endTimer = 0;
  const stuck = stuckAgain(lastStop, at);
  // At the 1-minute point, or stopped at the same spot again: YouTube's own cut-off, which comes and goes. A reload in
  // the same player stops there again (car log 2026-12-24), so carry on in a new player.
  const fresh = (stuck || atCutOff(at)) && freshTries < RESUME.freshMax;
  if (stuck && !fresh) {
    // Still cut off: stop and say so; no skip, the next clip would likely stop the same way. Play tries a new player.
    cancelWaits();
    cutOff = true;
    note(`cut-off (stopped at ${Math.floor(lastStop)}s, then ${Math.floor(at)}s)`);
    noteView();
    setHold(item ? { key: item.key, at: resumeAt(at), fresh: true } : null);
    setUi({ status: 'error' });
    useUi.getState().setYoutube({ playing: false });
    useUi.getState().showToast({
      message: 'toast.ytCutOff',
      action: { label: 'toast.openInYouTube', href: `https://www.youtube.com/watch?v=${id ?? ''}&t=${Math.floor(at)}s` },
    });
    return;
  }
  if (fresh) freshTries += 1;
  lastStop = at;
  resumeTries += 1;
  steadyS = 0;
  note(`resume ${resumeTries}/${RESUME.maxTries} from ${Math.floor(at)}s${fresh ? ' in a new player' : ''}`);
  noteView();
  useUi.getState().showToast({ message: 'toast.resuming' });
  clearTimeout(resumeTimer);
  if (!item) return;
  setHold({ key: item.key, at: resumeAt(at), ...(fresh ? { fresh: true } : {}) });
  resumeTimer = window.setTimeout(() => {
    resumeTimer = 0;
    const i = heldIndex();
    // The clip was removed or another one picked meanwhile: leave it (review 2026-12-18: not the next clip at this time).
    if (!hold || i < 0 || i !== useQueue.getState().index || usePlayerUi.getState().videoId !== id) {
      setHold(null);
      return;
    }
    startHeld(i, hold.at, true);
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
  if (state !== YT_STATE.BUFFERING) bufferingSince = 0;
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
      if (!bufferingSince) bufferingSince = Date.now();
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
      const live = liveNow || player?.getVideoData?.()?.isLive === true;
      if (player && afterEnded(at, player.getDuration(), live, resumeTries) === 'check') {
        // Not the clip's end: look again in a moment; if it's still stopped, carry on from there.
        const item = currentItem(useQueue.getState());
        const id = usePlayerUi.getState().videoId;
        clearTimeout(endTimer);
        if (item && !resumeTimer) setHold({ key: item.key, at: resumeAt(at) });
        endTimer = window.setTimeout(() => {
          endTimer = 0;
          if (!player || usePlayerUi.getState().videoId !== id) return;
          const s = player.getPlayerState();
          // Going on after all (an ad ended, it buffered). Anything else (still ended, unstarted, cued) has stopped.
          if (s === YT_STATE.PLAYING || s === YT_STATE.BUFFERING || s === YT_STATE.PAUSED) {
            if (!resumeTimer) setHold(null);
            if (usePlayerUi.getState().status === 'ended') onState(s);
            return;
          }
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
  // Already stopped at the cut-off: the old play's later errors change nothing.
  if (cutOff) return;
  // An "ended" check for the same drop is replaced by this error's resume (review 2026-12-18: one drop, one try).
  clearTimeout(endTimer);
  endTimer = 0;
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
    cancelWaits();
    setHold(null);
    player.pauseVideo();
    return;
  }
  // Stopped part-way and waiting to carry on: Play carries on from there now (not from 0, not the next clip).
  if (playHeld()) return;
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
  const s = usePlayerUi.getState().status;
  if (player && (s === 'playing' || s === 'buffering')) {
    cancelWaits();
    setHold(null);
    player.pauseVideo();
  } else if (hold) {
    // Waiting to carry on after a drop: stay stopped; Play carries on from the same place.
    cancelWaits();
    setUi({ status: 'paused', pendingNext: false });
    useUi.getState().setYoutube({ playing: false });
    note('pause while waiting');
  }
}

export function next(): void {
  advance(true);
}

export function previous(): void {
  if (hold) {
    // Waiting to carry on: Previous acts on where the clip stopped, and the wait is over.
    const i = heldIndex();
    const at = hold.at;
    const p = prevIndex(useQueue.getState());
    if (i >= 0 && (at > 3 || p === null)) {
      startHeld(i, 0, false);
      return;
    }
    cancelWaits();
    setHold(null);
    if (p !== null) playIndex(p, { auto: false });
    return;
  }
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
  const i = heldIndex();
  if (hold && i >= 0) {
    // Waiting to carry on: start now, that much earlier or later than where it would have.
    startHeld(i, Math.max(0, Math.floor(hold.at + seconds)), false);
    return;
  }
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

/** As if the connection dropped: "ended" part-way, then the player really stops (so the check finds it stopped). */
export function debugStopPartWay(): void {
  if (!player) return;
  onState(YT_STATE.ENDED);
  player.stopVideo();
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
