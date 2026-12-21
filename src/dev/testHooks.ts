// Hooks for Playwright tests, enabled only when localStorage 'jorgu:e2e' is '1' (set by the test harness).
import { useUi } from '../features/settings/uiStore';
import { debugPlayerEvent, debugSeekNearEnd, debugState, debugStopPartWay, pause } from '../apps/youtube/player';
import { useQueue } from '../apps/youtube/queueStore';
import { debugMap } from '../apps/map/mapController';

declare global {
  interface Window {
    __jorgu?: {
      /** Layout-only tests: pretend YouTube is playing without loading a video. */
      setPlaying: (playing: boolean) => void;
      yt: typeof debugState;
      seekNearEnd: typeof debugSeekNearEnd;
      playerEvent: typeof debugPlayerEvent;
      stopPartWay: typeof debugStopPartWay;
      /** As the steering wheel's pause (media keys). */
      pause: typeof pause;
      queue: () => ReturnType<typeof useQueue.getState>;
      map: typeof debugMap;
    };
  }
}

export function installTestHooks(): void {
  let enabled = false;
  try {
    enabled = localStorage.getItem('jorgu:e2e') === '1';
  } catch {
    /* storage unavailable */
  }
  if (!enabled) return;
  window.__jorgu = {
    setPlaying: (playing) => useUi.getState().setYoutube({ playing }),
    yt: debugState,
    seekNearEnd: debugSeekNearEnd,
    playerEvent: debugPlayerEvent,
    stopPartWay: debugStopPartWay,
    pause,
    queue: () => useQueue.getState(),
    map: debugMap,
  };
}
